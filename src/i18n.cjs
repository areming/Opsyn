// Language for text the main process produces: dialogs, tray, errors, the assistant's step labels and
// notices, MCP descriptions and replies. Same rules as the interface (src/app/i18n.mjs): text is written
// in Chinese and looked up in the English table (src/i18n-en.cjs); missing entries stay Chinese.
// {0} {1}… take the extra arguments, {{ and }} are literal braces, "one||other" picks by the first number among the arguments,
// and a context prefix (ctx::文字) separates two meanings of the same Chinese text.
// The language is set once at startup (main.cjs), before any window or MCP server exists; it stays
// Chinese when nothing sets it (unit tests, scripts).
let language = 'zh';
let table = null;

function setLanguage(value) { language = value === 'en' ? 'en' : 'zh'; }
function getLanguage() { return language; }

function tr(text, ...args) {
  const plain = text.replace(/^[a-z-]+::/, '');
  let s = plain;
  if (language === 'en') {
    table ||= require('./i18n-en.cjs');
    s = Object.prototype.hasOwnProperty.call(table, text) ? table[text] : plain;
  }
  if (s.includes('||')) { const [one, other] = s.split('||'); s = args.find(a => typeof a === 'number') === 1 ? one : other; }
  if (!s.includes('{') && !s.includes('}')) return s;
  return s.replace(/\{\{|\}\}|\{(\d+)\}/g, (m, i) => (m === '{{' ? '{' : m === '}}' ? '}' : String(args[Number(i)] ?? '')));
}

// Marks text for translation without translating it (gettext's N_): for tables built when a module
// loads, before the language is set. tr() the value where it is shown.
const N_ = text => text;

module.exports = { tr, N_, setLanguage, getLanguage };
