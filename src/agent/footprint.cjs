// What a task left on a server: a before / after comparison the kernel takes itself, so the record
// does not depend on the model remembering (or admitting) what it installed, started or wrote.
//
// - Before the first change on a host, a baseline is written on that host (lists of packages,
//   services, cron entries, listening ports, containers, accounts; the directory tree of the usual
//   places; a time marker). It stays there, in a private folder of its own, so only the small
//   difference ever travels.
// - When a run ends, the same lists are taken again and compared there. Files changed since the
//   marker are listed (new folders as one entry with their size), and background processes
//   started since then and detached from any service.
// - It is a record, never a gate: a failed or partial scan is reported, the task carries on.
// - What Opsyn needs there does not pile up: a scan removes its own lists and the work folder when
//   that is empty; a new baseline removes this login's baselines and undo backups unused for 30 days.
//   A work folder with files in it, and files a person attached, are only removed by the clean-up or
//   with the conversation: something may be running from there.
// - It sees every change on the host in that time, whoever made it (the user's own terminal too);
//   attribute() tells this conversation's part from the rest.
const { tr } = require('../i18n.cjs');
const { quote } = require('../agent-remote.cjs');
const { writeTargets } = require('./scope.cjs');

const ID = /^[a-f0-9-]{36}$/;
const workDirectory = taskId => '/tmp/opsyn-work-' + taskId;
const baseDirectory = taskId => '/tmp/.opsyn-footprint-' + taskId;
const ANY_ID = [8, 4, 4, 4, 12].map(n => '?'.repeat(n)).join('-');   // as a file name pattern

// Lists compared as sets. Order matters only for display.
const LISTS = ['packages', 'pip', 'npm', 'units', 'enabled', 'running', 'cron', 'ports', 'containers', 'images', 'volumes', 'users'];
const ROOTS = '/etc /opt /srv /usr/local /var/www /root /home /tmp /var/tmp';
// Never reported: Opsyn's own folders, per-service private temp, and caches nobody reads.
const PRUNE = "-path '/tmp/opsyn-*' -o -path '/tmp/.opsyn-*' -o -path '/root/.opsyn' -o -path '/home/*/.opsyn' -o -path '/tmp/systemd-private-*' -o -path '/var/tmp/systemd-private-*' -o -path '/tmp/snap-private-tmp' -o -path '/proc' -o -path '/sys'";
const LIMIT = 200;

const SNAPSHOT = `snap() {
  d=$1; mkdir -p "$d"
  { dpkg-query -W -f='\${db:Status-Abbrev} \${Package}\\n' 2>/dev/null | awk '$1=="ii"{print $2}'; rpm -qa --qf '%{NAME}\\n' 2>/dev/null; apk info 2>/dev/null; } | sort -u > "$d/packages"
  { command -v python3 >/dev/null && timeout 8 python3 -m pip list --format=freeze 2>/dev/null | cut -d= -f1; } | sort -u > "$d/pip"
  { command -v npm >/dev/null && timeout 8 npm ls -g --depth=0 --parseable 2>/dev/null | tail -n +2 | sed 's#.*/node_modules/##'; } | sort -u > "$d/npm"
  systemctl list-unit-files --type=service,timer --no-legend --no-pager 2>/dev/null | awk '{print $1}' | sort -u > "$d/units"
  systemctl list-unit-files --type=service,timer --state=enabled --no-legend --no-pager 2>/dev/null | awk '{print $1}' | sort -u > "$d/enabled"
  systemctl list-units --type=service --state=running --no-legend --no-pager --plain 2>/dev/null | awk '{print $1}' | sort -u > "$d/running"
  { crontab -l 2>/dev/null | grep -v '^[[:space:]]*#' | grep -v '^[[:space:]]*$' | sed 's/^/crontab: /'; ls -1 /etc/cron.d 2>/dev/null | sed 's#^#/etc/cron.d/#'; } | sort -u > "$d/cron"
  ss -lntu 2>/dev/null | awk 'NR>1{print $1" "$5}' | sort -u > "$d/ports"
  { command -v docker >/dev/null && timeout 8 docker ps -a --format '{{.Names}} ({{.Image}})' 2>/dev/null; } | sort -u > "$d/containers"
  { command -v docker >/dev/null && timeout 8 docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null; } | sort -u > "$d/images"
  { command -v docker >/dev/null && timeout 8 docker volume ls -q 2>/dev/null; } | sort -u > "$d/volumes"
  cut -d: -f1 /etc/passwd 2>/dev/null | sort -u > "$d/users"
  { timeout 20 nice -n 10 find ${ROOTS} -xdev -maxdepth 4 \\( ${PRUNE} \\) -prune -o -type d -print 2>/dev/null; echo $? > "$d/dirs.rc"; } | sort -u > "$d/dirs"
}`;

