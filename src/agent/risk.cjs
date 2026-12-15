// Risk gate: actions that need the user's explicit "允许" before they run, whatever the mode or
// plan. This is an extra hard stop on top of the guard's invariants, never a replacement.
// A false positive costs one click; a false negative can cost a server, so patterns are broad.
const { createHash } = require('node:crypto');
const { tr, N_ } = require('../i18n.cjs');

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
  [/(?:>>?|\btee\b|\bsed\s+(?:-\S+\s+)*-i|\b(?:cp|mv|rm|ln|install|truncate|chmod|chown)\b)[^;&|]*(?:sshd_config|authorized_keys|\/etc\/sudoers|\/etc\/shadow|\/etc\/passwd|\/etc\/fstab)/, N_('改动登录、权限或挂载配置')],
  [/\b(?:apt|apt-get|yum|dnf|zypper|apk|pacman|snap)\s+(?:[\w-]+\s+)*(?:remove|purge|autoremove|erase|del|-R\w*)\b/, N_('卸载软件')],
  [/\b(?:chmod|chown|chgrp)\s+(?:-\w*R|--recursive)/, N_('批量改动权限或属主')],
  [/\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/, N_('下载脚本并直接执行')],
  [/\bgit\s+(?:reset\s+--hard|clean\s+-\w*f|push\s+[^;&|]*(?:--force|-f\b))/, N_('丢弃或强制覆盖代码')],
  [/\bcrontab\s+-r\b/, N_('清空定时任务')],
];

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
    if (!tmpCleanup) for (const [pattern, reason] of COMMAND_RULES) if (pattern.test(command)) return tr(reason);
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

// What exactly is being approved: the same tool, host and command (or path and content, path and edits, or attachment and folder).
function approvalKey(name, args) {
  const what = name === 'run' ? args.command
    : name === 'upload' ? args.attachmentId + '\n' + args.directory
    : name === 'edit_file' ? JSON.stringify([args.path, args.sha256, args.edits.map(e => [e.old, e.new, !!e.all])])
    : name === 'scope' ? JSON.stringify([args.summary, args.change, args.keep])
    : args.path + '\n' + createHash('sha256').update(String(args.content ?? '')).digest('hex');
  return JSON.stringify([name, args.hostId || '', what]);
}

module.exports = { riskOf, approvalKey, LEVELS, EXTRA_RULES, DEFAULT_LEVELS, levelRules };
