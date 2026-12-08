// The Opsyn panel: "#" alone opens it at the top (状态 / 模型 / 对话 / 设置 / 帮助 / 退出), "#/name"
// opens it at that page. Drawn in place below the prompt, like the assistant's menus.
//
//   ↑↓ (j k) choose · ↵ (→) open · Esc (←) back, and close at the first page · Ctrl+C close
//
// A page (view) is { title, items: () => [...] } or { title, lines: () => [...] }, plus an optional
// message ({ code, text }) shown under it. An item is { label, value?, valueCode?, hint?, view?: () =>
// page, run?: async panel => … }. Changes made in the panel are noted (panel.note) and stay on
// screen as a line each when it closes.
const { row } = require('../src/app/term-text.mjs');
const { eachKey } = require('./prompt.cjs');
const { codes, cells, pad } = require('./style.cjs');
const { t } = require('./i18n.cjs');

const out = text => process.stdout.write(text);
const KEYS = {
  up: ['\x1b[A', '\x1bOA', 'k'], down: ['\x1b[B', '\x1bOB', 'j'],
  open: ['\r', '\r\n', '\x1b[C', '\x1bOC', 'l'], back: ['\x1b', '\x1b[D', '\x1bOD', 'h', 'q'],
};
const is = (name, key) => KEYS[name].includes(key);

class Panel {
  constructor(ctx) { Object.assign(this, { ctx, stack: [], drawn: 0, notes: [], busy: false, closed: false }); }

  // Shows the page; resolves when the panel closes.
  open(view) {
    return new Promise(resolve => {
      this.resolve = resolve;
      this.stack = [view];
      this.attach();
      this.draw();
    });
  }

  get view() { return this.stack.at(-1); }
  attach() { this.ctx.keys.next(eachKey(key => this.key(key))); }
  push(view) { this.stack.push(view); this.draw(); }
  back() { if (this.stack.length > 1) { this.stack.pop(); this.draw(); } else this.close(); }
  note(text) { this.notes.push(text); }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.erase();
    out('\x1b[?25h');
    for (const text of this.notes) out(row(this.width(), [codes.hint, '  ⎿ ' + text]) + '\r\n');
    this.ctx.keys.next(null);
    this.resolve();
  }

  // Hands the screen to a line input or pick list (cli/prompt.cjs), then comes back.
  async ask(fn) {
    this.erase();
    out('\x1b[?25h');
    try { return await fn(); }
    finally { if (!this.closed) { this.attach(); this.draw(); } }
  }

  // ---- keys ----
  key(key) {
    if (this.busy || this.closed) return;
    if (key === '\x03') return this.close();
    if (is('back', key)) return this.back();
    const view = this.view;
    if (view.lines) {   // scroll a long page
      const step = is('up', key) ? -1 : is('down', key) ? 1 : 0;
      if (step) { view.offset = (view.offset || 0) + step; this.draw(); }
      return;
    }
    const items = view.items();
    if (!items.length) return;
    view.index = Math.min(view.index || 0, items.length - 1);
    if (is('up', key)) { view.index = (view.index + items.length - 1) % items.length; this.draw(); }
    else if (is('down', key)) { view.index = (view.index + 1) % items.length; this.draw(); }
    else if (/^[1-9]$/.test(key) && Number(key) <= items.length) { view.index = Number(key) - 1; this.activate(items[view.index]); }
    else if (is('open', key)) this.activate(items[view.index]);
  }

  async activate(item) {
    if (item.view) return this.push(item.view());
    if (!item.run) return;
    this.busy = true;
    try { await item.run(this); }
    catch (error) { this.view.message = { code: codes.danger, text: '✕ ' + (error?.message || String(error)) }; }
    finally { this.busy = false; }
    if (!this.closed) this.draw();
  }

  // ---- drawing ----
  width() { return Math.max(40, Math.min(process.stdout.columns || 80, 100)); }

  erase() {
    if (this.drawn) out('\r' + (this.drawn > 1 ? `\x1b[${this.drawn - 1}A` : '') + '\x1b[J');
    this.drawn = 0;
  }

  draw() {
    if (this.closed) return;
    const width = this.width(), view = this.view;
    const rows = [this.titleRow(width), ''];
    if (view.lines) rows.push(...this.pageRows(width, view));
    else rows.push(...this.itemRows(width, view));
    if (view.message) rows.push('', row(width, [view.message.code || '', '  ' + view.message.text]));
    const keys = view.lines
      ? t('↑↓ 滚动 · Esc 返回')
      : t('↑↓ 选择 · ↵ 打开 · Esc 返回');
    rows.push('', row(width, [codes.hint, '  ' + (this.stack.length === 1 ? keys.replace(t('Esc 返回'), t('Esc 关闭')) : keys)]));
    this.erase();
    out('\x1b[?25l' + rows.join('\r\n'));
    this.drawn = rows.length;
  }

  // "Opsyn › 模型 › DeepSeek ────────"
  titleRow(width) {
    const path = this.stack.map(v => v.title).filter(Boolean);
    const text = 'Opsyn' + path.map(p => ' › ' + p).join('');
    const rule = '─'.repeat(Math.max(0, width - cells(text) - 6));
    return row(width, [codes.accentStrong, '  Opsyn'], ...path.map((p, i) => [i === path.length - 1 ? codes.strong : codes.hint, ' › ' + p]), [codes.line, ' ' + rule]);
  }

  itemRows(width, view) {
    const items = view.items();
    view.index = Math.min(view.index || 0, Math.max(0, items.length - 1));
    const labelWidth = Math.max(8, ...items.map(item => cells(item.label))) + 3;
    const rows = items.map((item, i) => {
      const chosen = i === view.index;
      return row(width,
        [chosen ? codes.accent : '', chosen ? '  ❯ ' : '    '],
        [chosen ? codes.accentStrong : '', pad(item.label, labelWidth)],
        [item.valueCode || codes.muted, item.value || '']);
    });
    const hint = items[view.index]?.hint;
    if (hint) rows.push('', row(width, [codes.hint, '    ' + hint]));
    return rows;
  }

  // A page of lines (each [[code, text], …]), scrolled to fit the terminal.
  pageRows(width, view) {
    const lines = view.lines();
    const room = Math.max(5, (process.stdout.rows || 24) - 9);
    view.offset = Math.max(0, Math.min(view.offset || 0, lines.length - room));
    const shown = lines.slice(view.offset, view.offset + room).map(parts => row(width, ['', '  '], ...parts));
    if (lines.length > room) shown.push(row(width, [codes.hint, '  ' + t('第 {0}–{1} 行，共 {2} 行', view.offset + 1, view.offset + shown.length, lines.length)]));
    return shown;
  }
}

module.exports = { Panel };
