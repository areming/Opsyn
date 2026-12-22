// MCP in the terminal edition: other agents (Claude Code and the like) hand server work to Opsyn
// while an opsyn process runs. It is the desktop's delegation service (src/delegate.cjs) on this
// process's kernel: 127.0.0.1 only, a token, no browsers; risky steps are answered by whoever asked.
//
// Turned on in 「MCP」 (kept in the data folder); from then on every opsyn serves it while it runs,
// and quitting stops it. Opsyn installs no service of its own: `opsyn mcp serve` is there for a
// tmux window or a systemd user unit the person sets up.
//
// Several opsyn processes at once are normal: the first one listens; the others see the port taken
// by an Opsyn ("由另一个 opsyn 提供") and keep trying quietly, so one of them takes over when it ends.
const fs = require('node:fs');
const http = require('node:http');
const { Delegation } = require('../src/delegate.cjs');
const { SSHSession } = require('../src/ssh.cjs');
const knownHosts = require('./known-hosts.cjs');
const { t } = require('./i18n.cjs');

const RETRY_MS = 3000;

// Is an Opsyn answering on port? (Its MCP endpoint refuses a request without the token with 401 and
// "WWW-Authenticate: Bearer".)
function opsynOn(port) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/mcp', headers: { host: `127.0.0.1:${port}` }, timeout: 1500 }, res => {
      res.resume();
      resolve(res.statusCode === 401 && /bearer/i.test(String(res.headers['www-authenticate'] || '')));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

function createMcp({ dir, agent, hosts, verify, vault, onChange = () => {}, always = false }) {
  const changed = () => onChange();
  const delegation = new Delegation({
    dataPath: dir, agent, vault,
    hosts: {
      list: () => { hosts.refresh?.(); return hosts.list(); },   // edited since: ~/.ssh/config is the person's
      route: id => hosts.route(id),
      known: host => !!host.local || knownHosts.known(host),
      // The hosts are ~/.ssh/config: the person adds and changes them (主机 page or an editor).
      save: () => { throw new Error(t('终端版的主机在 ~/.ssh/config 里：请用户在 opsyn 的「主机」页添加或修改，或直接编辑该文件。')); },
      remove: () => { throw new Error(t('终端版的主机在 ~/.ssh/config 里：请用户在 opsyn 的「主机」页删除，或直接编辑该文件。')); },
    },
    // Transfers the agent runs itself: a session of its own, signed in the OpenSSH way, host keys
    // from known_hosts. This machine is not reached over SSH.
    connect: async hostId => {
      if (hostId === 'localhost') throw new Error(t('本机不经过 SSH 传输文件，请直接在本机复制。'));
      const ssh = new SSHSession();
      ssh.on('fault', () => {});
      try { await ssh.connectRoute(hosts.route(hostId), {}, verify); return ssh; }
      catch (error) { ssh.close(); throw error; }
    },
    onChange: changed, always,
  });
  delegation.listenTries = 1;   // retried here, for as long as it is on

  let other = false;   // the port is held by another Opsyn
  let timer = null;
  const on = () => delegation.on;

  async function start() {
    clearTimeout(timer);
    if (!on() || delegation.server) return;
    if (always && !fs.existsSync(delegation.file)) delegation.writeConfig();   // the token printed at start stays the same next time
    delegation.current();   // the token and the setting as another opsyn may have changed them
    if (!on()) { other = false; changed(); return; }
    await delegation.listen();
    if (delegation.server) { other = false; delegation.takeOver(); changed(); return; }
    const port = delegation.portOverride ?? delegation.config.port;
    other = await opsynOn(port);
    changed();
    timer = setTimeout(start, RETRY_MS);
    timer.unref?.();
  }

  return {
    delegation,
    start,
    // Only the one that serves works off the queue: the others read the same records.
    changed: () => { if (delegation.server) delegation.changed(); },
    // { on, serving, other, port, link, error, commands, activity }
    info() {
      const info = delegation.info();
      return { ...info, on: on(), serving: !!delegation.server, other: !delegation.server && other };
    },
    async setEnabled(value) {
      clearTimeout(timer);
      await delegation.setEnabled(value);
      if (value && delegation.server) delegation.takeOver();
      if (value) await start();
      else other = false;
      changed();
    },
    rotate: () => delegation.rotate(),
    async close() { clearTimeout(timer); await delegation.close().catch(() => {}); },
  };
}

module.exports = { createMcp, opsynOn };
