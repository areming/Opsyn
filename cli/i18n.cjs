// Language of the terminal edition: the setting (/config), else the system's ($LANG: zh* → Chinese,
// anything else → English). Text is written in Chinese and looked up in i18n-en.cjs, like the desktop app.
// The kernel (src/i18n.cjs) and the shared terminal assistant (src/app/i18n.mjs) are set to the same language.
let language = 'zh';
let table = null;

function systemLanguage(env = process.env) {
  const value = env.LC_ALL || env.LC_MESSAGES || env.LANG || '';
  return !value || /^zh/i.test(value) || /^(C|POSIX)(\.|$)/i.test(value) ? 'zh' : 'en';
}

function setLanguage(value) {
  language = value === 'en' ? 'en' : 'zh';
  require('../src/i18n.cjs').setLanguage(language);
  globalThis.opsyn = { ...(globalThis.opsyn || {}), lang: language };   // read once by src/app/i18n.mjs
}
const getLanguage = () => language;

function t(text, ...args) {
  let s = text;
  if (language === 'en') {
    table ||= require('./i18n-en.cjs');
    if (Object.prototype.hasOwnProperty.call(table, text)) s = table[text];
  }
  return s.replace(/\{(\d+)\}/g, (_m, i) => String(args[Number(i)] ?? ''));
}

module.exports = { t, setLanguage, getLanguage, systemLanguage };
