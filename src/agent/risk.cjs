// Risk gate: actions that need the user's explicit "允许" before they run, whatever the mode or
// plan. This is an extra hard stop on top of the guard's invariants, never a replacement.
// A false positive costs one click; a false negative can cost a server, so patterns are broad.
const { createHash } = require('node:crypto');
const { tr, N_ } = require('../i18n.cjs');
const { SHELLS, INTERPRETERS, commandsOf } = require('./shell.cjs');
const { plainPath, plainPaths } = require('./scope.cjs');

// Cleaning up its own scratch files in /tmp is routine and needs no click. Only names written out in
// plain characters: quotes, braces, backslashes and wildcards become another path in the shell
// (/tmp/""../srv, /tmp/{x,../srv}), and a line break starts another command. Not with ".." in them either:
// where /tmp/a/../b is depends on where /tmp/a leads.
const TMP_CLEANUP = /^\s*rm[ \t]+-[a-zA-Z]+(?:[ \t]+\/tmp\/[\p{L}\p{N}_.\/+@%=:,-]+)+\s*$/u;
const onlyTmp = command => TMP_CLEANUP.test(command) && command.match(/\/tmp\/\S+/g).every(path => !/\/\.\.(?:\/|$)/.test(path) && plainPath(path).startsWith('/tmp/'));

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

// ---- patterns with a gap in them ---------------------------------------------------------------
// "A, anything but ; & |, then B" as one regular expression starts over at every A and reads to the end
// each time: seconds, on a long command made of nothing but A. These read the text once.

// A tail found after one of the ends with none of stop in between. ends: ascending; stop, tail: global.
function reaches(command, ends, stop, tail) {
  let limit = -1, found = -1;
  for (const end of ends) {
    if (end <= limit) continue;   // in a stretch already read, from its start
    stop.lastIndex = end;
    limit = stop.exec(command)?.index ?? command.length;
    if (found < end) { tail.lastIndex = end; found = tail.exec(command)?.index ?? Infinity; }
    if (found <= limit) return true;
  }
  return false;
}
const endsOf = (command, head) => Array.from(command.matchAll(head), m => m.index + m[0].length);
const gap = (head, stop, tail) => ({ test: command => reaches(command, endsOf(command, head), stop, tail) });

// Where a program's options may end: after its name, then after each word starting with "-".
function pastOptions(command, head) {
  const out = [], option = /-\S+\s+/y;
  let read = -1;
  for (let at of endsOf(command, head)) {
    if (at <= read) continue;   // among the options of one already followed
    for (;;) {
      out.push(at);
      option.lastIndex = at;
      if (!option.test(command)) break;
      at = option.lastIndex;
    }
    read = at;
  }
  return out;
}
const startsAt = (command, at, word) => { word.lastIndex = at; return word.test(command); };
// Name, options, then the word (sticky).
const optioned = (head, word) => ({ test: command => pastOptions(command, head).some(at => startsAt(command, at, word)) });

// Name (with the space after it), any plain words, then the verb (with the space before it).
const worded = (head, verb) => ({ test: command => (command.match(/[\w\s-]+/g) || []).some(run => {
  const m = head.exec(run);
  if (!m) return false;
  verb.lastIndex = m.index + m[0].length - 1;
  return verb.test(run);
}) });

// Where something that writes a file has been named: what follows, up to the next ; & or |, is written to.
const writerEnds = command => [
  ...endsOf(command, />>?|\b(?:tee|cp|mv|rm|ln|install|truncate|chmod|chown)\b/g),
  ...pastOptions(command, /\bsed\s+/g).filter(at => command.startsWith('-i', at)).map(at => at + 2),
].sort((a, b) => a - b);
const written = (stop, tail) => ({ test: command => reaches(command, writerEnds(command), stop, tail) });