function check(taskId) {
  if (!ID.test(taskId || '')) throw new Error(tr('任务 ID 无效'));
}

// Run once per host, before the first change. Prints @@baseline (or @@exists: a baseline from an
// earlier run of this task is kept, so the record covers the whole conversation).
function baselineScript(taskId) {
  check(taskId);
  return `export LC_ALL=C; umask 077
B=${quote(baseDirectory(taskId))}; W=${quote(workDirectory(taskId))}
mkdir -p "$W" || { echo '@@error 无法创建记录目录'; exit 0; }
[ -f "$B/marker" ] && { touch "$B"; echo '@@exists'; exit 0; }
mkdir -p "$B" || { echo '@@error 无法创建记录目录'; exit 0; }
${SNAPSHOT}
snap "$B/base"; touch "$B/marker"; echo '@@baseline'
mine="-maxdepth 1 -type d -user $(id -u)"
find /tmp $mine \\( -name '.opsyn-footprint-${ANY_ID}' -o -name 'opsyn-recovery-${ANY_ID}' \\) -mtime +30 -exec rm -rf -- {} + 2>/dev/null
find /tmp $mine -name 'opsyn-work-${ANY_ID}' -mtime +0 -exec rmdir -- {} + 2>/dev/null
exit 0`;
}

// Compare now with the baseline. Sections: @@<list> with "+ item" / "- item" lines, @@dirs
// ("<KiB>\t<path>"), @@files ("n|m|?\t<path>": new, existed before, unknown), @@procs, @@workdir ("<KiB>\t<files>"), @@missing when the baseline is gone.
function scanScript(taskId) {
  check(taskId);
  return `export LC_ALL=C; umask 077
B=${quote(baseDirectory(taskId))}; W=${quote(workDirectory(taskId))}
[ -f "$B/marker" ] || { echo '@@missing'; exit 0; }
${SNAPSHOT}
rm -rf "$B/now"; snap "$B/now"
for f in ${LISTS.join(' ')}; do
  echo "@@$f"; comm -13 "$B/base/$f" "$B/now/$f" | head -${LIMIT} | sed 's/^/+ /'; comm -23 "$B/base/$f" "$B/now/$f" | head -${LIMIT} | sed 's/^/- /'
done
comm -13 "$B/base/dirs" "$B/now/dirs" | awk '{p=$0; top=1; while (match(p, /\\/[^\\/]*$/) && RSTART>1) { p=substr(p,1,RSTART-1); if (p in seen) {top=0; break} } seen[$0]=1; if (top) print}' > "$B/top"
echo '@@dirs'; head -${LIMIT} "$B/top" | while IFS= read -r d; do printf '%s\\t%s\\n' "$(timeout 5 du -sk -- "$d" 2>/dev/null | cut -f1)" "$d"; done
sed 's#$#/#' "$B/top" > "$B/prefixes"
M=$(stat -c %Y "$B/marker")
echo '@@files'; timeout 30 nice -n 10 find ${ROOTS} -xdev \\( ${PRUNE} \\) -prune -o -type f -newer "$B/marker" -print 2>/dev/null | grep -v -F -f "$B/prefixes" | head -${LIMIT + 1} | while IFS= read -r f; do
  b=$(stat -c %W -- "$f" 2>/dev/null); if [ "\${b:-0}" -gt 0 ] 2>/dev/null; then if [ "$b" -gt "$M" ]; then t=n; else t=m; fi; else t='?'; fi; printf '%s\\t%s\\n' "$t" "$f"
done
age=$(( $(date +%s) - M ))
echo '@@procs'; { ps -eww -o pid=,ppid=,etimes=,unit=,user=,args= 2>/dev/null || ps -eww -o pid=,ppid=,etimes=,user=,args= | awk '{$3=$3" -"; print}'; } | awk -v age="$age" '$2==1 && $3<=age' | head -50
echo '@@workdir'; [ -d "$W" ] && printf '%s\\t%s\\n' "$(du -sk -- "$W" 2>/dev/null | cut -f1)" "$(find "$W" -type f 2>/dev/null | wc -l)"
rm -rf -- "$B/now" "$B/top" "$B/prefixes"; rmdir "$W" 2>/dev/null
exit 0`;
}

