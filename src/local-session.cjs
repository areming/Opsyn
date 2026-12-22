// The machine Opsyn runs on, as a host (the terminal edition's built-in localhost). It offers what
// AgentRemote uses of an SSH session (client.exec and an SFTP-shaped file interface) over local
// processes and the file system, so every safeguard there applies unchanged: the sha256 compare
// before a write, the backup, the atomic replace, undo and the recovery directory.
//
// Commands run as `bash -c` in the user's home directory, each in its own process group, so that
// stopping one reaches what it started. File errors carry SFTP status codes (2 = no such file,
// 4 = failure, 8 = unsupported), as AgentRemote checks them.
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const { tr } = require('./i18n.cjs');

const SFTP_CODES = { ENOENT: 2, ENOTDIR: 2 };
function sftpError(error) {
  if (error && typeof error.code === 'string') { error.errno = error.code; error.code = SFTP_CODES[error.code] || 4; }
  return error;
}
const settle = callback => (error, value) => callback(error ? sftpError(error) : null, value);

function statOf(stats) {
  return {
    size: stats.size, mode: stats.mode, uid: stats.uid, gid: stats.gid,
    atime: Math.floor(stats.atimeMs / 1000), mtime: Math.floor(stats.mtimeMs / 1000),
    isFile: () => stats.isFile(), isDirectory: () => stats.isDirectory(), isSymbolicLink: () => stats.isSymbolicLink(),
  };
}

// The subset of ssh2's SFTP wrapper that AgentRemote calls.
const localFiles = {
  stat: (file, callback) => fs.stat(file, (error, stats) => settle(callback)(error, stats && statOf(stats))),
  lstat: (file, callback) => fs.lstat(file, (error, stats) => settle(callback)(error, stats && statOf(stats))),
  mkdir: (dir, attributes, callback) => {
    if (typeof attributes === 'function') { callback = attributes; attributes = {}; }
    fs.mkdir(dir, { mode: attributes?.mode ?? 0o755 }, settle(callback));
  },
  chmod: (file, mode, callback) => fs.chmod(file, mode, settle(callback)),
  chown: (file, uid, gid, callback) => fs.chown(file, uid, gid, settle(callback)),
  unlink: (file, callback) => fs.unlink(file, settle(callback)),
  rmdir: (dir, callback) => fs.rmdir(dir, settle(callback)),
  // SFTP rename never replaces an existing file: link the new name (fails if it exists), drop the old.
  rename: (from, to, callback) => fs.link(from, to, error => error ? settle(callback)(error) : fs.unlink(from, settle(callback))),
  // posix-rename@openssh.com: atomic replace.
  ext_openssh_rename: (from, to, callback) => fs.rename(from, to, settle(callback)),
  createReadStream(file, options = {}) {
    const stream = fs.createReadStream(file, { start: options.start, end: options.end });
    const emit = stream.emit.bind(stream);
    stream.emit = (name, value, ...rest) => emit(name, name === 'error' ? sftpError(value) : value, ...rest);
    return stream;
  },
  createWriteStream(file, options = {}) {
    const stream = fs.createWriteStream(file, { flags: options.flags || 'w', mode: options.mode ?? 0o644 });
    const emit = stream.emit.bind(stream);
    stream.emit = (name, value, ...rest) => emit(name, name === 'error' ? sftpError(value) : value, ...rest);
    return stream;
  },
};

class LocalClient extends EventEmitter {
  constructor() { super(); this.children = new Set(); }

  exec(command, callback) {
    const stream = new EventEmitter();
    let child;
    try {
      child = spawn('bash', ['-c', command], { cwd: os.homedir(), detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    } catch (error) {
      process.nextTick(callback, error);
      return;
    }
    this.children.add(child);
    const group = signal => { try { process.kill(-child.pid, signal); } catch { /* already gone */ } };
    stream.stderr = child.stderr;
    stream.signal = name => group('SIG' + name);
    // Like closing an SSH channel: the command loses its terminal side (hang-up) if still running.
    stream.close = () => { if (child.exitCode === null && child.signalCode === null) group('SIGHUP'); };
    child.stdout.on('data', chunk => stream.emit('data', chunk));
    child.on('error', error => setImmediate(() => stream.emit('error', error)));   // after the callback, when someone listens
    child.on('close', (code, signal) => {
      this.children.delete(child);
      stream.emit('exit', signal ? null : code, signal || undefined);
      stream.emit('close');
    });
    process.nextTick(callback, null, stream);
  }

  close() {
    for (const child of this.children) { try { process.kill(-child.pid, 'SIGHUP'); } catch {} }
    this.children.clear();
    this.emit('close');
  }
}

class LocalSession extends EventEmitter {
  constructor() {
    super();
    this.client = new LocalClient();
    this.closed = false; this.connected = false; this.transferring = false; this.hops = [];
  }
  async connectRoute() {
    if (this.closed) throw new Error(tr('连接已关闭'));
    this.connected = true;
  }
  async sftp() {
    if (!this.connected) throw new Error(tr('SSH 已断开'));
    return localFiles;
  }
  close() {
    if (this.closed) return;
    this.connected = false; this.closed = true;
    this.client.close();
  }
}

// A route to the machine itself: one hop carrying the LOCAL mark. The mark is a Symbol so that no
// saved or imported host data (JSON) can carry it: only the terminal edition's built-in localhost
// does, and a desktop host can never be turned into "run this on the user's own computer".
const LOCAL = Symbol('opsyn.local-host');
const isLocalRoute = route => Array.isArray(route) && route.length === 1 && route[0]?.[LOCAL] === true;

module.exports = { LocalSession, LOCAL, isLocalRoute, localFiles };
