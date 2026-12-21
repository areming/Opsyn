// Which commands only look (P49). Used where a wrong "yes" would weaken a safeguard: a command is an
// observation only when every part of it is a known read-only program used in a read-only way, and
// nothing is written. Anything not recognised counts as a change. A wrong "no" only costs the model
// one more check.
//
// Users: completion needs an observation after the last change on each host (invariant 6), read-only
// calls may run side by side, and read-only calls planned before the user spoke still run (invariant 5).

// Programs that never change anything, whatever their arguments.
const ALWAYS = new Set([
  'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'zgrep', 'zcat', 'wc', 'ls', 'stat', 'file', 'du', 'df',
  'free', 'uptime', 'uname', 'id', 'whoami', 'groups', 'ps', 'pgrep', 'ss', 'netstat', 'lsof', 'lsblk', 'findmnt',
  'echo', 'printf', 'true', 'false', 'test', '[', 'which', 'type', 'readlink', 'realpath', 'basename', 'dirname',
  'cut', 'tr', 'jq', 'md5sum', 'sha1sum', 'sha256sum', 'sha512sum', 'cksum', 'diff', 'cmp', 'comm', 'column',
  'nl', 'od', 'xxd', 'hexdump', 'strings', 'base64', 'getent', 'dig', 'nslookup', 'host', 'tree', 'nproc',
  'lscpu', 'lspci', 'lsusb', 'who', 'w', 'last', 'lastlog', 'vmstat', 'iostat', 'mpstat', 'printenv', 'sleep',
  'cd', 'pwd', 'getenforce', 'sestatus', 'tac', 'rev', 'fold', 'expand', 'paste', 'join', 'seq', 'yes', 'expr',
]);

// Subcommands that only look, for programs that can also change things.
const LOOKING = {
  systemctl: /^(?:status|is-active|is-enabled|is-failed|is-system-running|show|cat|list-units|list-unit-files|list-timers|list-sockets|list-dependencies|list-jobs|get-default|--version)$/,
  docker: /^(?:ps|logs|inspect|images|version|info|top|port|history|events|stats|diff)$/,
  podman: /^(?:ps|logs|inspect|images|version|info|top|port|history|stats|diff)$/,
  timedatectl: /^(?:status|show|list-timezones)$/,
  hostnamectl: /^(?:status)$/,
  loginctl: /^(?:list-sessions|list-users|show-session|show-user|session-status|user-status)$/,
  apt: /^(?:list|policy|show|search|depends|rdepends)$/,
  'apt-cache': /^(?:policy|show|search|depends|rdepends|showpkg|madison)$/,
  dnf: /^(?:list|info|repolist|search|provides|history)$/,
  yum: /^(?:list|info|repolist|search|provides|history)$/,
  pip: /^(?:list|show|freeze|check)$/,
  pip3: /^(?:list|show|freeze|check)$/,
  npm: /^(?:ls|list|view|outdated|--version|-v)$/,
  git: /^(?:status|log|diff|show|rev-parse|describe|ls-files|blame|shortlog)$/,
  ufw: /^(?:status|version|show)$/,
  pm2: /^(?:list|ls|status|describe|show|jlist|logs)$/,
  kubectl: /^(?:get|describe|logs|top|version|explain|api-resources)$/,
};
// Second-level subcommands (docker compose ps, docker image ls …).
const NESTED = {
  compose: /^(?:ps|logs|config|images|ls|top|version)$/,
  image: /^(?:ls|list|inspect|history)$/,
  container: /^(?:ls|list|inspect|logs|top|port|diff|stats)$/,
  network: /^(?:ls|list|inspect)$/,
  volume: /^(?:ls|list|inspect)$/,
  system: /^(?:df|info)$/,
};

const words = segment => segment.match(/'[^']*'|"(?:[^"\\]|\\.)*"|\S+/g) || [];
const unquote = word => word.replace(/^'(.*)'$/s, '$1').replace(/^"(.*)"$/s, '$1');
const flags = args => args.filter(a => a.startsWith('-'));
const positional = args => args.filter(a => !a.startsWith('-'));
const hasFlag = (args, ...names) => args.some(a => names.some(n => a === n || a.startsWith(n + '=')));
// A short-option cluster such as -sSo holds the letter.
const cluster = (args, letter) => args.some(a => /^-[a-zA-Z]+$/.test(a) && a.includes(letter));

function subcommandLooks(name, args) {
  const rest = positional(args);
  const pattern = LOOKING[name];
  const first = rest[0] ?? (args.includes('--version') ? '--version' : args.includes('-v') ? '-v' : '');
  if (name === 'docker' || name === 'podman') {
    if (NESTED[first]) return NESTED[first].test(rest[1] || '') && !(rest[1] === 'stats' && !args.includes('--no-stream'));
    if (first === 'stats' || first === 'events') return args.includes('--no-stream') || first === 'events' && hasFlag(args, '--until');
  }
  return pattern.test(first);
}

