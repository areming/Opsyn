// The Opsyn panel: a full screen of its own (the terminal's alternate screen, so the shell's
// scrollback is left as it was). `opsyn` starts on its home page, focused on 开始; "#" alone at the
// shell prompt opens it again, "#/name" opens it at that page.
//
//   ↑↓ choose · ↵ (→) open · Esc (←) back, and close at the first page · Ctrl+C close
//   (j k l h q and 1–9 too, except on the home page, where typing a command goes to the shell)
//
// A page (view) is { title, items: () => [...] } or { title, lines: () => [...] }, plus optional:
//   header(width, frame) → rows drawn above the items instead of the title row (the home page)
//   intro(panel)         → an animation played before the page takes keys (skipped by any key)
//   onType(text)         → typed text on this page (instead of j k / digits)
//   step                 → "2/3" for the first-run setup's progress dots
//   onBack()             → what Esc does on it (instead of going back or closing)
//   onKey(key, item)     → true when the page handled the key itself (the host list's space and a)
//   live()               → true while the page shows something under way: it is drawn again and again
//   message ({ code, text }) shown under it.
// An item is { label, value?, valueCode? (or parts: [[code, text], …] instead), hint?, describe?, view?: () => page, run?: async panel => …,
// more?: () => page (opened by →, when ↵ does something else), focus?: () => … (called when it
// becomes the chosen one) }. A page with `describe` shows every
// item's hint beside it. Changes made in the panel are noted (panel.note) and stay on screen as a
// line each when it closes. A list longer than the terminal scrolls with the choice.
const { row } = require('../src/app/term-text.mjs');
const { eachKey } = require('./prompt.cjs');
const { codes, cells, pad, blend } = require('./style.cjs');
const { t } = require('./i18n.cjs');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let shown = 0;   // panels on the alternate screen now
const KEYS = {
  up: ['\x1b[A', '\x1bOA', 'k'], down: ['\x1b[B', '\x1bOB', 'j'],
  open: ['\r', '\r\n', '\x1b[C', '\x1bOC', 'l'], back: ['\x1b', '\x1b[D', '\x1bOD', 'h', 'q'],
};
const LETTER_KEYS = new Set(['k', 'j', 'l', 'h', 'q']);
const is = (name, key, letters = true) => KEYS[name].includes(key) && (letters || !LETTER_KEYS.has(key));
const printable = key => !/[\x00-\x1f\x7f]/.test(key);

// Animation is on unless the setting turns it off or there is no colour (NO_COLOR, a dumb terminal).
const motionOn = ctx => ctx.config?.get('motion') !== false && !process.env.NO_COLOR && process.env.TERM !== 'dumb';

class Panel {
  constructor(ctx) {
    Object.assign(this, { ctx, stack: [], notes: [], busy: false, closed: false, queue: [], result: {} });
    this.out = ctx.write || (text => process.stdout.write(text));   // ctx.write: tests read the screen there
  }

  // Shows the page on the alternate screen; resolves { typed } when the panel closes (typed: text
  // typed on the home page, for the shell).
  open(view) {
    return new Promise(resolve => {
      this.resolve = resolve;
      this.stack = [view];
      this.focusChosen();
      this.out('\x1b[?1049h\x1b[?25l\x1b[H\x1b[2J');
      shown++;
      this.onResize = () => this.draw();
      process.stdout.on('resize', this.onResize);
      this.attach();
      if (view.intro && motionOn(this.ctx)) {
        this.busy = true;
        view.intro(this).finally(() => {
          this.busy = false;
          this.draw();
          for (const key of this.queue.splice(0)) this.key(key);
        });
      } else this.draw();
    });
  }