// Removes the baseline (and nothing else). Used when the record is no longer wanted.
function forgetScript(taskId) {
  check(taskId);
  return `rm -rf -- ${quote(baseDirectory(taskId))}`;
}

function sections(text) {
  const out = {};
  let current = null;
  for (const line of String(text || '').split('\n')) {
    const head = /^@@(\w+)(?:\s(.*))?$/.exec(line);
    if (head) { current = head[1]; out[current] ||= []; if (head[2]) out[current].push(head[2]); continue; }
    if (current && line.trim()) out[current].push(line.replace(/\r$/, ''));
  }
  return out;
}

// Session processes left running in the background (nohup, setsid, a test server). A process that
// belongs to a service or a container is already counted there.
function strayProcess(unit) {
  return unit === '-' || /^session-.*\.scope$/.test(unit) || /^run-.*\.scope$/.test(unit);
}

function parseScan(text) {
  const s = sections(text);
  if (s.missing) return { missing: true };
  const result = {};
  for (const name of LISTS) {
    const lines = s[name] || [];
    result[name] = {
      added: lines.filter(l => l.startsWith('+ ')).map(l => l.slice(2)),
      removed: lines.filter(l => l.startsWith('- ')).map(l => l.slice(2)),
    };
  }
  result.dirs = (s.dirs || []).map(line => {
    const [size, ...rest] = line.split('\t');
    return { path: rest.join('\t'), kib: Number(size) || 0 };
  }).filter(d => d.path);
  // "n\t/path" (created after the baseline), "m\t/path" (existed before, changed), "?\t/path"; a bare path is unknown.
  const files = (s.files || []).map(line => { const m = /^([nm?])\t(.*)$/.exec(line); return m ? { path: m[2], kind: m[1] } : { path: line, kind: '?' }; });
  result.files = files.slice(0, LIMIT).map(f => f.path);
  result.existing = files.slice(0, LIMIT).filter(f => f.kind === 'm').map(f => f.path);
  result.uncertain = files.slice(0, LIMIT).filter(f => f.kind === '?').map(f => f.path);
  result.moreFiles = files.length > LIMIT;
  result.processes = (s.procs || []).map(line => {
    const [pid, , etimes, unit, user, ...args] = line.trim().split(/\s+/);
    return { pid: Number(pid), seconds: Number(etimes), unit, user, command: args.join(' ') };
  }).filter(p => p.pid && strayProcess(p.unit)).map(({ unit, ...p }) => p);
  const [kib, count] = (s.workdir?.[0] || '').split('\t');
  result.workdir = s.workdir?.length ? { kib: Number(kib) || 0, files: Number(count) || 0 } : null;
  return result;
}

// How much is there, for a one-line summary.
function counts(result) {
  if (!result || result.missing) return {};
  const n = list => list?.added.length || 0;
  return {
    packages: n(result.packages) + n(result.pip) + n(result.npm),
    services: n(result.units) + n(result.enabled) + n(result.running),
    cron: n(result.cron),
    ports: n(result.ports),
    docker: n(result.containers) + n(result.images) + n(result.volumes),
    users: n(result.users),
    files: result.files.length + result.dirs.length,
    processes: result.processes.length,
  };
}

function empty(result) {
  return !result || result.missing || (!Object.values(counts(result)).some(Boolean)
    && !LISTS.some(name => result[name].removed.length) && !result.workdir?.files);
}

