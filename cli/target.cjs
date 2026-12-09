// Which host "#" is about. By default it follows you: at opsyn's own bash prompt it is this machine;
// inside `ssh web1` (typed in opsyn's shell) it is web1. The 主机 page can pin one host instead
// (config "host": a host id; "follow" or unset to follow).
//
// Inside ssh, the "#" line is typed into the remote shell, which opsyn's bash integration cannot
// see; so opsyn follows what you type there (the desktop terminal's way: src/app/terminal-ask.js)
// and, when it cannot (history, completion), reads the line on the screen.
const { foreground, sshTarget } = require('./foreground.cjs');
const knownHosts = require('./known-hosts.cjs');
const { t } = require('./i18n.cjs');

const SAFETY = () => ({
  standard: t('标准 · 删除、停服务、改防火墙等危险操作执行前需要你确认'),
  careful: t('谨慎 · 危险操作和更多改动执行前需要你确认'),
  strict: t('严格 · 大多数改动执行前都需要你确认'),
});

function createTarget({ hosts, config, shell, machine, system }) {
  const pinned = () => {
    const id = config.get('host');
    if (!id || id === 'follow') return null;
    try { return hosts.get(id); } catch { return null; }
  };

  // The ssh session in front in opsyn's shell: { argv target, host (or null: cannot be resolved) }.
  function inSsh() {
    const target = sshTarget(foreground(shell.pid));
    if (!target || target.command) return null;   // `ssh web1 uptime` is a command, not a session
    return { target, host: target.jump ? null : hosts.resolve(target) };
  }

  return {
    pinned,
    inSsh,
    following: () => !pinned(),

    // The host for a "#" line now: { host } or { error } (said to the user, nothing starts).
    now() {
      const host = pinned();
      if (host && !host.local && !knownHosts.known(host)) return { error: t('{0} 的主机密钥还没有记录。请先在命令行执行 ssh {1} 连接一次，按提示确认指纹后再试。', host.name, host.name) };
      if (host) return { host };
      const ssh = inSsh();
      if (!ssh) return { host: hosts.get('localhost') };
      if (!ssh.host) return { error: t('无法确定 {0} 对应的主机（使用了 -J 跳板参数）。请把它写进 ~/.ssh/config（ProxyJump），或在主页「主机」里指定。', ssh.target.host) };
      if (!knownHosts.known(ssh.host)) return { error: t('{0} 的主机密钥不在 known_hosts 中（可能设置了 StrictHostKeyChecking=no 或使用了其他 known_hosts 文件），opsyn 无法核对，暂不连接。', ssh.host.name) };
      return { host: ssh.host };
    },

    // "ubuntu2204（Ubuntu 22.04）" for this machine, "web1（10.0.0.5）" for the others.
    label(host) {
      if (!host || host.local) return t('{0}（{1}）', machine, system);
      return t('{0}（{1}）', host.name, host.port && Number(host.port) !== 22 ? `${host.address}:${host.port}` : host.address);
    },
    safety: host => SAFETY()[host?.securityLevel] || SAFETY().standard,
  };
}

// The kernel's host-key check: this machine needs none (no SSH); the others must match known_hosts.
async function verifyHost(host, fingerprint) {
  if (host.local) return true;
  const result = knownHosts.check(host, fingerprint);
  if (result.ok) return true;
  const name = knownHosts.lookupName(host);
  if (result.reason === 'unknown') throw new Error(t('{0} 的主机密钥还没有记录。请先在命令行执行 ssh {1} 连接一次，按提示确认指纹后再试。', host.name, host.name));
  if (result.reason === 'revoked') throw new Error(t('{0} 出示的主机密钥已被标记为吊销（@revoked），已拒绝连接。', host.name));
  throw new Error(t('{0} 出示的主机密钥与 known_hosts 中的记录不一致，已拒绝连接。如果服务器确实更换过密钥，请先核实，再用 ssh-keygen -R {1} 删除旧记录并重新 ssh 连接一次。', host.name, name));
}

module.exports = { createTarget, verifyHost, SAFETY };
