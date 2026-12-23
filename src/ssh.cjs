const { tr } = require('./i18n.cjs');
const { Client } = require('ssh2');
const { EventEmitter } = require('node:events');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const sftpOps = require('./sftp-ops.cjs');

const call = (object, method, ...args) => new Promise((resolve, reject) => object[method](...args, (error, value) => error ? reject(error) : resolve(value)));
function remotePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || value.length > 8192) throw new Error(tr('远程路径无效'));
  return value;
}
// macOS 15 and later refuses local-network connections as "no route to host" until the person allows
// them for the app. The error says nothing of that, so it is added (the original stays in front).
function withNetworkHint(error, platform = process.platform) {
  if (platform === 'darwin' && error?.code === 'EHOSTUNREACH') error.message = tr('{0}。如果服务器在局域网里，请在“系统设置 → 隐私与安全性 → 本地网络”中允许 Opsyn，然后重试', error.message);
  return error;
}
// auth 'ssh' (the terminal edition) signs in the way OpenSSH does: the keys in ssh-agent
// (SSH_AUTH_SOCK), then the host's IdentityFile, or else the default keys in ~/.ssh. A key file that
// needs a passphrase is skipped (add it to ssh-agent with ssh-add). A password is used only when the
// person typed one for this host (cli/signin.cjs, kept in memory); it goes first then, as the keys
// were refused before it was asked for and servers count attempts.
const DEFAULT_KEYS = ['id_ed25519', 'id_ecdsa', 'id_rsa'];
function sshAuthMethods(host, { env = process.env, home = require('node:os').homedir(), password = '' } = {}) {
  const { utils } = require('ssh2');
  const methods = [];
  if (password) {
    methods.push({ type: 'password', username: host.username, password });
    // Servers that ask through PAM: one hidden prompt is the password; anything else (a one-time code) is not answered.
    methods.push({ type: 'keyboard-interactive', username: host.username, prompt: (_name, _text, _lang, prompts, finish) => finish(prompts.length === 1 && !prompts[0].echo ? [password] : []) });
  }
  if (env.SSH_AUTH_SOCK) methods.push({ type: 'agent', username: host.username, agent: env.SSH_AUTH_SOCK });
  const files = host.keyPath ? [host.keyPath] : DEFAULT_KEYS.map(name => path.join(home, '.ssh', name));
  for (const file of files) {
    let key;
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > 1024 * 1024) continue;
      key = fs.readFileSync(file);
    } catch { continue; }
    const parsed = utils.parseKey(key);
    if (parsed instanceof Error) continue;   // needs a passphrase, or not a key
    methods.push({ type: 'publickey', username: host.username, key });
  }
  if (!methods.length) throw Object.assign(new Error(tr('无法登录 {0}：没有运行中的 ssh-agent，也没有不需要口令的私钥。请先用 ssh-add 添加密钥。', host.name)), { level: 'client-authentication' });
  return methods;
}

// auth 'agent' (the desktop): only the keys held by this computer's ssh-agent. The agent signs; the
// keys never come here, are never saved, and the agent is not forwarded to the server. Opsyn does not
// start it: that is a system service. What is missing is said before the server is contacted.
const agentPath = ({ platform = process.platform, env = process.env } = {}) => env.SSH_AUTH_SOCK || (platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : '');
async function agentMethod(host, options = {}) {
  const { platform = process.platform } = options, socket = agentPath(options);
  const fail = text => { throw Object.assign(new Error(text), { level: 'client-authentication' }); };
  let keys = null;
  if (socket) keys = await new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 10000);
    require('ssh2').createAgent(socket).getIdentities((error, list) => { clearTimeout(timer); resolve(error ? null : list || []); });
  });
  if (!keys) fail(platform === 'win32'
    ? tr('这台电脑的 ssh-agent 没有运行：请在 Windows 的“服务”里启动 OpenSSH Authentication Agent，用 ssh-add 添加密钥后重试')
    : tr('没有找到运行中的 ssh-agent：请启动它，用 ssh-add 添加密钥后重试'));
  if (!keys.length) fail(tr('ssh-agent 里还没有密钥：请先用 ssh-add 添加'));
  return { type: 'agent', username: host.username, agent: socket };
}

// A server usually has several host keys. The one recorded is asked for first, as ssh does: another
// kind would look like a changed key. (Which key is accepted is not touched: verifyHost decides.)
const HOST_KEYS = { 'ssh-ed25519': ['ssh-ed25519'], 'ecdsa-sha2-nistp256': ['ecdsa-sha2-nistp256'], 'ecdsa-sha2-nistp384': ['ecdsa-sha2-nistp384'], 'ecdsa-sha2-nistp521': ['ecdsa-sha2-nistp521'], 'ssh-rsa': ['rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa'] };
function hostKeyOrder(types) {
  const first = (types || []).flatMap(type => HOST_KEYS[type] || []);
  return first.length ? [...new Set([...first, ...Object.values(HOST_KEYS).flat()])] : null;
}

