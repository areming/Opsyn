// The hosts the assistant can work on: the machine opsyn runs on (localhost, reached without SSH,
// src/local-session.cjs) and the hosts in ~/.ssh/config (read at start and when the 主机 page
// opens; the 主机 page adds, changes and removes hosts there, cli/ssh-config-edit.cjs). A server
// you ssh to that is not in the config is added for the session as you go, with the config's
// defaults (Host * …) applied, as ssh does.
//
// Sign-in is OpenSSH's (auth 'ssh': ssh-agent, IdentityFile, default keys; src/ssh.cjs); host keys
// are checked against known_hosts (cli/known-hosts.cjs). No server password is kept on
// disk (cli/signin.cjs holds the ones typed for 助手 in memory).
// localhost is 谨慎 (careful): a mistake lands on the machine you are sitting at; the others 标准.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LOCAL } = require('../src/local-session.cjs');
const { parseSshConfig, ID_PREFIX } = require('../src/ssh-config.cjs');
const { connectionRoute } = require('../src/store.cjs');
const knownHosts = require('./known-hosts.cjs');

function systemName() {
  try { return fs.readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="?([^"\n]*)"?/m)?.[1] || os.type(); }
  catch { return os.type(); }
}

// A host as the kernel wants it, from an ssh-config entry. Its id is its name ("web1", or
// "root@web1:2222" for a jump-host variant): the model is shown both and may use either, and the
// kernel only accepts ids of the conversation's hosts. ("localhost" in the config keeps the prefix.)
const plainId = id => (id && id.startsWith(ID_PREFIX) && id !== ID_PREFIX + 'localhost' ? id.slice(ID_PREFIX.length) : id);
const fromConfig = entry => ({
  ...entry, id: plainId(entry.id), jumpHostId: plainId(entry.jumpHostId),
  auth: 'ssh', group: '', color: '', securityLevel: 'standard', operatingSystem: null,
});

// config: opsyn's settings, where each host's chosen security level is kept ("levels": { id: level });
// without one a host keeps its default.
const LEVELS = ['standard', 'careful', 'strict'];
function createHosts({ home = os.homedir(), configFile = path.join(home, '.ssh', 'config'), config = null, keyTypes = knownHosts.types } = {}) {
  const chosen = () => config?.get('levels') || {};
  const withLevel = host => { const level = chosen()[host.id]; host.securityLevel = LEVELS.includes(level) ? level : host.local ? 'careful' : 'standard'; return host; };
  const localhost = {
    id: 'localhost', name: 'localhost', address: '127.0.0.1', port: 0, username: os.userInfo().username,
    auth: 'local', group: '', tags: '', color: '', keyPath: '', jumpHostId: '',
    [LOCAL]: true, local: true, securityLevel: 'careful', operatingSystem: { name: systemName() },
  };
  withLevel(localhost);
  let configured = [];   // from ~/.ssh/config
  let readAt = 0;
  const added = [];      // servers you went to that the config does not name
  const configText = () => { try { return fs.readFileSync(configFile, 'utf8'); } catch { return ''; } };
  const parse = (extra = '') => {
    try { return parseSshConfig(configText() + extra, { homeDir: home, file: configFile }).hosts.map(fromConfig).map(withLevel); }
    catch { return []; }
  };

  const all = () => [localhost, ...configured, ...added];
  const get = id => {
    const host = all().find(h => h.id === id);
    if (!host) throw new Error(`no host ${id}`);
    return withLevel(host);   // as chosen now, also in another opsyn
  };

  const hosts = {
    home,
    file: configFile,
    get,
    list: () => all().map(h => ({ ...withLevel(h), hasPassword: false })),
    // hostKeyTypes: the kinds of key known_hosts has for it, asked for first as ssh does (src/ssh.cjs).
    route: id => (id === 'localhost' ? [localhost] : connectionRoute(all(), id).map(h => ({ ...h, hostKeyTypes: keyTypes(h) }))),
    password: () => '',
    configured: () => configured,
    reload() { readAt = Date.now(); configured = parse(); },
    refresh() { if (Date.now() - readAt > 2000) hosts.reload(); },
    // A host's security level, kept in opsyn's settings; the kernel reads it at every step.
    setLevel(id, level) {
      if (!LEVELS.includes(level)) throw new Error(`bad level ${level}`);
      const host = get(id);
      config?.set('levels', { ...chosen(), [id]: level });
      host.securityLevel = level;
      return host;
    },

    // Whether a conversation's host is there; one gone to by its address in an earlier opsyn is looked up again.
    has(id) {
      if (all().some(h => h.id === id)) return true;
      const m = /^(?:([^@]+)@)?(.+?)(?::(\d+))?$/.exec(id.replace(/^ssh:/, ''));
      return !!m && hosts.resolve({ host: m[2], user: m[1] || '', port: Number(m[3]) || 0 })?.id === id;
    },

    // The host for `ssh [user@]name [-p port]` typed in the shell: the config's entry for name (as
    // ssh would resolve it, Host * defaults included), with user and port from the command line.
    resolve({ host: name, user = '', port = 0 }) {
      if (!name || /[\s#"']/.test(name)) return null;
      const entry = parse(`\nHost ${name}\n`).find(h => h.name.toLowerCase() === name.toLowerCase());
      if (!entry) return null;
      const host = { ...entry, username: user || entry.username, port: port || entry.port };
      const same = h => h.address === host.address && Number(h.port) === Number(host.port) && h.username === host.username && h.jumpHostId === host.jumpHostId;
      const existing = all().find(h => h.id !== 'localhost' && same(h));
      if (existing) return existing;
      host.name = user || port ? `${host.username}@${name}${port ? ':' + port : ''}` : name;
      host.id = all().some(h => h.id === host.name) ? `ssh:${host.username}@${name}:${host.port}` : host.name;   // the name, as for config hosts
      withLevel(host);
      added.push(host);
      return host;
    },
  };
  hosts.reload();
  return hosts;
}

module.exports = { createHosts, systemName, LEVELS };
