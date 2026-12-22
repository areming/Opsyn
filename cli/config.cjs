// The terminal edition's own settings (~/.config/opsyn/cli.json). Model channels and security levels
// are the kernel's (agent/settings.json), the same as in the desktop app.
const path = require('node:path');
const { readJson, writeJson } = require('../src/json-file.cjs');

function createConfig(dir) {
  const file = path.join(dir, 'cli.json');
  let data = readJson(file, {}) || {};
  return {
    get: key => data[key],
    set(key, value) {
      data = { ...data, [key]: value };
      writeJson(file, data, { indent: 2 });
    },
  };
}

module.exports = { createConfig };
