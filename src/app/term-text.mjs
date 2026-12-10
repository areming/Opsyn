// Text layout for the terminal assistant: cell widths, single live rows, wrapped lines.
const sgr = (code, text) => `\x1b[${code}m${text}\x1b[0m`;

export function cellWidth(ch) {
  const c = ch.codePointAt(0);
  return c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff)
    || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) || c >= 0x20000) ? 2 : 1;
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
  return String(text).split('\r\n').map(line => {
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
  const is = name => KEYS[name].includes(data);
  if (is('left')) cursor = Math.max(0, cursor - 1);
  else if (is('right')) cursor = Math.min(chars.length, cursor + 1);
  else if (is('home')) cursor = 0;
  else if (is('end')) cursor = chars.length;
  else if (is('delete')) chars.splice(cursor, 1);
  else if (is('back')) { if (cursor > 0) chars.splice(--cursor, 1); }
  else if (is('clear')) { chars.length = 0; cursor = 0; }
  else if (!data.startsWith('\x1b')) {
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

// A light sweeping across the label: dim text, a bright band moving left to right.
// Quiet on purpose: one character at normal brightness (never bold) passes over the dim label,
// slowly (every other frame), then rests off the text for about two seconds.
// → parts for row().
export function shimmer(label, frame) {
  const chars = [...label, '…'];
  const span = chars.length + 18;
  const at = Math.floor(frame / 2) % span;
  return chars.map((ch, i) => [i === at ? '' : '2', ch]);
}