const LOGIN_FILES = /sshd_config|authorized_keys|\/etc\/pam\.d\/|\/etc\/sudoers|\/etc\/shadow|\/etc\/passwd|\/etc\/fstab/g;
const LOGIN_FILE = new RegExp(LOGIN_FILES.source);
const ACCOUNT = '(?:useradd|userdel|usermod|groupdel|passwd|chpasswd|visudo)\\b';
const ACCOUNT_FIRST = new RegExp('(?:^|[;&|(]\\s*)' + ACCOUNT), AFTER_SUDO = optioned(/\bsudo\s+/g, new RegExp(ACCOUNT, 'y'));
const PIPED_SHELL = /\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/g;
function downloadsIntoShell(command) {
  for (const { index } of command.matchAll(PIPED_SHELL)) {
    if (/\b(?:curl|wget)\b/.test(command.slice(command.lastIndexOf('|', index - 1) + 1, index)) && index) return true;
  }
  return false;
}
const FORCE_PUSH = gap(/\bgit\s+push\s/g, /[;&|]/g, /--force|-f\b/g);

const COMMAND_RULES = [
  [/\brm\s+(?:-[a-zA-Z]*[rRf]|--recursive|--force)/, N_('删除文件或目录')],
  [/\b(?:shred|wipefs|mkfs(?:\.\w+)?|fdisk|sfdisk|parted|lvremove|vgremove|pvremove)\b/, N_('改动磁盘或文件系统')],
  [gap(/\bdd\b/g, /[|;&]/g, /\bof=/g), N_('直接写入设备或文件')],
  [/>\s*["']?\/dev\/(?:sd|nvme|vd|xvd|hd|mmcblk|dm-|md\d|mapper\/|disk\/)/, N_('直接写入磁盘设备')],
  [/\b(?:shutdown|reboot|poweroff|halt)\b|\binit\s+[06]\b|systemctl\s+(?:reboot|poweroff|halt|kexec)/, N_('重启或关闭机器')],
  [worded(/\bsystemctl\s/, /\s(?:stop|restart|disable|mask|kill|isolate)\b/g), N_('停止、重启或禁用服务')],
  [/\bservice\s+\S+\s+(?:stop|restart)\b/, N_('停止或重启服务')],
  [/\b(?:kill|pkill|killall)\b/, N_('结束进程')],
  [worded(/\bdocker(?:-compose)?\s/, /\s(?:rm|rmi|kill|stop|restart|down|prune)\b/g), N_('停止或删除容器、镜像、卷')],
  [worded(/\b(?:kubectl|helm)\s/, /\s(?:delete|uninstall|drain|scale)\b/g), N_('删除或缩容集群资源')],
  [/\b(?:drop\s+(?:database|schema|table|user|role|view|index|column|collection|keyspace|tablespace)|truncate\s+(?:table\s+)?\w|delete\s+from\s+\w)/i, N_('删除数据库数据')],
  [gap(/\balter\s+table\b/gi, /;/g, /\bdrop\b/gi), N_('删除数据库数据')],
  [/\bdropDatabase\s*\(|(?<=\bdb\.[\w.]{1,80})\.(?:drop|deleteMany|remove)\s*\(/, N_('删除数据库数据')],
  [/\b(?:flushall|flushdb)\b/i, N_('清空缓存数据')],
  [/>\s*\/proc\/sysrq-trigger/, N_('重启或关闭机器')],
  [{ test: changesFirewall }, N_('改动防火墙')],
  [{ test: command => ACCOUNT_FIRST.test(command) || AFTER_SUDO.test(command) }, N_('改动系统账户或权限')],
  // Writing (not reading) login, permission or mount configuration.
  [written(/[;&|]/g, LOGIN_FILES), N_('改动登录、权限或挂载配置')],
  [worded(/\b(?:apt|apt-get|yum|dnf|zypper|apk|pacman|snap)\s/, /\s(?:remove|purge|autoremove|erase|del|-R\w*)\b/g), N_('卸载软件')],
  [/\b(?:chmod|chown|chgrp)\s+(?:-\w*R|--recursive)/, N_('批量改动权限或属主')],
  [{ test: downloadsIntoShell }, N_('下载脚本并直接执行')],
  [{ test: command => /\bgit\s+(?:reset\s+--hard|clean\s+-\w*f)/.test(command) || FORCE_PUSH.test(command) }, N_('丢弃或强制覆盖代码')],
  [/\bcrontab\s+-r\b/, N_('清空定时任务')],
];

// The same actions read word by word (shell.cjs), for what the patterns above miss: options in
// another place (rm data -rf, docker compose -f x.yml down, git -C dir reset --hard), quoted or split
// words, and commands inside others (bash -c, xargs, find -exec, docker exec). Only ever adds to them.
const DELETES = N_('删除文件或目录');
// The same kinds of action done with other tools: a service is as stopped by pm2 as by systemctl.
const SERVICE = N_('停止、重启或禁用服务'), CONTAINER = N_('停止或删除容器、镜像、卷'), MACHINE = N_('停止或删除虚拟机');
const DISK = N_('改动磁盘或文件系统'), DATABASE = N_('删除数据库数据'), CLUSTER = N_('删除或缩容集群资源');
const NETWORK = N_('改动网络，可能断开连接'), ACCOUNTS = N_('改动系统账户或权限'), POWER = N_('重启或关闭机器');
const has = (args, pattern) => args.some(a => pattern.test(a));
const flag = (args, letters) => args.slice(0, args.includes('--') ? args.indexOf('--') : undefined).some(a => new RegExp('^-[a-zA-Z]*[' + letters + ']').test(a));
// The subcommand, past options and their values: risky if it comes before a harmless one.
const verb = (args, risky, harmless) => { const found = args.find(a => risky.test(a) || harmless.test(a)); return !!found && risky.test(found); };
// A disk or a volume: anything under /dev that is not known to be something else.
const onDisk = path => /(?:^|:)\/dev\/(?!(?:null|zero|full|random|urandom|console|kmsg|log|tty\w*|std(?:in|out|err))$|(?:fd|pts|shm|mqueue|tcp|udp|net|input)(?:\/|$))\w/.test(path);
// What a command writes to: its redirections, and what the usual copying programs are given.
function writesTo(name, args, outs) {
  const files = args.filter(a => !a.startsWith('-'));
  if (name === 'tee') return [...outs, ...files];
  if (/^(?:cp|mv|install|rsync|scp)$/.test(name)) return files.length > 1 ? [...outs, files.at(-1)] : outs;
  if (name === 'curl' || name === 'wget') return [...outs, ...args.flatMap((a, i) => {
    const attached = /^(?:-[a-zA-Z]*[oO](?=\/)|--output(?:-document)?=)(.*)$/s.exec(a);
    return attached ? [attached[1]] : /^(?:-[a-zA-Z]*[oO]|--output(?:-document)?)$/.test(args[i - 1] || '') ? [a] : [];
  })];
  return outs;
}
// Files left empty: ": > file", "cat /dev/null > file", "cp /dev/null file". Not in the temporary folders.
function empties(name, args, cuts) {
  const nothing = name === ':' || name === 'true' || name === 'cat' && args.length === 1 && args[0] === '/dev/null';
  const files = nothing ? cuts : name === 'cp' && args.length === 2 && args[0] === '/dev/null' ? [args[1]] : [];
  return files.some(file => !/^\/(?:dev|tmp|var\/tmp)\/(?!(?:.*\/)?\.\.(?:\/|$))/.test(file));
}
function commandRisk({ name, args, words, bulk, outs = [], cuts = [] }) {
  if (writesTo(name, args, outs).some(onDisk)) return N_('直接写入磁盘设备');
  if (empties(name, args, cuts)) return DELETES;
  if (/^\/etc\/(?:rc\.d\/)?init\.d\//.test(words[0] || '')) return /^(?:stop|restart|force-stop)$/.test(args[0] || '') ? N_('停止或重启服务') : null;
  switch (name) {
    // Services.
    case 'supervisorctl': return has(args, /^(?:stop|restart|shutdown|reload|remove)$/) ? SERVICE : null;
    case 'pm2': return verb(args, /^(?:stop|restart|delete|del|kill)$/, /^(?:start|list|ls|status|logs|describe|show|jlist|monit|save|reload|startup|install)$/) ? SERVICE : null;
    case 'initctl': case 'monit': case 'bt': case 'caddy': case 'fail2ban-client': return has(args, /^(?:stop|restart|unmonitor)$/) ? SERVICE : null;
    case 'apachectl': case 'apache2ctl': case 'httpd': case 'apache2': return has(args, /^(?:stop|restart|graceful-stop)$/) ? SERVICE : null;
    case 'pg_ctl': case 'pg_ctlcluster': return has(args, /^(?:stop|restart)$/) ? SERVICE : null;
    case 'fuser': return flag(args, 'k') || args.includes('--kill') ? N_('结束进程') : null;
    case 'skill': return N_('结束进程');
    case 'telinit': return POWER;
    // Containers, virtual machines, clusters, cloud resources.
    case 'crictl': case 'ctr': return has(args, /^(?:rm|rmi|rmp|stop|stopp|delete|kill)$/) ? CONTAINER : null;
    case 'lxc': case 'incus': return verb(args, /^(?:delete|stop|restart|rm)$/, /^(?:list|ls|info|exec|launch|init|start|config|image|file)$/) ? MACHINE : null;
    case 'virsh': return has(args, /^(?:destroy|undefine|shutdown|reboot|reset|vol-delete|pool-destroy|pool-delete|snapshot-delete|snapshot-revert)$/) ? MACHINE : null;
    case 'qm': case 'pct': return has(args.slice(0, 1), /^(?:destroy|stop|shutdown|reboot|reset|rollback)$/) ? MACHINE : null;
    case 'terraform': case 'tofu': case 'pulumi': return has(args, /^-?(?:destroy|down)$/) ? CLUSTER : null;
    case 'aws': return has(args, /^(?:rm|rb|delete-[\w-]+|terminate-[\w-]+|stop-[\w-]+|--delete)$/) ? DELETES : null;
    case 'rclone': return has(args, /^(?:purge|delete|deletefile|sync|rmdirs?|move|moveto|cleanup)$/) ? DELETES : null;
    case 'mc': case 'gsutil': case 's3cmd': return has(args, /^(?:rm|rb|del)$/) ? DELETES : null;
    // Disks and file systems.
    case 'zfs': case 'zpool': return has(args.slice(0, 1), /^(?:destroy|rollback|offline|detach|remove|labelclear|export)$/) ? DISK : null;
    case 'btrfs': return has(args, /^del(?:ete)?$/) ? DISK : null;
    case 'mdadm': return has(args, /^(?:--(?:zero-superblock|stop|remove|fail|create)|-[SrfC])$/) ? DISK : null;
    case 'cryptsetup': return has(args, /^(?:luksFormat|luksErase|erase|reencrypt|luksKillSlot|luksRemoveKey)$/) ? DISK : null;
    case 'mke2fs': case 'pvcreate': case 'lvreduce': case 'vgreduce': case 'blkdiscard': return DISK;
    case 'sgdisk': case 'gdisk': case 'cfdisk': return has(args, /^(?:-p|-l|-i\S*|--print|--list.*|--info.*)$/) ? null : DISK;
    case 'mkswap': return has(args, /^\/dev\//) ? DISK : null;
    case 'resize2fs': return args.filter(a => !a.startsWith('-')).length > 1 || args.includes('-M') ? DISK : null;
    case 'lvresize': return has(args, /^(?:-L|-l|--size=|--extents=)?-\d/) ? DISK : null;
    case 'umount': return N_('改动磁盘挂载');
    case 'truncate': return args.some((a, i) => /^(?:-s|--size=)[-<]?0+\w*$/.test(a) || /^(?:-s|--size)$/.test(a) && /^(?:0+\w*$|[-<])/.test(args[i + 1] || '')) ? DELETES : null;
    // Data.
    case 'dropdb': case 'dropuser': case 'pg_dropcluster': return DATABASE;
    case 'mysqladmin': case 'mariadb-admin': return has(args, /^drop$/) ? DATABASE : null;
    case 'redis-cli': case 'valkey-cli': return has(args, /^(?:del|unlink)$/i) ? N_('清空缓存数据') : null;
    // The network the connection itself may go through.
    case 'ip': {
      const w = args.filter(a => !a.startsWith('-'));
      if (/^l(?:i(?:nk?)?)?$/.test(w[0] || '')) return w.includes('down') || /^del/.test(w[1] || '') ? NETWORK : null;
      return /^(?:a|r|ru|ro)/.test(w[0] || '') && /^(?:d(?:el(?:ete)?)?|f(?:l(?:ush)?)?)$/.test(w[1] || '') ? NETWORK : null;
    }
    case 'ifdown': return NETWORK;
    case 'ifconfig': return args.includes('down') ? NETWORK : null;
    case 'route': return has(args, /^del(?:ete)?$/) ? NETWORK : null;
    case 'nmcli': return has(args, /^(?:down|delete|del|off|disconnect)$/) ? NETWORK : null;
    case 'netplan': return args[0] === 'apply' ? NETWORK : null;
    case 'tc': return args.includes('qdisc') && has(args, /^(?:add|replace|change|del|delete)$/) ? NETWORK : null;
    case 'wg-quick': case 'tailscale': return has(args.slice(0, 1), /^(?:down|logout)$/) ? NETWORK : null;
    case 'ipset': return has(args, /^(?:-X|-F|-D|destroy|flush|del|swap)$/) ? N_('改动防火墙') : null;
    // Who can get in, and whether the machine starts.
    case 'gpasswd': case 'groupadd': case 'groupmod': case 'chsh': case 'newusers': case 'setenforce': return ACCOUNTS;
    case 'chage': return flag(args, 'l') || args.includes('--list') ? null : ACCOUNTS;
    case 'setfacl': return flag(args, 'R') || args.includes('--recursive') ? N_('批量改动权限或属主') : null;
    case 'chattr': return has(args, /^-[a-zA-Z]*i/) || flag(args, 'R') ? ACCOUNTS : null;
    case 'ssh-copy-id': return N_('改动登录、权限或挂载配置');
    case 'mv': return has(args, /(?:^|\/)\.ssh\/?$/) ? N_('改动登录、权限或挂载配置') : null;
    case 'perl': case 'ruby': return flag(args, 'i') && args.some(a => LOGIN_FILE.test(a)) ? N_('改动登录、权限或挂载配置') : null;
    case 'update-grub': case 'grub-install': case 'grub2-install': case 'efibootmgr': return N_('改动启动配置');
    case 'rm': return bulk || flag(args, 'rRf') || args.some(a => /^--(?:r|f)/.test(a)) ? DELETES : null;
    case 'unlink': case 'rmdir': return bulk ? DELETES : null;
    case 'sed': return (flag(args, 'i') || args.some(a => /^--in-place/.test(a))) && args.some(a => LOGIN_FILE.test(a)) ? N_('改动登录、权限或挂载配置') : null;
    case 'find': return args.includes('-delete') ? DELETES : null;
    case 'rsync': return args.some(a => /^--(?:del|delete(?:-[\w-]+)?|remove-source-files)$/.test(a)) ? DELETES : null;
    case 'git': {
      if (args.includes('reset') && args.includes('--hard') || args.includes('clean') && (flag(args, 'f') || args.includes('--force'))
        || args.includes('checkout') && (flag(args, 'f') || args.includes('--force') || has(args, /^(?:--|\.)$/))
        || args.includes('restore') && !(args.includes('--staged') && !args.includes('--worktree')) || args.includes('switch') && (flag(args, 'f') || has(args, /^--(?:force|discard-changes)$/))
        || args.includes('stash') && has(args, /^(?:drop|clear)$/) || args.includes('branch') && (flag(args, 'D') || args.includes('--force'))
        || args.includes('push') && (flag(args.slice(args.indexOf('push')), 'f') || args.some(a => /^--force|^\+./.test(a)))) return N_('丢弃或强制覆盖代码');
      return null;
    }
    case 'docker': case 'podman': case 'nerdctl': case 'docker-compose':
      return verb(args, /^(?:rm|rmi|kill|stop|restart|down|prune|leave)$/, /^(?:exec|run|logs|ps|inspect|images|build|pull|push|create|start|up|cp|top|stats|events|tag|history|port|diff|login|search|info|version|config|ls|list)$/) ? N_('停止或删除容器、镜像、卷') : null;
    case 'kubectl': case 'oc': case 'helm':
      if (args.includes('rollout') && has(args, /^(?:restart|undo)$/) || args.includes('replace') && args.includes('--force')) return CLUSTER;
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
    case 'useradd': case 'adduser': case 'userdel': case 'deluser': case 'usermod': case 'groupdel': case 'passwd': case 'chpasswd': case 'visudo': return N_('改动系统账户或权限');
    case 'dpkg': return flag(args, 'rP') || args.some(a => /^--(?:remove|purge)$/.test(a)) ? N_('卸载软件') : null;
    case 'rpm': return args.some(a => /^-e|^--erase$/.test(a)) ? N_('卸载软件') : null;
    case 'chmod': case 'chown': case 'chgrp': return flag(args, 'R') || args.includes('--recursive') ? N_('批量改动权限或属主') : null;
    // The program is in a variable ($x -rf dir, $CTL stop nginx): held for what the words after it would do.
    default: return /^\$/.test(name) ? commandRisk({ name: 'rm', args, words, bulk: false }) || commandRisk({ name: 'systemctl', args, words }) : null;
  }
}

const SENSITIVE_FILES = [
  [/(?:^|\/)(?:sshd_config|authorized_keys)$|^\/etc\/ssh\//, N_('改动 SSH 登录配置')],
  [/^\/etc\/(?:sudoers(?:\.d\/.*)?|shadow|passwd|group|gshadow|(?:pam\.d|security)\/.*)$/, N_('改动系统账户或权限')],
  [/^\/etc\/(?:fstab|crypttab)$/, N_('改动磁盘挂载')],
  [/^\/etc\/(?:iptables|nftables|ufw|firewalld)\b|^\/etc\/nftables\.conf$/, N_('改动防火墙')],
  [/^\/etc\/(?:netplan|network|NetworkManager|sysconfig\/network-scripts)\//, N_('改动网络，可能断开连接')],
  [/^\/boot\/|^\/etc\/default\/grub$/, N_('改动启动配置')],
];

// ---- security levels ------------------------------------------------------------------
// A host is 标准 (the rules above only), 谨慎 or 严格. The two stricter levels add rules the user
// chooses in Settings. They only ever add confirmations: the rules above apply at every level.
const LEVELS = { standard: N_('标准'), careful: N_('谨慎'), strict: N_('严格') };
const EXTRA_RULES = {
  install: {
    label: N_('安装软件或拉取镜像'),
    run: [
      optioned(/\b(?:apt|apt-get|aptitude|yum|dnf|zypper|apk|pacman|snap|brew)\s+/g, /(?:install|add|reinstall|-S\w*)\b/y),
      optioned(/\bdpkg\s+/g, /-i\b/y), optioned(/\brpm\s+/g, /-[iU]\w*\b/y),
      /\bpip[\d.]*\s+install\b|\bpython[\d.]*\s+-m\s+pip\s+install\b|\bpipx\s+install\b|\buv\s+(?:pip\s+install|tool\s+install)\b/,
      optioned(/\b(?:npm|pnpm|yarn)\s+/g, /(?:i|install|add)\b/y), /\bnpx\s|\bbunx?\s+(?:add|install|x)\b/,
      /\b(?:gem|cargo|go)\s+install\b/,
      worded(/\bdocker(?:-compose)?\s/, /\s(?:pull|run|create|up)\b/g),
    ],
  },
  enable: {
    label: N_('新建服务或设为开机自启'),
    run: [worded(/\bsystemctl\s/, /\s(?:enable|unmask|link|reenable|preset)\b/g), /\bupdate-rc\.d\b|\bchkconfig\s+\S+\s+on\b/, written(/[;&|\n]/g, /\/(?:etc|lib|usr\/lib)\/systemd\/system\//g)],
    file: [/^\/(?:etc|lib|usr\/lib)\/systemd\/system\//, /^\/etc\/init\.d\//],
  },
  cron: {
    label: N_('添加或修改定时任务'),
    run: [/\bcrontab\b(?!\s+-l\b)/, gap(/\bsystemd-run\b/g, /[;&|\n]/g, /--on-/g), written(/[;&|\n]/g, /\/(?:etc\/cron|var\/spool\/cron)/g)],
    file: [/^\/etc\/cron|^\/var\/spool\/cron\//, /^\/etc\/anacrontab$/],
  },
  config: {
    label: N_('改动 /etc 下的配置'),
    run: [written(/[;&|\n]/g, /[\s'"=]\/etc\//g)],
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
  // Judged as written and with its paths as the server reads them (/etc//sudoers is /etc/sudoers).
  const commands = name === 'run' ? [...new Set([String(args.command || ''), plainPaths(args.command)])] : [];
  const paths = [...new Set([String(args.path || ''), plainPath(args.path)])];
  if (name === 'run') {
    for (const command of commands) {
      if (onlyTmp(command)) continue;
      for (const [pattern, reason] of COMMAND_RULES) if (pattern.test(command)) return tr(reason);
      for (const unit of commandsOf(command).commands) { const reason = commandRisk(unit); if (reason) return tr(reason); }
    }
  }
  const writes = name === 'write_file' || name === 'edit_file';
  if (writes) {
    for (const [pattern, reason] of SENSITIVE_FILES) if (paths.some(path => pattern.test(path))) return tr(reason);
  }
  if (!extra?.rules?.length || !['run', 'write_file', 'edit_file', 'upload'].includes(name)) return null;
  const level = LEVELS[extra.level] || '';
  for (const rule of extra.rules.map(r => EXTRA_RULES[r]).filter(Boolean)) {
    const hit = rule.all
      || (name === 'run' && rule.run?.some(p => commands.some(command => p.test(command))))
      || (writes && rule.file?.some(p => paths.some(path => p.test(path))));
    if (hit) return tr('{0}（{1}主机）', tr(rule.label), tr(level));
  }
  return null;
}

// ---- what a command runs that its own text does not show (P49 R1) ------------------------------
// The rules above read the command. A script file it runs, text decoded and piped into a shell, or
// eval of a variable are not in that text: the same action must meet the same rule however it is
// wrapped. Script files are read from the server (service.cjs) and judged here by their content;
// forms whose content cannot be known beforehand always need approval.

const DECODE_EXEC = gap(/\b(?:exec|eval)\s*\(/g, /\n/g, /b64decode|\.decode\(|fromhex|decompress|atob\(|Buffer\.from/g);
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
  [/\bshutil\.rmtree\b|\bos\.(?:remove|unlink|rmdir|removedirs)\s*\(|\.unlink\(\s*\)|\.rmdir\(\s*\)|\bfs\.(?:rm|unlink|rmdir)\s*\(|\b(?:rmSync|unlinkSync|rmdirSync)\s*\(|\bFileUtils\.rm(?:_rf|_r)?\b|\b(?:unlink|rmtree)\s*\(|\bunlink\s+(?:glob\b|[<$@"'])/, N_('删除文件或目录')],
  [/(?:sshd_config|authorized_keys|\/etc\/(?:sudoers|shadow|passwd|fstab))["']\s*,\s*(?:mode\s*=\s*)?["'][wa+]/, N_('改动登录、权限或挂载配置')],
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
