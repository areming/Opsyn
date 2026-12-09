// The hosts the assistant can work on. This test build has the built-in localhost only: the machine
// Opsyn runs on, reached without SSH (src/local-session.cjs). Hosts from ~/.ssh/config come next.
// localhost is 谨慎 (careful) by default: a mistake lands on the machine you are sitting at.
const fs = require('node:fs');
const os = require('node:os');
const { LOCAL } = require('../src/local-session.cjs');

function systemName() {
  try { return fs.readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="?([^"\n]*)"?/m)?.[1] || os.type(); }
  catch { return os.type(); }
}

function createHosts() {
  const localhost = {
    id: 'localhost', name: 'localhost', address: '127.0.0.1', port: 0, username: os.userInfo().username,
    auth: 'local', group: '', tags: '', color: '', keyPath: '', jumpHostId: '',
    [LOCAL]: true, local: true, securityLevel: 'careful', operatingSystem: { name: systemName() },
  };
  const all = [localhost];
  const get = id => {
    const host = all.find(h => h.id === id);
    if (!host) throw new Error(`no host ${id}`);
    return host;
  };
  return {
    get,
    list: () => all.map(h => ({ ...h, hasPassword: false })),
    route: id => [get(id)],
    password: () => '',
  };
}

module.exports = { createHosts, systemName };
