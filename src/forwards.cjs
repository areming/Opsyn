// Port forwarding: a port of the server brought to this computer over SSH (ssh -L). Only the person
// turns one on; assistants and connected agents have no way to. It listens on 127.0.0.1 alone, so no
// other machine can use it. The active forwards of a host share one connection of their own (saved
// fingerprint, jump hosts and sign-in as everywhere), which closes with the last of them.
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { tr } = require('./i18n.cjs');

const LOCAL_ADDRESS = '127.0.0.1';
const MAX_FORWARDS = 20;           // saved per host
const CHECK_SECONDS = 15;          // how long the server may take to reach the port

// What is saved with the host. localPort 0: any free port, chosen each time it is turned on.
function normalizeForward(input) {
  const text = (value, limit) => (typeof value === 'string' ? value.trim().slice(0, limit) : '');
  const port = value => (String(value ?? '').trim() === '' ? 0 : Number(value));
  const forward = {
    id: typeof input?.id === 'string' && /^[\w-]{1,100}$/.test(input.id) ? input.id : randomUUID(),
    name: text(input?.name, 60), remoteHost: text(input?.remoteHost, 253) || LOCAL_ADDRESS,
    remotePort: port(input?.remotePort), localPort: port(input?.localPort),
  };
  if (/[\s/\\\x00-\x1f]/.test(forward.remoteHost)) throw new Error(tr('主机地址应为 IP 或域名，不包含协议和路径'));
  if (!Number.isInteger(forward.remotePort) || forward.remotePort < 1 || forward.remotePort > 65535) throw new Error(tr('端口范围为 1–65535'));
  if (!Number.isInteger(forward.localPort) || forward.localPort < 0 || forward.localPort > 65535) throw new Error(tr('端口范围为 1–65535'));
  return forward;
}
function normalizeForwards(list) {
  if (!Array.isArray(list)) return [];
  if (list.length > MAX_FORWARDS) throw new Error(tr('每台主机最多保存 {0} 个端口转发', MAX_FORWARDS));
  const seen = new Set();
  return list.map(normalizeForward).map(forward => { while (seen.has(forward.id)) forward.id = randomUUID(); seen.add(forward.id); return forward; });
}

// Why the server did not open the connection, in words that say what to do (RFC 4254 reason codes).
function refusal(error, { remoteHost, remotePort }) {
  if (error?.reason === 1 || /administratively prohibited/i.test(error?.message || '')) return tr('服务器不允许端口转发，需要在它的 SSH 设置里允许（AllowTcpForwarding、PermitOpen）');
  if (error?.reason === 2 || /connect(?:ion)? (?:failed|refused)/i.test(error?.message || '')) return tr('服务器连不上 {0}:{1}：服务可能没有启动，或端口不对', remoteHost, remotePort);
  return tr('服务器没有接通 {0}:{1}：{2}', remoteHost, remotePort, error?.message || '');
}

class PortForwards {
  // connect(hostId, credentials, onSession): an SSHSession connected to the host; onSession gets it before it connects, to give up on it.
  constructor({ connect, notify = () => {} }) {
    this.connect = connect;
    this.notify = notify;
    this.hosts = new Map();    // hostId -> { ready: Promise<ssh>, ssh }
    this.active = new Map();   // hostId\0forwardId -> { hostId, forward, state, port, problem, server, sockets }
  }

  // { hostId: { forwardId: { state: 'connecting' | 'on' | 'off', port, problem } } }
  state() {
    const out = {};
    for (const { hostId, forward, state, port, problem } of this.active.values()) (out[hostId] ||= {})[forward.id] = { state, port, problem };
    return out;
  }
  changed() { this.notify(this.state()); }
  get(hostId, id) { return this.active.get(hostId + '\0' + id); }
  running(hostId) { return [...this.active.values()].filter(e => e.state !== 'off' && (!hostId || e.hostId === hostId)); }

  // The host's connection, one for all its forwards.
  session(hostId, credentials) {
    let entry = this.hosts.get(hostId);
    if (entry) return entry.ready;
    entry = { ssh: null };
    this.hosts.set(hostId, entry);
    entry.ready = this.connect(hostId, credentials, ssh => { entry.ssh = ssh; }).then(ssh => {
      entry.ssh = ssh;
      if (this.hosts.get(hostId) !== entry || ssh.closed) { ssh.close(); throw new Error(tr('连接已取消')); }
      ssh.on('status', status => { if (status === 'closed') this.lost(hostId, entry); });
      return ssh;
    }).catch(error => { if (this.hosts.get(hostId) === entry) this.hosts.delete(hostId); throw error; });
    return entry.ready;
  }
  lost(hostId, entry) {
    if (this.hosts.get(hostId) !== entry) return;
    this.hosts.delete(hostId);
    for (const e of this.running(hostId)) this.end(e, tr('与服务器的连接已断开'));
    this.changed();
  }