// One simple command (no separators left), already split into words.
function looks(list) {
  let w = list.map(unquote);
  // Wrappers that run the rest unchanged.
  for (;;) {
    if (/^\w+=/.test(w[0] || '')) { w = w.slice(1); continue; }
    if (w[0] === 'sudo' && !/^-/.test(w[1] || '')) { w = w.slice(1); continue; }
    if (w[0] === 'sudo' && w[1] === '-n') { w = w.slice(2); continue; }
    if (w[0] === 'timeout' && /^\d+[smh]?$/.test(w[1] || '')) { w = w.slice(2); continue; }
    if (w[0] === 'nice' || w[0] === 'env' && w.length > 1 && !/^-/.test(w[1])) { w = w.slice(1); continue; }
    if (w[0] === 'command' && (w[1] === '-v' || w[1] === '-V')) return true;
    break;
  }
  if (!w.length) return true;
  // Shell keywords around simple commands: for x in …; do …; done, if …; then …; fi.
  while (/^(?:do|then|else|elif|if|while|until|!|\{|\}|time)$/.test(w[0])) { w = w.slice(1); if (!w.length) return true; }
  if (/^(?:done|fi|\})$/.test(w[0]) && w.length === 1) return true;
  if (w[0] === 'for') return w[2] === 'in' || w.length === 2;
  const name = w[0].replace(/^.*\//, '');
  const args = w.slice(1);

  if (ALWAYS.has(name)) return true;
  if (LOOKING[name]) return subcommandLooks(name, args);
  switch (name) {
    case 'hostname': return positional(args).length === 0;
    case 'date': return !hasFlag(args, '-s', '--set') && !cluster(args, 's');
    case 'mount': return args.length === 0;
    case 'sort': return !hasFlag(args, '-o', '--output') && !cluster(args, 'o');
    case 'uniq': return positional(args).length <= 1;
    case 'find': return !args.some(a => /^-(?:delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/.test(a));
    case 'journalctl': return !args.some(a => /^--(?:rotate|vacuum-\w+|flush|sync|relinquish-var|setup-keys|update-catalog)/.test(a));
    case 'sed': {
      if (args.some(a => /^-[a-zA-Z]*i|^--in-place/.test(a))) return false;
      return !args.some(a => /(?:^|[;{}\n])\s*[we]\b|\/[gpiImM0-9]*w\s|\/[gpiImM0-9]*e\b/.test(a));
    }
    case 'awk': case 'gawk': case 'mawk':
      return !args.some(a => /system\s*\(|>|\||getline|fflush|close\s*\(/.test(a));
    case 'curl': {
      if (args.some(a => /^-[a-zA-Z]*[dFTO]/.test(a) && /^-[a-zA-Z]+$/.test(a))) return false;
      if (hasFlag(args, '--data', '--data-raw', '--data-binary', '--data-urlencode', '--form', '--upload-file', '--remote-name', '--remote-name-all', '--json')) return false;
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (/^-[a-zA-Z]*X$/.test(a) || a === '--request') { if (!/^(?:GET|HEAD)$/i.test(args[i + 1] || '')) return false; }
        else if (/^-[a-zA-Z]*X./.test(a)) { if (!/X(?:GET|HEAD)$/i.test(a)) return false; }
        else if (/^--request=/.test(a) && !/=(?:GET|HEAD)$/i.test(a)) return false;
        if (/^-[a-zA-Z]*o$/.test(a) || a === '--output') { if (args[i + 1] !== '/dev/null') return false; }
        else if (/^-[a-zA-Z]*o./.test(a) && !/o\/dev\/null$/.test(a)) return false;
        else if (/^--output=/.test(a) && a !== '--output=/dev/null') return false;
      }
      return true;
    }
    case 'wget': return hasFlag(args, '--spider') || args.some((a, i) => (/^-[a-zA-Z]*O$/.test(a) || a === '--output-document') && args[i + 1] === '-') || args.some(a => /^-[a-zA-Z]*O-$/.test(a) || a === '--output-document=-');
    case 'nginx': return args.length > 0 && args.every((a, i) => /^-(?:t|T|v|V|q)+$/.test(a) || (args[i - 1] === '-c' || a === '-c')) && args.some(a => /^-[tTvVq]*[tTvV]/.test(a));
    case 'sshd': return args.some(a => a === '-t' || a === '-T') && !args.some(a => !/^-[tTf]$/.test(a) && args[args.indexOf(a) - 1] !== '-f');
    case 'apachectl': case 'apache2ctl': return /^(?:-t|configtest|-S|-M|-v|-V)$/.test(args[0] || '');
    case 'visudo': return args.includes('-c');
    case 'crontab': return args.length === 1 && args[0] === '-l' || args.length === 3 && args[0] === '-l' && args[1] === '-u' || args.length === 3 && args[0] === '-u' && args[2] === '-l';
    case 'dpkg': return /^(?:-l|-L|-s|-S|--list|--listfiles|--status|--search|--get-selections|--print-architecture)$/.test(args[0] || '') || args[0] === '-l' ;
    case 'rpm': return /^-q[a-zA-Z]*$/.test(args[0] || '');
    case 'ip': return !args.some(a => /^(?:add|del|delete|set|flush|change|replace|append|prepend|save|restore|monitor)$/.test(a));
    case 'iptables': case 'ip6tables':
      return args.some(a => /^-[a-zA-Z]*[SL]/.test(a) || a === '--list' || a === '--list-rules') && !args.some(a => /^-[a-zA-Z]*[AIDRFXPNZE]/.test(a) || /^--(?:append|insert|delete|replace|flush|delete-chain|policy|new-chain|zero|rename-chain)/.test(a));
    case 'nft': return /^(?:list|describe)$/.test(positional(args)[0] || '');
    case 'firewall-cmd': return args.every(a => /^--(?:state|list|get|query|info|zone=|permanent)/.test(a)) && args.length > 0;
    case 'openssl': return !hasFlag(args, '-out', '-keyout') && /^(?:s_client|x509|version|verify|crl|req|rsa|ec|pkey|asn1parse|ciphers)$/.test(args[0] || '') && (args[0] !== 'req' && args[0] !== 'rsa' && args[0] !== 'ec' && args[0] !== 'pkey' || args.includes('-noout') || args.includes('-text'));
    case 'ping': return cluster(args, 'c') || hasFlag(args, '-c');
    case 'traceroute': case 'tracepath': case 'mtr': return true;
    case 'nc': case 'ncat': return cluster(args, 'z');
    case 'dmesg': return !args.some(a => /^-[a-zA-Z]*[cCDEn]|^--(?:clear|read-clear|console-off|console-on|console-level)/.test(a));
    case 'sysctl': return !args.some(a => /^-[a-zA-Z]*w|^--write|=|^-p|^--load|^--system/.test(a));
    case 'top': return cluster(args, 'b');
    case 'tar': {
      // Listing, or extracting to standard output only.
      const modes = (args[0] || '').replace(/^-/, '');
      const letters = /^[a-zA-Z]+$/.test(modes) ? modes : '';
      if (/[cruA]/.test(letters) || hasFlag(args, '--create', '--append', '--update', '--delete', '--concatenate')) return false;
      const list = letters.includes('t') || hasFlag(args, '--list');
      const toStdout = letters.includes('x') && letters.includes('O') || hasFlag(args, '--to-stdout') || args.includes('-O');
      return list || toStdout;
    }
    default: return false;
  }
}

// Split a command line into simple commands. Returns null when it holds something that cannot be
// judged statically (command substitution, process substitution, heredocs) or writes a file.
function segments(command) {
  const parts = [];
  let current = '', quote = '';
  for (let i = 0; i < command.length; i++) {
    const c = command[i], next = command[i + 1];
    if (quote) {
      if (c === '\\' && quote === '"') { current += c + (next ?? ''); i++; continue; }
      if (c === quote) quote = '';
      current += c;
      continue;
    }
    if (c === '\\') { current += c + (next ?? ''); i++; continue; }
    if (c === "'" || c === '"') { quote = c; current += c; continue; }
    if (c === '#' && (i === 0 || /\s/.test(command[i - 1]))) { while (i < command.length && command[i] !== '\n') i++; i--; continue; }
    if (c === '<' && next === '<') return null;                    // heredoc / herestring
    if ((c === '<' || c === '>') && next === '(') return null;      // process substitution
    if (c === '>' || (c === '&' && next === '>')) {
      // Only redirections into /dev/null or onto another descriptor are allowed.
      const rest = command.slice(i).match(/^&?>>?\s*(&\d|\/dev\/null\b)/);
      if (!rest) return null;
      current = current.replace(/\d+$/, '');                         // the descriptor number of "2>"
      i += rest[0].length - 1;
      continue;
    }
    if (c === '&' && next === '&' || c === '|' && next === '|') { parts.push(current); current = ''; i++; continue; }
    if (c === ';' || c === '|' || c === '&' || c === '\n' || c === '(' || c === ')') { parts.push(current); current = ''; continue; }
    current += c;
  }
  if (quote) return null;
  parts.push(current);
  return parts.map(p => p.trim()).filter(Boolean);
}

function isReadOnly(command) {
  const text = String(command || '');
  if (!text.trim() || text.length > 20000) return false;
  if (/\$\(|`/.test(text)) return false;                             // command substitution, even quoted
  const parts = segments(text);
  if (!parts) return false;
  return parts.every(part => looks(words(part)));
}

module.exports = { isReadOnly };