// ---- for the model ------------------------------------------------------------------
// The record in brief, for the per-round state: the model made most of it and knows what for, so it
// is the one to clean up when asked (it runs its own commands, through the guard and risk gate like
// any other). Files that existed before are named apart: those are restored, never deleted.
function brief(result, limit = 2400) {
  if (!result || result.missing) return '';
  const lines = [];
  const list = (label, items) => { if (items?.length) lines.push(tr('{0}：{1}', label, items.join(tr('；')))); };
  const added = name => result[name]?.added || [];
  list(tr('新装软件包'), added('packages'));
  list(tr('新装 Python 包'), added('pip'));
  list(tr('新装 npm 全局包'), added('npm'));
  list(tr('新服务'), added('units'));
  list(tr('新设为开机自启'), added('enabled'));
  list(tr('新运行的服务'), added('running'));
  list(tr('新定时任务'), added('cron'));
  list(tr('新监听端口'), added('ports'));
  list(tr('新容器'), added('containers'));
  list(tr('新镜像'), added('images'));
  list(tr('新卷'), added('volumes'));
  list(tr('新账户'), added('users'));
  list(tr('新文件夹'), (result.dirs || []).map(d => tr('{0}（{1} KB）', d.path, d.kib)));
  const existing = new Set(result.existing || []), uncertain = new Set(result.uncertain || []);
  list(tr('新建的文件'), (result.files || []).filter(f => !existing.has(f) && !uncertain.has(f)));
  list(tr('改过的文件（不确定是否新建）'), [...uncertain]);
  list(tr('改过的已有文件（不要删除）'), [...existing]);
  list(tr('脱离会话的后台进程'), (result.processes || []).map(p => `pid ${p.pid} ${p.command}`));
  if (result.workdir?.files) lines.push(tr('工作目录里有 {0} 个文件', result.workdir.files));
  const text = lines.join('\n');
  return text.length > limit ? text.slice(0, limit) + tr('…（更多从略）') : text;
}

// ---- whose it is, and what is only for the work ----------------------------------------
// The scan sees every change on the host in that time. What this conversation made is told apart
// by its own trail: the paths it wrote, uploaded or had uploaded to it, and the commands it ran.
// What cannot be tied to it is kept apart (others): not offered for clean-up, not handed to the
// assistant to remove. When unsure it goes to others: a result listed there is only not cleaned,
// while another program's file taken for ours could be deleted.
const BROAD = new Set(['/', '/etc', '/opt', '/srv', '/usr', '/usr/local', '/var', '/var/www', '/var/log', '/var/lib', '/root', '/home', '/tmp', '/var/tmp']);
const PATH = /^['"]?(\/[^\s'";&|<>()`*?[]*)['"]?$/;
const INTERPRETERS = new Set(['python', 'python3', 'node', 'bash', 'sh', 'perl', 'ruby', 'java', 'php', 'nohup', 'setsid', 'sudo', 'env', 'exec']);
const BACKGROUND = /\bnohup\b|\bsetsid\b|\bdisown\b|\bscreen\b|\btmux\b|\bdaemon\b|systemd-run|&\s*(?:$|;|\n|\))/;
const TEMP_NAME = /(?:^|[._-])(?:test|tests|check|debug|tmp|temp|scratch|probe|bench|selftest)(?:[._-]|$)/i;

