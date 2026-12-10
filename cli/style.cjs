// Colours and text measure for the terminal edition, from the design tokens (src/ui/tokens.css):
// a dark and a light theme (/config › 主题; auto asks the terminal for its background colour).
// True colour when the terminal says so (COLORTERM), else the nearest of the 256; none with NO_COLOR.
// Codes are SGR parameter strings, as term-text's row() takes them; applyTheme() changes them in
// place, so every module that holds `codes` or `style` follows.
const { cellWidth } = require('../src/app/term-text.mjs');

const plain = !!process.env.NO_COLOR;
const truecolor = /truecolor|24bit/i.test(process.env.COLORTERM || '');

// The tokens each theme uses (dark: --accent, light: --accent-text for accent-coloured text).
const THEMES = {
  dark: { accent: '#90d5c4', text: '#e3e6ed', muted: '#969eac', hint: '#808b9c', line: '#505966', warning: '#e8c37a', danger: '#eaa1a1', success: '#8fd19e' },
  light: { accent: '#0f6655', text: '#233441', muted: '#5c6d7c', hint: '#58697b', line: '#b8c7d2', warning: '#8f5b00', danger: '#b63341', success: '#276d45' },
};

const hexRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

// The nearest of the 256-colour palette: the 6×6×6 cube or the grey ramp.
function nearest256([r, g, b]) {
  const levels = [0, 95, 135, 175, 215, 255];
  const step = v => levels.reduce((best, level, i) => (Math.abs(level - v) < Math.abs(levels[best] - v) ? i : best), 0);
  const cube = [step(r), step(g), step(b)];
  const cubeRgb = cube.map(i => levels[i]);
  const grey = Math.max(0, Math.min(23, Math.round(((r + g + b) / 3 - 8) / 10)));
  const greyValue = 8 + grey * 10;
  const distance = c => (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
  return distance(cubeRgb) <= distance([greyValue, greyValue, greyValue]) ? 16 + 36 * cube[0] + 6 * cube[1] + cube[2] : 232 + grey;
}

const colour = (hex, depth = truecolor) => {
  if (plain) return '';
  const value = hexRgb(hex);
  return depth ? `38;2;${value.join(';')}` : `38;5;${nearest256(value)}`;
};

// The codes of a theme ('dark' | 'light').
function themeCodes(name) {
  const theme = THEMES[name] || THEMES.dark;
  const result = {
    accent: colour(theme.accent), text: colour(theme.text), strong: plain ? '' : '1',
    muted: colour(theme.muted), hint: colour(theme.hint), line: colour(theme.line),
    warning: colour(theme.warning), danger: colour(theme.danger), success: colour(theme.success),
  };
  result.accentStrong = plain ? '' : result.accent + ';1';
  return result;
}

let current = 'dark';
const codes = themeCodes('dark');
function applyTheme(name) {
  current = THEMES[name] ? name : 'dark';
  Object.assign(codes, themeCodes(current));
}
const themeName = () => current;

// A colour between two of the current theme's (t from 0 to 1), for fades.
function blend(from, to, t) {
  const theme = THEMES[current];
  if (plain) return '';
  const a = hexRgb(theme[from]), b = hexRgb(theme[to]);
  const mixed = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return truecolor ? `38;2;${mixed.join(';')}` : `38;5;${nearest256(mixed)}`;
}

// How bright a label is while a light passes over it (src/app/term-text.mjs waitLabel).
const sheenPaint = t => blend('hint', 'text', t);

const paint = code => text => (code ? `\x1b[${code}m${text}\x1b[0m` : String(text));
// style.accent('…') reads the code when called, so it follows the theme.
const style = Object.fromEntries(['accent', 'text', 'strong', 'muted', 'hint', 'line', 'warning', 'danger', 'success', 'accentStrong']
  .map(name => [name, text => paint(codes[name])(text)]));

// Terminal cells taken by text (a Chinese character takes two; escape sequences none).
const cells = text => [...String(text).replace(/\x1b\[[0-9;]*m/g, '')].reduce((n, ch) => n + cellWidth(ch), 0);
const pad = (text, width) => text + ' '.repeat(Math.max(0, width - cells(text)));

module.exports = { codes, style, paint, cells, pad, applyTheme, themeName, themeCodes, blend, sheenPaint, nearest256, THEMES, plain };
