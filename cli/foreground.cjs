// Where you are in opsyn's shell: at bash's own prompt, or inside an ssh session to another server
// (then "#" is about that server). Read from /proc when Enter is pressed: bash's terminal has a
// foreground process group; if its leader is ssh, its arguments say where to.
const fs = require('node:fs');
const path = require('node:path');

// The foreground program on bash's terminal as argv, or null when bash itself is in front.
function foreground(bashPid, { proc = '/proc' } = {}) {
  if (!(bashPid > 1)) return null;
  try {
    const stat = fs.readFileSync(path.join(proc, String(bashPid), 'stat'), 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');   // state ppid pgrp session tty_nr tpgid …
    const pgrp = Number(fields[2]), tpgid = Number(fields[5]);
    if (!(tpgid > 1) || tpgid === pgrp) return null;
    const argv = fs.readFileSync(path.join(proc, String(tpgid), 'cmdline'), 'utf8').split('\0').filter(Boolean);
    return argv.length ? argv : null;
  } catch { return null; }
}

// ssh's options that take a value (OpenSSH 9).
const WITH_VALUE = new Set('BbcDEeFIiJLlmOoPpQRSWw');

// { user, host, port, jump, custom, command } from ssh's argv, or null when it is not ssh to a host.
function sshTarget(argv) {
  if (!argv || path.basename(argv[0]) !== 'ssh') return null;
  const options = {};
  let i = 1, destination = null;
  for (; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') { destination = argv[++i]; break; }
    if (!arg.startsWith('-') || arg === '-') { destination = arg; break; }
    for (let j = 1; j < arg.length; j++) {
      const flag = arg[j];
      if (!WITH_VALUE.has(flag)) continue;
      const value = j + 1 < arg.length ? arg.slice(j + 1) : argv[++i];
      options[flag] = value;
      if (flag === 'o') {
        const [key, ...rest] = String(value || '').split(/[=\s]/);
        options[key.toLowerCase()] = rest.join('=');
      }
      break;
    }
  }
  if (!destination) return null;
  // user@ in the destination wins over -l, as in OpenSSH; -p wins over a port in an ssh:// URL.
  let user = options.l || options.user || '', host = destination, port = options.p || options.port || '';
  const url = destination.match(/^ssh:\/\/(?:([^@/]+)@)?(\[[^\]]+\]|[^:/]+)(?::(\d+))?\/?$/);
  if (url) { user = url[1] || user; host = url[2].replace(/^\[|\]$/g, ''); port = port || url[3] || ''; }
  else if (destination.includes('@')) { const at = destination.lastIndexOf('@'); user = destination.slice(0, at); host = destination.slice(at + 1); }
  return {
    user, host, port: port ? Number(port) : 0,
    jump: options.J || options.proxyjump || '',
    // Options that lead the same name somewhere else than ~/.ssh/config says.
    custom: [['F', '-F'], ['hostname', '-o HostName'], ['proxycommand', '-o ProxyCommand']].find(([key]) => options[key])?.[1] || '',
    command: argv.slice(i + 1).join(' '),
  };
}

module.exports = { foreground, sshTarget };
