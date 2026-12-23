// Live host metrics for hosts the user already has open (a terminal or a files tab).
// Sampling reuses that SSH connection: one read-only exec every few seconds, with the tools the
// system ships with — Linux: /proc and df; FreeBSD: sysctl, netstat, df; macOS: the same plus
// vm_stat, and a 1-second CPU sample from iostat (macOS has no cumulative CPU counters to read).
// No connection is ever opened just for monitoring, and nothing is written to disk. Nothing is sampled
// while the window is minimized or closed to the tray: nobody is looking.
// The script is POSIX sh: a login shell of csh/tcsh (older FreeBSD root) reports unsupported.
const { tr } = require('./i18n.cjs');
const MONITOR_COMMAND = [
  '# OPSYN_METRICS_V1',
  'LC_ALL=C; export LC_ALL',
  'if [ -r /proc/stat ] && [ -r /proc/meminfo ]; then',
  "  printf 'STAT\\n'; head -n 1 /proc/stat",
  "  printf 'UPTIME\\n'; cat /proc/uptime",
  "  printf 'LOAD\\n'; cat /proc/loadavg",
  "  printf 'MEM\\n'; cat /proc/meminfo",
  "  printf 'NET\\n'; cat /proc/net/dev",
  "  printf 'DISK\\n'; df -Pk /",
  'else case "$(uname -s 2>/dev/null)" in',
  '  FreeBSD)',
  "    printf 'OS\\nFreeBSD\\nNOW\\n'; date +%s",
  "    printf 'SYSCTL\\n'; sysctl kern.cp_time kern.boottime vm.loadavg hw.physmem hw.pagesize vm.stats.vm.v_free_count vm.stats.vm.v_inactive_count 2>/dev/null",
  "    printf 'NET\\n'; netstat -ibn 2>/dev/null",
  "    printf 'DISK\\n'; df -Pk /;;",
  '  Darwin)',
  "    printf 'OS\\nDarwin\\nNOW\\n'; date +%s",
  "    printf 'SYSCTL\\n'; sysctl kern.boottime vm.loadavg hw.memsize 2>/dev/null",
  "    printf 'VM\\n'; vm_stat",
  "    printf 'NET\\n'; netstat -ibn 2>/dev/null",
  // Since macOS 10.15 the files are on the Data volume; / is the read-only system.
  "    printf 'DISK\\n'; if [ -d /System/Volumes/Data ]; then df -Pk /System/Volumes/Data; else df -Pk /; fi",
  "    printf 'CPU\\n'; iostat -c 2 -w 1;;",
  "  *) printf 'UNSUPPORTED\\n'; exit 0;;",
  'esac; fi',
  "printf 'END\\n'",
].join('\n');

const SECTIONS = ['STAT', 'UPTIME', 'LOAD', 'MEM', 'OS', 'NOW', 'SYSCTL', 'VM', 'CPU', 'NET', 'DISK', 'END'];
const number = s => /^\d+(?:\.\d+)?$/.test(s || '') ? Number(s) : null;
// Virtual and tunnel interfaces: counting them too would count the same traffic twice.
const VIRTUAL = /^(?:lo|docker|veth|br-|virbr|utun|awdl|llw|gif|stf|bridge|anpi|ap\d|pflog|pfsync|enc|tun|tap|epair|vnet)/;