// Not reached, or gone before signing in: trying again later may work. A refused sign-in, a changed
// host key and settings that are wrong are not this.
const unreached = error => error.lost === true || ['client-socket', 'client-timeout', 'client-dns'].includes(error.level);

class SSHSession extends EventEmitter {
  constructor() {
    super(); this.client = new Client(); this.closed = false; this.connected = false; this.transferring = false; this.hops = [];
    this.client.on('close', () => this.close());
    this.client.on('error', error => this.emit('fault', error.message));
  }
  async connectRoute(route, credentials, verifyHost) {
    try {
      if (!Array.isArray(route) || !route.length || route.length > 5) throw new Error(tr('连接路径无效'));
      let previous;
      for (let i = 0; i < route.length; i++) {
        const host = route[i], target = i === route.length - 1;
        if (this.closed) throw new Error(tr('连接已取消'));
        this.emit('stage', tr('{0}：{1}', target ? tr('目标主机') : tr('跳板机 ') + (i + 1), host.name));
        const peer = target ? this : new SSHSession();
        if (!target) {
          this.hops.push(peer);
          peer.on('fault', error => this.emit('fault', tr('{0}：{1}', host.name, error)));
          peer.on('status', status => { if (status === 'closed' && !this.closed) { this.emit('fault', tr('跳板机 {0} 已断开', host.name)); this.close(); } });
        }
        // Remote name resolution happens on the preceding SSH server, never locally.
        const socket = previous ? await previous.forward(host).catch(error => { throw Object.assign(error, { lost: error.reason !== 1 }); }) : undefined;   // 1: forwarding is forbidden there
        if (this.closed) { socket?.destroy(); throw new Error(tr('连接已取消')); }
        try { await peer.connect(host, credentials[host.id] || {}, fingerprint => verifyHost(host, fingerprint), socket); }
        catch (error) { socket?.destroy(); throw Object.assign(new Error(tr('{0}：{1}', host.name, error.message)), { hostId: host.id, denied: error.level === 'client-authentication', lost: unreached(error) }); }
        previous = peer;
      }
      SSHSession.observe?.(route.at(-1).id, this);
    } catch (error) { this.close(); throw error; }
  }
  forward(host) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (error, socket) => {
        if (settled) { socket?.destroy(); return; }
        settled = true; clearTimeout(timer); this.client.off('close', closed);
        if (error) reject(error); else resolve(socket);
      };
      const closed = () => done(new Error(tr('跳板机在转发期间断开')));
      const timer = setTimeout(() => done(new Error(tr('跳板机无法连接 {0}:{1}，转发超时', host.address, host.port))), 30000);
      this.client.once('close', closed);
      try { this.client.forwardOut('127.0.0.1', 0, host.address, host.port, done); } catch (error) { done(error); }
    });
  }
  async connect(host, credentials, verifyHost, socket) {
    if (this.closed) throw new Error(tr('连接已取消'));
    const client = this.client;
    let refusal = null, noKey = null;
    const options = {
      host: host.address, port: host.port, username: host.username,
      readyTimeout: 120000, keepaliveInterval: 15000, keepaliveCountMax: 3,
      ...(socket ? { sock: socket } : {}),
      ...(hostKeyOrder(host.hostKeyTypes) ? { algorithms: { serverHostKey: hostKeyOrder(host.hostKeyTypes) } } : {}),
      hostVerifier: (key, callback) => {
        const fingerprint = 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
        // A verifier that throws refuses the key and says why (the connection fails with its message).
        Promise.resolve().then(() => verifyHost(fingerprint)).then(accept => callback(!!accept), error => { refusal = error; callback(false); });
      },
    };
    if (host.auth === 'key') {
      if (host.needsKeyFile || !host.keyPath || host.keyPath === '__OPSYN_KEY_REQUIRED__') throw new Error(tr('这台主机的私钥需在本机重新选择'));
      const stat = fs.statSync(host.keyPath);
      if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error(tr('私钥文件无效或大于 1 MB'));
      options.privateKey = fs.readFileSync(host.keyPath);
      options.passphrase = credentials.passphrase || undefined;
    } else if (host.auth === 'agent') {
      options.authHandler = [await agentMethod(host)];
      if (this.closed) throw new Error(tr('连接已取消'));
    } else if (host.auth === 'ssh') {
      // Without any key the server is still reached first: a changed host key or a server that is down
      // is what is said then, not the missing key.
      try { options.authHandler = sshAuthMethods(host, { password: credentials.password || '' }); }
      catch (error) { noKey = error; options.authHandler = [{ type: 'none', username: host.username }]; }
    } else { options.password = credentials.password; }
    await new Promise((resolve, reject) => {
      // Asking again would not help: there is nothing to type.
      const refusedKeys = error => Object.assign(new Error(tr('服务器没有接受 ssh-agent 里的密钥：请把对应的公钥加到服务器，或改用其他登录方式')), { level: error.level });
      const fail = error => { cleanup(); reject(host.auth === 'agent' && error.level === 'client-authentication' && !(refusal instanceof Error) ? refusedKeys(error) : refusal instanceof Error ? refusal : noKey && error.level === 'client-authentication' ? noKey : withNetworkHint(error)); };
      const close = () => fail(Object.assign(new Error(tr('连接在认证完成前已关闭')), { lost: true }));
      // Small packets (a keystroke, a file request) leave at once, as OpenSSH does: ssh2 does not ask for it.
      const ready = () => { cleanup(); this.connected = true; this.client.setNoDelay(true); resolve(); };
      const cleanup = () => { client.off('error', fail); client.off('close', close); client.off('ready', ready); };
      client.once('error', fail); client.once('close', close); client.once('ready', ready);
      try { client.connect(options); } catch (error) { fail(error); }
    });
  }
  async shell(cols = 100, rows = 30) {
    this.stream = await new Promise((resolve, reject) => this.client.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => err ? reject(err) : resolve(stream)));
    this.stream.on('data', chunk => this.emit('data', chunk.toString('base64')));
    this.stream.stderr.on('data', chunk => this.emit('data', chunk.toString('base64')));
    this.stream.on('error', error => this.emit('fault', error.message));
    // The shell said it ended (exit, Ctrl+D, a time limit): not a lost connection. Killed, it says no code.
    this.stream.on('exit', code => { if (Number.isInteger(code)) this.ended = true; });
    this.stream.on('close', () => this.close());
    this.emit('status', 'ready');
  }
  write(data) {
    if (typeof data !== 'string' || data.length > 1024 * 1024) throw new Error(tr('终端输入过长'));
    if (!this.connected || !this.stream) throw new Error(tr('终端尚未连接'));
    this.stream.write(data);
  }
  resize(cols, rows) {
    if (![cols, rows].every(x => Number.isInteger(x) && x >= 1 && x <= 1000)) throw new Error(tr('终端尺寸无效'));
    if (this.stream && this.connected) this.stream.setWindow(rows, cols, 0, 0);
  }
  async sftp() {
    if (!this.connected) throw new Error(tr('SSH 已断开'));
    if (!this.sftpPromise) this.sftpPromise = call(this.client, 'sftp').catch(error => { this.sftpPromise = null; throw error; });
    return this.sftpPromise;
  }
  async list(directory) {
    const sftp = await this.sftp();
    const resolved = await call(sftp, 'realpath', remotePath(directory));
    const files = await call(sftp, 'readdir', resolved);
    return {
      path: resolved,
      files: files.filter(f => !['.', '..'].includes(f.filename)).map(f => ({
        name: f.filename, path: path.posix.join(resolved, f.filename),
        directory: f.attrs.isDirectory(), symlink: f.attrs.isSymbolicLink(),
        size: f.attrs.size, modified: f.attrs.mtime * 1000, ...(Number.isInteger(f.attrs.mode) ? { mode: f.attrs.mode & 0o7777 } : {}),
      })).sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)),
    };
  }
  // The nine read / write / execute bits, on this one entry; setuid, setgid and sticky stay as they are.
  async setMode(target, mode) {
    if (!Number.isInteger(mode) || mode < 0 || mode > 0o777) throw new Error(tr('权限无效'));
    const sftp = await this.sftp(), now = await call(sftp, 'stat', remotePath(target));
    await call(sftp, 'chmod', target, (now.mode & 0o7000) | mode);
  }
  async mkdir(directory) { await call(await this.sftp(), 'mkdir', remotePath(directory)); }
  // A new empty file; an existing one is never touched ('wx' fails if the path exists).
  async createFile(target) {
    const sftp = await this.sftp();
    let handle;
    try { handle = await call(sftp, 'open', remotePath(target), 'wx', { mode: 0o644 }); }
    catch (error) { throw error.code === 4 || /exist/i.test(error.message) ? new Error(tr('已存在同名文件或文件夹：{0}', path.posix.basename(target))) : error; }
    await call(sftp, 'close', handle);
  }
  // The editor: read a whole (small) file; write it back in place. Writing into the same file
  // (truncate + write) keeps its owner, permissions and hard / symbolic links; a temp file
  // renamed over it would hand the file to the login user (root editing a www-data config).
  async readFile(target, maxBytes) {
    const sftp = await this.sftp();
    const stats = await call(sftp, 'stat', remotePath(target));
    if (stats.isDirectory()) throw new Error(tr('这是文件夹'));
    if (stats.size > maxBytes) throw new Error(tr('文件超过 {0} MB，请下载后用本机软件编辑', Math.round(maxBytes / 1024 / 1024)));
    return call(sftp, 'readFile', remotePath(target));
  }
  async writeFileInPlace(target, buffer) {
    const sftp = await this.sftp();
    const handle = await call(sftp, 'open', remotePath(target), 'w');
    try {
      for (let offset = 0; offset < buffer.length; offset += 32768) {
        const chunk = buffer.subarray(offset, offset + 32768);
        await call(sftp, 'write', handle, chunk, 0, chunk.length, offset);
      }
    } finally { await call(sftp, 'close', handle).catch(() => {}); }
  }
  async mkdirp(directory) {
    return sftpOps.mkdirp(await this.sftp(), remotePath(directory));
  }
  async removeFile(target) {
    await sftpOps.removeFile(await this.sftp(), remotePath(target));
  }
  // options: { force, signal, onProgress } (see sftp-ops removeTree).
  async removeDirectory(target, options = {}) {
    return sftpOps.removeTree(await this.sftp(), remotePath(target), options);
  }
  // options: { overwrite } — an existing destination is refused by default.
  async rename(from, to, options = {}) {
    await sftpOps.renameRemote(await this.sftp(), remotePath(from), remotePath(to), options);
  }
  // Uploads a local file or directory into an existing remote directory.
  // options: { name, conflict, resolveConflict, onProgress, signal } (see sftp-ops transferTree).
  async upload(localPath, remoteDirectory, options = {}) {
    const sftp = await this.sftp();
    return sftpOps.transferTree({
      ...options,
      from: sftpOps.localAdapter(),
      to: sftpOps.remoteAdapter(sftp),
      source: localPath,
      targetDirectory: remotePath(remoteDirectory),
    });
  }
  // Downloads a remote file or directory into an existing local directory.
  async download(remoteSource, localDirectory, options = {}) {
    const sftp = await this.sftp();
    return sftpOps.transferTree({
      ...options,
      from: sftpOps.remoteAdapter(sftp),
      to: sftpOps.localAdapter(),
      source: remotePath(remoteSource),
      targetDirectory: localDirectory,
    });
  }
  async transfer(direction, local, remote, progress = () => {}) {
    if (this.transferring) throw new Error(tr('当前连接已有文件正在传输，请稍后'));
    this.transferring = true;
    let temporary, sftp;
    try {
      sftp = await this.sftp(); remotePath(remote);
      let total;
      if (direction === 'upload') {
        const stat = await fs.promises.stat(local);
        if (!stat.isFile()) throw new Error(tr('请选择单个文件'));
        total = stat.size;
        let exists = false;
        try { await call(sftp, 'lstat', remote); exists = true; } catch (error) { if (error.code !== 2) throw error; }
        if (exists) throw new Error(tr('远程同名文件已存在，请更改名称后上传'));
      } else {
        const stat = await call(sftp, 'stat', remote);
        if (!stat.isFile()) throw new Error(tr('仅支持下载普通文件'));
        total = stat.size;
      }
      let transferred = 0, last = 0;
      const meter = new Transform({ transform(chunk, encoding, callback) {
        transferred += chunk.length;
        if (Date.now() - last > 100) { last = Date.now(); progress({ transferred, total }); }
        callback(null, chunk);
      } });
      if (direction === 'upload') {
        temporary = remote + '.opsyn-' + randomUUID() + '.part';
        await pipeline(fs.createReadStream(local), meter, sftp.createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
        await call(sftp, 'rename', temporary, remote);
      } else {
        temporary = local + '.opsyn-' + randomUUID() + '.part';
        await pipeline(sftp.createReadStream(remote), meter, fs.createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
        await require('./atomic-file.cjs').rename(temporary, local);
      }
      temporary = null;
      progress({ transferred, total, done: true });
    } finally {
      if (temporary) {
        if (direction === 'upload' && this.connected) await call(sftp, 'unlink', temporary).catch(() => {});
        else if (direction !== 'upload') await fs.promises.unlink(temporary).catch(() => {});
      }
      this.transferring = false;
    }
  }
  close() {
    if (this.closed) return;
    this.connected = false; this.closed = true;
    this.client.destroy();
    for (const hop of this.hops) hop.close();
    this.emit('status', 'closed');
  }
}
module.exports = { SSHSession, remotePath, sshAuthMethods, agentMethod, agentPath, withNetworkHint };
