// The assistant inside the command line. Type "# 问题" at the prompt and press Enter: the shell
// gets a comment (does nothing; the question stays in the scrollback) and the same assistant as
// the assistant page takes over this terminal until it is done — it looks around on its own
// connection, thinks, acts, and asks here when it needs a decision:
//   ● text   ● tool  ⎿ result        (committed lines, scroll like normal output)
//   ✻ 思考中… (12s · Esc 中断)         (live region: spinner, menus, the reply prompt)
// Risky operations stop at the same risk gate (↑↓ ↵ to allow or not), plans wait for "执行方案".
// While a session is open, shell output is held and keystrokes go to the session; Esc on the
// reply prompt hands the shell back. The conversation also shows on the assistant page.
import { tr } from './i18n.mjs';
import { api } from './ui.js';
import { cellWidth, row, hang, questionOnScreen, editLine, inputWindow, waitLabel, themePaint, tidy, LONG_WAIT } from './term-text.mjs';
import { createPanel, panelKey, panelRows, answersOf, answerText } from './ask-panel.mjs';

// ---- the shell line -------------------------------------------------------------------

// What the user has typed on the current shell line, as far as we can tell. null = unknown
// (history recall, completion, cursor movement): then the screen line decides (questionOf).
export function trackLine(tab, data) {
  if (data === '\r' || data === '\x03' || data === '\x15') { tab.line = ''; return; }
  if (data === '\x7f' || data === '\b') { if (tab.line !== null) tab.line = tab.line.slice(0, -1); return; }
  if (data.includes('\r')) { const rest = data.slice(data.lastIndexOf('\r') + 1); tab.line = /[\x00-\x1f]/.test(rest) ? null : rest; return; }
  if (/[\x00-\x1f\x7f]/.test(data)) { tab.line = null; return; }
  if (tab.line !== null) tab.line += data;
}

