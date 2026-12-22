// Text layout for the terminal assistant: cell widths, single live rows, wrapped lines.
const sgr = (code, text) => `\x1b[${code}m${text}\x1b[0m`;

export function cellWidth(ch) {
  const c = ch.codePointAt(0);
  return c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff)
    || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) || c >= 0x20000) ? 2 : 1;
}

// Text from a server or the model as it goes on the screen: control characters cannot act there, they
// are shown (^[ ^M), and so are the marks that reorder text. A command waiting for approval must read
// as what will run: with a bare CR or an escape sequence in it, it could draw over itself.
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
export const visible = text => String(text ?? '').replace(/\r\n/g, '\n').replace(CONTROL, ch => {
  const c = ch.codePointAt(0);
  return c < 0x20 ? '^' + String.fromCharCode(c + 64) : c === 0x7f ? '^?' : `<U+${c.toString(16).toUpperCase().padStart(4, '0')}>`;
});
// A command's output: its colours and cursor movements are left out, anything else is shown.
const SEQUENCE = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)?|\x1b[ -/]*[0-Z\\^-~]/g;
export const plain = text => visible(String(text ?? '').replace(SEQUENCE, '').replace(/\r+(?=\n|$)/g, '').replace(/[\x07\x08\r]/g, ''));
// A whole conversation, ready to draw. In what is to be decided (request) nothing is left out.
export function tidy(value, key, whole = false) {
  if (typeof value === 'string') return !whole && ['output', 'content', 'error'].includes(key) ? plain(value) : visible(value);
  if (Array.isArray(value)) return value.map(item => tidy(item, key, whole));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, tidy(item, name, whole || name === 'request')]));
  return value;
}

// One live row: [style, text] parts cut to the terminal width, so the live region's height is
// exactly its number of rows and can be redrawn in place.
export function row(width, ...parts) {
  let out = '', used = 0;
  for (const [style, text] of parts) {
    let piece = '';
    for (const ch of String(text).replace(/[\x00-\x1f\x7f]/g, ' ')) {
      const w = cellWidth(ch);
      if (used + w > width - 2) { out += style ? sgr(style, piece + '…') : piece + '…'; return out; }
      piece += ch; used += w;
    }
    out += style ? sgr(style, piece) : piece;
  }
  return out;
}

// The end of a long input line, so the cursor stays visible.
export function tail(text, width) {
  const chars = [...text];
  let used = 0, i = chars.length;
  while (i > 0 && used + cellWidth(chars[i - 1]) <= width) used += cellWidth(chars[--i]);
  return (i > 0 ? '…' : '') + chars.slice(i).join('');
}

