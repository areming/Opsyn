// The assistant inside the shell. It is the desktop app's terminal assistant (src/app/terminal-ask.js:
// ● text, ● tool ⎿ result, ✻ 思考中… (Esc 中断), menus for risky steps, questions and plans), given
// the kernel directly instead of the desktop's main process. Follow-up "#" questions continue one
// conversation until /new. A conversation of 助手 (chat) is separate from it: its hosts were chosen
// on the page, and it goes on in its own reply box until Esc leads back to that page. Ctrl+Z leaves it
// while the assistant works: it goes on in the background, so several can run at once (the kernel's
// limit), each opened again from the page.
const { EventEmitter } = require('node:events');
const { createTerminalAI, toolLabel } = require('../src/app/terminal-ask.js');
const { splitKeys } = require('./prompt.cjs');
const { t } = require('./i18n.cjs');
const { codes, cells, blend, sheenPaint } = require('./style.cjs');
const { SAFETY } = require('./target.cjs');
const { row } = require('../src/app/term-text.mjs');

// An Opsyn command typed into the assistant's reply box ("/status", "#/help", "# /new") is not a
// question: the assistant hands the screen back and the command runs.
const COMMAND = /^#\s*$|^#?\s*\//;   // "#" (the panel), "/name", "#/name", "# /name"

// onCommand(line, held, chatting): run the line as typed ("#", "/name …"); held is the shell output
// the assistant was keeping back (the next prompt), to show after the command; chatting: it was typed
// in a chat, to go on afterwards. onChatEnd(held): a chat was left with Esc.
// 自动: the assistant acts, risky steps ask. 先出方案 (the kernel's plan mode): it only looks, with no
// tool that can change a server, and proposes a plan that runs once you accept it. Shift+Tab switches.
const MODE = () => ({ auto: t('自动'), plan: t('先出方案') });
const level = id => (SAFETY()[id] || SAFETY().standard).split(' · ')[0];   // the word alone: 标准 / 谨慎 / 严格
const tokens = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));