// "# 问题" on a shell prompt (not inside vim/less/top, which use the alternate screen). When the
// typed line could not be followed (cursor moved, Tab, history), the screen line decides.
export function questionOf(tab) {
  if (tab.term.buffer.active.type !== 'normal') return null;
  if (tab.line == null) return questionOnScreen(cursorLine(tab.term));
  const match = tab.line.match(/^\s*#(?!!)\s*(\S.+)$/);
  return match && match[1].trim().length >= 2 ? match[1].trim() : null;
}

// The logical line the cursor is on (rows joined where the terminal wrapped them).
function cursorLine(term) {
  const buffer = term.buffer.active;
  let y = buffer.baseY + buffer.cursorY;
  let text = buffer.getLine(y)?.translateToString(true) ?? '';
  while (y > 0 && buffer.getLine(y)?.isWrapped) text = (buffer.getLine(--y)?.translateToString(true) ?? '') + text;
  return text;
}

export function screenText(term, lines = 40) {
  const buffer = term.buffer.active;
  const end = buffer.baseY + buffer.cursorY;
  const out = [];
  for (let i = Math.max(0, end - lines); i <= end; i++) out.push(buffer.getLine(i)?.translateToString(true) ?? '');
  return out.join('\n').replace(/\s+$/, '');
}

// ---- drawing helpers --------------------------------------------------------------------

const sgr = (code, text) => `\x1b[${code}m${text}\x1b[0m`;
const dim = text => sgr('2', text);
const GUARD = /先用 inspect|先用 read_file|现场验证|不能标记完成|还有命令在运行|逐项报告|不在本任务范围|规划阶段不能/;
const SPIN = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'];
const HIDE_CURSOR = '\x1b[?25l', SHOW_CURSOR = '\x1b[?25h';

// Light Markdown for the model's prose: **bold**, `code`, headings, fenced code.
function prose(text) {
  let code = false;
  const out = [];
  for (const raw of String(text || '').replace(/\r/g, '').trim().split('\n')) {
    if (/^\s*```/.test(raw)) { code = !code; continue; }
    if (code) { out.push(sgr('36', raw)); continue; }
    out.push(raw
      .replace(/^#{1,6}\s+(.*)$/, (_m, t) => `\x1b[1m${t}\x1b[22m`)
      .replace(/\*\*(.+?)\*\*/g, (_m, t) => `\x1b[1m${t}\x1b[22m`)
      .replace(/`([^`\n]+)`/g, (_m, t) => `\x1b[36m${t}\x1b[39m`));
  }
  return out;
}
// "● first line" then the rest indented under it.
const bullet = (mark, lines) => lines.map((line, i) => (i ? '  ' : mark + ' ') + line).join('\r\n') + '\r\n';

const shorten = (text, n = 60) => { const line = String(text || '').trim().split('\n')[0]; return line.length > n ? line.slice(0, n - 1) + '…' : line; };
const basename = path => String(path || '').split('/').filter(Boolean).pop() || path;
export function toolLabel(event) {
  const a = event.args || {};
  switch (event.name) {
    case 'run': return a.purpose ? `${shorten(a.purpose, 60)}  ${shorten(a.command, 40)}` : tr('运行 {0}', shorten(a.command, 80));
    case 'inspect': return { overview: tr('检查系统概况'), docker: tr('查看 Docker 容器'), service: tr('检查服务 {0}', a.target || ''), process: tr('查找进程 {0}', a.target || '') }[a.topic] || tr('只读检查');
    case 'read_file': return tr('读取 {0}', a.path || '');
    case 'edit_file':
    case 'write_file': return tr('{0}{1}（可撤销）', a.purpose ? shorten(a.purpose, 60) + '  ' : tr('修改 '), a.path || '');
    case 'upload': return tr('上传附件');
    case 'wait': return tr('等待后台命令');
    case 'cancel': return tr('停止后台命令');
    case 'web': return a.query ? tr('搜索 {0}', shorten(a.query, 50)) : tr('读取网页 {0}', shorten(a.url, 50));
    default: return '';   // ask / plan / finish show as their own blocks
  }
}

// ---- sessions ---------------------------------------------------------------------------

// changed(tab): something new was drawn (a pinned card's strip follows it: glance()).
export function createTerminalAI({ app, changed }) {
  const sessions = new Map();   // taskId -> session

  app.on('agent', event => { const s = sessions.get(event.taskId); if (s) s.refresh(); });
  app.on('agent-thinking', event => { const s = sessions.get(event.taskId); if (s) s.preview = event.preview || ''; });

  function begin(tab, question, { context } = {}) {
    if (tab.ai) return;
    const s = new Session(tab, sessions, app, changed);
    tab.ai = s;
    s.open(question, context ?? screenText(tab.term));
  }

  // A conversation with no shell question to start from (the terminal edition's 助手): its own reply
  // box from the first message on. tab.hostIds: the hosts; tab.aiTask: the one to go on with.
  // intro: text shown above it; held: shell output already waiting, shown when the chat is over;
  // seen: ids of the events already on the screen (gone back to: only what came since is shown);
  // send: a message sent at once. It can be left while the assistant works (Ctrl+Z): the work goes on.
  function chat(tab, options = {}) {
    if (tab.ai) return;
    const s = new Session(tab, sessions, app, changed);
    s.chatting = true;
    tab.ai = s;
    s.openChat(options);
  }

  // "问 AI" from the menu or the tab bar: put "# " on an empty shell line, or ask straight away
  // about a selection (typed into the shell as a comment, so it is in the scrollback too).
  function prompt(tab, { question, context } = {}) {
    if (tab.ai || tab.status !== 'ready') return;
    tab.term.focus();
    if (!question) {
      if (tab.line === '') { api.write(tab.id, '# '); tab.line = '# '; }
      return;
    }
    const clear = tab.line === '' ? '' : '\x05\x15';   // end of line, kill it (Ctrl+Y brings it back)
    api.write(tab.id, clear + '# ' + question);
    tab.line = '';
    setTimeout(() => { if (!tab.ai && tab.status === 'ready') begin(tab, question, { context }); }, 250);   // let the echo land first
  }

  return {
    begin, chat, prompt,
    key: (tab, data) => tab.ai?.key(data),
    hold: (tab, bytes) => tab.ai ? (tab.ai.hold(bytes), true) : false,
    detach: tab => tab.ai?.detach(),
  };
}

class Session {
  constructor(tab, registry, app, changed) {
    Object.assign(this, {
      tab, registry, app, changed, busy: false, epoch: 0, term: tab.term, held: [], heldBytes: 0, live: 0, phase: 'starting', menu: null, input: null, panel: null,
      printed: new Set(), done: new Set(), preview: '', frame: 0, since: Date.now(), task: null, taskId: null, credentials: null,
      timer: null, fetching: false, again: false, label: '',
      echoing: true,   // shell output passes through until the newline after the comment
    });
    this.echoed = new Promise(resolve => { this.onEcho = resolve; });
  }

  // ---- lifecycle ----
  async open(question, context) {
    api.write(this.tab.id, '\r');   // the shell runs the comment; the rest of its echo and the newline pass, the next prompt is held
    const echoed = await Promise.race([this.echoed.then(() => true), new Promise(resolve => setTimeout(resolve, 1500, false))]);
    if (this.phase === 'ended') return;
    if (!echoed) { this.echoing = false; this.write('\r\n'); }   // a silent shell: move on ourselves
    this.tab.highlights?.quiet(true);   // what follows has colors of its own (desktop only)
    this.write(HIDE_CURSOR);
    this.spin(tr('准备中'));
    try {
      const { settings } = await api.agentState();
      if (!settings?.baseUrl || !settings?.model || settings?.keyBroken) {   // same as the assistant page: a local model may need no key
        return this.close(sgr('33', tr('! 还没有配置模型。')) + dim(tr('在 设置 › 模型 里填好地址、模型和密钥后再试。')) + '\r\n');
      }
      this.credentials = await this.app.credentials(this.tab.hostId);
      if (!this.credentials) return this.close(dim(tr('已取消')) + '\r\n');
      // Follow-up questions in the same tab continue the same conversation for a while.
      const previous = this.tab.aiTask && Date.now() - this.tab.aiTask.at < 30 * 60000 ? this.tab.aiTask.id : null;
      let id;
      if (previous) {
        try {
          const old = await api.agentTask(previous);
          for (const e of old.events) this.printed.add(e.id);
          ({ id } = await api.agentResume({ id: previous, message: question, credentials: this.credentials, context }));
        } catch { id = null; }
      }
      if (!id) ({ id } = await api.agentStart({ prompt: question, hostIds: [this.tab.hostId], credentials: this.credentials, context, origin: 'terminal' }));
      this.taskId = id;
      this.tab.aiTask = { id, at: Date.now() };
      this.registry.set(id, this);
      this.phase = 'running';
      this.refresh();
    } catch (error) {
      this.close(sgr('31', '✕ ' + (error?.message || String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')) + '\r\n');
    }
  }

  async openChat({ intro = '', held = [], seen = null, send = '' }) {
    this.echoing = false;   // the shell has nothing of ours to echo
    this.held = [...held];
    this.write(intro);
    this.credentials = await this.app.credentials(this.tab.hostId);
    const id = this.tab.aiTask?.id;
    let task = null;
    try { task = id && tidy(await api.agentTask(id)); } catch { /* deleted meanwhile */ }
    if (!task) { this.tab.aiTask = null; return this.askFirst(); }
    // Continued: your last message and the last thing said are shown again, the rest is in the record.
    if (seen) this.printed = new Set(seen);
    else {
      const mine = send ? -1 : task.events.findLastIndex(e => e.type === 'user');
      const last = send ? -1 : task.events.findLastIndex((e, i) => i > mine && ['assistant', 'result', 'proposal', 'approval-request'].includes(e.type) && !e.superseded);
      task.events.forEach((e, i) => { if (i !== last && !e.streaming && e.status !== 'running') this.printed.add(e.id); });
      if (mine >= 0) this.write(hang(dim('› ' + task.events[mine].content), this.term.cols) + '\r\n\r\n');
      if (mine >= 0) this.since = Date.parse(task.events[mine].at) || Date.now();   // still working: for how long
    }
    this.task = task;
    this.taskId = id;
    this.registry.set(id, this);
    if (send) return this.send(send);
    this.phase = 'running';
    this.refresh();
  }

  // The first message of a chat starts the conversation.
  askFirst() {
    this.reply('reply:first', this.app.texts.chatFirst, text => {
      this.clearLive();
      this.write(hang(sgr('36;1', '› ') + text, this.term.cols) + '\r\n\r\n');
      this.phase = 'running'; this.since = Date.now(); this.spin(tr('思考中'));
      this.act(api.agentStart({ prompt: text, hostIds: this.tab.hostIds, credentials: this.credentials, origin: 'terminal' }).then(({ id }) => {
        this.taskId = id;
        this.tab.aiTask = { id, at: Date.now() };
        this.registry.set(id, this);
      }));
    });
  }

  // Esc, or a plan put off: back to the shell; in a chat, to its reply box, and from there out of it
  // (app.chatEnded gets the shell output still waiting).
  leave() {
    if (!this.chatting) return this.close();
    if (this.phase === 'input' && this.input?.key.startsWith('reply:')) {
      return this.endChat();
    }
    this.clearLive();
    this.stopSpin();
    this.askReply(this.task);
  }

  endChat() {
    const held = this.held;
    this.held = [];
    this.close();
    this.app.chatEnded(held);
  }

  // Hand the shell back: drop the live region, show the held prompt.
  close(lastWords = '') {
    this.stopSpin();
    this.clearLive();
    this.write(lastWords + SHOW_CURSOR);
    this.phase = 'ended';
    if (this.taskId) this.registry.delete(this.taskId);
    this.tab.ai = null;
    this.tab.line = '';
    this.flush();   // our last words before the held shell output
    this.tab.highlights?.quiet(false);
    let first = !this.sawNewline;
    for (const chunk of this.held) {
      let bytes = chunk;
      if (first && bytes.length) {   // a late newline from the shell: we are already on a fresh line
        if (bytes[0] === 13 && bytes[1] === 10) bytes = bytes.subarray(2); else if (bytes[0] === 10) bytes = bytes.subarray(1);
        first = false;
      }
      this.term.write(bytes);
    }
    this.held = [];
    this.term.focus();
  }

  // The tab closed or the connection dropped: stop drawing; the conversation goes on in the assistant.
  detach() {
    this.stopSpin();
    if (this.live) this.clearLive();
    this.write(SHOW_CURSOR);
    this.flush();   // the terminal may be disposed right after this
    this.tab.highlights?.quiet(false);
    this.phase = 'ended';
    if (this.taskId) this.registry.delete(this.taskId);
    this.tab.ai = null;
    this.held = [];
  }

  hold(bytes) {
    if (this.echoing) {
      this.flush();
      const newline = bytes.indexOf(10);
      if (newline < 0) { this.term.write(bytes); return; }
      this.term.write(bytes.subarray(0, newline + 1));
      this.echoing = false;
      this.sawNewline = true;
      this.onEcho();
      bytes = bytes.subarray(newline + 1);
      if (!bytes.length) return;
    }
    this.held.push(bytes);
    this.heldBytes += bytes.length;
    while (this.heldBytes > 1 << 20 && this.held.length > 1) this.heldBytes -= this.held.shift().length;
  }

  // Everything drawn in one turn of the event loop goes to xterm as a single write. xterm parses
  // the first write after a keystroke synchronously and the rest on a later timer, so "erase the
  // live region" and "draw it again" as two writes showed an empty frame on every Backspace.
  write(text) {
    if (!text) return;
    if (this.pending == null) { this.pending = ''; queueMicrotask(() => this.flush()); }
    this.pending += text;
  }
  flush() { const text = this.pending; this.pending = null; if (text) { this.term.write(text); this.changed?.(this.tab); } }

  // One line of where it is, for a pinned card's strip: the step it is on (and the last words of what
  // it is writing), what it waits for you to allow or answer, or how it ended.
  glance() {
    const t = this.task, status = t?.status;
    const lastLine = text => String(text || '').split('\n').map(l => l.trim()).filter(Boolean).pop() || '';
    if (this.phase === 'running' || this.phase === 'starting') {
      return { state: 'running', label: tr('执行中'), busy: true, activity: [this.label || tr('思考中'), lastLine(this.preview)].filter(Boolean).join(' · ') };
    }
    if (this.phase === 'menu') return { state: 'connecting', label: this.menu?.ask?.label || tr('等你选择'), attention: true, activity: this.menu?.ask?.text || '' };
    if (this.phase === 'questions') return { state: 'connecting', label: tr('等你回答'), attention: true, activity: this.panel?.questions?.[0]?.question || '' };
    let said = '';
    for (const e of [...(t?.events || [])].reverse()) {
      said = e.type === 'result' ? e.report?.headline : e.type === 'assistant' && !e.superseded ? e.content : e.type === 'notice' ? e.content : '';
      if (said) break;
    }
    if (status === 'completed') return { state: 'success', label: tr('已完成'), activity: lastLine(said) };
    if (status === 'failed') return { state: 'failed', label: tr('失败'), activity: lastLine(said) };
    if (!t) return { state: 'connected', label: tr('等你输入'), activity: '' };
    return { state: 'connecting', label: tr('等你回复'), attention: ['awaiting_reply', 'needs_input', 'awaiting_input'].includes(status), activity: lastLine(said) };
  }

  // ---- live region ----
  clearLive() {
    if (!this.live) return;
    this.write('\r' + (this.live > 1 ? `\x1b[${this.live - 1}A` : '') + '\x1b[J');
    this.live = 0;
  }
  // Committed text goes above the live region and stays.
  commit(text) {
    this.clearLive();
    this.write(hang(text, this.term.cols));
    this.draw();
  }
  draw() {
    if (this.phase === 'ended') return;
    const width = Math.max(20, this.term.cols);
    const rows = [];
    if (this.phase === 'running' || this.phase === 'starting') {
      rows.push(this.workingRow(width));
      if (this.preview && !this.label.startsWith(tr('运行'))) rows.push(row(width, ['2', '  ⎿ ' + this.preview]));
      const status = this.statusRows(width);
      // Typed while it works: Enter sends it as an instruction that applies at once (like 补充 in the assistant page).
      if (this.ahead?.text) {
        rows.push(row(width, ['2', tr('  ↵ 作为补充要求发送 · Ctrl+C 清空 · Esc 中断')]));
        const { shown, back } = inputWindow(this.ahead.text, this.ahead.cursor, width - 4);
        rows.push(sgr('36;1', '› ') + shown);
        this.writeInput(rows, back, status);
        return;
      }
      rows.push(...status);
    } else if (this.phase === 'menu') {
      const { options, index } = this.menu;
      options.forEach((option, i) => rows.push(i === index
        ? row(width, ['36;1', `❯ ${i + 1}. ${option.label}`], ['2', option.hint ? '  ' + option.hint : ''])
        : row(width, ['', `  ${i + 1}. ${option.label}`], ['2', option.hint ? '  ' + option.hint : ''])));
      rows.push(row(width, ['2', tr('  ↑↓ 选择 · ↵ 确认 · Esc {0}', this.menu.escLabel || tr('取消'))]));
      if (this.chatting) rows.push(...this.statusRows(width));
    } else if (this.phase === 'questions') {
      const status = this.chatting ? this.statusRows(width) : [];
      const { rows: lines, back } = panelRows(this.panel, { width, height: Math.max(6, this.term.rows - 1 - status.length), escLabel: this.chatting ? this.app.texts.chatSkip : tr('回到命令行') });
      if (back !== null) return this.writeInput(lines, back, status);
      rows.push(...lines, ...status);
    } else if (this.phase === 'input') {
      rows.push(row(width, ['2', this.input.hint]));
      const { shown, back } = inputWindow(this.input.text, this.input.cursor, width - 4);
      rows.push(sgr('36;1', '› ') + shown);
      this.writeInput(rows, back, this.statusRows(width));
      return;
    }
    this.write(HIDE_CURSOR + rows.join('\r\n'));
    this.live = rows.length;
  }
  // What it is doing now. A step that takes long is lit (waitLabel); the wait starts over with each step.
  workingRow(width) {
    const label = this.label || tr('思考中'), step = label + '\n' + (this.task?.events?.length || 0);
    if (step !== this.step) { this.step = step; this.stepSince = Date.now(); }
    const seconds = Math.floor((Date.now() - this.since) / 1000), motion = this.motion();
    return row(width, ['36', (motion ? SPIN[this.frame % SPIN.length] : '✻') + ' '],
      ...waitLabel(label, Date.now() - this.stepSince, this.app.sheen || themePaint(this.term.options?.theme), motion),
      ['2', this.chatting && this.taskId ? this.app.texts.chatRunning(seconds) : tr('  {0}s · Esc 中断', seconds)]);
  }
  motion() { return this.app.motion ? this.app.motion() : !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches; }
  // Every other tick turns the star and draws the whole live region; between them only the lit row is
  // drawn over in place, so the light moves smoothly without erasing anything (not while a line is
  // being typed: the cursor is in it).
  tick() {
    this.ticks = (this.ticks || 0) + 1;
    if (this.ticks % 2 === 0) { this.frame++; return this.redraw(); }
    if (this.phase !== 'running' || !this.live || this.ahead?.text || !this.motion() || Date.now() - this.stepSince < LONG_WAIT) return;
    const up = this.live - 1;
    this.write('\r' + (up ? `\x1b[${up}A` : '') + this.workingRow(Math.max(20, this.term.cols)) + '\x1b[K' + (up ? `\x1b[${up}B` : ''));
  }

  // The terminal edition's status line (app.statusLine: host, mode, safety level, tokens); the desktop
  // has its own status bar under the terminal.
  // In a chat the hosts are a line of their own above it (app.hostLine), with what is going on on each:
  // busy, waiting for you, or how its last step since your message went.
  statusRows(width) {
    const lines = [this.chatting && this.app.hostLine?.(this.tab, this.hostStates(), this.frame, width), this.app.statusLine?.(this.tab)];
    return lines.filter(parts => parts?.length).map(parts => row(width, ...parts));
  }
  hostStates() {
    const states = {}, events = this.task?.events || [];
    for (const e of events.slice(events.findLastIndex(x => x.type === 'user') + 1)) {
      const hostId = e.type === 'tool' && e.args?.hostId;
      if (!hostId || e.result?.notExecuted || states[hostId] === 'busy') continue;
      states[hostId] = e.status === 'running' ? (this.phase === 'running' ? 'busy' : '') : e.result?.error || ['failed', 'interrupted', 'timeout'].includes(e.status) ? 'failed' : 'ok';
    }
    const asked = this.task?.interaction;
    if (asked?.status === 'pending' && asked.hostId && this.phase !== 'running') states[asked.hostId] = 'waiting';
    return states;
  }
  // rows ending with the input line, and the status lines under it. The terminal cursor ends where the
  // next character goes: the status line is written first, then the input line above it. clearLive
  // starts with \r and erases downwards, so it takes the status line with it.
  writeInput(rows, back, status) {
    const input = rows.at(-1), above = rows.slice(0, -1).map(line => line + '\r\n').join('');
    this.write(SHOW_CURSOR + above + (status.length ? status.map(line => '\r\n' + line).join('') + `\r\x1b[${status.length}A` : '') + input + (back ? `\x1b[${back}D` : ''));
    this.live = rows.length;
  }
  redraw() { if (this.phase !== 'ended') { this.clearLive(); this.draw(); } }

  spin(label) {
    this.phase = this.phase === 'starting' ? 'starting' : 'running';
    this.label = label || '';
    if (!this.timer) this.timer = setInterval(() => this.tick(), 55);
    this.redraw();
  }
  stopSpin() { clearInterval(this.timer); this.timer = null; }

  // ---- task updates ----
  async refresh() {
    if (!this.taskId || this.phase === 'ended' || this.busy) return;   // act() refreshes when the action is done
    if (this.fetching) { this.again = true; return; }
    this.fetching = true;
    const epoch = this.epoch;
    try {
      const [found, state] = await Promise.all([api.agentTask(this.taskId), api.agentState()]);
      const task = tidy(found);
      if (this.phase !== 'ended' && !this.busy && epoch === this.epoch) this.sync(task, state.runningIds?.includes(this.taskId));
      else this.again = true;
    } catch { /* the next event retries */ }
    this.fetching = false;
    if (this.again) { this.again = false; this.refresh(); }
  }

  sync(task, running) {
    this.task = task;
    let out = '';
    for (const event of task.events) {
      if (this.printed.has(event.id)) continue;
      const text = this.render(event, task);
      if (text === null) continue;   // not final yet
      this.printed.add(event.id);
      out += text;
    }
    if (out) { this.clearLive(); this.write(hang(out, this.term.cols)); }
    if (running) {
      const tool = [...task.events].reverse().find(e => e.type === 'tool' && e.status === 'running');
      const streaming = task.events.at(-1)?.streaming;
      if (this.phase !== 'running') { this.phase = 'running'; }
      this.label = tool ? (toolLabel(tool) && this.at(tool.args?.hostId) + toolLabel(tool)) || tr('执行中') : streaming ? tr('回答中') : tr('思考中');
      if (!this.timer) this.spin(this.label); else this.redraw();
      return;
    }
    this.stopSpin();
    this.preview = '';
    const pending = task.interaction?.status === 'pending' ? task.interaction : null;
    if (pending?.kind === 'approval') return this.approvalMenu(pending);
    if (pending?.questions) return this.questionFlow(pending);
    if (task.status === 'plan_ready' && task.proposal && !task.proposal.questions?.length) return this.planMenu(task.proposal);
    if (task.formatOffer?.status === 'pending' && ['paused', 'failed'].includes(task.status)) return this.formatMenu(task.formatOffer);
    this.askReply(task);
  }

  // "web1 · " before what is done on a host, when the conversation has several (the terminal edition).
  at(hostId) { return hostId && (this.task?.hostIds?.length || 0) > 1 && this.app.hostName ? this.app.hostName(hostId) + ' · ' : ''; }

  // Committed text for one event; '' to skip it, null if it is not final yet.
  render(event, task) {
    switch (event.type) {
      case 'assistant':
        if (event.superseded) return '';   // an answer to a question the user has since added to is not shown (as in the assistant page)
        if (event.streaming) return null;
        return event.content.trim() ? bullet(sgr('37;1', '●'), prose(event.content)) + '\r\n' : '';
      case 'tool': {
        if (event.status === 'running') return null;
        const label = toolLabel(event);
        if (!label || event.result?.notExecuted) return '';
        const failed = ['failed', 'interrupted', 'timeout'].includes(event.status) || event.result?.error;
        if (event.status === 'failed' && GUARD.test(event.result?.error || '')) return '';   // refused before running; the next step shows
        const head = sgr(failed ? '31' : '32', '●') + ' ' + sgr('36', this.at(event.args?.hostId)) + sgr('1', label) + '\r\n';
        return head + this.toolSummary(event, failed);
      }
      case 'approval-request': {
        const r = event.request;
        return sgr('33', tr('⚠  需要确认：') + this.at(r.hostId) + (r.purpose ? `${r.purpose}（${r.reason}）` : r.reason)) + '\r\n' + (r.command ? sgr('36', '  $ ' + r.command.replace(/\n/g, '\r\n    ')) : sgr('36', tr('  写入 ') + r.path)) + '\r\n'
          + (r.scripts || []).map(s => dim(tr('  脚本 ') + s.path) + '\r\n' + (s.problem ? sgr('33', '    ' + s.problem) + '\r\n' : s.content.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').split('\n').slice(0, 40).map(line => '    ' + line + '\r\n').join('') + (s.content.split('\n').length > 40 ? dim(tr('    …（共 {0} 行）', s.content.split('\n').length)) + '\r\n' : ''))).join('')
          + (r.changes ? r.changes.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').split('\n').map(line => (line.startsWith('- ') ? sgr('31', '    ' + line) : line.startsWith('+ ') ? sgr('32', '    ' + line) : dim('    ' + line)) + '\r\n').join('') : '');
      }
      case 'question': {   // the questions themselves are in the panel; a disagreement is said first, with what was seen
        const c = event.request?.concern;
        return c ? sgr('33', tr('! 不同意见：') + c.about) + '\r\n' + dim('  ' + c.evidence.replace(/\r?\n/g, '\r\n  ')) + '\r\n' + tr('  建议：') + c.suggestion + '\r\n\r\n' : '';
      }
      case 'proposal': {
        const p = event.proposal;
        const lines = [sgr('1', tr('◆ 方案：') + p.title), dim('  ' + p.summary)];
        p.steps.forEach((step, i) => lines.push(`  ${i + 1}. ${step}`));
        if (p.checks?.length) lines.push(dim(tr('  验收：') + p.checks.join('；')));
        if (p.risks?.length) lines.push(sgr('33', tr('  风险：') + p.risks.join('；')));
        return lines.join('\r\n') + '\r\n';
      }
      case 'result': {
        const r = event.report || {};
        const ok = r.outcome === 'completed';
        return sgr(ok ? '32' : '33', (ok ? '✔ ' : '! ') + (r.headline || event.content)) + '\r\n\r\n';
      }
      case 'verify': {   // the independent check: its verdict, and what it found (P49 R3)
        if (event.status === 'running') return null;
        const mark = { passed: sgr('32', '✔'), failed: sgr('31', '✘') }[event.status] || sgr('33', '?');
        const said = { passed: tr('独立核验：通过'), failed: tr('独立核验：没有通过'), unclear: tr('独立核验：无法判断') }[event.status] || tr('独立核验');
        return mark + ' ' + sgr('1', said) + dim(tr('（查看 {0} 次）', (event.steps || []).length)) + '\r\n'
          + (event.findings || []).map((f, i) => (i ? '     ' : dim('  ⎿  ')) + f).join('\r\n') + ((event.findings || []).length ? '\r\n' : '');
      }
      case 'progress': {   // the assistant's progress list, as Claude Code shows its task list (P49)
        const items = event.items || [];
        const line = (item, i) => (i ? '     ' : dim('  ⎿  '))
          + (item.status === 'done' ? sgr('32', '☒ ') + sgr('2;9', item.step)
            : item.status === 'dropped' ? dim('☒ ') + sgr('2;9', item.step) + (item.reason ? dim('  ' + item.reason) : '')
            : item.status === 'doing' ? sgr('1', '☐ ' + item.step)
            : '☐ ' + item.step);
        return sgr('37;1', '●') + ' ' + sgr('1', tr('更新进度')) + '\r\n' + items.map(line).join('\r\n') + '\r\n';
      }
      case 'notice':
        return sgr('33', '! ') + dim(event.content) + '\r\n';
      case 'recovery':   // the terminal edition says how to undo (app.texts); the desktop shows it on the assistant page
        return this.app.texts?.recovery ? dim(this.app.texts.recovery(event.count || task?.recovery?.count || 0)) + '\r\n' : '';
      default:
        return '';   // user / answer / approval: shown by the prompts here
    }
  }

  toolSummary(event, failed) {
    const r = event.result || {};
    const width = Math.max(20, this.term.cols);
    const ran = (event.name === 'run' || event.name === 'wait') && !r.error && r.exitCode !== undefined;   // ran and exited non-zero: its output says why
    if (failed && !ran) return row(width, ['2', '  ⎿ '], ['31', r.error || r.warning || { interrupted: tr('已中断，结果未知'), timeout: tr('超时，结果未知') }[event.status] || tr('失败')]) + '\r\n';
    if (event.name === 'run' || event.name === 'wait') {
      const lines = String(r.output || '').replace(/\r/g, '').split('\n').filter(l => l.trim());
      const shown = lines.slice(0, 3).map((l, i) => row(width, ['2', (i ? '    ' : '  ⎿ ') + l]));
      if (lines.length > 3) shown.push(row(width, ['2', tr('    … 另 {0} 行', lines.length - 3)]));
      if (!lines.length) shown.push(row(width, ['2', '  ⎿ ' + (r.exitCode ? tr('退出码 {0}', r.exitCode) : tr('完成，无输出'))]));
      else if (r.exitCode) shown.push(row(width, ['33', tr('    退出码 {0}', r.exitCode)]));
      return shown.join('\r\n') + '\r\n';
    }
    if (event.name === 'write_file' || event.name === 'edit_file') return row(width, ['2', this.app.texts?.written || tr('  ⎿ 已写入，可在助手页撤销')]) + '\r\n';
    return '';
  }

  // ---- prompts ----
  // ask: what the menu waits for, for the strip ({ label, text }).
  showMenu(key, options, { escLabel, onEsc, ask } = {}) {
    if (this.menu?.key === key && this.phase === 'menu') return;
    if (this.done.has(key)) return;
    this.stopSpin();
    this.menu = { key, options, index: 0, escLabel, onEsc, ask };
    this.phase = 'menu';
    this.redraw();
  }

  pick(option) {
    const key = this.menu.key;
    this.done.add(key);
    this.clearLive();
    this.write(dim('  → ' + option.label) + '\r\n\r\n');
    this.menu = null;
    this.phase = 'running';
    this.since = Date.now();
    this.spin(tr('思考中'));
    const result = option.run();
    if (result?.then) this.act(this.undone(key, result));
  }

  // A user action (allow, answer, reply, pause): until it has reached the main process, a fetched
  // task may still show the old prompt.
  act(promise) {
    this.busy = true;
    Promise.resolve(promise).then(() => { this.busy = false; this.epoch++; this.refresh(); }, error => { this.busy = false; this.fail(error); });
  }

  fail(error) {
    this.stopSpin();
    this.clearLive();
    this.write(hang(sgr('31', '✕ ' + String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')), this.term.cols) + '\r\n');
    if (!this.taskId) { if (this.chatting) return this.askFirst(); return this.close(); }
    this.phase = 'starting';
    this.refresh();
  }

  approvalMenu(request) {
    const answer = allow => () => api.agentApprove({ id: this.taskId, requestId: request.id, allow, credentials: this.credentials });
    this.showMenu('approval:' + request.id, [
      { label: tr('允许执行'), hint: tr('只放行这一次'), run: answer(true) },
      { label: tr('不执行'), hint: tr('助手会换别的办法或说明情况'), run: answer(false) },
    ], { escLabel: tr('不执行'), onEsc: 1, ask: { label: tr('等你确认'), text: request.purpose || request.command || request.path || '' } });
  }

  // The model's address does not offer its format; its OpenAI-compatible one works (the notice says so).
  formatMenu(offer) {
    const choose = accept => () => api.agentChooseFormat({ id: this.taskId, requestId: offer.id, accept, credentials: this.credentials });
    this.showMenu('format:' + offer.id, [
      { label: tr('改用兼容地址继续'), hint: tr('模型通道的地址改为 {0}', offer.to), run: choose(true) },
      { label: tr('先停在这里'), hint: tr('地址不变'), run: choose(false) },
    ], { escLabel: tr('先停在这里'), onEsc: 1, ask: { label: tr('改用 OpenAI 兼容地址？'), text: offer.to } });
  }

  planMenu(proposal) {
    this.showMenu('plan:' + proposal.revision, [
      { label: tr('执行方案'), run: () => api.agentExecutePlan({ id: this.taskId, revision: proposal.revision, credentials: this.credentials }) },
      { label: tr('修改方案…'), hint: tr('说说要改哪里'), run: () => this.askReply(this.task, this.chatting ? this.app.texts.chatPlan : tr('说说方案要改哪里，↵ 发送 · Esc 回到命令行')) },
      { label: tr('先不做'), run: () => this.leave() },
    ], { escLabel: tr('先不做'), onEsc: 2, ask: { label: tr('方案待确认'), text: proposal.title || '' } });
  }

  // ask(): all questions in one panel (ask-panel.mjs), sent together. What was already answered is
  // kept while the panel is away (a message arriving, the conversation being redrawn).
  questionFlow(request) {
    const key = 'question:' + request.id;
    if (this.done.has(key) || (this.phase === 'questions' && this.panel?.key === key)) return;
    this.stopSpin();
    if (this.panel?.key !== key) this.panel = Object.assign(createPanel(request.questions), { key, requestId: request.id });
    this.menu = this.input = null;
    this.phase = 'questions';
    this.redraw();
  }
  questionKey(data) {
    const panel = this.panel, result = panelKey(panel, data);
    if (!result) return this.redraw();
    this.clearLive();
    const asked = panel.questions.map((q, i) => sgr('36', '? ') + sgr('1', q.question) + '\r\n' + (result === 'submit' ? dim('  → ' + answerText(q, panel.items[i].answer)) + '\r\n' : '')).join('');
    this.write(hang(asked + '\r\n', this.term.cols));
    if (result === 'leave') {
      if (!this.chatting) this.write(dim(tr('  还没有回答，可以在助手页继续')) + '\r\n\r\n');
      return this.leave();
    }
    this.done.add(panel.key);
    this.phase = 'running'; this.since = Date.now(); this.spin(tr('思考中'));
    this.act(this.undone(panel.key, api.agentAnswer({ id: this.taskId, requestId: panel.requestId, answers: answersOf(panel), credentials: this.credentials })));
  }
  // An action that did not go through: its prompt may be shown again.
  undone(key, promise) { return promise.catch(error => { this.done.delete(key); throw error; }); }

  askReply(task, hint) {
    const status = task?.status;
    const ended = status === 'completed' || status === 'failed';
    this.reply('reply:' + (task?.events.at(-1)?.id || ''), hint || (this.chatting ? this.app.texts.chatNext : ended ? tr('↵ 接着问 · Esc 回到命令行') : tr('回复助手，↵ 发送 · Esc 回到命令行')), text => this.send(text));
  }

  send(text) {
    this.clearLive();
    this.write(hang(sgr('36;1', '› ') + text, this.term.cols) + '\r\n\r\n');
    this.phase = 'running'; this.since = Date.now(); this.spin(tr('思考中'));
    this.act(api.agentResume({ id: this.taskId, message: text, credentials: this.credentials }));
  }

  reply(key, hint, onSubmit) {
    if (this.input?.key === key && this.phase === 'input') return;
    this.stopSpin();
    this.input = { key, text: this.ahead?.text || '', cursor: this.ahead?.cursor || 0, hint: '  ' + hint, onSubmit };
    this.ahead = null;
    this.menu = null;
    this.phase = 'input';
    this.redraw();
  }

  // ---- keys ----
  key(data) {
    if (this.phase === 'running' || this.phase === 'starting') {
      const ahead = (this.ahead ||= { text: '', cursor: 0 });
      if (data === '\x03' && ahead.text) { this.ahead = { text: '', cursor: 0 }; this.redraw(); return; }
      if (data === '\x1a' && this.chatting && this.taskId) return this.endChat();   // Ctrl+Z: it goes on in the background
      if ((data === '\x1b' || data === '\x03') && this.taskId && this.phase === 'running') {
        this.label = tr('正在中断');
        this.redraw();
        this.act(api.agentPause(this.taskId));
        return;
      }
      if (data === '\r') {
        const text = ahead.text.trim();
        if (!text || !this.taskId || this.phase !== 'running') return;   // kept: it is offered again when the answer ends
        this.ahead = { text: '', cursor: 0 };
        this.clearLive();
        this.write(dim(tr('  ↳ 补充：') + text) + '\r\n');
        this.draw();
        api.agentFollowup({ id: this.taskId, message: text }).catch(() => {
          // The run ended meanwhile: the text comes back for the next prompt instead of being lost.
          this.ahead = { text, cursor: [...text].length };
          if (this.phase === 'input' && !this.input.text) { Object.assign(this.input, this.ahead); this.ahead = null; }
          this.redraw();
        });
        return;
      }
      const next = editLine(ahead, data);
      if (next.text !== ahead.text || next.cursor !== ahead.cursor) { this.ahead = next; this.redraw(); }
      return;
    }
    if (this.phase === 'questions') return this.questionKey(data);
    if (this.phase === 'menu') {
      const menu = this.menu, count = menu.options.length;
      if (data === '\x1b[A' || data === '\x1bOA' || data === 'k') { menu.index = (menu.index + count - 1) % count; this.redraw(); }
      else if (data === '\x1b[B' || data === '\x1bOB' || data === 'j') { menu.index = (menu.index + 1) % count; this.redraw(); }
      else if (/^[1-9]$/.test(data) && Number(data) <= count) { menu.index = Number(data) - 1; this.choose(); }
      else if (data === '\r') this.choose();
      else if (data === '\x1b' || data === '\x03') {
        if (menu.onEsc !== undefined) { menu.index = menu.onEsc; this.choose(); } else this.leave();
      }
      return;
    }
    if (this.phase === 'input') {
      const input = this.input;
      if (data === '\x1b[Z' && this.app.toggleMode) { this.app.toggleMode(); this.redraw(); return; }   // Shift+Tab: the terminal edition's mode
      if (data === '\r') {
        const text = input.text.trim();
        if (!text) { if (input.key.startsWith('reply:') && !this.chatting) this.close(); return; }
        this.input = null;
        input.onSubmit(text);
      } else if (data === '\x1b') this.leave();
      else if (data === '\x03') { if (input.text) { Object.assign(input, { text: '', cursor: 0 }); this.redraw(); } else this.leave(); }
      else {
        const next = editLine(input, data);   // ← → Home End Delete Backspace, typing at the cursor
        if (next.text !== input.text || next.cursor !== input.cursor) { Object.assign(input, next); this.redraw(); }
      }
    }
  }

  choose() {
    const option = this.menu.options[this.menu.index];
    this.pick(option);
  }
}

