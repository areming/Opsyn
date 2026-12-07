const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');
process.env.electron_config_cache ||= path.join(root, '.cache/electron');
process.env.ELECTRON_BUILDER_CACHE ||= path.join(root, '.cache/builder');
require('electron');
// Only the build being made stays in release/: earlier ones are published, and each is ~400 MB.
const output = path.join(root, require('../package.json').build.directories.output);
const releases = path.dirname(output);
if (fs.existsSync(releases)) {
  for (const name of fs.readdirSync(releases)) {
    const dir = path.join(releases, name);
    if (dir !== output) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
const result = spawnSync(process.execPath, [require.resolve('electron-builder/cli.js'), '--dir'], { cwd: root, stdio: 'inherit', env: process.env });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
