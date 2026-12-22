// The terminal edition's own settings (~/.config/opsyn/cli.json). Model channels and security levels
// are the kernel's (agent/settings.json), the same as in the desktop app.
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeJson } = require('../src/json-file.cjs');

function createConfig(dir) {
  const file = path.join(dir, 'cli.json');
  const version = () => { try { const s = fs.statSync(file); return `${s.ino}:${s.mtimeMs}:${s.size}`; } catch { return ''; } };
  let seen = version(), lookedAt = Date.now();
  let data = readJson(file, {}) || {};
  // Another opsyn may have changed them (a host's security level counts here too): looked at again at
  // most twice a second.
  const current = (now = false) => {
    if (!now && Date.now() - lookedAt < 500) return data;
    lookedAt = Date.now();
    const at = version();
    if (at !== seen) { seen = at; data = readJson(file, data) || {}; }
    return data;
  };
  return {
    get: key => current()[key],
    set(key, value) {
      data = { ...current(true), [key]: value };
      writeJson(file, data, { indent: 2 });
      seen = version();
    },
  };
}

module.exports = { createConfig };