// df -Pk: blocks, used, available, capacity, mount. Matched by that run of numbers, so a name with
// spaces on either side (a device, a mount point) does not shift the columns.
function parseDisk(text) {
  const m = text.match(/\s(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+\S/);
  return m ? { total: Number(m[1]) * 1024, used: Number(m[2]) * 1024, percent: Math.min(100, Number(m[4])) } : null;
}

// netstat -ibn (FreeBSD, macOS): the <Link#n> row of each interface has its byte counters. Columns
// are read from the right by the header's names: Address is empty on some rows.
function parseNetstat(text) {
  const lines = text.split('\n').map(line => line.trim().split(/\s+/));
  const header = lines.find(r => r.includes('Ibytes') && r.includes('Obytes'));
  if (!header) return {};
  const fromRight = name => header.length - header.indexOf(name);
  const interfaces = {};
  for (const r of lines) {
    if (!/^<Link#\d+>$/.test(r[2] || '') || r[0].endsWith('*') || VIRTUAL.test(r[0]) || interfaces[r[0]]) continue;
    const rx = number(r[r.length - fromRight('Ibytes')]), tx = number(r[r.length - fromRight('Obytes')]);
    if (rx !== null && tx !== null) interfaces[r[0]] = { rx, tx };
  }
  return interfaces;
}

// FreeBSD and macOS. now: this computer's clock (seconds), for the time between two samples.
function parseBSD(section, now) {
  const sysctl = Object.fromEntries([...section('SYSCTL').matchAll(/^([\w.]+): (.*)$/gm)].map(m => [m[1], m[2].trim()]));
  const int = name => number(sysctl[name]);
  const boot = number(sysctl['kern.boottime']?.match(/sec = (\d+)/)?.[1]), clock = number(section('NOW').trim());
  const uptime = boot && clock && clock >= boot ? clock - boot : null;
  const load = number(sysctl['vm.loadavg']?.match(/[\d.]+/)?.[0]);
  let cpu = null, memory = null;
  if (section('OS').trim() === 'Darwin') {
    // iostat: the second line of numbers is the last second (the first is since boot).
    const rows = section('CPU').split('\n').map(line => line.trim().split(/\s+/));
    const header = rows.find(r => r.includes('us') && r.includes('id'));
    const last = header && rows.findLast(r => r.length === header.length && r.every(v => number(v) !== null));
    const idle = last ? number(last[header.indexOf('id')]) : null;
    if (idle !== null && idle <= 100) cpu = { percent: 100 - idle };
    // Used the way Activity Monitor counts it: app memory (anonymous − purgeable) + wired + compressed.
    const vm = section('VM'), page = number(vm.match(/page size of (\d+) bytes/)?.[1]);
    const pages = name => number(vm.match(new RegExp('^' + name + ':\\s+(\\d+)\\.', 'm'))?.[1]);
    const total = int('hw.memsize');
    const app = pages('Anonymous pages') !== null ? pages('Anonymous pages') - (pages('Pages purgeable') || 0) : pages('Pages active');
    const used = page && app !== null ? (app + (pages('Pages wired down') || 0) + (pages('Pages occupied by compressor') || 0)) * page : null;
    if (total > 0 && used !== null) memory = { total, used: Math.max(0, Math.min(total, used)) };
  } else {
    const ticks = (sysctl['kern.cp_time'] || '').split(/\s+/).map(number);   // user nice sys intr idle
    if (ticks.length === 5 && ticks.every(n => n !== null)) cpu = { total: ticks.reduce((a, b) => a + b, 0), idle: ticks[4] };
    const total = int('hw.physmem'), page = int('hw.pagesize'), free = int('vm.stats.vm.v_free_count'), inactive = int('vm.stats.vm.v_inactive_count');
    if (total > 0 && page && free !== null && inactive !== null) memory = { total, used: Math.max(0, Math.min(total, total - (free + inactive) * page)) };
  }
  if (!cpu) throw new Error(tr('CPU 采样无效'));
  return { cpu, time: now, uptime, load, memory, interfaces: parseNetstat(section('NET')), disk: parseDisk(section('DISK')) };
}

function parseSample(raw, now = Date.now() / 1000) {
  const text = '\n' + String(raw).replace(/\r/g, '');
  const section = name => {
    const after = text.split('\n' + name + '\n')[1];
    if (after === undefined) return '';
    return after.split(new RegExp(`\\n(?:${SECTIONS.join('|')})\\n`))[0];
  };
  if (section('OS')) return parseBSD(section, now);
  const cpu = section('STAT').trim().split(/\s+/);
  if (cpu.shift() !== 'cpu' || cpu.length < 4) throw new Error(tr('此主机暂不支持实时状态'));
  const counters = cpu.slice(0, 8).map(number);
  if (counters.some(n => n === null)) throw new Error(tr('CPU 采样无效'));

  const uptime = number(section('UPTIME').trim().split(/\s+/)[0]);
  const load = number(section('LOAD').trim().split(/\s+/)[0]);
  const mem = Object.fromEntries([...section('MEM').matchAll(/^(\w+):\s+(\d+) kB$/gm)].map(m => [m[1], Number(m[2]) * 1024]));
  const memory = mem.MemTotal > 0 && Number.isFinite(mem.MemAvailable)
    ? { total: mem.MemTotal, used: Math.max(0, Math.min(mem.MemTotal, mem.MemTotal - mem.MemAvailable)) }
    : null;

  const interfaces = {};
  for (const line of section('NET').split('\n')) {
    const match = line.match(/^\s*([^:]+):\s*(.*)$/);
    if (!match || match[1] === 'lo' || /^(docker|veth|br-|virbr)/.test(match[1])) continue;
    const values = match[2].trim().split(/\s+/);
    const rx = number(values[0]), tx = number(values[8]);
    if (rx !== null && tx !== null) interfaces[match[1]] = { rx, tx };
  }

  // Linux's uptime is exact to 1/100 s: it times the samples (the server's clock, not ours).
  return { cpu: { total: counters.reduce((a, b) => a + b, 0), idle: counters[3] + (counters[4] || 0) }, time: uptime, uptime, load, memory, interfaces, disk: parseDisk(section('DISK')) };
}

// Turn two consecutive samples into rates (CPU %, network bytes per second).
function deriveSample(current, previous) {
  // macOS gives a percent per sample; the others give counters, a percent needs two samples.
  let cpu = Number.isFinite(current.cpu.percent) ? Math.round(10 * current.cpu.percent) / 10 : null, network = null;
  const elapsed = previous && current.time - previous.time;
  if (previous && elapsed > 0 && elapsed <= 60) {
    const total = current.cpu.total - previous.cpu.total, idle = current.cpu.idle - previous.cpu.idle;
    if (cpu === null && total > 0 && idle >= 0 && idle <= total) cpu = Math.round(1000 * (1 - idle / total)) / 10;
    const names = Object.keys(current.interfaces).filter(n => previous.interfaces[n]);
    const deltas = names.map(n => ({ rx: current.interfaces[n].rx - previous.interfaces[n].rx, tx: current.interfaces[n].tx - previous.interfaces[n].tx }));
    if (names.length && deltas.every(d => d.rx >= 0 && d.tx >= 0)) {
      network = { rx: deltas.reduce((n, d) => n + d.rx, 0) / elapsed, tx: deltas.reduce((n, d) => n + d.tx, 0) / elapsed };
    }
  }
  return {
    cpu,
    load: current.load,
    uptime: current.uptime,
    memory: current.memory ? { ...current.memory, percent: Math.round(1000 * current.memory.used / current.memory.total) / 10 } : null,
    disk: current.disk,
    network,
  };
}

function readSample(ssh, timeout = 4000) {
  return new Promise((resolve, reject) => {
    let stream = null, finished = false, text = '', exit = null;
    const done = error => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      ssh.client.off('close', closed);
      try { stream?.close(); } catch {}
      error ? reject(error) : resolve(text);
    };
    const closed = () => done(new Error(tr('连接已断开')));
    const timer = setTimeout(() => done(new Error(tr('监控采样超时'))), timeout);
    ssh.client.once('close', closed);
    try {
      ssh.client.exec(MONITOR_COMMAND, (error, channel) => {
        if (error) return done(error);
        if (finished) return channel.close();
        stream = channel;
        channel.on('data', chunk => { text += chunk; if (text.length > 65536) done(new Error(tr('采样输出过长'))); });
        channel.stderr.on('data', () => {});
        channel.on('exit', code => { exit = code; });
        channel.on('error', done);
        channel.on('close', () => done(exit === 0 || exit === null ? null : new Error(tr('主机拒绝监控采样'))));
      });
    } catch (error) { done(error); }
  });
}

class HostMonitor {
  constructor({ notify = () => {}, interval = 5000, read = readSample, seen = () => true } = {}) {
    this.notify = notify;
    this.seen = seen;
    this.interval = interval;
    this.read = read;
    this.hosts = new Map();   // hostId -> { sessions, previous, value, timer, busy }
    this.stopped = false;
  }

  snapshot() { return [...this.hosts.values()].map(h => h.value); }

  emit(host) { this.notify({ type: 'host-metrics', metrics: host.value }); }

  attach(hostId, ssh) {
    if (this.stopped) return;
    let host = this.hosts.get(hostId);
    if (!host) {
      host = { id: hostId, sessions: new Set(), previous: null, value: { hostId, status: 'sampling', updatedAt: null }, timer: null, busy: false };
      this.hosts.set(hostId, host);
    }
    if (host.sessions.has(ssh)) return;
    host.sessions.add(ssh);
    const onStatus = status => {
      if (status !== 'closed') return;
      ssh.off('status', onStatus);
      host.sessions.delete(ssh);
      if (!host.sessions.size) {
        clearTimeout(host.timer);
        host.timer = null;
        host.previous = null;
        host.value = { hostId, status: 'offline', updatedAt: null };
        this.emit(host);
      }
    };
    ssh.on('status', onStatus);
    if (!host.timer && !host.busy) {
      host.value = { ...host.value, status: 'sampling' };
      this.emit(host);
      host.timer = setTimeout(() => this.poll(host), 300);   // let the shell open first
    }
  }

  async poll(host) {
    host.timer = null;
    if (host.busy || this.stopped || !host.sessions.size) return;
    if (!this.seen()) { host.waiting = true; return; }
    host.busy = true;
    const ssh = [...host.sessions].find(s => s.connected && !s.closed);
    try {
      if (!ssh) throw new Error(tr('连接已断开'));
      const raw = parseSample(await this.read(ssh));
      if (!host.sessions.has(ssh)) return;
      host.value = { hostId: host.id, status: 'live', updatedAt: Date.now(), ...deriveSample(raw, host.previous) };
      host.previous = raw;
    } catch {
      host.previous = null;
      if (host.sessions.size) host.value = { hostId: host.id, status: 'unavailable', updatedAt: null };
    } finally {
      host.busy = false;
      if (host.sessions.size) {
        this.emit(host);
        // A first sample has no rates yet: take the second one quickly.
        const delay = host.value.status === 'unavailable' ? 30000 : host.value.cpu === null ? 1500 : this.interval;
        if (!this.stopped) host.timer = setTimeout(() => this.poll(host), delay);
      }
    }
  }

  // The window can be seen again.
  wake() {
    for (const host of this.hosts.values()) if (host.waiting) { host.waiting = false; this.poll(host); }
  }

  close() {
    this.stopped = true;
    for (const host of this.hosts.values()) clearTimeout(host.timer);
  }
}

module.exports = { MONITOR_COMMAND, parseSample, deriveSample, readSample, HostMonitor };
