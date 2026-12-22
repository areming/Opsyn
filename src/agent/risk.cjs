// Risk gate: actions that need the user's explicit "允许" before they run, whatever the mode or
// plan. This is an extra hard stop on top of the guard's invariants, never a replacement.
// A false positive costs one click; a false negative can cost a server, so patterns are broad.
const { createHash } = require('node:crypto');
const { tr, N_ } = require('../i18n.cjs');
const { SHELLS, INTERPRETERS, commandsOf } = require('./shell.cjs');

// Cleaning up its own scratch files in /tmp is routine and needs no click.
const TMP_CLEANUP = /^\s*rm\s+-[a-zA-Z]+(?:\s+\/tmp\/(?!\.\.)[^\s;&|*`$()<>]+)+\s*$/;

// Firewall tools: looking (ufw status, iptables -S/-L, nft list, firewall-cmd --list-…) is free;
// every other use of them, or a use we cannot classify, needs approval.
const FIREWALL = /\b(ip6?tables(?:-save|-restore)?|nft|ufw|firewall-cmd)\b([^;&|\n]*)/g;
function firewallReadOnly(tool, rest) {
  // Output redirections say nothing about the firewall ("2>&1" arrives cut at the & as a bare "2>").
  const args = rest.replace(/\s*\d*>>?&?\s*\S*/g, '').trim();
  if (/^ip6?tables-save$/.test(tool)) return true;
  if (/-restore$/.test(tool)) return false;
  if (/^ip6?tables$/.test(tool)) {
    return /(?:^|\s)(?:-[a-zA-Z]*[SL][a-zA-Z]*|--list(?:-rules)?)(?=\s|$)/.test(args)
      && !/(?:^|\s)(?:-[a-zA-Z]*[AIDRFXPNZE]|--(?:append|insert|delete|replace|flush|delete-chain|policy|new-chain|zero|rename-chain))/.test(args);
  }
  if (tool === 'nft') return /^(?:-[a-zA-Z]+\s+|--[\w-]+\s+)*(?:list|describe)\b/.test(args);
  if (tool === 'ufw') return /^(?:status(?:\s+(?:verbose|numbered))?|show\s+\w+|app\s+(?:list|info\b.*)|version)\s*$/.test(args);
  if (tool === 'firewall-cmd') return /--(?:state|list|get|query|info)/.test(args) && !/--(?:add|remove|set|change|new|delete|reload|complete-reload|runtime-to-permanent|panic|lockdown|direct|reset)/.test(args);
  return false;
}
// Headings echoed into the output (echo "=== iptables ===") are text, not commands — unless the
// text runs something ($(…) or backticks), which keeps it in view.
const ECHOED = /\b(?:echo|printf)\s+(?:-\w+\s+)*(?:'[^']*'|"[^"$`]*")/g;
function changesFirewall(command) {
  for (const [, tool, rest] of command.replace(ECHOED, 'echo').matchAll(FIREWALL)) if (!firewallReadOnly(tool, rest)) return true;
  return false;
}

const LOGIN_FILES = /sshd_config|authorized_keys|\/etc\/sudoers|\/etc\/shadow|\/etc\/passwd|\/etc\/fstab/;
const SED_LOGIN_FILES = new RegExp('\\bsed\\s+(?:-\\S+\\s+)*-i[^;&|]*(?:' + LOGIN_FILES.source + ')');
// One of those files named after something that writes, before the next ; & or |. Each stretch is read
// once: as one pattern this took seconds on a long row of ">".
function writesLoginFiles(command) {
  const writer = />>?|\b(?:tee|cp|mv|rm|ln|install|truncate|chmod|chown)\b/g;
  let read = 0;
  for (let m; (m = writer.exec(command));) {
    if (writer.lastIndex <= read) continue;   // in a stretch already read
    const rest = command.slice(writer.lastIndex), end = rest.search(/[;&|]/);
    const stretch = end < 0 ? rest : rest.slice(0, end);
    if (LOGIN_FILES.test(stretch)) return true;
    read = writer.lastIndex + stretch.length;
  }
  return SED_LOGIN_FILES.test(command);
}

const COMMAND_RULES = [
  [/\brm\s+(?:-[a-zA-Z]*[rRf]|--recursive|--force)/, N_('删除文件或目录')],
  [/\b(?:shred|wipefs|mkfs(?:\.\w+)?|fdisk|sfdisk|parted|lvremove|vgremove|pvremove)\b/, N_('改动磁盘或文件系统')],
  [/\bdd\b[^|;&]*\bof=/, N_('直接写入设备或文件')],
  [/>\s*\/dev\/(?:sd|nvme|vd|xvd|hd|mmcblk)/, N_('直接写入磁盘设备')],
  [/\b(?:shutdown|reboot|poweroff|halt)\b|\binit\s+[06]\b|systemctl\s+(?:reboot|poweroff|halt|kexec)/, N_('重启或关闭机器')],
  [/\bsystemctl\s+(?:[\w-]+\s+)*(?:stop|restart|disable|mask|kill|isolate)\b/, N_('停止、重启或禁用服务')],
  [/\bservice\s+\S+\s+(?:stop|restart)\b/, N_('停止或重启服务')],
  [/\b(?:kill|pkill|killall)\b/, N_('结束进程')],
  [/\bdocker(?:-compose|\s+compose)?\s+(?:[\w-]+\s+)*(?:rm|rmi|kill|stop|restart|down|prune)\b/, N_('停止或删除容器、镜像、卷')],
  [/\b(?:kubectl|helm)\s+(?:[\w-]+\s+)*(?:delete|uninstall|drain|scale)\b/, N_('删除或缩容集群资源')],
  [/\b(?:drop\s+(?:database|schema|table|user)|truncate\s+(?:table\s+)?\w|delete\s+from\s+\w)/i, N_('删除数据库数据')],
  [/\b(?:flushall|flushdb)\b/i, N_('清空缓存数据')],
  [{ test: changesFirewall }, N_('改动防火墙')],
  [/(?:^|[;&|(]\s*|\bsudo\s+(?:-\S+\s+)*)(?:useradd|userdel|usermod|groupdel|passwd|chpasswd|visudo)\b/, N_('改动系统账户或权限')],
  // Writing (not reading) login, permission or mount configuration.
  [{ test: writesLoginFiles }, N_('改动登录、权限或挂载配置')],
  [/\b(?:apt|apt-get|yum|dnf|zypper|apk|pacman|snap)\s+(?:[\w-]+\s+)*(?:remove|purge|autoremove|erase|del|-R\w*)\b/, N_('卸载软件')],
  [/\b(?:chmod|chown|chgrp)\s+(?:-\w*R|--recursive)/, N_('批量改动权限或属主')],
  [/\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/, N_('下载脚本并直接执行')],
  [/\bgit\s+(?:reset\s+--hard|clean\s+-\w*f|push\s+[^;&|]*(?:--force|-f\b))/, N_('丢弃或强制覆盖代码')],
  [/\bcrontab\s+-r\b/, N_('清空定时任务')],
];

// The same actions read word by word (shell.cjs), for what the patterns above miss: options in
// another place (rm data -rf, docker compose -f x.yml down, git -C dir reset --hard), quoted or split
// words, and commands inside others (bash -c, xargs, find -exec, docker exec). Only ever adds to them.
const DELETES = N_('删除文件或目录');
const flag = (args, letters) => args.slice(0, args.includes('--') ? args.indexOf('--') : undefined).some(a => new RegExp('^-[a-zA-Z]*[' + letters + ']').test(a));
// The subcommand, past options and their values: risky if it comes before a harmless one.
const verb = (args, risky, harmless) => { const found = args.find(a => risky.test(a) || harmless.test(a)); return !!found && risky.test(found); };
function commandRisk({ name, args, words, bulk }) {
  if (/^\/etc\/(?:rc\.d\/)?init\.d\//.test(words[0] || '')) return /^(?:stop|restart|force-stop)$/.test(args[0] || '') ? N_('停止或重启服务') : null;
  switch (name) {
    case 'rm': return bulk || flag(args, 'rRf') || args.some(a => /^--(?:r|f)/.test(a)) ? DELETES : null;
    case 'unlink': case 'rmdir': return bulk ? DELETES : null;
    case 'find': return args.includes('-delete') ? DELETES : null;
    case 'rsync': return args.some(a => /^--(?:del|delete(?:-[\w-]+)?|remove-source-files)$/.test(a)) ? DELETES : null;
    case 'git': {
      if (args.includes('reset') && args.includes('--hard') || args.includes('clean') && (flag(args, 'f') || args.includes('--force'))
        || args.includes('push') && (flag(args.slice(args.indexOf('push')), 'f') || args.some(a => /^--force|^\+./.test(a)))) return N_('丢弃或强制覆盖代码');
      return null;
    }
    case 'docker': case 'podman': case 'nerdctl': case 'docker-compose':
      return verb(args, /^(?:rm|rmi|kill|stop|restart|down|prune)$/, /^(?:exec|run|logs|ps|inspect|images|build|pull|push|create|start|up|cp|top|stats|events|tag|history|port|diff|login|search|info|version|config|ls|list)$/) ? N_('停止或删除容器、镜像、卷') : null;
    case 'kubectl': case 'oc': case 'helm':
      return verb(args, /^(?:delete|uninstall|drain|scale)$/, /^(?:exec|get|describe|logs|apply|top|version|explain|list|status|install|upgrade|template|repo|show|search|create|run|cp)$/) ? N_('删除或缩容集群资源') : null;
    case 'systemctl': {
      const harmless = /^(?:status|show|cat|is-[\w-]+|list-[\w-]+|start|enable|unmask|reload|daemon-reload|edit|get-default|reset-failed)$/;
      if (verb(args, /^(?:reboot|poweroff|halt|kexec)$/, harmless)) return N_('重启或关闭机器');
      return verb(args, /^(?:stop|disable|mask|kill|isolate|(?:try-|cond|reload-or-|try-reload-or-)?restart)$/, harmless) ? N_('停止、重启或禁用服务') : null;
    }
    case 'service': return args.slice(1).some(a => /^(?:stop|restart|force-stop|--full-restart)$/.test(a)) || args[0] === '--full-restart' ? N_('停止或重启服务') : null;
    case 'nginx': return args.some((a, i) => /^(?:stop|quit)$/.test(a) && args[i - 1] === '-s' || /^-s(?:stop|quit)$/.test(a)) ? N_('停止或重启服务') : null;
    case 'crontab': return flag(args, 'r') ? N_('清空定时任务') : null;
    case 'apt': case 'apt-get': case 'aptitude': case 'yum': case 'dnf': case 'zypper': case 'apk': case 'snap': case 'pacman':
      return verb(args, /^(?:remove|purge|autoremove|autopurge|erase|del)$/, /^(?:install|list|show|search|info|update|upgrade|download)$/) || name === 'pacman' && args.some(a => /^-R/.test(a)) ? N_('卸载软件') : null;
    case 'dpkg': return flag(args, 'rP') || args.some(a => /^--(?:remove|purge)$/.test(a)) ? N_('卸载软件') : null;
    case 'rpm': return args.some(a => /^-e|^--erase$/.test(a)) ? N_('卸载软件') : null;
    case 'chmod': case 'chown': case 'chgrp': return flag(args, 'R') || args.includes('--recursive') ? N_('批量改动权限或属主') : null;
    default: return null;
  }
}

const SENSITIVE_FILES = [
  [/(?:^|\/)(?:sshd_config|authorized_keys)$|^\/etc\/ssh\//, N_('改动 SSH 登录配置')],
  [/^\/etc\/(?:sudoers(?:\.d\/.*)?|shadow|passwd|group|gshadow)$/, N_('改动系统账户或权限')],
  [/^\/etc\/(?:fstab|crypttab)$/, N_('改动磁盘挂载')],
  [/^\/etc\/(?:iptables|nftables|ufw|firewalld)\b|^\/etc\/nftables\.conf$/, N_('改动防火墙')],
  [/^\/boot\//, N_('改动启动配置')],
];

// ---- security levels ------------------------------------------------------------------
// A host is 标准 (the rules above only), 谨慎 or 严格. The two stricter levels add rules the user
// chooses in Settings. They only ever add confirmations: the rules above apply at every level.
const LEVELS = { standard: N_('标准'), careful: N_('谨慎'), strict: N_('严格') };
const WRITES = String.raw`(?:>>?|\btee\b|\bsed\s+(?:-\S+\s+)*-i|\b(?:cp|mv|ln|install|truncate|chmod|chown|rm)\b)[^;&|\n]*`;
const EXTRA_RULES = {
  install: {
    label: N_('安装软件或拉取镜像'),
    run: [
      /\b(?:apt|apt-get|aptitude|yum|dnf|zypper|apk|pacman|snap|brew)\s+(?:-\S+\s+)*(?:install|add|reinstall|-S\w*)\b/,
      /\b(?:dpkg\s+(?:-\S+\s+)*-i|rpm\s+(?:-\S+\s+)*-[iU]\w*)\b/,
      /\bpip[\d.]*\s+install\b|\bpython[\d.]*\s+-m\s+pip\s+install\b|\bpipx\s+install\b|\buv\s+(?:pip\s+install|tool\s+install)\b/,
      /\b(?:npm|pnpm|yarn)\s+(?:-\S+\s+)*(?:i|install|add)\b|\bnpx\s|\bbunx?\s+(?:add|install|x)\b/,
      /\b(?:gem|cargo|go)\s+install\b/,
      /\bdocker(?:-compose|\s+compose)?\s+(?:[\w-]+\s+)*(?:pull|run|create|up)\b/,
    ],
  },
  enable: {
    label: N_('新建服务或设为开机自启'),
    run: [/\bsystemctl\s+(?:[\w-]+\s+)*(?:enable|unmask|link|reenable|preset)\b/, /\bupdate-rc\.d\b|\bchkconfig\s+\S+\s+on\b/, new RegExp(WRITES + String.raw`\/(?:etc|lib|usr\/lib)\/systemd\/system\/`)],
    file: [/^\/(?:etc|lib|usr\/lib)\/systemd\/system\//, /^\/etc\/init\.d\//],
  },
  cron: {
    label: N_('添加或修改定时任务'),
    run: [/\bcrontab\b(?!\s+-l\b)/, /\bsystemd-run\b[^;&|\n]*--on-/, new RegExp(WRITES + String.raw`\/(?:etc\/cron|var\/spool\/cron)`)],
    file: [/^\/etc\/cron|^\/var\/spool\/cron\//, /^\/etc\/anacrontab$/],
  },
  config: {
    label: N_('改动 /etc 下的配置'),
    run: [new RegExp(WRITES + String.raw`(?:^|[\s'"=])\/etc\/`)],
    file: [/^\/etc\//],
  },
  any: { label: N_('执行命令、写文件或上传'), all: true },
};
const DEFAULT_LEVELS = { careful: ['install', 'enable', 'cron'], strict: ['install', 'enable', 'cron', 'config'] };

// The extra rules a level turns on, from the saved settings (unknown names are ignored).
function levelRules(level, levels = DEFAULT_LEVELS) {
  if (level !== 'careful' && level !== 'strict') return [];
  const chosen = Array.isArray(levels?.[level]) ? levels[level] : DEFAULT_LEVELS[level];
  return chosen.filter(name => Object.hasOwn(EXTRA_RULES, name));
}

// Returns a short reason (in the interface language; the tables stay Chinese as keys) when the action needs approval, otherwise null.
// `extra`: { level, rules } of the host, from levelRules().
function riskOf(name, args, extra = null) {
  if (name === 'run') {
    const command = String(args.command || '');
    const tmpCleanup = TMP_CLEANUP.test(command) && !/\/\.\.(?:\/|\s|$)/.test(command);
    if (!tmpCleanup) {
      for (const [pattern, reason] of COMMAND_RULES) if (pattern.test(command)) return tr(reason);
      for (const unit of commandsOf(command).commands) { const reason = commandRisk(unit); if (reason) return tr(reason); }
    }
  }
  const writes = name === 'write_file' || name === 'edit_file';
  if (writes) {
    const path = String(args.path || '');
    for (const [pattern, reason] of SENSITIVE_FILES) if (pattern.test(path)) return tr(reason);
  }
  if (!extra?.rules?.length || !['run', 'write_file', 'edit_file', 'upload'].includes(name)) return null;
  const level = LEVELS[extra.level] || '';
  for (const rule of extra.rules.map(r => EXTRA_RULES[r]).filter(Boolean)) {
    const hit = rule.all
      || (name === 'run' && rule.run?.some(p => p.test(String(args.command || ''))))
      || (writes && rule.file?.some(p => p.test(String(args.path || ''))));
    if (hit) return tr('{0}（{1}主机）', tr(rule.label), tr(level));
  }
  return null;
}

// ---- what a command runs that its own text does not show (P49 R1) ------------------------------
// The rules above read the command. A script file it runs, text decoded and piped into a shell, or
// eval of a variable are not in that text: the same action must meet the same rule however it is
// wrapped. Script files are read from the server (service.cjs) and judged here by their content;
// forms whose content cannot be known beforehand always need approval.

const DECODE_EXEC = /\b(?:exec|eval)\s*\([^\n]*(?:b64decode|\.decode\(|fromhex|decompress|atob\(|Buffer\.from)/;
// The program run here does not appear in the command: text piped into a shell or an interpreter
// reading its program from standard input, eval, command substitution run as a command, a shell
// given a substituted or variable script, or code decoded and executed.
function opaqueExecution(command) {
  const text = String(command || '');
  const opaque = DECODE_EXEC.test(text.replace(ECHOED, 'echo')) || commandsOf(text).commands.some(({ after, words, name, call, procsub, bulk, remoteShell, tooDeep }) => {
    if (tooDeep || name === 'eval' || /^(?:\$\(|`)/.test(words[0] || '')) return true;
    if (procsub && (SHELLS.test(name) || name === 'source' || words[0] === '.')) return true;
    if (SHELLS.test(name) && /[$`]/.test(call.program || '')) return true;
    if (remoteShell && after === '|') return true;                             // piped into a shell on another host
    if (!call || after !== '|') return false;
    return !!call.stdin && (!call.program || bulk);                            // no script file: it reads the pipe
  });
  return opaque ? tr(N_('执行无法事先看到内容的命令（解码后执行、eval、管道交给解释器或执行命令替换）')) : null;
}

// Installed programs run by full path are judged by their names, not read.
const SYSTEM = /^\/(?:usr\/(?:s?bin|lib\d*|libexec)|s?bin|snap\/bin)\//;

// Programs for other languages written into the command (inline with -c / -e, or as a heredoc):
// what they delete or stop is held as it is in a script file. The command's own rules already see them as text.
function inlineProgramRisk(command) {
  const programs = commandsOf(command).commands.flatMap(({ name, call, program }) => [INTERPRETERS.test(name) && call?.program, program]).filter(Boolean);
  for (const program of programs) for (const [pattern, reason] of CODE_RULES) if (pattern.test(program)) return tr(reason);
  return null;
}

// Script files a command runs: [{ path, kind: 'shell' | 'other' | 'direct', unresolved, rewritten }]. Commands
// start in the login's home folder, where SFTP resolves relative paths too; a cd earlier in the same
// command moves that. A path that depends on a variable, a glob or a cd we cannot follow is unresolved;
// one written earlier in the same command is rewritten: what is on the server now is not what will run.
// Scripts inside a container or on another host cannot be read from here and are not listed.
function scriptTargets(command) {
  const out = [];
  const { commands, resolve } = commandsOf(command);
  for (const { words, name, args, call, stdin, cwd, elsewhere, rewrites } of commands) {
    if (elsewhere || !words.length) continue;
    let path = '', kind = '';
    if (call) {
      kind = SHELLS.test(name) ? 'shell' : 'other';
      path = call.check ? '' : call.file || (call.stdin && !call.program ? stdin : '');
    } else if (name === 'source' || words[0] === '.') {
      path = args.find(a => !a.startsWith('-')) || ''; kind = 'shell';
    } else if (words[0].includes('/')) {
      path = words[0]; kind = 'direct';
    }
    if (!path || path === '-' || /^(?:\$\(|`|[<>]\()/.test(path) && kind === 'direct' || kind === 'direct' && SYSTEM.test(path)) continue;
    const at = path.replace(/^~(?=\/|$)/, '');
    const full = /[$`*?~]/.test(at) ? null : resolve(path, cwd);
    if (full === null) { out.push({ path: path.replace(/^~\//, ''), kind, unresolved: true }); continue; }
    out.push({ path: full, kind, unresolved: false, ...(rewrites.has(full) ? { rewritten: true } : {}) });
  }
  return out;
}

// Programs in other languages: the shell commands they hold, and calls that delete or stop things.
const CODE_RULES = [
  [/\bshutil\.rmtree\b|\bos\.(?:remove|unlink|rmdir|removedirs)\s*\(|\.unlink\(\s*\)|\.rmdir\(\s*\)|\bfs\.(?:rm|unlink|rmdir)\s*\(|\b(?:rmSync|unlinkSync|rmdirSync)\s*\(|\bFileUtils\.rm(?:_rf|_r)?\b|\b(?:unlink|rmtree)\s*\(/, N_('删除文件或目录')],
  [/["']rm["']\s*,\s*["']-[a-zA-Z]*[rRf]/, N_('删除文件或目录')],
  [/["']systemctl["']\s*,\s*["'](?:stop|restart|disable|mask|kill|isolate|reboot|poweroff|halt)["']/, N_('停止、重启或禁用服务')],
  [/["'](?:shutdown|reboot|poweroff|halt)["']/, N_('重启或关闭机器')],
  [/\bos\.kill(?:pg)?\s*\(|\bprocess\.kill\s*\(/, N_('结束进程')],
];

// Why running this script needs approval, or null. kind as from scriptTargets.
function scriptRisk(content, kind, extra = null) {
  const text = String(content || '');
  const opaque = opaqueExecution(text);
  if (opaque) return opaque;
  const asCommand = riskOf('run', { command: text }, extra);
  if (asCommand) return asCommand;
  if (kind === 'other') for (const [pattern, reason] of CODE_RULES) if (pattern.test(text)) return tr(reason);
  return null;
}

// What exactly is being approved: the same tool, host and command (or path and content, path and edits, or attachment and folder),
// and for a command that runs scripts, the content of each (its sha256): a script changed since is a new approval.
function approvalKey(name, args, scripts = []) {
  const what = name === 'run' ? args.command
    : name === 'upload' ? args.attachmentId + '\n' + args.directory
    : name === 'edit_file' ? JSON.stringify([args.path, args.sha256, args.edits.map(e => [e.old, e.new, !!e.all])])
    : name === 'scope' ? JSON.stringify([args.summary, args.change, args.keep])
    : args.path + '\n' + createHash('sha256').update(String(args.content ?? '')).digest('hex');
  const ran = scripts.map(s => s.path + ':' + (s.sha256 || 'unreadable'));
  return JSON.stringify([name, args.hostId || '', what, ...(ran.length ? [ran] : [])]);
}

module.exports = { riskOf, approvalKey, opaqueExecution, scriptTargets, scriptRisk, inlineProgramRisk, LEVELS, EXTRA_RULES, DEFAULT_LEVELS, levelRules };
