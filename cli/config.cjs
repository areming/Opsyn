// The terminal edition's own settings (~/.config/opsyn/cli.json). Model channels and security levels
// are the kernel's (agent/settings.json), the same as in the desktop app.
const fs = require('node:fs');
const path = require('node:path');

function createConfig(dir) {
  const file = path.join(dir, 'cli.json');
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { data = {}; }
  return {
    get: key => data[key],
    set(key, value) {
      data = { ...data, [key]: value };
      const temporary = file + '.tmp';
      fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(temporary, file);
    },
  };
}

module.exports = { createConfig };