  async start(hostId, forward, credentials) {
    const before = this.get(hostId, forward.id);
    if (before && before.state !== 'off') return before.port;
    const entry = { hostId, forward, state: 'connecting', port: 0, problem: '', server: null, sockets: new Set() };
    this.active.set(hostId + '\0' + forward.id, entry);
    this.changed();
    try {
      // The port first: when it is taken there is no need to connect.
      await this.listen(entry);
      const ssh = await this.session(hostId, credentials);
      if (entry.state !== 'connecting') throw new Error(tr('连接已取消'));
      entry.ssh = ssh;
      // Tried once, so that a port nothing answers on is said now and not by the program using it.
      // It stays on either way: the service may start later.
      await this.open(entry, ssh).then(channel => channel.destroy(), () => {});
      if (entry.state !== 'connecting') throw new Error(entry.problem || tr('连接已取消'));
      entry.state = 'on';
      this.changed();
      return entry.port;
    } catch (error) {
      if (entry.state !== 'off') this.end(entry, error.message);
      this.release(hostId);
      this.changed();
      throw error;
    }
  }

  listen(entry) {
    return new Promise((resolve, reject) => {
      const server = entry.server = net.createServer({ allowHalfOpen: true }, socket => this.accept(entry, socket));
      const { localPort } = entry.forward;
      server.once('error', error => reject(error.code === 'EADDRINUSE' ? new Error(tr('本机端口 {0} 已被占用，请换一个，或留空自动选择', localPort))
        : error.code === 'EACCES' ? new Error(tr('本机端口 {0} 被系统保留或需要更高权限，请换一个，或留空自动选择', localPort)) : error));
      server.listen({ host: LOCAL_ADDRESS, port: localPort, exclusive: true }, () => { server.on('error', () => {}); entry.port = server.address().port; resolve(); });
    });
  }

  // A connection to the port as the server sees it; what went wrong is kept with the forward until one works.
  open(entry, ssh) {
    const { remoteHost, remotePort } = entry.forward;
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (error, channel) => {
        if (settled) { channel?.destroy(); return; }
        settled = true; clearTimeout(timer);
        const problem = error ? refusal(error, entry.forward) : '';
        if (entry.state !== 'off' && entry.problem !== problem) { entry.problem = problem; this.changed(); }
        if (error) reject(error); else { channel.on('error', () => {}); resolve(channel); }
      };
      const timer = setTimeout(() => done(new Error(tr('{0} 秒内没有回应', CHECK_SECONDS))), CHECK_SECONDS * 1000);
      try { ssh.client.forwardOut(LOCAL_ADDRESS, 0, remoteHost, remotePort, done); } catch (error) { done(error); }
    });
  }

  accept(entry, socket) {
    socket.on('error', () => {});
    if (!entry.ssh) { socket.destroy(); return; }   // still connecting
    entry.sockets.add(socket);
    socket.on('close', () => entry.sockets.delete(socket));
    socket.setNoDelay(true);
    this.open(entry, entry.ssh).then(channel => {
      if (socket.destroyed) { channel.destroy(); return; }
      socket.on('close', () => channel.destroy());
      channel.on('close', () => socket.destroySoon());
      socket.pipe(channel).pipe(socket);
    }, () => socket.destroy());
  }

  end(entry, problem = '') {
    entry.state = 'off'; entry.problem = problem; entry.port = 0; entry.ssh = null;
    entry.server?.close();
    for (const socket of entry.sockets) socket.destroy();
  }
  // The connection goes with the last forward that needs it.
  release(hostId) {
    if (this.running(hostId).length) return;
    const entry = this.hosts.get(hostId);
    this.hosts.delete(hostId);
    entry?.ssh?.close();
  }
  stop(hostId, id) {
    const entry = this.get(hostId, id);
    if (!entry) return;
    this.end(entry);
    this.active.delete(hostId + '\0' + id);
    this.release(hostId);
    this.changed();
  }
  stopHost(hostId) { for (const e of [...this.active.values()]) if (e.hostId === hostId) this.stop(hostId, e.forward.id); }
  close() { for (const e of [...this.active.values()]) this.stop(e.hostId, e.forward.id); }
}

module.exports = { PortForwards, normalizeForward, normalizeForwards, MAX_FORWARDS };
