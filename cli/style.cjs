// Colours and text measure for the terminal edition, from the design tokens (src/ui/tokens.css,
// dark): accent #90d5c4, muted #969eac, hint #808b9c, line #505966, and the semantic colours.
// True colour when the terminal says so (COLORTERM), else the nearest of the 256; none with NO_COLOR.
// Codes are SGR parameter strings, as term-text's row() takes them.
const { cellWidth } = require('../src/app/term-text.mjs');

const plain = !!process.env.NO_COLOR;
const truecolor = /truecolor|24bit/i.test(process.env.COLORTERM || '');
const rgb = (r, g, b, nearest) => (plain ? '' : truecolor ? `38;2;${r};${g};${b}` : `38;5;${nearest}`);

const codes = {
  accent: rgb(144, 213, 196, 115),
  strong: plain ? '' : '1',
  muted: rgb(150, 158, 172, 247),
  hint: rgb(128, 139, 156, 245),
  line: rgb(80, 89, 102, 240),
  warning: rgb(232, 195, 122, 222),
  danger: rgb(234, 161, 161, 217),
  success: rgb(143, 209, 158, 114),
};
codes.accentStrong = plain ? '' : codes.accent + ';1';

const paint = code => text => (code ? `\x1b[${code}m${text}\x1b[0m` : String(text));
const style = Object.fromEntries(Object.entries(codes).map(([name, code]) => [name, paint(code)]));

// Terminal cells taken by text (a Chinese character takes two; escape sequences none).
const cells = text => [...String(text).replace(/\x1b\[[0-9;]*m/g, '')].reduce((n, ch) => n + cellWidth(ch), 0);
const pad = (text, width) => text + ' '.repeat(Math.max(0, width - cells(text)));

module.exports = { codes, style, paint, cells, pad };