// status(hostId): { host, level } of a host; mcp(): MCP is served here; credentials(): the passwords
// typed for hosts in this run (cli/signin.cjs).
function createAssistant({ agent, events, shell, hostId, onCommand, onChatEnd = () => {}, status = () => ({}), mcp = () => false, credentials = () => ({}), motion = () => true }) {
  // The desktop renderer's api, answered by the kernel (same shapes as the IPC handlers in src/main.cjs).
  let swallowEnter = false;
  let cleaning = null;   // the conversation whose next resume is a clean-up
  let mode = 'auto';
  globalThis.__opsynApi = {
    agentState: async () => agent.state(),
    agentTask: async id => agent.task(id),
    agentStart: async input => ({ id: agent.start({ ...input, mode }).id }),
    // A clean-up (#/clean) goes through the kernel's own cleanup(), which marks the run as the
    // clean-up and settles a pending offer, rather than an ordinary follow-up.
    agentResume: async input => {
      if (cleaning === input.id) {
        cleaning = null;
        const offer = agent.task(input.id).cleanupOffer;
        return { id: agent.cleanup({ id: input.id, credentials: input.credentials, requestId: offer?.status === 'pending' ? offer.id : undefined }).id };
      }
      return { id: agent.resume({ ...input, mode }).id };
    },
    agentAnswer: async input => ({ id: agent.answer(input).id }),
    agentApprove: async input => ({ id: agent.approve(input).id }),
    agentChooseFormat: async input => ({ id: agent.chooseFormat(input).id }),
    // Accepting the plan ends 先出方案, so "继续" after an interruption goes on with the work.
    agentExecutePlan: async input => { const { id } = agent.executePlan(input); mode = 'auto'; return { id }; },
    agentFollowup: async input => agent.followup(input),
    agentPause: async id => { await agent.pause(id); return agent.state(); },
    // The desktop presses Enter for the user (the question is still on the shell line). Here the
    // user's own Enter is already on its way (opsyn hears of the line as Enter is pressed), so that
    // one is not sent again; the shell's newline arrives as the echo the assistant waits for.
    write: (_id, data) => {
      if (swallowEnter && data === '\r') { swallowEnter = false; return; }
      shell.write(data);
    },
  };

  const term = {
    write: data => process.stdout.write(data),
    get cols() { return process.stdout.columns || 80; },
    get rows() { return process.stdout.rows || 24; },
    focus() {},
  };
  const tab = { id: 'shell', hostId, term, ai: null, line: '', aiTask: null, status: 'ready' };
  const chatTab = { id: 'chat', hostId, hostIds: [], term, ai: null, line: '', aiTask: null, status: 'ready' };
  let chatting = false;   // a chat is open, also while a command typed in it has the screen
  let last = tab;         // where the latest conversation is (#/undo, #/clean, 状态)
  const front = () => (chatTab.ai ? chatTab : tab);
  // In a chat, the line above it: every host of the conversation and what is going on on it (states from
  // the assistant: busy, waiting, ok, failed). As many as fit, then how many more.
  const hostLine = (on, states, frame, width) => {
    const look = { busy: [motion() ? blend('hint', 'accent', 0.3 + 0.7 * Math.abs(Math.sin(frame / 5))) : codes.accent, '●'], waiting: [codes.warning, '●'], ok: [codes.success, '●'], failed: [codes.danger, '●'] };
    const parts = [['', '  ']];
    let room = Math.min(width, 100) - 10;
    for (const [i, id] of on.hostIds.entries()) {
      const name = status(id).host || id;
      room -= cells(name) + 4;
      if (room < 0 && i) { parts.push([codes.hint, '+' + (on.hostIds.length - i)]); break; }
      const state = states[id], [code, mark] = look[state] || [codes.hint, '○'];
      parts.push([code, mark + ' '], [state === 'busy' ? codes.accentStrong : state === 'waiting' ? codes.warning : codes.muted, name], ['', '  ']);
    }
    return parts;
  };
  // Conversations other than the one on the screen: how many work, how many wait for you.
  const others = on => {
    const rest = agent.state().tasks?.filter(task => !task.archived && task.id !== on.aiTask?.id && task.origin?.kind !== 'agent') || [];
    const running = rest.filter(task => task.status === 'running').length, waiting = rest.filter(task => ['awaiting_approval', 'awaiting_input', 'plan_ready'].includes(task.status)).length;
    return [running ? t('另有 {0} 个执行中', running) : '', waiting ? t('{0} 个等你处理', waiting) : ''].filter(Boolean).join(' · ');
  };
  // The line under the input: host · mode · safety level · tokens of this conversation
  // · MCP. Hosts are looked up (~/.ssh/config) at most twice a second: the spinner redraws far more often.
  let seen = { at: 0, id: '', now: {} };
  const statusLine = (on = front()) => {
    const ids = on.hostIds || [on.hostId], id = ids.join('\n');
    if (Date.now() - seen.at > 500 || seen.id !== id) {
      const each = ids.map(status);
      const name = on === chatTab ? '' : each[0]?.host || '';   // a chat shows its hosts in hostLine
      seen = { at: Date.now(), id, now: { host: name, others: on === chatTab ? others(on) : '', level: [...new Set(each.map(h => level(h.level)))].join(' / ') } };
    }
    const { now } = seen;
    let used = 0;
    try { const u = on.aiTask && agent.task(on.aiTask.id).usage; used = u ? (u.prompt || 0) + (u.completion || 0) : 0; } catch {}
    const rest = [now.level, used ? tokens(used) + ' tokens' : '', now.others, mcp() ? 'MCP' : '', t('Shift+Tab 切换模式')].filter(Boolean);
    return [[codes.hint, '  ' + (now.host ? now.host + ' · ' : '')], [mode === 'plan' ? codes.accent : codes.hint, MODE()[mode]], [codes.hint, ' · ' + rest.join(' · ')]];
  };
  const toggleMode = () => { mode = mode === 'plan' ? 'auto' : 'plan'; return mode; };
  const app = Object.assign(new EventEmitter(), {
    statusLine, hostLine, toggleMode, motion, sheen: sheenPaint,
    credentials: async () => credentials(),
    hostName: id => status(id).host || id,
    chatEnded: held => { chatting = false; onChatEnd(held); },
    // Where undo lives here (the desktop says "on the assistant page").
    texts: {
      written: t('  ⎿ 已写入，原文件已备份'),
      recovery: count => t('  可以用 #/undo 撤销本次的 {0} 项文件改动', count),
      chatFirst: t('说明要做的事，↵ 发送 · /hosts 主机 · Esc 返回助手'),
      chatNext: t('继续对话，↵ 发送 · /hosts 主机 · /new 新对话 · Esc 返回助手'),
      chatRunning: seconds => t('  {0}s · Esc 中断 · Ctrl+Z 放到后台', seconds),
      chatPlan: t('说明方案要改哪里，↵ 发送 · Esc 返回助手'),
      chatSkip: t('直接回复'),
    },
  });
  events.on('agent', message => app.emit('agent', message));
  events.on('agent-thinking', message => app.emit('agent-thinking', message));
  const ai = createTerminalAI({ app });

  return {
    get active() { return !!front().ai; },
    get mode() { return { id: mode, label: MODE()[mode] }; },
    toggleMode,
    get conversation() { return last.aiTask?.id || null; },
    get chatting() { return chatting ? { hostIds: chatTab.hostIds, id: chatTab.aiTask?.id || null } : null; },
    // hostId: the host this question is about (a different one than last time starts a new
    // conversation). remote: the line was typed into an ssh session, where opsyn held the Enter back;
    // the assistant's own Enter then goes through to the remote shell, as in the desktop app.
    ask(question, context, { hostId: target = hostId, remote = false } = {}) {
      if (target !== tab.hostId) { tab.hostId = target; tab.aiTask = null; }
      swallowEnter = !remote;
      last = tab;
      ai.begin(tab, question, { context });
    },
    hold: bytes => ai.hold(front(), bytes),
    // A conversation of 助手 on hostIds (id: one in the record, gone on with). held: shell output kept
    // back so far. clean: the message of a clean-up (as clean() below).
    chat({ hostIds, id = null, clean = '' }, held = []) {
      const same = chatting && clean === '' && id === (chatTab.aiTask?.id || null) && hostIds.join('\n') === chatTab.hostIds.join('\n');
      const going = chatting && id && id === chatTab.aiTask?.id;
      Object.assign(chatTab, { hostIds: [...hostIds], hostId: hostIds[0] || 'localhost', aiTask: id ? { id, at: Date.now() } : null });
      chatting = true;
      last = chatTab;
      if (clean) cleaning = id;
      const names = hostIds.map(hostId => status(hostId).host || hostId).join(t('、')), width = Math.max(40, Math.min(term.cols, 100));
      const intro = same ? '' : row(width, [codes.accentStrong, '  Opsyn'], [codes.hint, ' › ' + t('助手') + ' › '], [codes.strong, names || t('未选主机')]) + '\r\n\r\n';
      ai.chat(chatTab, { intro, held, seen: going ? chatTab.seen : null, send: clean });
    },
    endChat() { chatting = false; },
    // The hosts of a conversation not started yet can still be changed freely.
    setHosts(hostIds) { if (chatting && !chatTab.aiTask) chatTab.hostIds = [...hostIds]; },
    // What conversation id is doing now, for the list: { text, seconds, waited }
    // (waited: ms in this step).
    step(id) {
      let task;
      try { task = agent.task(id); } catch { return null; }
      const tool = task.events.findLast(e => e.type === 'tool' && e.status === 'running');
      const since = task.events.findLast(e => e.type === 'user')?.at || task.createdAt;
      const where = tool?.args?.hostId && task.hostIds.length > 1 ? (status(tool.args.hostId).host || tool.args.hostId) + ' · ' : '';
      return { text: tool ? where + (toolLabel(tool) || t('执行中')) : task.events.at(-1)?.streaming ? t('回答中') : t('思考中'), seconds: Math.max(0, Math.floor((Date.now() - new Date(since)) / 1000)) || 0, waited: Date.now() - new Date(tool?.at || task.events.at(-1)?.at || since) || 0 };
    },
    key(data) {
      for (const key of splitKeys(data)) {   // one key at a time, as xterm gives them
        const on = front(), session = on.ai;
        if (!session) return;
        // In a chat also while the assistant works: it goes on meanwhile.
        const working = session.chatting && session.taskId && session.phase === 'running' && session.ahead;
        const line = session.phase === 'input' && session.input?.key?.startsWith('reply:') ? session.input.text.trim() : working ? session.ahead.text.trim() : '';
        if ((key === '\r' || key === '\r\n') && COMMAND.test(line)) {
          const held = session.held;
          session.held = [];
          if (working) session.ahead = null; else session.input.text = '';
          if (session.chatting) on.seen = session.printed;
          session.close();
          onCommand(line, held, !!session.chatting);
          return;
        }
        ai.key(on, key);
      }
    },
    // /new: a new conversation, in the chat or for the next "#" question.
    reset() { (chatting ? chatTab : tab).aiTask = null; last = chatting ? chatTab : tab; },
    forget(id) { for (const each of [tab, chatTab]) if (each.aiTask?.id === id) each.aiTask = null; },   // deleted
    // 助手 › 在命令行里接着: the next "#" question (on hostId) continues conversation id.
    continue(id, onHost) { last = tab; tab.aiTask = { id, at: Date.now() }; tab.hostId = onHost; },
    // #/clean: the assistant cleans up what conversation id left on its hosts, shown in the shell
    // like a question (opsyn's command line already ended, so the assistant's own Enter goes through).
    clean(id, onHost, question, context) {
      tab.aiTask = { id, at: Date.now() };
      tab.hostId = onHost;
      last = tab;
      cleaning = id;
      swallowEnter = false;
      ai.begin(tab, question, { context });
    },
  };
}

module.exports = { createAssistant };
