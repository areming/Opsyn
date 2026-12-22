// Input for Opsyn's own commands, drawn in place below the output like the assistant's menus:
//   input  — one line, ← → Home End editing, ↵ to accept, Esc to cancel (secret: shown as •)
//   choose — a pick list, ↑↓ or 1–9, ↵ to accept, Esc to cancel
// Keys arrive through keys.next(handler) (opsyn routes the terminal's input here while a command runs).
const { row, editLine, inputWindow } = require('../src/app/term-text.mjs');
const { t } = require('./i18n.cjs');

const { codes, paint } = require('./style.cjs');
const sgr = (code, text) => paint(code)(text);
// One chunk of input can hold several keys (fast typing, paste): escape sequences, single control
// keys, and runs of plain text.
const KEY = /\x1b\[[0-9;?]*[~A-Za-z]|\x1bO[A-Za-z]|\x1b|\r\n|[\x00-\x1f\x7f]|[^\x00-\x1f\x7f\x1b]+/g;
const splitKeys = data => data.match(KEY) || [];
// Hands each key of a chunk to handle(key) until it returns true (done; the rest is dropped).
const eachKey = handle => data => { for (const key of splitKeys(data)) if (handle(key) === true) return; };

const width = () => Math.max(20, process.stdout.columns || 80);
const out = text => process.stdout.write(text);

// Erase the rows drawn last time (the cursor is on the last of them).
const erase = rows => out('\r' + (rows > 1 ? `\x1b[${rows - 1}A` : '') + '\x1b[J');

function input(keys, { label, hint = '', initial = '', secret = false }) {
  return new Promise(resolve => {
    let state = { text: initial, cursor: [...initial].length }, drawn = 0;
    const draw = () => {
      if (drawn) erase(drawn);
      const shown = secret ? '•'.repeat([...state.text].length) : state.text;
      const cursor = secret ? [...state.text].slice(0, state.cursor).length : state.cursor;
      const prefix = '  ' + label + ' › ';
      const view = inputWindow(shown, cursor, width() - [...prefix].length - 4);
      const rows = [...(hint ? [row(width(), [codes.hint, '  ' + hint])] : []), sgr(codes.accentStrong, prefix) + view.shown];
      out('\x1b[?25h' + rows.join('\r\n') + (view.back ? `\x1b[${view.back}D` : ''));
      drawn = rows.length;
    };
    const done = value => {
      erase(drawn);
      if (value !== null) out(row(width(), [codes.hint, '  ' + label + ' › '], ['', secret ? '•'.repeat(Math.min(8, [...value].length)) : value]) + '\r\n');
      keys.next(null);
      resolve(value);
    };
    draw();
    keys.next(eachKey(data => {
      if (data === '\r' || data === '\r\n') { done(secret ? state.text : state.text.trim()); return true; }   // a password may begin or end with a space
      if (data === '\x1b' || data === '\x03') { done(null); return true; }
      const next = editLine(state, data, 2000);
      if (next.text !== state.text || next.cursor !== state.cursor) { state = next; draw(); }
    }));
  });
}

function choose(keys, { title, options, index = 0 }) {
  return new Promise(resolve => {
    let drawn = 0;
    const draw = () => {
      if (drawn) erase(drawn);
      const rows = [];
      if (title) rows.push(sgr(codes.strong, '  ' + title));
      options.forEach((option, i) => rows.push(i === index
        ? row(width(), [codes.accentStrong, `  ❯ ${i + 1}. ${option.label}`], [codes.hint, option.hint ? '  ' + option.hint : ''])
        : row(width(), ['', `    ${i + 1}. ${option.label}`], [codes.hint, option.hint ? '  ' + option.hint : ''])));
      rows.push(row(width(), [codes.hint, t('  ↑↓ 选择 · ↵ 确认 · Esc 取消')]));
      out('\x1b[?25l' + rows.join('\r\n'));
      drawn = rows.length;
    };
    const done = value => {
      erase(drawn);
      out('\x1b[?25h');
      if (value !== null) out(row(width(), [codes.hint, `  → ${options[value].label}`]) + '\r\n');
      keys.next(null);
      resolve(value);
    };
    draw();
    keys.next(eachKey(data => {
      if (data === '\x1b[A' || data === '\x1bOA' || data === 'k') { index = (index + options.length - 1) % options.length; draw(); }
      else if (data === '\x1b[B' || data === '\x1bOB' || data === 'j') { index = (index + 1) % options.length; draw(); }
      else if (/^[1-9]$/.test(data) && Number(data) <= options.length) { done(Number(data) - 1); return true; }
      else if (data === '\r') { done(index); return true; }
      else if (data === '\x1b' || data === '\x03') { done(null); return true; }
    }));
  });
}

module.exports = { input, choose, sgr, splitKeys, eachKey };