function escape(text) { return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function mentions(text, name) {
  return !!name && new RegExp(`(?<![\\w.-])${escape(name)}(?![\\w-])`, 'i').test(text);
}

// Where a command puts things, by its own options: only for commands that write there (ls -d or
// ls -t name a folder only to look at it).
const DESTINATION = {
  tar: ['-C', '--directory'], unzip: ['-d'], curl: ['-o', '--output'], wget: ['-O', '--output-document', '-P', '--directory-prefix'],
  cp: ['-t', '--target-directory'], mv: ['-t', '--target-directory'], install: ['-t', '--target-directory'], git: ['-C'], make: ['-C'],
  useradd: ['-d', '--home-dir'], pip: ['-t', '--target', '--prefix'], pip3: ['-t', '--target', '--prefix'], npm: ['--prefix'], sort: ['-o'],
};

// Paths a command makes or changes: the writing commands of scope.writeTargets, mkdir, git clone's
// folder, and the destination options above.
function madePaths(command) {
  const text = String(command || '');
  const out = new Set(writeTargets(text));
  const add = raw => { const m = PATH.exec(raw || ''); if (m) out.add(m[1].replace(/\/+$/, '') || '/'); };
  for (const part of text.split(/;|&&|\|\||\||\n|\$\(|`|\(|\)/)) {
    let w = part.trim().split(/\s+/).filter(Boolean);
    let from = 0;
    while (from < w.length && (/^(?:sudo|env|nohup|time|nice|ionice|command|exec)$/.test(w[from]) || /^\w+=/.test(w[from]))) from++;
    if (from) w = w.slice(from);
    const name = (w[0] || '').replace(/^.*\//, '');
    if (name === 'mkdir') w.slice(1).forEach(add);
    if (name === 'git' && w.includes('clone')) add(w.filter(a => !a.startsWith('-')).at(-1));
    for (const option of DESTINATION[name] || []) {
      // -o, or short flags run together ending in it (curl -so), or --output=…
      const short = /^-\w$/.test(option) && new RegExp(`^-[a-zA-Z]+${option[1]}$`);
      w.forEach((a, i) => { if (a === option || (short && short.test(a))) add(w[i + 1]); else if (a.startsWith(option + '=')) add(a.slice(option.length + 1)); });
    }
  }
  return [...out].filter(p => !BROAD.has(p));
}

// Files changed in place by sed -i: they existed before, though the rewrite gives them a new birth time.
function inPlace(command) {
  const out = [];
  for (const part of String(command || '').split(/;|&&|\|\||\||\n/)) {
    const w = part.trim().split(/\s+/);
    const at = w.findIndex(x => /(^|\/)sed$/.test(x));
    if (at < 0 || !w.slice(at + 1).some(a => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) continue;
    for (const a of w.slice(at + 1)) { const m = PATH.exec(a); if (m) out.push(m[1]); }
  }
  return out;
}

const covers = (prefix, path) => path === prefix || path.startsWith(prefix.replace(/\/$/, '') + '/');
const blank = () => ({ dirs: [], files: [], existing: [], uncertain: [], processes: [], moreFiles: false, workdir: null, ...Object.fromEntries(LISTS.map(n => [n, { added: [], removed: [] }])) });

// trail: { commands, paths (written or uploaded to), existed (changed in place, there before),
// kept (results: the agreed scope, reported artifacts, files handed over) }.
// Returns the record split in two, and what of this conversation's part looks temporary.
function attribute(result, trail = {}) {
  if (!result || result.missing) return { ours: result, others: null, temporary: [] };
  const commands = (trail.commands || []).map(String);
  const text = commands.join('\n');
  const made = [...new Set([...(trail.paths || []), ...commands.flatMap(madePaths)])].filter(p => p && !BROAD.has(p));
  const existed = new Set([...(trail.existed || []), ...commands.flatMap(inPlace)]);
  const kept = (trail.kept || []).filter(p => typeof p === 'string' && p.startsWith('/') && !BROAD.has(p.replace(/\/+$/, '')));
  const ownPath = p => made.some(t => covers(t, p) || covers(p, t));
  const has = re => re.test(text);
  const docker = has(/\b(?:docker|podman|nerdctl)\b/), compose = has(/\bcompose\b/);
  const unit = u => { const base = u.replace(/\.(service|timer)$/, ''); return mentions(text, base) || ownPath('/etc/systemd/system/' + u) || ownPath('/lib/systemd/system/' + u); };
  const rules = {
    packages: p => has(/\b(?:apt-get|apt|dnf|yum|zypper|apk|pacman|dpkg|rpm)\b[^\n;&|]*\s(?:install|reinstall|add|-S\w*|-i)\b/) || mentions(text, p),
    pip: p => has(/\bpip3?\b|-m\s+pip\b|\bpipx\b|\buv\b/) || mentions(text, p),
    npm: p => has(/\b(?:npm|pnpm|yarn)\b/) || mentions(text, p),
    units: unit, enabled: unit, running: unit,
    cron: c => c.startsWith('crontab: ') ? has(/\bcrontab\b/) : ownPath(c) || mentions(text, c),
    ports: p => mentions(text, p.replace(/^.*:/, '')),
    containers: c => docker && (compose || mentions(text, c.replace(/ \(.*$/, '')) || mentions(text, (/\((.*?)(?::[^:/]*)?\)$/.exec(c) || [])[1])),
    images: i => docker && (compose || mentions(text, i.replace(/:[^:/]*$/, ''))),
    volumes: v => docker && (compose || mentions(text, v)),
    users: u => has(/\b(?:useradd|adduser)\b/) && mentions(text, u),
  };
  const ours = blank(), others = blank();
  for (const name of LISTS) for (const side of ['added', 'removed']) {
    for (const item of result[name]?.[side] || []) (rules[name](item) ? ours : others)[name][side].push(item);
  }
  // A new folder in a home's hidden folders named after a package this conversation installed is
  // that package's download or cache (pip install playwright → ~/.cache/ms-playwright).
  const installed = ['packages', 'pip', 'npm'].flatMap(name => ours[name].added).map(p => p.toLowerCase()).filter(p => p.length >= 4);
  const cacheOf = p => /^\/(?:root|home\/[^/]+)\/\./.test(p) && installed.some(name => p.replace(/^.*\//, '').toLowerCase().includes(name));
  for (const d of result.dirs || []) (ownPath(d.path) || cacheOf(d.path) ? ours : others).dirs.push(d);
  const existing = new Set(result.existing || []), uncertain = new Set(result.uncertain || []);
  for (const f of result.files || []) {
    const side = ownPath(f) ? ours : others;
    side.files.push(f);
    if (existing.has(f) || (side === ours && existed.has(f))) side.existing.push(f);
    else if (uncertain.has(f)) side.uncertain.push(f);
  }
  ours.moreFiles = others.moreFiles = !!result.moreFiles;
  for (const p of result.processes || []) {
    const tokens = p.command.split(/\s+/).flatMap(t => [t, t.replace(/^.*\//, '')])
      .filter(t => t.length >= 3 && !t.startsWith('-') && !INTERPRETERS.has(t) && !/^\d{1,3}$/.test(t));
    const started = commands.some(c => BACKGROUND.test(c) && tokens.some(t => mentions(c, t)));
    (started ? ours : others).processes.push(p);
  }
  ours.workdir = result.workdir || null;

  // Only for the work: the work folder, what it made in /tmp, test and debug files, processes it
  // left running. Results (the agreed scope, what it reported, what was handed over) never are.
  const result_ = p => kept.some(k => covers(k.replace(/\/+$/, ''), p));
  const scratch = p => !result_(p) && (covers('/tmp', p) || covers('/var/tmp', p) || TEMP_NAME.test(p.replace(/^.*\//, '')));
  const temporary = [];
  if (ours.workdir?.files) temporary.push(tr('工作目录（{0} 个文件）', ours.workdir.files));
  for (const d of ours.dirs) if (scratch(d.path)) temporary.push(d.path);
  const old = new Set(ours.existing);
  for (const f of ours.files) if (!old.has(f) && scratch(f)) temporary.push(f);
  for (const p of ours.processes) temporary.push(`pid ${p.pid} ${p.command}`);
  return { ours, others: empty(others) ? null : others, temporary: temporary.slice(0, 50) };
}

// The others in one line, for the assistant: there, but not this conversation's to touch.
function othersBrief(others, limit = 600) {
  if (!others || empty(others)) return '';
  const items = [
    ...LISTS.flatMap(name => others[name]?.added || []),
    ...(others.dirs || []).map(d => d.path),
    ...(others.files || []),
    ...(others.processes || []).map(p => `pid ${p.pid} ${p.command}`),
  ];
  const text = tr('同期其他改动（对不上这个对话的命令，可能是别的程序或人做的，不要动）：{0}', items.join(tr('；')));
  return text.length > limit ? text.slice(0, limit) + tr('…（更多从略）') : text;
}

// Opsyn's own folders on a host: the work folder, the baseline, and the copies for undo (of a write with
// an unknown outcome too, which no record offers). Removed when the conversation is.
function forgetAllScript(taskId) {
  check(taskId);
  return `rm -rf -- ${[workDirectory(taskId), baseDirectory(taskId), '/tmp/opsyn-recovery-' + taskId].map(quote).join(' ')}`;
}

module.exports = { workDirectory, baseDirectory, baselineScript, scanScript, forgetScript, forgetAllScript, parseScan, counts, empty, brief, attribute, othersBrief, LISTS };