  get view() { return this.stack.at(-1); }
  get motion() { return motionOn(this.ctx); }
  attach() { this.ctx.keys.next(eachKey(key => this.key(key))); }
  push(view) { this.stack.push(view); this.focusChosen(); this.draw(); }
  replace(view) { this.stack = [view]; this.focusChosen(); this.draw(); }
  back() { if (this.view.onBack) return this.view.onBack(); if (this.stack.length > 1) { this.stack.pop(); this.focusChosen(); this.draw(); } else this.close(); }
  note(text) { this.notes.push(text); }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.later);
    process.stdout.off('resize', this.onResize);
    this.out('\x1b[?1049l\x1b[?25h');
    shown--;
    for (const text of this.notes) this.out(row(this.width(), [codes.hint, '  ⎿ ' + text]) + '\r\n');
    this.ctx.keys.next(null);
    this.resolve(this.result);
  }

  // Hands the screen to a line input or pick list (cli/prompt.cjs), under the page's title, then comes back.
  async ask(fn) {
    this.out('\x1b[H\x1b[2J' + this.titleRow(this.width()) + '\r\n\r\n\x1b[?25h');
    try { return await fn(); }
    finally { if (!this.closed) { this.attach(); this.draw(); } }
  }

  // ---- keys ----
  key(key) {
    if (this.closed) return;
    if (this.busy) { this.skip = true; this.queue.push(key); return; }
    if (key === '\x03') return this.close();
    const view = this.view;
    const letters = !view.onType;
    if (view.onType && printable(key)) return view.onType(key);
    if (is('back', key, letters)) return this.back();
    if (view.lines) {   // scroll a long page
      const step = is('up', key, letters) ? -1 : is('down', key, letters) ? 1 : 0;
      if (step) { view.offset = (view.offset || 0) + step; this.draw(); }
      return;
    }
    const items = view.items();
    if (!items.length) return;
    view.index = Math.min(view.index || 0, items.length - 1);
    if (view.onKey?.(key, items[view.index])) return;
    if (is('up', key, letters)) this.choose((view.index + items.length - 1) % items.length);
    else if (is('down', key, letters)) this.choose((view.index + 1) % items.length);
    else if (letters && /^[1-9]$/.test(key) && Number(key) <= items.length) { this.choose(Number(key) - 1); this.activate(items[view.index]); }
    else if (items[view.index].more && ['\x1b[C', '\x1bOC'].includes(key)) this.push(items[view.index].more());
    else if (is('open', key, letters)) this.activate(items[view.index]);
  }

  // Moves the choice; the newly chosen label comes up from the muted colour (about 120 ms).
  choose(index) {
    const view = this.view;
    view.index = index;
    this.focusChosen();
    if (!this.motion) return this.draw();
    const run = (this.fading = {});
    (async () => {
      for (const step of [0.35, 0.7, 1]) {
        if (this.fading !== run || this.closed) return;
        view.fade = step;
        this.draw();
        if (step < 1) await sleep(40);
      }
      view.fade = 1;
    })();
  }

  focusChosen() { const view = this.view; if (view.items) view.items()[view.index || 0]?.focus?.(); }

  async activate(item) {
    if (!item) return;
    if (item.view) return this.push(item.view());
    if (!item.run) return;
    this.busy = true;
    try { await item.run(this); }
    catch (error) { this.view.message = { code: codes.danger, text: '✕ ' + (error?.message || String(error)) }; }
    finally { this.busy = false; this.queue = []; }
    if (!this.closed) this.draw();
  }

  // ---- drawing ----
  width() { return Math.max(40, Math.min(process.stdout.columns || 80, 100)); }

  // frame: what an intro is drawing (passed to the page's header).
  draw(frame) {
    if (this.closed) return;
    const width = this.width(), view = this.view;
    const rows = view.header ? [...view.header(width, frame), ''] : ['', this.titleRow(width), ''];
    if (view.step) rows.splice(view.header ? rows.length : 2, 0, ...this.stepRows(width, view.step));
    if (!frame) {
      if (view.lines) rows.push(...this.pageRows(width, view));
      else rows.push(...this.itemRows(width, view));
      if (view.message) rows.push('', row(width, [view.message.code || '', '  ' + view.message.text]));
      rows.push('', row(width, [codes.hint, '  ' + this.keyHint(view)]));
    }
    this.out('\x1b[?25l\x1b[H' + rows.map(r => r + '\x1b[K').join('\r\n') + '\x1b[J');
    if (view.live?.()) this.later ||= setTimeout(() => { this.later = null; if (!this.busy && this.view === view) this.draw(); }, this.motion ? 110 : 1000);
  }

  keyHint(view) {
    if (view.keys) return view.keys;
    if (view.lines) return t('↑↓ 滚动 · Esc 返回');
    if (!view.items().length) return this.stack.length === 1 ? t('Esc 关闭') : t('Esc 返回');   // a message only
    return this.stack.length === 1 ? t('↑↓ 选择 · ↵ 打开 · Esc 关闭') : t('↑↓ 选择 · ↵ 打开 · Esc 返回');
  }

  // "Opsyn › 模型 › DeepSeek ────────"
  titleRow(width) {
    const path = this.stack.map(v => v.title).filter(Boolean);
    const text = 'Opsyn' + path.map(p => ' › ' + p).join('');
    const rule = '─'.repeat(Math.max(0, width - cells(text) - 6));
    return row(width, [codes.accentStrong, '  Opsyn'], ...path.map((p, i) => [i === path.length - 1 ? codes.strong : codes.hint, ' › ' + p]), [codes.line, ' ' + rule]);
  }

  // "● ● ○  第 2 步，共 3 步"
  stepRows(width, step) {
    const [at, of] = step.split('/').map(Number);
    const dots = Array.from({ length: of }, (_, i) => [i < at ? codes.accent : codes.line, i ? ' ●' : '  ●']);
    return [row(width, ...dots, [codes.hint, '  ' + t('第 {0} 步，共 {1} 步', at, of)]), ''];
  }

  itemRows(width, view) {
    const items = view.items();
    view.index = Math.min(view.index || 0, Math.max(0, items.length - 1));
    const labelWidth = Math.max(8, ...items.map(item => cells(item.label))) + 3;
    const fade = view.fade ?? 1;
    // Grouped pages: the group's name in a column of its own, beside the group's first item (no extra
    // rows, so the page stays short as items are added); gap: a blank row before the item.
    const groupWidth = Math.max(0, ...items.map(item => cells(item.group || '')));
    const gutter = groupWidth ? groupWidth + 2 : 0;
    const rows = [], starts = [];
    items.forEach((item, i) => {
      const chosen = i === view.index;
      const first = item.group && item.group !== items[i - 1]?.group;
      if (item.gap && i) rows.push('');
      starts.push(rows.length);
      const labelCode = chosen ? (fade < 1 ? blend('muted', 'accent', fade) + ';1' : codes.accentStrong) : '';
      const side = view.describe ? [[chosen ? codes.muted : codes.hint, item.hint || '']] : item.parts || [[item.valueCode || codes.muted, item.value || '']];
      rows.push(row(width,
        [codes.hint, '  ' + pad(first ? item.group : '', gutter)],
        [chosen ? codes.accent : '', chosen ? '❯ ' : '  '],
        [labelCode, pad(item.label, labelWidth)], ...side));
    });
    const room = Math.max(3, (process.stdout.rows || 24) - 10);
    if (!view.header && rows.length > room) {
      const at = starts[view.index];
      const from = view.offset = Math.max(0, Math.min(Math.max(at - room + 1, Math.min(view.offset || 0, at)), rows.length - room));
      rows.splice(0, rows.length, ...rows.slice(from, from + room), row(width, [codes.hint, '  ' + t('第 {0} 项，共 {1} 项', view.index + 1, items.length)]));
    }
    const hint = !view.describe && items[view.index]?.hint;
    if (hint) rows.push('', row(width, [codes.hint, '    ' + hint]));
    return rows;
  }

  // A page of lines (each [[code, text], …]), scrolled to fit the terminal.
  pageRows(width, view) {
    const lines = view.lines();
    const room = Math.max(5, (process.stdout.rows || 24) - 8);
    view.offset = Math.max(0, Math.min(view.offset || 0, lines.length - room));
    const shown = lines.slice(view.offset, view.offset + room).map(parts => row(width, ['', '  '], ...parts));
    if (lines.length > room) shown.push(row(width, [codes.hint, '  ' + t('第 {0}–{1} 行，共 {2} 行', view.offset + 1, view.offset + shown.length, lines.length)]));
    return shown;
  }
}

// What to write when opsyn exits: leave the alternate screen only if a panel has it. Leaving it
// otherwise is not harmless: the terminal also restores the cursor saved when the panel last
// opened, so the cursor jumps back up the screen.
const leaveScreen = () => (shown > 0 ? '\x1b[?1049l' : '');

module.exports = { Panel, sleep, motionOn, leaveScreen };
