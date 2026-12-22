// Opsyn's own JSON files (settings, transfer records …): read without ever turning a file that could
// not be read into an empty one. "Not there" is empty; the rest is not:
// - briefly locked by another program (antivirus, backup): tried again;
// - damaged: set aside under another name first, then started afresh;
// - still unreadable: this run goes on with the fallback, but refuses to write over the file.
const { tr } = require('./i18n.cjs');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const atomicFile = require('./atomic-file.cjs');

const DELAYS = [20, 50, 100, 200, 400];
const unreadable = new Set();
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function readJson(file, fallback, { read = fs.readFileSync, wait = pause } = {}) {
  unreadable.delete(file);
  let text;
  for (let attempt = 0; ; attempt++) {
    try { text = read(file, 'utf8'); break; }
    catch (error) {
      if (error.code === 'ENOENT') return fallback;
      if (atomicFile.TRANSIENT.has(error.code) && attempt < DELAYS.length) { wait(DELAYS[attempt]); continue; }
      unreadable.add(file);
      return fallback;
    }
  }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch {
    try { atomicFile.renameSync(file, `${file}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`); }
    catch { unreadable.add(file); }
    return fallback;
  }
}

function writeJson(file, data, { indent } = {}) {
  if (unreadable.has(file)) throw new Error(tr('{0} 读取失败，为避免覆盖原有内容没有保存。请关闭占用它的程序后重启 Opsyn', file));
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(data, null, indent), { mode: 0o600 });
    atomicFile.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

module.exports = { readJson, writeJson };
