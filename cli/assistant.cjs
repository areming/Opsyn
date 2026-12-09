// The assistant inside the shell. It is the desktop app's terminal assistant (src/app/terminal-ask.js:
// ● text, ● tool ⎿ result, ✻ 思考中… (Esc 中断), menus for risky steps, questions and plans), given
// the kernel directly instead of the desktop's main process. One conversation per opsyn session:
// follow-up "#" questions continue it until /new.
const { EventEmitter } = require('node:events');
const { createTerminalAI } = require('../src/app/terminal-ask.js');
const { splitKeys } = require('./prompt.cjs');
const { t } = require('./i18n.cjs');

// An Opsyn command typed into the assistant's reply box ("/status", "#/help", "# /new") is not a
// question: the assistant hands the screen back and the command runs.
const COMMAND = /^#\s*$|^#?\s*\//;   // "#" (the panel), "/name", "#/name", "# /name"

// onCommand(line, held): run the line as typed ("#", "/name …"); held is the shell output the
// assistant was keeping back (the next prompt), to show after the command.
function createAssistant({ agent, events, shell, hostId, onCommand }) {
  // The desktop renderer's api, answered by the kernel (same shapes as the IPC handlers in src/main.cjs).
  let swallowEnter = false;
  let cleaning = null;   // the conversation whose next resume is a clean-up
  globalThis.__opsynApi = {
    agentState: async () => agent.state(),
    agentTask: async id => agent.task(id),
    agentStart: async input => ({ id: agent.start(input).id }),
    // A clean-up (#/clean) goes through the kernel's own cleanup(), which marks the run as the
    // clean-up and settles a pending offer, rather than an ordinary follow-up.
    agentResume: async input => {
      if (cleaning === input.id) {
        cleaning = null;
        const offer = agent.task(input.id).cleanupOffer;
        return { id: agent.cleanup({ id: input.id, credentials: input.credentials, requestId: offer?.status === 'pending' ? offer.id : undefined }).id };
      }
      return { id: agent.resume(input).id };
    },
    agentAnswer: async input => ({ id: agent.answer(input).id }),
    agentApprove: async input => ({ id: agent.approve(input).id }),
    agentExecutePlan: async input => ({ id: agent.executePlan(input).id }),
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
    focus() {},
  };
  const tab = { id: 'shell', hostId, term, ai: null, line: '', aiTask: null, status: 'ready' };
  const app = Object.assign(new EventEmitter(), {
    credentials: async () => ({}),
    // Where undo lives here (the desktop says "on the assistant page").
    texts: {
      written: t('  ⎿ 已写入，原文件已备份'),
      recovery: count => t('  可以用 #/undo 撤销本次的 {0} 项文件改动', count),
    },
  });
  events.on('agent', message => app.emit('agent', message));
  events.on('agent-thinking', message => app.emit('agent-thinking', message));
  const ai = createTerminalAI({ app });

  return {
    get active() { return !!tab.ai; },
    get conversation() { return tab.aiTask?.id || null; },
    // hostId: the host this question is about (a different one than last time starts a new
    // conversation). remote: the line was typed into an ssh session, where opsyn held the Enter back;
    // the assistant's own Enter then goes through to the remote shell, as in the desktop app.
    ask(question, context, { hostId: target = hostId, remote = false } = {}) {
      if (target !== tab.hostId) { tab.hostId = target; tab.aiTask = null; }
      swallowEnter = !remote;
      ai.begin(tab, question, { context });
    },
    hold: bytes => ai.hold(tab, bytes),
    key(data) {
      for (const key of splitKeys(data)) {   // one key at a time, as xterm gives them
        const session = tab.ai;
        if (!session) return;
        const line = session.phase === 'input' && session.input?.key?.startsWith('reply:') ? session.input.text.trim() : '';
        if ((key === '\r' || key === '\r\n') && COMMAND.test(line)) {
          const held = session.held;
          session.held = [];
          session.input.text = '';
          session.close();
          onCommand(line, held);
          return;
        }
        ai.key(tab, key);
      }
    },
    reset() { tab.aiTask = null; },
    // 历史对话: the next "#" question (on hostId) continues conversation id.
    continue(id, onHost) { tab.aiTask = { id, at: Date.now() }; tab.hostId = onHost; },
    // #/clean: the assistant cleans up what conversation id left on its hosts, shown in the shell
    // like a question (opsyn's command line already ended, so the assistant's own Enter goes through).
    clean(id, onHost, question, context) {
      tab.aiTask = { id, at: Date.now() };
      tab.hostId = onHost;
      cleaning = id;
      swallowEnter = false;
      ai.begin(tab, question, { context });
    },
  };
}

module.exports = { createAssistant };
