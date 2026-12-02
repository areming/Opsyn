const { tr, N_ } = require('./i18n.cjs');
const MAX_CLIPBOARD_TEXT = 256 * 1024;
function validateText(text) {
  if (typeof text !== 'string') throw new Error(tr('剪贴板内容必须是文本'));
  if (text.length > MAX_CLIPBOARD_TEXT) throw new Error(tr('文本超过 26 万字符，请分段复制粘贴'));
  return text;
}
function preparePaste(value, trimFinalNewline = false) {
  const original = validateText(value).replace(/\r\n?/g, '\n');
  // Keep text, tabs and line breaks; never forward pasted escape/control bytes.
  let text = original.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
  const removed = original.length - text.length;
  const review = removed > 0 || /[\n\t]/.test(text) || text.length > 4000;
  if (trimFinalNewline) text = text.replace(/\n+$/, '');
  return { text, removed, review };
}
// Another program (a clipboard manager, a remote-desktop session) can hold the system clipboard
// open; a write then fails silently and the user pastes something old. Read it back, retry a few
// times, and say so if it still did not take.
const BUSY = N_('剪贴板正被其他程序占用，没有复制成功，请稍后再试');   // tr() when thrown
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function writeVerified(clipboard, value, { tries = 5, wait = 60 } = {}) {
  const text = validateText(value);
  for (let i = 0; i < tries; i++) {
    try {
      await clipboard.writeText(text);
      if ((await clipboard.readText()) === text) return;
    } catch {}
    if (i < tries - 1) await pause(wait);
  }
  throw new Error(tr(BUSY));
}
async function readRetrying(clipboard, { tries = 3, wait = 60 } = {}) {
  let error;
  for (let i = 0; i < tries; i++) {
    try { return validateText(await clipboard.readText()); } catch (e) { error = e; }
    if (i < tries - 1) await pause(wait);
  }
  throw error;
}
module.exports = { MAX_CLIPBOARD_TEXT, validateText, preparePaste, writeVerified, readRetrying };
