// The way out for requests to the model service: through the proxy this computer is set to use, as a
// browser's go. Where the service can only be reached that way, the assistant would not work without it.
//
// - Who knows the proxy is told by the app (useProxy). The desktop asks Electron, which has the system's
//   settings, exceptions and scripts; the terminal edition reads https_proxy, all_proxy and no_proxy, as
//   curl does.
// - HTTPS only, in a tunnel: the proxy sees where it goes, never the key or what is said. Plain http and
//   addresses inside this network go direct.
// - Whatever a proxy fails at (its program is closed and the setting left behind, it wants a sign-in, its
//   own way out is broken), it fails before the request is sent: that goes direct, as if none were set.
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const { isPublic } = require('../agent-network.cjs');

const ANSWER_MS = 8000;                  // for the tunnel, and for the secure connection in it
const FIND_MS = 3000;                    // for the system to say which proxy (looking for a script may take long)
const SLOW_MS = 2000, REST_MS = 300000;  // one that took this long to fail is left alone for a while

let find = null;
const ways = new Map();    // one for each proxy

// finder(url): a proxy as a PAC file names it ("PROXY 127.0.0.1:7890; DIRECT"), or as fromEnvironment does.
function useProxy(finder) { find = finder; ways.clear(); }

const bare = host => host.replace(/^\[|\]$/g, '');
const inside = host => (net.isIP(bare(host)) ? !isPublic(bare(host)) : !host.includes('.') || /\.(?:local|lan|internal|home|localdomain)$/i.test(host));

function fromPac(text) {
  for (const entry of String(text || '').split(';')) {
    const [, word = '', host, port] = /^\s*(\w+)(?:\s+(.+):(\d+))?\s*$/.exec(entry) || [];
    if (/^DIRECT$/i.test(word)) return null;
    const kind = /^(?:PROXY|HTTP)$/i.test(word) ? 'http' : /^SOCKS5?$/i.test(word) ? 'socks5' : '';
    if (kind && host) return { kind, host: bare(host), port: Number(port), auth: '' };
  }
  return null;
}

// The variables curl, git and others go by.
function fromEnvironment(env) {
  const value = name => env[name] || env[name.toUpperCase()] || '';
  return url => {
    const except = value('no_proxy').split(/[\s,]+/).filter(Boolean).map(name => name.toLowerCase().replace(/^\*?\./, '').replace(/:\d+$/, ''));
    if (except.some(name => name === '*' || url.hostname === name || url.hostname.endsWith('.' + name))) return null;
    const given = value('https_proxy') || value('all_proxy');
    if (!given) return null;
    let proxy;
    try { proxy = new URL(/^[a-z][\w+.-]*:\/\//i.test(given) ? given : 'http://' + given); } catch { return null; }
    const kind = proxy.protocol === 'http:' ? 'http' : /^socks5h?:$/.test(proxy.protocol) ? 'socks5' : '';
    if (!kind || !proxy.hostname) return null;
    const auth = proxy.username ? decodeURIComponent(proxy.username) + ':' + decodeURIComponent(proxy.password) : '';
    return { kind, host: bare(proxy.hostname), port: Number(proxy.port) || (kind === 'http' ? 80 : 1080), auth };
  };
}

// The agent for a request to url, or undefined: direct.
async function wayTo(url) {
  if (!find || url.protocol !== 'https:' || inside(url.hostname)) return undefined;
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(resolve, FIND_MS, null); });
  const found = await Promise.race([Promise.resolve().then(() => find(url)), late]).catch(() => null).finally(() => clearTimeout(timer));
  const proxy = typeof found === 'string' ? fromPac(found) : found;
  if (!proxy) return undefined;
  const key = JSON.stringify(proxy);
  if (!ways.has(key)) ways.set(key, new Way(proxy));
  return ways.get(key);
}

