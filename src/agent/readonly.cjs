// Which commands only look (P49). Used where a wrong "yes" would weaken a safeguard: a command is an
// observation only when every part of it is a known read-only program used in a read-only way, and
// nothing is written. Anything not recognised counts as a change. A wrong "no" only costs the model
// one more check.
//
// Users: completion needs an observation after the last change on each host (invariant 6), read-only
// calls may run side by side, and read-only calls planned before the user spoke still run (invariant 5).

const { parse, afterOptions } = require('./shell.cjs');

// Programs that never change anything, whatever their arguments (the few options that do: WRITING below).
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

// The words of one simple command as the program gets them, quotes removed.
function words(segment) {
  const commands = parse(segment);
  return commands.length > 1 ? null : commands[0]?.words || [];
}
// Words of the segment the shell puts a variable into ($x outside single quotes): what they will hold is not known.
const variable = segment => new Set((segment.match(/(?:'[^']*'|"(?:[^"\\]|\\.)*"|\\.|[^\s'"\\])+/g) || []).filter(raw => /\$[\w{@*]/.test(raw.replace(/'[^']*'/g, ''))).map(raw => words(raw)?.[0]));
const positional = args => args.filter(a => !a.startsWith('-'));
const hasFlag = (args, ...names) => args.some(a => names.some(n => a === n || a.startsWith(n + '=')));
// A short-option cluster such as -sSo holds the letter.
const cluster = (args, letter) => args.some(a => /^-[a-zA-Z]+$/.test(a) && a.includes(letter));

// Options with which an otherwise harmless program writes, runs something or changes state.
const WRITING = {
  date: args => args.some((a, i) => !/^[-+]/.test(a) && !/^(?:-[a-zA-Z]*[dfr]|--date|--file|--reference)$/.test(args[i - 1] || '')),
  base64: args => args.some(a => /^-[a-zA-Z]*o|^--output/.test(a)),   // macOS and FreeBSD write a file with it
  xxd: args => cluster(args, 'r') || afterOptions(args, 'cglsonRm').length > 1,
  tree: args => args.some(a => /^-[a-zA-Z]*[oR]|^--output/.test(a)),
  ss: args => args.some(a => /^-[a-zA-Z]*K|^--kill/.test(a)),
  file: args => args.some(a => /^-[a-zA-Z]*C|^--comp/.test(a)),
  lastlog: args => args.some(a => /^-[a-zA-Z]*[CS]|^--(?:clear|set)/.test(a)),
  sort: args => args.some(a => /^-[a-zA-Z]*o|^--(?:o|comp)/.test(a)),
  git: args => args.some(a => /^--(?:outp|ext-diff|exec-path|config-env)/.test(a)),
  hostname: args => args.some(a => /^-[a-zA-Z]*[Fb]|^--(?:file|boot)/.test(a)),
  rpm: args => args.some(a => /^--(?:pipe|define|eval|load|initdb|rebuilddb)|^-[DE]/.test(a)),
  docker: args => args.includes('config') && args.some(a => /^-[a-zA-Z]*o|^--(?:output|lock)/.test(a)),
  dnf: args => positional(args)[0] === 'history' && !/^(?:list|info)?$/.test(positional(args)[1] || ''),
  nft: args => args.some(a => /[;\n{]/.test(a)) || args.some(a => /^-[a-zA-Z]*[fiID]|^--(?:file|inter|incl|def)/.test(a)),
  nc: args => args.some(a => /^-[a-zA-Z]*[ecl]|^--(?:exec|sh-exec|lua-exec|listen)/.test(a)),
  openssl: args => args.some(a => /^--?(?:sess_out|writerand|CAcreateserial|CAserial|CAkey|signkey|msgfile|keylogfile|config|engine|provider|provider-path)$/.test(a)),
  apachectl: args => args.some(a => /^(?:-k|start|stop|restart|graceful|graceful-stop)$/.test(a)),
};
Object.assign(WRITING, { podman: WRITING.docker, yum: WRITING.dnf, ncat: WRITING.nc, apache2ctl: WRITING.apachectl });
// Variables that change which program runs, or make it run another.
const STEERING = /^(?:PATH|LD_\w+|IFS|ENV|BASH_\w+|SHELLOPTS|LESSOPEN|PAGER(?!=cat$)|GIT_(?:EXTERNAL_DIFF|SSH\w*|CONFIG\w*|EXEC_PATH|PAGER(?!=cat$)))\+?=/;

// sed: every command of the script must be one that only prints or edits the text passing through.
function sedLooks(args, vars) {
  const scripts = [];
  let given = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^-[nErsuz]+$|^--(?:quiet|silent|regexp-extended|separate|unbuffered|null-data|posix|debug)$/.test(a)) continue;
    if (/^-[nErsuz]*e$|^--expression$/.test(a)) { scripts.push(args[++i] ?? ''); given = true; continue; }
    if (/^--expression=/.test(a)) { scripts.push(a.slice(13)); given = true; continue; }
    if (/^-./.test(a)) return false;
    if (!given) { scripts.push(a); given = true; }
  }
  return scripts.length > 0 && scripts.every(s => !vars.has(s) && sedScript(s));
}
function sedScript(s) {
  let i = 0;
  const skip = pattern => { pattern.lastIndex = i; const m = pattern.exec(s); if (m) i += m[0].length; return m; };
  const until = d => { while (i < s.length && s[i] !== d) i += s[i] === '\\' ? 2 : 1; return i++ < s.length; };
  const address = () => {
    if (skip(/\d+(?:~\d+)?|\$|[+~]\d+/y)) return true;
    if (s[i] === '/') { i++; if (!until('/')) return false; } else if (s[i] === '\\') { const d = s[i + 1]; i += 2; if (!d || !until(d)) return false; } else return true;
    skip(/[IM]+/y);
    return true;
  };
  for (;;) {
    skip(/[\s;]+/y);
    if (i >= s.length) return true;
    if (!address()) return false;
    if (skip(/\s*,\s*/y) && !address()) return false;
    skip(/[\s!]+/y);
    const command = s[i++];
    if (command === undefined || !'{}pPdDnNgGhHxlz=FqQsybtT:aicrR#'.includes(command)) return false;   // w, W, e and anything unknown
    if (command === 's' || command === 'y') {
      const d = s[i++];
      if (!d || /[\s\\]/.test(d) || !until(d) || !until(d)) return false;
      if (command === 's') skip(/[gpiIMm0-9]+/y);
    } else if ('lqQ'.includes(command)) skip(/\s*\d+/y);
    else if ('btT:'.includes(command)) skip(/[^;\n}]*/y);
    else if ('aicrR#'.includes(command)) skip(/(?:\\[\s\S]|[^\n\\])*/y);
    if (!'{}'.includes(command) && !/^\s*(?:[;}#\n]|$)/.test(s.slice(i))) return false;
  }
}

// curl and wget: only options known to leave no file behind and send no data.
const CURL_LONG = /^--(?:silent|show-error|fail|fail-with-body|location|head|include|insecure|verbose|compressed|max-time|connect-timeout|retry|retry-delay|retry-max-time|retry-connrefused|retry-all-errors|user|header|user-agent|referer|proxy|noproxy|resolve|connect-to|interface|unix-socket|abstract-unix-socket|http[\d.]+|http2-prior-knowledge|ipv4|ipv6|tlsv[\d.]+|tls-max|cacert|capath|cert|key|ciphers|write-out|request|output|url|range|no-progress-meter|progress-bar|no-buffer|no-keepalive|max-redirs|max-filesize|speed-limit|speed-time|limit-rate|socks5|socks5-hostname|path-as-is|globoff|cookie|parallel|version|help)(?:=|$)/;
function curlLooks(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/%output\{/.test(a)) return false;
    if (!/^-./.test(a)) continue;
    let option = '', value = '';
    if (a.startsWith('--')) {
      if (!CURL_LONG.test(a)) return false;
      const m = /^--(request|output)(?:=([\s\S]*))?$/.exec(a);
      if (m) { option = m[1] === 'request' ? 'X' : 'o'; value = m[2] ?? args[++i] ?? ''; }
    } else {
      const m = /^-[#0-9fgGiIjkLlnNpqRsSvZBaVh]*([AbCeEHmPrtuUwxyYzXo])?([\s\S]*)$/.exec(a);
      if (!m || !m[1] && m[2]) return false;
      if (m[1]) { option = m[1]; value = m[2] || (args[++i] ?? ''); }
      if (/%output\{/.test(value)) return false;
    }
    if (option === 'X' && !/^(?:GET|HEAD)$/i.test(value)) return false;
    if (option === 'o' && value !== '/dev/null' && value !== '-') return false;
  }
  return true;
}
function wgetLooks(args) {
  let quiet = args.includes('--spider');
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!/^-./.test(a)) continue;
    const m = /^(?:-[qSvd46]*O|--output-document(?=[=]|$)=?)([\s\S]*)$/.exec(a);
    if (m) { if (!/^(?:-|\/dev\/null)$/.test(m[1] || (args[++i] ?? ''))) return false; quiet = true; continue; }
    if (!/^(?:-nv|-[qSvd46]+|-[qSvd46]*[TtUw].*|--(?:spider|quiet|no-verbose|verbose|server-response|timeout|tries|no-check-certificate|user-agent|header|max-redirect|no-proxy|no-cache|connect-timeout|read-timeout|dns-timeout|wait|waitretry|inet4-only|inet6-only|content-on-error|retry-connrefused)(?:=.*)?)$/s.test(a)) return false;
  }
  return quiet;
}

// tar: listing, or extracting to standard output only.
function tarLooks(args) {
  const list = args.map((a, i) => (i === 0 && /^[a-zA-Z]+$/.test(a) ? '-' + a : a));
  if (list.some(a => a.startsWith('--') && !/^--(?:list|extract|get|to-stdout|file|gzip|gunzip|ungzip|bzip2|xz|zstd|verbose|wildcards|no-wildcards|strip-components|directory|exclude|auto-compress|full-time|numeric-owner|occurrence)(?:=|$)/.test(a))) return false;
  const letters = list.filter(a => /^-[^-]/.test(a)).map(a => a.slice(1).replace(/([fCTX]).*$/s, '$1')).join('');
  if (!/^[tzjJavpxOfCTXkPhi]*$/.test(letters)) return false;
  const extracts = letters.includes('x') || list.some(a => /^--(?:extract|get)$/.test(a));
  return extracts ? letters.includes('O') || list.includes('--to-stdout') : letters.includes('t') || list.includes('--list');
}

// ip: what is asked of an object must be to show it (a prefix such as "s" means set for a link).
function ipLooks(args) {
  let w = args;
  while (/^-./.test(w[0] || '')) {
    if (/^-(?:b|force)/.test(w[0]) && !/^-br/.test(w[0])) return false;
    w = w.slice(/^-(?:n|netns|f|family|rc|rcvbuf|l|loops)$/.test(w[0]) ? 2 : 1);
  }
  const [object = '', verb = ''] = w;
  if (/^netns$/.test(object)) return verb === 'exec' ? w.length > 3 && looks(w.slice(3)) : /^(?:|list|ls|show|identify|pids)$/.test(verb);
  return /^(?:|sh|sho|show|l|li|ls|lst|lis|list|get)$/.test(verb) || verb === 's' && /^(?:a|r)/.test(object);
}

// Options known to take no value. After any other one, the next word may be its value and not the
// subcommand: systemctl -p show restart nginx restarts.
const PLAIN = /^--(?:no-pager|quiet|system|global|all|full|plain|no-legend|recursive|no-ask-password|value|debug|json|silent|no-color|paginate|no-optional-locks|assumeyes|cacheonly)$|^-q+$/;
const PLAIN_CTL = /^(?:--user|-[aqlr]+)$/;
const mayTakeValue = (name, option = '') => /^-/.test(option) && !option.includes('=') && !PLAIN.test(option)
  && !(/^(?:system|login|timedate|hostname)ctl$/.test(name) && PLAIN_CTL.test(option));

function subcommandLooks(name, args) {
  const rest = positional(args), at = args.flatMap((a, i) => (a.startsWith('-') ? [] : [i]));
  if (at.slice(0, Object.hasOwn(NESTED, rest[0] || '') ? 2 : 1).some(i => mayTakeValue(name, args[i - 1]))) return false;
  const pattern = LOOKING[name];
  const first = rest[0] ?? (args.includes('--version') ? '--version' : args.includes('-v') ? '-v' : '');
  if (name === 'docker' || name === 'podman') {
    if (Object.hasOwn(NESTED, first)) return NESTED[first].test(rest[1] || '') && !(rest[1] === 'stats' && !args.includes('--no-stream'));
    if (first === 'stats' || first === 'events') return args.includes('--no-stream') || first === 'events' && hasFlag(args, '--until');
  }
  return pattern.test(first);
}

// One simple command (no separators left), already split into words. vars: the words holding a shell variable.
function looks(list, vars = new Set()) {
  let w = list;
  // Wrappers that run the rest unchanged.
  for (;;) {
    if (STEERING.test(w[0] || '')) return false;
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
  // Known by name only where the system keeps its programs: /srv/x/cat may be anything.
  if (w[0].includes('/') && !/^\/(?:usr\/(?:local\/)?)?s?bin\/[^/]+$/.test(w[0])) return false;
  const name = w[0].replace(/^.*\//, '');
  const args = w.slice(1);

  if (Object.hasOwn(WRITING, name) && WRITING[name](args)) return false;

  if (ALWAYS.has(name)) return true;
  if (Object.hasOwn(LOOKING, name)) return subcommandLooks(name, args);
  switch (name) {
    case 'hostname': return positional(args).length === 0;
    case 'date': return !hasFlag(args, '-s', '--set') && !cluster(args, 's');
    case 'mount': return args.length === 0;
    case 'sort': return !hasFlag(args, '-o', '--output') && !cluster(args, 'o');
    case 'uniq': return positional(args).length <= 1;
    case 'find': return !args.some(a => /^-(?:delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/.test(a));
    case 'journalctl': return !args.some(a => /^--(?:rot|vac|fl|syn|rel|smart|setup|upd|cursor-f)/.test(a));
    case 'sed': return sedLooks(args, vars);
    case 'awk': case 'gawk': case 'mawk':
      for (let i = 0; i < args.length && /^-/.test(args[i]); i++) {   // -f, -i, -p, -o … load or write files
        if (/^-[Fv]$/.test(args[i])) i++; else if (!/^-[Fv]|^--(?:posix|traditional|re-interval|version)$/.test(args[i])) return false;
      }
      return !args.some(a => vars.has(a) && /[{(]/.test(a) || /system\s*\(|>|\||getline|fflush|close\s*\(|@/.test(a));
    case 'curl': return curlLooks(args);
    case 'wget': return wgetLooks(args);
    case 'nginx': return args.length > 0 && args.every((a, i) => /^-(?:t|T|v|V|q)+$/.test(a) || (args[i - 1] === '-c' || a === '-c')) && args.some(a => /^-[tTvVq]*[tTvV]/.test(a));
    case 'sshd': return args.some(a => a === '-t' || a === '-T') && !args.some(a => !/^-[tTf]$/.test(a) && args[args.indexOf(a) - 1] !== '-f');
    case 'apachectl': case 'apache2ctl': return /^(?:-t|configtest|-S|-M|-v|-V)$/.test(args[0] || '');
    case 'visudo': return args.includes('-c');
    case 'crontab': return args.length === 1 && args[0] === '-l' || args.length === 3 && args[0] === '-l' && args[1] === '-u' || args.length === 3 && args[0] === '-u' && args[2] === '-l';
    case 'dpkg': return /^(?:-l|-L|-s|-S|--list|--listfiles|--status|--search|--get-selections|--print-architecture)$/.test(args[0] || '') || args[0] === '-l' ;
    case 'rpm': return /^-q[a-zA-Z]*$/.test(args[0] || '');
    case 'ip': return ipLooks(args);
    case 'iptables': case 'ip6tables':
      return args.some(a => /^-[a-zA-Z]*[SL]/.test(a) || a === '--list' || a === '--list-rules') && !args.some(a => /^-[a-zA-Z]*[AIDRFXPNZE]/.test(a) || /^--(?:append|insert|delete|replace|flush|delete-chain|policy|new-chain|zero|rename-chain)/.test(a));
    case 'nft': return /^(?:list|describe)$/.test(positional(args)[0] || '');
    case 'firewall-cmd': return args.every(a => /^--(?:state|list|get|query|info|zone=|permanent)/.test(a)) && args.length > 0;
    case 'openssl': return !hasFlag(args, '-out', '-keyout') && /^(?:s_client|x509|version|verify|crl|req|rsa|ec|pkey|asn1parse|ciphers)$/.test(args[0] || '') && (args[0] !== 'req' && args[0] !== 'rsa' && args[0] !== 'ec' && args[0] !== 'pkey' || args.includes('-noout') || args.includes('-text'));
    case 'ping': return cluster(args, 'c') || hasFlag(args, '-c');
    case 'traceroute': case 'tracepath': case 'mtr': return true;
    case 'nc': case 'ncat': return cluster(args, 'z');
    case 'dmesg': return !args.some(a => /^-[a-zA-Z]*[cCDEn]|^--(?:clear|read-clear|console-off|console-on|console-level)/.test(a));
    case 'sysctl': return !args.some(a => /^-[a-zA-Z]*[wpf]|^--write|=|^--load|^--system/.test(a));
    case 'top': return cluster(args, 'b');
    case 'tar': return tarLooks(args);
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
      const rest = command.slice(i).match(/^&?>>?\s*(&\d|\/dev\/null)(?=[\s;|&()<>]|$)/);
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
  return parts.every(part => { const list = words(part); return !!list && looks(list, variable(part)); });
}

module.exports = { isReadOnly };
