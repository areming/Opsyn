// Where the terminal edition keeps its data (XDG): ~/.config/opsyn, readable by this user only.
// Everything Opsyn saves lives under it: settings, conversations, the model API key.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function configDir(env = process.env) {
  const base = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(os.homedir(), '.config');
  return path.join(base, 'opsyn');
}

// Short-lived files (the shell integration script): the user's runtime directory when there is one.
function runtimeDir(env = process.env) {
  const base = env.XDG_RUNTIME_DIR && path.isAbsolute(env.XDG_RUNTIME_DIR) ? env.XDG_RUNTIME_DIR : os.tmpdir();
  return path.join(base, `opsyn-${process.getuid?.() ?? 'user'}`);
}

// A directory only this user can enter (0700, like ~/.ssh): files in it are private whatever their own mode.
function ensurePrivate(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  return dir;
}

// "~/.config/opsyn" rather than the full path, for display.
function tilde(file) {
  const home = os.homedir();
  return file === home || file.startsWith(home + path.sep) ? '~' + file.slice(home.length) : file;
}

module.exports = { configDir, runtimeDir, ensurePrivate, tilde };