// Its sockets carry direct: true when the proxy was passed by.
class Way extends https.Agent {
  constructor(proxy) {
    super({ keepAlive: true, scheduling: 'lifo', timeout: 5000 });   // as Node's own agent
    this.proxy = proxy;
    this.name = `${proxy.host}:${proxy.port}`;
    this.resting = 0;
  }
  createConnection(options, made) {
    const direct = () => made(null, Object.assign(super.createConnection(options), { direct: true }));
    if (this.resting > Date.now()) return void direct();
    const since = Date.now();
    tunnel(this.proxy, options.host, options.port)
      .then(socket => secured(super.createConnection({ ...options, socket })))
      .then(socket => made(null, socket), () => {
        if (Date.now() - since > SLOW_MS) this.resting = Date.now() + REST_MS;
        direct();
      });
  }
}

function secured(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => socket.destroy(new Error('no answer')), ANSWER_MS);
    socket.once('secureConnect', () => { clearTimeout(timer); resolve(socket); });
    socket.once('error', reject);
    socket.once('close', () => { clearTimeout(timer); reject(new Error('closed')); });
  });
}

// A connection to host:port through the proxy.
function tunnel(proxy, host, port) {
  return proxy.kind === 'http' ? connectTunnel(proxy, `${net.isIPv6(host) ? `[${host}]` : host}:${port}`) : socksTunnel(proxy, host, port);
}

function connectTunnel(proxy, place) {
  return new Promise((resolve, reject) => {
    const headers = { Host: place, ...(proxy.auth ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(proxy.auth).toString('base64') } : {}) };
    const request = http.request({ host: proxy.host, port: proxy.port, method: 'CONNECT', path: place, agent: false, headers });
    const timer = setTimeout(() => request.destroy(new Error('no answer')), ANSWER_MS);
    const refuse = (response, socket) => { clearTimeout(timer); socket.destroy(); reject(new Error('HTTP ' + response.statusCode)); };
    request.once('connect', (response, socket) => {
      if (response.statusCode !== 200) return refuse(response, socket);
      clearTimeout(timer);
      resolve(socket);
    });
    request.once('response', response => refuse(response, response.socket));   // not a proxy
    request.once('error', error => { clearTimeout(timer); reject(error); });
    request.end();
  });
}

async function socksTunnel(proxy, host, port) {
  const socket = net.connect(proxy.port, proxy.host);
  const timer = setTimeout(() => socket.destroy(new Error('no answer')), ANSWER_MS);
  let fail;
  const failed = new Promise((_, reject) => { fail = reject; });
  failed.catch(() => {});
  const closed = () => fail(new Error('closed'));
  socket.once('error', fail); socket.once('close', closed);
  const take = size => Promise.race([failed, new Promise(resolve => {
    const look = () => { const bytes = socket.read(size); if (bytes) { socket.off('readable', look); resolve(bytes); } };
    socket.on('readable', look);
    look();
  })]);
  try {
    const [user, password] = [proxy.auth.split(':')[0], proxy.auth.slice(proxy.auth.indexOf(':') + 1)].map(part => Buffer.from(part));
    socket.write(Buffer.from(proxy.auth ? [5, 2, 0, 2] : [5, 1, 0]));
    const [version, method] = await take(2);
    if (version !== 5 || ![0, 2].includes(method)) throw new Error('not taken');
    if (method === 2) {
      socket.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([password.length]), password]));
      if ((await take(2))[1] !== 0) throw new Error('sign-in refused');
    }
    const name = Buffer.from(host), number = Buffer.alloc(2);
    number.writeUInt16BE(Number(port));
    socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, number]));   // the name: looked up at the other end
    const [, code, , type] = await take(4);
    await take((type === 1 ? 4 : type === 4 ? 16 : (await take(1))[0]) + 2);
    if (code) throw new Error('SOCKS ' + code);
    socket.off('error', fail); socket.off('close', closed);
    return socket;
  } catch (error) { socket.destroy(); throw error; }
  finally { clearTimeout(timer); }
}

module.exports = { useProxy, fromEnvironment, wayTo };
