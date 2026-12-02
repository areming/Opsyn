// Interface language. Chosen in Settings → Appearance (default: the system's); fixed for the life of the
// window, so it is read once, synchronously, before anything renders. Text is written in Chinese in the
// code and looked up in the English table; anything missing shows in Chinese rather than blank.
// Placeholders {0} {1}… take the extra arguments; {{ and }} are literal braces. The same Chinese word can
// need two English ones: give it a context, tr('uptime::运行'); Chinese shows the text after '::'.
// English entries with a count can carry both forms, "{0} host||{0} hosts" (chosen by the first number argument).
import EN from './i18n-en.mjs';

export const LANG = globalThis.opsyn?.lang === 'en' ? 'en' : 'zh';
export const LOCALE = LANG === 'en' ? 'en' : 'zh-CN';

export function tr(text, ...args) {
  const plain = text.replace(/^[a-z-]+::/, '');
  let s = LANG === 'en' ? (EN[text] ?? plain) : plain;
  // English counts: "{0} host||{0} hosts" picks the first form when {0} is 1.
  if (s.includes('||')) { const [one, other] = s.split('||'); s = args.find(a => typeof a === 'number') === 1 ? one : other; }
  if (!s.includes('{') && !s.includes('}')) return s;
  return s.replace(/\{\{|\}\}|\{(\d+)\}/g, (m, i) => (m === '{{' ? '{' : m === '}}' ? '}' : String(args[Number(i)] ?? '')));
}