// Committed lines wrapped to the terminal width with a hanging indent: a long line continues
// under its own text ("● ", "  ⎿ ", "  1. "), not at column 0. Escape sequences pass through
// (SGR state carries over the line break); Latin text breaks at a space when one is near.
const LEAD = /^(\s*(?:[●◆✔✕!⚠?❯›→$⎿]\s+|\d+\.\s+)?(?:⎿\s+|\$\s+)?)/;
export function hang(text, width) {
  const max = Math.max(20, width) - 1;
  return String(text).split(/\r?\n/).map(line => {
    const visible = line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
    const lead = Math.min([...LEAD.exec(visible)[1]].reduce((n, ch) => n + cellWidth(ch), 0), Math.floor(max / 2));
    const pad = ' '.repeat(lead);
    let out = '', cur = '', used = 0, space = -1, spaceUsed = 0;
    for (let i = 0; i < line.length;) {
      const esc = /^\x1b\[[0-9;?]*[A-Za-z]/.exec(line.slice(i));
      if (esc) { cur += esc[0]; i += esc[0].length; continue; }
      const ch = String.fromCodePoint(line.codePointAt(i));
      i += ch.length;
      const w = cellWidth(ch);
      if (used + w > max) {
        if (space > 0 && used - spaceUsed < 24 && ch !== ' ') {   // carry the last word over
          out += cur.slice(0, space) + '\r\n';
          cur = pad + cur.slice(space + 1).replace(/^ +/, '');
          used = lead + (used - spaceUsed - 1);
        } else {
          out += cur + '\r\n';
          cur = pad; used = lead;
          if (ch === ' ') { space = -1; continue; }
        }
        space = -1;
      }
      if (ch === ' ' && used >= lead) { space = cur.length; spaceUsed = used; }
      cur += ch; used += w;
    }
    return out + cur;
  }).join('\r\n');
}


// "# 问题" read from the screen line itself, after the shell prompt ("$ ", "# ", "> ", "% ").
// Used when the typed line could not be followed (the cursor moved, Tab completed, history was
// recalled): what is on the screen is what the shell will get.
export function questionOnScreen(line) {
  const match = String(line).match(/^.*?[$#%>❯»]\s+#(?![!#])\s*(\S.*?)\s*$/);
  return match && match[1].length >= 2 ? match[1] : null;
}

// One-line editing for the reply prompt: the text and a cursor (in characters, not cells).
const KEYS = {
  left: ['\x1b[D', '\x1bOD', '\x02'], right: ['\x1b[C', '\x1bOC', '\x06'],
  home: ['\x1b[H', '\x1bOH', '\x1b[1~', '\x01'], end: ['\x1b[F', '\x1bOF', '\x1b[4~', '\x05'],
  delete: ['\x1b[3~', '\x04'], back: ['\x7f', '\b'], clear: ['\x15'],
};
export function editLine({ text, cursor = [...text].length }, data, limit = 4000) {
  const chars = [...text];
  cursor = Math.max(0, Math.min(cursor, chars.length));
  // Pasted text arrives marked while the shell has bracketed paste on (bash 5.1+, zsh): ESC[200~ … ESC[201~.
  const pasted = data.match(/^\x1b\[200~([\s\S]*?)(?:\x1b\[201~)?$/);
  if (pasted) data = pasted[1];
  const is = name => !pasted && KEYS[name].includes(data);
  if (is('left')) cursor = Math.max(0, cursor - 1);
  else if (is('right')) cursor = Math.min(chars.length, cursor + 1);
  else if (is('home')) cursor = 0;
  else if (is('end')) cursor = chars.length;
  else if (is('delete')) chars.splice(cursor, 1);
  else if (is('back')) { if (cursor > 0) chars.splice(--cursor, 1); }
  else if (is('clear')) { chars.length = 0; cursor = 0; }
  else if (pasted || !data.startsWith('\x1b')) {
    const typed = [...data.replace(/\r\n?|\n/g, ' ').replace(/[\x00-\x1f\x7f]/g, '')].slice(0, Math.max(0, limit - chars.length));
    chars.splice(cursor, 0, ...typed);
    cursor += typed.length;
  }
  return { text: chars.join(''), cursor };
}

// The part of a long input line that fits, keeping the cursor in view. back: cells to move the
// terminal cursor left from the end of what is shown, to sit at the editing position.
export function inputWindow(text, cursor, width) {
  const chars = [...text];
  const w = ch => cellWidth(ch);
  let start = 0, used = 0;
  for (let i = 0; i < cursor; i++) used += w(chars[i]);
  while (used > width - 2 && start < cursor) used -= w(chars[start++]);   // room for "…" and the cursor
  let end = cursor;
  while (end < chars.length && used + w(chars[end]) <= width - (start ? 1 : 0)) used += w(chars[end++]);
  let back = 0;
  for (let i = cursor; i < end; i++) back += w(chars[i]);
  return { shown: (start ? '…' : '') + chars.slice(start, end).join(''), back };
}

// Waiting has two stages: the cycling star alone, then, once one step has taken this long, a light
// passing over its label as well (the assistant page does the same in CSS).
export const LONG_WAIT = 4000;

// The light: a soft band, brightest in its middle, that crosses the label at an even speed and rests
// off the text before the next pass. ms: since the light began; paint(0…1) → the SGR code of that
// brightness. → parts for row(), neighbours of one colour joined.
export function sheen(label, ms, paint) {
  const chars = [...label];
  const width = chars.reduce((n, ch) => n + cellWidth(ch), 0);
  const reach = Math.min(9, Math.max(4.5, width / 4));   // half the band, in cells
  const pass = Math.min(2200, 1300 + width * 22);
  const at = -reach + (width + 2 * reach) * Math.min(1, (ms % (pass + 800)) / pass);
  const parts = [];
  let x = 0;
  for (const ch of chars) {
    const w = cellWidth(ch), distance = Math.abs(x + w / 2 - at);
    const code = paint(distance < reach ? (1 + Math.cos(Math.PI * distance / reach)) / 2 : 0);
    if (parts.length && parts.at(-1)[0] === code) parts.at(-1)[1] += ch; else parts.push([code, ch]);
    x += w;
  }
  return parts;
}

// The label of a step that has taken `waited` ms: still at first, lit once it is a long wait.
export const waitLabel = (label, waited, paint, motion = true) =>
  (motion && waited >= LONG_WAIT ? sheen(label + '…', waited - LONG_WAIT, paint) : [[paint(0), label + '…']]);

// paint for sheen from a terminal theme's colours (#rrggbb): the label sits between background and text.
export function themePaint({ foreground, background } = {}) {
  const rgb = hex => /^#[0-9a-f]{6}/i.test(hex || '') && [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const text = rgb(foreground), back = rgb(background);
  if (!text || !back) return t => (t > 0.5 ? '' : '2');
  return t => '38;2;' + text.map((v, i) => Math.round(back[i] + (v - back[i]) * (0.58 + 0.42 * t))).join(';');
}
