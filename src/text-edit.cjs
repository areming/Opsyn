// Editing a text file from the files page (this computer or a server), in a dialog.
// - Only UTF-8 text up to MAX_EDIT_BYTES; binary content is refused with a clear reason.
// - Line endings and a byte-order mark are kept as the file had them (the editor works in \n).
// - A save names an edit session the main process opened when it read the file, never a raw
//   path from the page; and it is refused when the file changed since it was read, unless the
//   user chose to overwrite.
const { tr } = require('./i18n.cjs');
const { createHash, randomUUID } = require('node:crypto');

const MAX_EDIT_BYTES = 2 * 1024 * 1024;
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

const digest = buffer => createHash('sha256').update(buffer).digest('hex');

function decodeText(buffer) {
  if (buffer.length > MAX_EDIT_BYTES) throw new Error(tr('文件超过 {0} MB，请下载后用本机软件编辑', MAX_EDIT_BYTES / 1024 / 1024));
  const bom = buffer.subarray(0, 3).equals(BOM);
  const body = bom ? buffer.subarray(3) : buffer;
  if (body.includes(0)) throw new Error(tr('这不是文本文件，请下载后用对应软件打开'));
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(body); }
  catch { throw new Error(tr('文件不是 UTF-8 编码，直接编辑会损坏内容，请下载后用本机软件编辑')); }
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/\n/g) || []).length - crlf;
  const eol = crlf > lf ? '\r\n' : '\n';
  return { text: eol === '\r\n' ? text.replace(/\r\n/g, '\n') : text, eol, bom };
}

function encodeText(text, { eol = '\n', bom = false } = {}) {
  if (typeof text !== 'string') throw new Error(tr('内容必须是文本'));
  const normalized = text.replace(/\r\n?/g, '\n');
  const body = Buffer.from(eol === '\r\n' ? normalized.replace(/\n/g, '\r\n') : normalized, 'utf8');
  if (body.length > MAX_EDIT_BYTES) throw new Error(tr('内容超过 {0} MB', MAX_EDIT_BYTES / 1024 / 1024));
  return bom ? Buffer.concat([BOM, body]) : body;
}

// Edit sessions: what the page may save, and the content hash it was based on.
class EditSessions {
  constructor() { this.sessions = new Map(); }
  open(target) {
    const id = randomUUID();
    this.sessions.set(id, { ...target });
    return id;
  }
  get(id) {
    const session = typeof id === 'string' && this.sessions.get(id);
    if (!session) throw new Error(tr('这个编辑窗口已失效，请重新打开文件'));
    return session;
  }
  // Before writing: the file on disk must still be the one that was read (or force).
  check(id, current, { force = false } = {}) {
    const session = this.get(id);
    if (!force && digest(current) !== session.hash) {
      const error = new Error(tr('文件在你编辑期间被修改过'));
      error.code = 'CHANGED';
      throw error;
    }
    return session;
  }
  saved(id, buffer) { this.get(id).hash = digest(buffer); }
  close(id) { this.sessions.delete(id); }
  // A closed connection takes its sessions with it.
  dropConnection(connectionId) { for (const [id, s] of this.sessions) if (s.connectionId === connectionId) this.sessions.delete(id); }
}

module.exports = { MAX_EDIT_BYTES, digest, decodeText, encodeText, EditSessions };
