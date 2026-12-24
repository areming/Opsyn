// Files for delegated work (product/delegation.md "文件"): an agent connected over MCP moves files
// itself, with no person in the loop, under the same rules as any change.
//
// One model for every kind: a transfer reads on one side (`from`) and writes on the other (`to`);
// a side is this computer or a host. upload = local → host, download = host → local, copy = host →
// host (relayed through Opsyn: the servers never get each other's credentials). mode 'sync' only
// plans differently — it compares first, moves what differs, and deletes extras when asked to.
// Everything else is shared:
//
// - Risk is decided by the program, never by a model: writes to a server go through the assistant's
//   own file rules (risk.cjs, with the host's security level); overwriting or deleting an existing
//   file always counts; reading keys or credentials off a server counts. A risky call returns
//   needs_approval; the requester calls again with approve: { request_id, reason }. The request id
//   is a fingerprint of the call AND of what it would touch, so an approval covers exactly that call.
// - Undo: before a server file is overwritten or deleted, it is copied to ~/.opsyn/backups/<transfer>
//   on that server (no copy, no change); permissions and owner come back. undo restores originals and
//   removes what was added, but leaves alone anything changed since. The copies do not pile up:
//   30 days, and 1 GB a server (tidy).
// - Resume: large files keep their partial on the target when a transfer is cut; resume_transfer
//   (an explicit call, never automatic) continues from there and skips files already in place.
// - Keys stay local: Opsyn's data directory and saved hosts' private keys never go up, and nothing
//   comes down into them (checked on real paths, both ways round).
// - Checked: sha256 on both ends (servers with sha256sum), otherwise the sizes.
const { tr, N_, getLanguage } = require('./i18n.cjs');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { localAdapter, remoteAdapter, transferTree, mkdirp, scanTree, replaceRemote, keepAttributes } = require('./sftp-ops.cjs');
const { riskOf } = require('./agent/risk.cjs');
const { Partials, HERE } = require('./partials.cjs');
const { readJson, writeJson } = require('./json-file.cjs');

const LIMITS = { items: 20, files: 10000, bytes: 20 * 1024 ** 3 };
const RESUMABLE = 16 * 1024 * 1024;   // files this large keep their partial when a transfer is cut
const MAX_RECORDS = 200;
const DAY = 24 * 60 * 60 * 1000;
const KEEP_DAYS = 30, KEEP_BYTES = 1024 ** 3;   // copies kept on a server for undo
const KEEP_PART_DAYS = 7;             // the parts of a cut transfer nobody resumed
const CANCEL_GRACE_MS = 3000;         // for a cancelled transfer to remove its partial files itself
const TIDY_MS = 60000;                // the most a connection stays for tidying after its transfer
const SAVE_EVERY_MS = 2000;           // what is in place already is noted this often while files move
const HASH_AT_ONCE = 8;               // local files read side by side for their sha256
// Files that hold keys or credentials: reading them is the requester's call to make, knowingly.
const SECRET_FILES = [
  /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$/,
  /\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ppk)$/i,
  /^\/etc\/g?shadow-?$/,
  /(?:^|\/)\.env(?:\.[\w.-]+)?$/,
  /(?:^|\/)(?:\.netrc|\.pgpass|\.git-credentials|\.my\.cnf|credentials(?:\.json)?|secrets?\.(?:ya?ml|json|env))$/i,
  /(?:^|\/)\.ssh\/(?!(?:known_hosts|authorized_keys|config)$)[^/]+$/,
];
// Chinese keys, translated where used (the language is set after this module loads).
const STATUS_TEXT = { queued: N_('排队中'), running: N_('传输中'), completed: N_('已完成'), failed: N_('失败'), cancelled: N_('已取消'), interrupted: N_('应用重启时中断'), undone: N_('已撤销') };
const OVERWRITE = N_('覆盖已有文件'), DELETE = N_('删除多出的文件'), SECRET = N_('可能含密钥或凭据');
const SKIPPED = { symlink: N_('符号链接'), other: N_('特殊文件'), unreadable: N_('文件名不是 UTF-8 编码，无法读取'), conflict: N_('目标已有同名文件') };
const skipText = reason => (SKIPPED[reason] ? tr(SKIPPED[reason]) : reason);
// For the Files page: what did not travel and why (not what the person chose to skip), and new names.
const leftOut = ({ skipped = [], renamed = [], ownerChanged = [] }) => ({
  skipped: skipped.length, left: skipped.filter(s => s.reason !== 'conflict').slice(0, 20).map(s => ({ path: s.path, why: skipText(s.reason) })),
  renamed: renamed.slice(0, 20), renamedCount: renamed.length, ownerChanged: ownerChanged.slice(0, 20), ownerChangedCount: ownerChanged.length,
});
const statusText = state => (STATUS_TEXT[state] ? tr(STATUS_TEXT[state]) : state);
const STOPPED = ['failed', 'cancelled', 'interrupted'];

const call = (object, method, ...args) => new Promise((resolve, reject) => object[method](...args, (error, value) => (error ? reject(error) : resolve(value))));
const quote = value => "'" + String(value).replace(/'/g, "'\\''") + "'";
const sha256 = file => new Promise((resolve, reject) => {
  const hash = crypto.createHash('sha256');
  fs.createReadStream(file).on('error', reject).on('data', chunk => hash.update(chunk)).on('end', () => resolve(hash.digest('hex')));
});
const writesServer = record => record.kind !== 'download';
const partName = (target, record) => `${target}.opsyn-${record.id.slice(2, 10)}.part`;
const age = record => (Date.now() - Date.parse(record.finishedAt || record.createdAt)) / DAY;
// The parts a stopped transfer keeps for a resume, and whether that never came.
const partsOf = record => record.items.flatMap(i => i.files).filter(f => f.size >= RESUMABLE && !record.done.includes(f.target)).map(f => partName(f.target, record));
const abandoned = record => STOPPED.includes(record.state) && !record.partsGone && age(record) > KEEP_PART_DAYS;

class FileTransfers {
  /**
   * connect(hostId): an SSHSession on the host's route (credentials and fingerprint check by Opsyn).
   * protectedPaths(): local paths that never travel (data directory, saved hosts' key files).
   * hostLevel(hostId): { level, rules } for risk.cjs. names(ids): host names. onChange(): something moved.
   * onUpdate(view): one transfer's state and progress, for the Files page (progress at most 4 a second).
   * onStart(record): a transfer is about to change a server. onFinish(record): a transfer ended.
   * partials: the partial files left behind (partials.cjs), shared with the Files page's transfers.
   */
  constructor({ dataPath, connect, protectedPaths, hostLevel, names, partials = new Partials(path.join(dataPath, 'partials.json')), onChange = () => {}, onUpdate = () => {}, onStart = () => {}, onFinish = () => {} }) {
    Object.assign(this, { connect, protectedPaths, hostLevel, names, partials, onChange, onUpdate, onStart, onFinish });
    this.file = path.join(dataPath, 'delegate-transfers.json');
    this.reported = new Map();
    this.controllers = new Map();
    this.undoing = new Set();
    this.waiters = new Set();
    this.load();
  }

  load() {
    this.records = readJson(this.file, []).filter(r => r && typeof r.id === 'string');
    let stale = false;
    for (const record of this.records) {
      // Records from 3.1.9 predate sync, copy and resume.
      for (const field of ['deleted', 'done', 'deletes', 'removeDirs', 'backups', 'newFiles', 'newDirs', 'overwrites']) record[field] ||= [];
      record.mode ||= 'copy';
      if (record.state === 'running' || record.state === 'queued') {
        record.state = record.state === 'running' ? 'interrupted' : 'cancelled';
        if (record.state === 'interrupted') record.error = tr('应用关闭时还在传输：已传完的文件留在原处，可以 resume_transfer 接着传，或 undo_transfer 撤销');
        stale = true;
      }
    }
    if (stale) this.save();
  }

  // ---- sides ------------------------------------------------------------------------------------
  // Sessions and adapters for a transfer: `from` reads, `to` writes. close() ends every session.
  async ends(kind, hostId, sourceHostId) {
    const opened = [];
    const close = () => { for (const ssh of opened) ssh.close(); };
    const session = async id => { const ssh = await this.connect(id); opened.push(ssh); return { ssh, sftp: await ssh.sftp() }; };
    try {
      if (kind === 'upload') { const target = await session(hostId); return { from: localAdapter(), to: remoteAdapter(target.sftp), target, close }; }
      if (kind === 'download') { const source = await session(hostId); return { from: remoteAdapter(source.sftp), to: localAdapter(), source, close }; }
      const source = await session(sourceHostId), target = await session(hostId);
      return { from: remoteAdapter(source.sftp), to: remoteAdapter(target.sftp), source, target, close };
    } catch (error) { close(); throw error; }
  }

  // Paths as given, checked: absolute on every side, never Opsyn's own secrets.
  items(kind, list) {
    if (!Array.isArray(list) || !list.length || list.length > LIMITS.items) throw new Error(tr('items 应为 1–{0} 项', LIMITS.items));
    return list.map(item => {
      if (kind === 'copy') {
        const from = remotePath(item?.from, 'from'), to = remotePath(item?.to, 'to');
        return { source: from, target: to, from, to };
      }
      const localPath = item?.local;
      if (typeof localPath !== 'string' || !path.isAbsolute(localPath) || localPath.includes('\0')) throw new Error(tr('local 必须是本机的绝对路径'));
      const remote = remotePath(item?.remote, 'remote'), local = path.resolve(localPath);
      this.checkLocal(local, kind);
      if (kind === 'download' && localAdapter().fit(path.basename(local)) !== path.basename(local)) throw new Error(tr('文件名在 Windows 上不可用：{0}', path.basename(local)));
      return kind === 'upload' ? { source: local, target: remote, local, remote } : { source: remote, target: local, local, remote };
    });
  }

  checkLocal(local, kind) {
    const real = comparable(realish(local));
    const inside = (child, parent) => { const rel = path.relative(parent, child); return !rel || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
    for (const guarded of this.protectedPaths().filter(Boolean).map(p => comparable(realish(p)))) {
      if (real === guarded || inside(real, guarded) || inside(guarded, real)) {
        throw new Error(kind === 'upload' ? tr('{0} 含有 Opsyn 自己的数据或私钥，不能上传', local) : tr('{0} 会写进 Opsyn 自己的数据或私钥所在位置，换一个本机目录', local));
      }
    }
  }

  // ---- planning: what a call would do, and whether it needs the requester's approval -------------
  // upload / download / copy: everything named moves; existing files need overwrite: true.
  async plan(kind, host, input, source = null) {
    const items = this.items(kind, input.items);
    const overwrite = input.overwrite === true;
    const ends = await this.ends(kind, host.id, source?.id);
    try {
      const plan = this.blank(kind, 'copy', host, source, { overwrite });
      for (const item of items) {
        const entries = await scanTree(ends.from, item.source, undefined, ends.to);
        const top = await ends.to.stat(item.target);
        if (top && (top.type === 'directory') !== (entries[0].type === 'directory')) throw new Error(tr('{0} 已存在，但一个是文件一个是目录，不能覆盖', item.target));
        if (kind !== 'download' && !top) plan.newDirs.push(...await missingParents(ends.to, path.posix.dirname(item.target)));
        const files = [], fresh = new Set();   // inside a directory this call creates nothing can collide
        for (const entry of entries) {
          this.note(plan, entry);
          if (entry.type !== 'file' && entry.type !== 'directory') continue;
          const target = entry.rel.length ? ends.to.join(item.target, ...entry.place) : item.target;
          const parentFresh = entry.rel.length > 0 && fresh.has(entry.rel.slice(0, -1).join('\0'));
          const existing = parentFresh ? null : entry.rel.length ? await ends.to.stat(target) : top;
          if (entry.type === 'directory') {
            if (!existing) { fresh.add(entry.rel.join('\0')); if (kind !== 'download') plan.newDirs.push(target); }
            else if (existing.type !== 'directory') throw new Error(tr('{0} 已存在且不是目录', target));
            continue;
          }
          if (existing?.type === 'directory') throw new Error(tr('{0} 已存在且是目录', target));
          if (existing && !overwrite) throw new Error(tr('{0} 已存在：要覆盖请传 overwrite: true{1}', target, kind !== 'download' ? tr('（覆盖前会在服务器上备份原文件，可以撤销）') : ''));
          files.push({ target, source: entry.source, size: entry.size, modified: entry.modified });
          await this.place(plan, ends, entry, target, existing);
        }
        plan.items.push({ ...item, files });
      }
      if (!plan.files) throw new Error(tr('没有可传的文件（符号链接和特殊文件会跳过）'));
      return this.seal(plan);
    } finally { ends.close(); }
  }

  // sync: compare a directory on both sides by sha256, move only what differs; with delete_extra,
  // also delete what the other side has and this one does not. Refuses when it cannot compare.
  async planSync(kind, host, input) {
    if (kind !== 'upload' && kind !== 'download') throw new Error(tr('direction 应为 upload（本机 → 服务器）或 download（服务器 → 本机）'));
    const [item] = this.items(kind, [{ local: input.local, remote: input.remote }]);
    const deleteExtra = input.delete_extra === true;
    const ends = await this.ends(kind, host.id);
    try {
      const sourceTop = await ends.from.stat(item.source);
      if (!sourceTop) throw new Error(tr('{0} 不存在', item.source));
      if (sourceTop.type !== 'directory') throw new Error(tr('sync_files 只用于目录；单个文件用 upload_files / download_files'));
      const targetTop = await ends.to.stat(item.target);
      if (targetTop && targetTop.type !== 'directory') throw new Error(tr('{0} 已存在且不是目录', item.target));
      const ours = await scanTree(ends.from, item.source, undefined, ends.to);
      const theirs = targetTop ? await scanTree(ends.to, item.target) : [];
      // Compared by the names the target side has; this computer may not tell README from readme.
      const key = entry => (kind === 'download' ? comparable(entry.place.join('/')) : entry.place.join('/'));
      const theirsByKey = new Map(theirs.map(e => [key(e), e])), oursByKey = new Map(ours.map(e => [key(e), e]));
      // Same size on both sides: compare sha256 (server side by sha256sum).
      const same = ours.filter(e => e.type === 'file' && theirsByKey.get(key(e))?.type === 'file' && theirsByKey.get(key(e)).size === e.size);
      const serverPath = e => (kind === 'upload' ? ends.to.join(item.target, ...e.place) : e.source);
      const localPath = e => (kind === 'upload' ? e.source : ends.to.join(item.target, ...e.place));
      let sums = new Map();
      if (same.length) {
        try { sums = await remoteSums((ends.target || ends.source).ssh, same.map(serverPath)); } catch {}
        if (same.some(e => !sums.has(serverPath(e)))) throw new Error(tr('{0} 上没有 sha256sum（或读不了其中的文件），无法可靠判断哪些文件变了：改用 {1} 整体传', host.name, kind === 'upload' ? 'upload_files' : 'download_files'));
      }
      const plan = this.blank(kind, 'sync', host, null, { overwrite: true, deleteExtra, unchanged: 0, local: item.local, remote: item.remote });
      if (kind === 'upload' && !targetTop) plan.newDirs.push(...await missingParents(ends.to, path.posix.dirname(item.target)), item.target);
      if (kind === 'download' && !targetTop) plan.newDirs.push(item.target);
      for (const entry of ours) {
        if (!entry.rel.length) continue;
        this.note(plan, entry);
        const target = ends.to.join(item.target, ...entry.place), existing = theirsByKey.get(key(entry));
        if (entry.type === 'directory') {
          if (!existing) plan.newDirs.push(target);
          else if (existing.type !== 'directory') throw new Error(tr('{0} 已存在且不是目录', target));
          continue;
        }
        if (entry.type !== 'file') continue;
        if (existing && existing.type !== 'file') throw new Error(tr('{0} 已存在且不是文件', target));
        if (existing && existing.size === entry.size && sums.get(serverPath(entry)) === await sha256(localPath(entry))) { plan.unchanged++; continue; }
        const file = { target, source: entry.source, size: entry.size, modified: entry.modified };
        plan.items.push({ source: entry.source, target, local: localPath(entry), remote: serverPath(entry), files: [file] });
        await this.place(plan, ends, entry, target, existing || null);
      }
      if (deleteExtra) {
        for (const extra of theirs) {
          if (!extra.rel.length || oursByKey.has(key(extra))) continue;
          if (extra.type === 'directory') { plan.removeDirs.push(extra.source); continue; }
          if (extra.type !== 'file') continue;   // links and special files are left alone
          const attrs = kind === 'upload' ? await call(ends.target.sftp, 'lstat', extra.source) : null;
          plan.deletes.push({ path: extra.source, size: extra.size, modified: extra.modified, ...(attrs ? { mode: attrs.mode & 0o7777, uid: attrs.uid, gid: attrs.gid } : {}) });
          // Deleting always needs the requester's word: on a server it is backed up, here it is final.
          this.risk(plan, tr(DELETE), extra.source);
          if (kind === 'upload') {
            const reason = riskOf('write_file', { path: extra.source, hostId: host.id }, plan.level);
            if (reason) this.risk(plan, reason, extra.source);
          }
        }
      }
      return this.seal(plan);
    } finally { ends.close(); }
  }

  blank(kind, mode, host, source, extra) {
    return {
      kind, mode, hostId: host.id, ...(source ? { sourceHostId: source.id } : {}), items: [], files: 0, bytes: 0,
      overwrites: [], newFiles: [], newDirs: [], deletes: [], removeDirs: [], skipped: [], renamed: [], risks: new Map(),
      level: kind !== 'download' ? this.hostLevel(host.id) : null, ...extra,
    };
  }

  // What will not travel (links, special files, names that cannot be read), and what gets another name
  // because the target cannot hold its own: the requester hears of both.
  note(plan, entry) {
    if (entry.type !== 'file' && entry.type !== 'directory') { if (plan.skipped.length < 100) plan.skipped.push({ path: entry.source, reason: entry.type }); }
    else if (entry.rel.length && entry.place.at(-1) !== entry.rel.at(-1) && plan.renamed.length < 100) plan.renamed.push({ path: entry.source, name: entry.place.at(-1) });
  }

  // One file that will move: count it, note what it replaces, judge the risk on each side.
  async place(plan, ends, entry, target, existing) {
    plan.files++;
    plan.bytes += entry.size;
    if (plan.files > LIMITS.files) throw new Error(tr('一次最多 {0} 个文件，请分批', LIMITS.files));
    if (plan.bytes > LIMITS.bytes) throw new Error(tr('一次最多 20 GB，请分批'));
    const toServer = plan.kind !== 'download', fromServer = plan.kind !== 'upload';
    // Written over by its real path only: what is backed up, judged and shown for approval is then the file that changes.
    if (toServer && existing?.type === 'symlink') {
      const real = await call(ends.target.sftp, 'realpath', target).catch(() => '');
      throw new Error(tr('{0} 是符号链接{1}，不能直接覆盖：请改用它指向的实际路径', target, real && real !== target ? `（${real}）` : ''));
    }
    if (existing) {
      const attrs = toServer ? await call(ends.target.sftp, 'lstat', target) : null;
      plan.overwrites.push({ path: target, size: existing.size, modified: existing.modified, ...(attrs ? { mode: attrs.mode & 0o7777, uid: attrs.uid, gid: attrs.gid } : {}) });
      if (toServer) this.risk(plan, tr(OVERWRITE), target);
    } else if (toServer) plan.newFiles.push({ path: target });
    if (toServer) { const reason = riskOf('write_file', { path: target, hostId: plan.hostId }, plan.level); if (reason) this.risk(plan, reason, target); }
    if (fromServer && SECRET_FILES.some(pattern => pattern.test(entry.source))) this.risk(plan, tr(SECRET), entry.source);
  }

  risk(plan, reason, where) {
    const list = plan.risks.get(reason) || [];
    if (list.length < 10) list.push(where);
    plan.risks.set(reason, list);
  }

  seal(plan) {
    plan.requestId = 'f-' + crypto.createHash('sha256').update(JSON.stringify([plan.kind, plan.mode, plan.hostId, plan.sourceHostId, plan.overwrite, plan.deleteExtra, plan.items, plan.overwrites, plan.deletes])).digest('hex').slice(0, 16);
    return plan;
  }

  // What the requester sees before deciding.
  approvalRequest(plan, host, source = null) {
    const level = h => { const key = h.securityLevel || 'standard'; return getLanguage() === 'en' ? key : { standard: '标准', careful: '谨慎', strict: '严格' }[key]; };
    return {
      status: 'needs_approval',
      request_id: plan.requestId,
      host: { name: host.name, security_level: level(host) },
      ...(source ? { from_host: source.name } : {}),
      direction: { upload: tr('本机 → 服务器'), download: tr('服务器 → 本机'), copy: `${source?.name} → ${host.name}` }[plan.kind] + (plan.mode === 'sync' ? tr('（同步）') : ''),
      items: plan.items.slice(0, 20).map(i => itemView(plan, i)),
      files: plan.files, bytes: plan.bytes,
      ...(plan.mode === 'sync' ? { unchanged: plan.unchanged } : {}),
      risks: [...plan.risks.entries()].map(([risk, paths]) => ({ risk, paths })),
      ...(plan.overwrites.length ? { overwrites: plan.overwrites.slice(0, 20).map(o => ({ path: o.path, size: o.size })) } : {}),
      ...(plan.deletes.length ? { deletes: plan.deletes.slice(0, 20).map(d => ({ path: d.path, size: d.size })) } : {}),
      undo: plan.kind === 'download' ? (plan.deletes.length ? tr('只读取服务器；本机多出的文件会被删除，不能撤销') : tr('只读取服务器，不改动它')) : tr('可以撤销：覆盖或删除前先在服务器上备份原文件，undo_transfer 恢复原文件、删掉新放的'),
      next: tr('确认没问题就带上 approve: { request_id, reason } 再调用一次（参数不变）；拿不准就先问你的用户。参数或文件变了，这个 request_id 就失效。'),
    };
  }

  // ---- running ------------------------------------------------------------------------------------
  create(plan, host, by, approval, extra = {}) {
    const { risks: _risks, level: _level, ...kept } = plan;
    const record = {
      ...kept, id: 'x-' + crypto.randomUUID(), by, state: 'queued',
      backups: [], deleted: [], done: [], progress: { files_done: 0, files_total: plan.files, bytes_done: 0, bytes_total: plan.bytes },
      ...(approval ? { approval } : {}), ...extra, createdAt: new Date().toISOString(),
    };
    this.records.push(record);
    if (this.records.length > MAX_RECORDS) this.records = this.records.filter((r, i) => i >= this.records.length - MAX_RECORDS || r.state === 'running' || r.state === 'queued');
    this.save();
    return record;
  }

  start(record) {
    if (record.state !== 'queued') return;
    record.state = 'running';
    record.startedAt = new Date().toISOString();
    const controller = new AbortController();
    this.controllers.set(record.id, controller);
    if (writesServer(record)) this.onStart(record);
    this.changed(record);
    (async () => {
      const ends = await this.ends(record.kind, record.hostId, record.sourceHostId);
      // Cancelled: the copying stops at once and tidies up after itself; the connections go soon after.
      const cancelled = () => setTimeout(ends.close, CANCEL_GRACE_MS).unref?.();
      controller.signal.addEventListener('abort', cancelled, { once: true });
      // Meanwhile, and a little longer than the transfer if need be; it never delays or fails it.
      const tidied = this.tidy(record.hostId, (ends.target || ends.source).sftp, record).catch(() => {});
      ends.parts = this.partials.track(writesServer(record) ? record.hostId : HERE);
      try {
        if (writesServer(record)) await this.runToServer(record, ends, controller.signal);
        else await this.runToLocal(record, ends, controller.signal);
        record.state = 'completed';
      } finally {
        controller.signal.removeEventListener('abort', cancelled);
        ends.parts.end();
        Promise.race([tidied, new Promise(resolve => setTimeout(resolve, controller.signal.aborted ? 0 : TIDY_MS).unref?.())]).then(ends.close);
      }
    })().catch(error => {
      record.state = controller.signal.aborted ? 'cancelled' : 'failed';
      if (!controller.signal.aborted) record.error = error.message;
    }).finally(() => {
      record.finishedAt = new Date().toISOString();
      this.controllers.delete(record.id);
      this.changed(record);
      this.onFinish(record);
    });
  }

  // upload / copy (and their sync): back up what will be overwritten or deleted, place the files,
  // delete the extras, check. (Overwritten files keep their permissions and owner: sftp-ops.cjs.)
  async runToServer(record, ends, signal) {
    const { sftp } = ends.target, remote = ends.to;
    const backedUp = new Set(record.backups.map(b => b.path));
    const pending = [...record.overwrites, ...record.deletes].filter(o => !backedUp.has(o.path));
    if (pending.length) {
      const home = await call(sftp, 'realpath', '.');
      const folder = path.posix.join(home, '.opsyn', 'backups', record.id);
      await mkdirp(sftp, folder);
      await call(sftp, 'chmod', path.posix.join(home, '.opsyn'), 0o700).catch(() => {});
      for (const original of pending) {
        signal.throwIfAborted();
        const now = await remote.stat(original.path);
        if (!now || now.size !== original.size || now.modified !== original.modified) throw new Error(tr('{0} 在批准后被改过，已停止（这个文件还没动），请重新调用', original.path));
        const backup = path.posix.join(folder, String(record.backups.length));
        // Half a copy is no use to anyone and no record would know it: removed at once.
        await pipeline(sftp.createReadStream(original.path), sftp.createWriteStream(backup, { flags: 'wx', mode: 0o600 }), { signal })
          .catch(async error => { await call(sftp, 'unlink', backup).catch(() => {}); throw error; });
        record.backups.push({ path: original.path, backup });
        this.save();
      }
    }
    for (const directory of record.newDirs.filter(d => !record.items.some(i => d === i.target || d.startsWith(i.target + '/')))) await mkdirp(sftp, directory);
    await this.moveAll(record, ends, (item) => [path.posix.dirname(item.target), path.posix.basename(item.target)], signal);
    for (const extra of record.deletes) {
      if (record.deleted.includes(extra.path)) continue;
      signal.throwIfAborted();
      await call(sftp, 'unlink', extra.path).catch(error => { if (error.code !== 2) throw error; });
      record.deleted.push(extra.path);
    }
    for (const directory of [...record.removeDirs].sort((a, b) => b.length - a.length)) await call(sftp, 'rmdir', directory).catch(() => {});
    record.verified = await this.verify(record, ends);
  }

  // download (and its sync): place the files here, delete local extras when asked, check.
  async runToLocal(record, ends, signal) {
    for (const directory of record.newDirs) fs.mkdirSync(directory, { recursive: true });
    await this.moveAll(record, ends, item => { fs.mkdirSync(path.dirname(item.target), { recursive: true }); return [path.dirname(item.target), path.basename(item.target)]; }, signal);
    for (const extra of record.deletes) {
      if (record.deleted.includes(extra.path)) continue;
      fs.rmSync(extra.path, { force: true });
      record.deleted.push(extra.path);
    }
    for (const directory of [...record.removeDirs].sort((a, b) => b.length - a.length)) { try { fs.rmdirSync(directory); } catch {} }
    record.verified = await this.verify(record, ends);
  }

  // Every item through the shared engine. Only the approved overwrites may happen: anything else that
  // appeared in the meantime stops the transfer. Files already in place (a resumed transfer) are
  // skipped; large files keep their partial, so a resume continues them.
  async moveAll(record, ends, where, signal) {
    const overwrites = new Set(record.overwrites.map(o => o.path)), done = new Set(record.done);
    const placed = new Map(writesServer(record) ? [...record.newFiles, ...record.overwrites].map(p => [p.path, p]) : []);
    for (const item of record.items) {
      const [targetDirectory, name] = where(item);
      const base = { ...record.progress };
      const result = await transferTree({
        from: ends.from, to: ends.to, source: item.source, targetDirectory, name, signal,
        conflict: 'ask',
        resolveConflict: async conflict => {
          if (conflict.type === 'directory' && conflict.existing.type === 'directory') return 'overwrite';   // merge
          if (done.has(conflict.target)) return 'skip';
          if (overwrites.has(conflict.target)) return 'overwrite';
          throw new Error(tr('{0} 在传输期间出现了，已停止', conflict.target));
        },
        partialName: destination => partName(destination, record),
        keepPartial: entry => entry.size >= RESUMABLE,
        onPartial: ends.parts.onPartial,
        onFileDone: async destination => {
          record.done.push(destination);
          // What we put there, as it is now: undo leaves alone anything changed after this.
          const ours = placed.get(destination);
          if (ours) { const now = await ends.to.stat(destination).catch(() => null); if (now) ours.after = { size: now.size, modified: now.modified }; }
          if (Date.now() - (this.savedAt || 0) > SAVE_EVERY_MS) this.save();   // a crash must not forget what is ours
        },
        onProgress: p => {
          record.progress = { ...record.progress, files_done: base.files_done + p.filesDone, bytes_done: base.bytes_done + p.bytesDone };
          if (Date.now() - (this.reported.get(record.id) || 0) > 250) { this.reported.set(record.id, Date.now()); this.onUpdate(this.view(record)); }
        },
      });
      if (result.ownerChanged.length) record.ownerChanged = [...record.ownerChanged || [], ...result.ownerChanged].slice(0, 100);
    }
  }

  // sha256 on both sides where it can be had (this computer always; servers with sha256sum),
  // otherwise sizes. Returns 'sha256' or 'size'.
  async verify(record, ends) {
    const files = record.items.flatMap(i => i.files);
    const sums = async (side, list) => {
      if (!side) {
        const found = new Map(), rest = [...list];   // a few at a time: thousands of open files at once are refused
        await Promise.all(Array.from({ length: HASH_AT_ONCE }, async () => { for (let p; (p = rest.shift()) !== undefined;) found.set(p, await sha256(p)); }));
        return found;
      }
      try { return await remoteSums(side.ssh, list); } catch { return new Map(); }
    };
    const read = await sums(ends.source, files.map(f => f.source));
    const written = await sums(ends.target, files.map(f => f.target));
    let method = 'sha256';
    for (const file of files) {
      const [a, b] = [read.get(file.source), written.get(file.target)];
      if (a && b) { if (a !== b) throw new Error(tr('{0} 传完后校验不一致（sha256）', file.target)); continue; }
      method = 'size';
      const now = await ends.to.stat(file.target);
      if (!now || now.size !== file.size) throw new Error(tr('{0} 传完后大小不一致', file.target));
    }
    return method;
  }

  // Continue a transfer that stopped: the same call, already approved; files in place are skipped.
  resume(record) {
    if (record.state === 'undone') throw new Error(tr('这次传输已经撤销了，请重新发起'));
    if (!STOPPED.includes(record.state)) throw new Error(tr('这次传输{0}，不需要继续', statusText(record.state)));
    const doneFiles = record.items.flatMap(i => i.files).filter(f => record.done.includes(f.target));
    record.state = 'queued';
    delete record.error;
    record.progress = { ...record.progress, files_done: doneFiles.length, bytes_done: doneFiles.reduce((n, f) => n + f.size, 0) };
    record.resumed = (record.resumed || 0) + 1;
    this.changed(record);
  }

  // ---- what stays on a server ------------------------------------------------------------------------
  // Done over a connection that is there anyway: at the start of a transfer to that server (`current`),
  // and when the Files page opens it. Copies kept for undo go after 30 days, or the oldest first when
  // they take more than 1 GB; the parts of a stopped transfer nobody resumed after 7 days.
  async tidy(hostId, sftp, current = null) {
    const unlink = target => call(sftp, 'unlink', target).catch(error => { if (error.lost) throw error; });   // gone already, or not ours to remove
    await this.partials.sweep(hostId, target => call(sftp, 'unlink', target));
    const ours = this.records.filter(r => r.hostId === hostId && writesServer(r) && r !== current && !['running', 'queued'].includes(r.state) && !this.undoing.has(r));
    for (const record of ours.filter(abandoned)) {
      for (const part of partsOf(record)) await unlink(part);
      record.partsGone = true;
      this.save();
    }
    const size = record => [...record.overwrites, ...record.deletes].reduce((n, original) => n + original.size, 0);
    let kept = current && writesServer(current) ? size(current) : 0;
    for (const record of ours.filter(r => r.backups.length).sort((a, b) => age(a) - age(b))) {
      kept += size(record);
      if (age(record) <= KEEP_DAYS && kept <= KEEP_BYTES && !record.backupsGone) continue;
      record.backupsGone ||= new Date().toISOString();   // from the first one on, there is no undo; cut short, the next time goes on
      this.save();
      for (const { backup } of record.backups) await unlink(backup);
      await call(sftp, 'rmdir', path.posix.dirname(record.backups[0].backup)).catch(() => {});
      record.backups = [];
      this.save();
    }
    await this.tidyUnknown(sftp);
  }

  // The same on this computer, for downloads: once this Opsyn is the one that does the transfers.
  tidyHere() {
    this.partials.sweepHere();
    for (const record of this.records.filter(r => !writesServer(r) && abandoned(r))) {
      for (const part of partsOf(record)) try { fs.rmSync(part, { force: true }); } catch {}
      record.partsGone = true;
      this.save();
    }
  }

  // Copies no record knows (older transfers than are remembered here, another computer's Opsyn): by
  // age alone, on the server's own clock, which may be far from this computer's.
  async tidyUnknown(sftp) {
    const root = path.posix.join(await call(sftp, 'realpath', '.'), '.opsyn', 'backups'), known = new Set(this.records.map(r => r.id));
    const list = await call(sftp, 'readdir', root).catch(error => { if (error.lost) throw error; return []; });
    const old = (entry, now) => now / DAY - entry.attrs.mtime * 1000 / DAY > KEEP_DAYS;
    const found = list.filter(entry => /^x-[0-9a-f-]{36}$/.test(entry.filename) && !known.has(entry.filename) && entry.attrs.isDirectory() && old(entry, Date.now()));
    if (!found.length) return;
    const probe = path.posix.join(root, 'now-' + crypto.randomUUID().slice(0, 8));
    await call(sftp, 'mkdir', probe, {});
    const now = (await call(sftp, 'stat', probe).finally(() => call(sftp, 'rmdir', probe).catch(() => {}))).mtime * 1000;
    for (const entry of found.filter(e => old(e, now)).slice(0, 100)) {
      const folder = path.posix.join(root, entry.filename);
      for (const file of await call(sftp, 'readdir', folder)) if (/^\d+$/.test(file.filename)) await call(sftp, 'unlink', path.posix.join(folder, file.filename));
      await call(sftp, 'rmdir', folder).catch(() => {});
    }
  }

  // ---- undo -----------------------------------------------------------------------------------------
  async undo(record) {
    if (!writesServer(record)) throw new Error(tr('下载不改动服务器，不需要撤销'));
    if (record.state === 'undone') throw new Error(tr('这次传输已经撤销过了'));
    if (record.backupsGone) throw new Error(tr('撤销用的备份已经清理（保留 {0} 天，每台服务器最多 1 GB），这次传输不能再撤销', KEEP_DAYS));
    if (record.state === 'running' || record.state === 'queued') throw new Error(tr('还在传输：先 cancel_transfer'));
    this.undoing.add(record);
    try { return await this.putBack(record); } finally { this.undoing.delete(record); }
  }

  async putBack(record) {
    const ssh = await this.connect(record.hostId);
    const report = { restored: [], removed: [], kept: [] };
    const parts = this.partials.track(record.hostId);
    try {
      const sftp = await ssh.sftp();
      const remote = remoteAdapter(sftp);
      // Is what is there now still what this transfer put there (null: nothing is there)? A file it is not
      // known to have placed is never taken for its own: the transfer may have stopped because of it.
      const done = new Set(record.done), sizes = new Map(record.items.flatMap(i => i.files).map(f => [f.target, f.size]));
      const unchanged = async placed => {
        const now = await remote.stat(placed.path);
        if (!now) return null;
        if (placed.after) return now.size === placed.after.size && now.modified === placed.after.modified;
        return done.has(placed.path) && now.size === sizes.get(placed.path);
      };
      for (const placed of record.newFiles) {
        const state = await unchanged(placed);
        if (state === null) continue;
        if (!state) { report.kept.push({ path: placed.path, why: placed.after || done.has(placed.path) ? tr('之后被改过，没有删除') : tr('不是这次传输放的（或无法确认），没有删除') }); continue; }
        await call(sftp, 'unlink', placed.path);
        report.removed.push(placed.path);
      }
      // Partial files a cut transfer left behind.
      for (const part of partsOf(record)) await call(sftp, 'unlink', part).catch(() => {});
      for (const { path: target, backup } of record.backups) {
        const original = record.overwrites.find(o => o.path === target) || record.deletes.find(d => d.path === target);
        const wasDeleted = record.deletes.includes(original);
        if (wasDeleted && !record.deleted.includes(target)) { await call(sftp, 'unlink', backup).catch(() => {}); continue; }   // never deleted
        // Never overwritten: the original is still in place, there is nothing to bring back.
        if (!wasDeleted && !original.after && !done.has(target)) {
          const now = await remote.stat(target);
          if (now && now.size === original.size && now.modified === original.modified) { await call(sftp, 'unlink', backup).catch(() => {}); continue; }
        }
        const state = await unchanged(wasDeleted ? { path: target } : { path: target, after: original.after });
        if (wasDeleted ? state !== null : state === false) {
          report.kept.push({ path: target, why: (wasDeleted ? tr('删除之后又有了同名文件') : tr('之后被改过')) + tr('，没有恢复（原文件备份在 ') + backup + tr('）') });
          continue;
        }
        if (wasDeleted) await mkdirp(sftp, path.posix.dirname(target));
        const temporary = `${target}.opsyn-${crypto.randomUUID().slice(0, 8)}.part`;
        parts.onPartial(temporary, true);
        try {
          await pipeline(sftp.createReadStream(backup), sftp.createWriteStream(temporary, { flags: 'wx', mode: original.mode || 0o600 }));
          await keepAttributes(sftp, temporary, original);
          await replaceRemote(sftp, temporary, target);
        } catch (error) { if (!error.lost) await call(sftp, 'unlink', temporary).then(() => parts.onPartial(temporary, false), () => {}); throw error; }
        parts.onPartial(temporary, false);
        await call(sftp, 'unlink', backup).catch(() => {});
        report.restored.push(target);
      }
      // Directories this transfer created, deepest first, if nothing else is in them now.
      for (const directory of [...record.newDirs].sort((a, b) => b.length - a.length)) await call(sftp, 'rmdir', directory).catch(() => {});
      if (!report.kept.length && record.backups.length) await call(sftp, 'rmdir', path.posix.dirname(record.backups[0].backup)).catch(() => {});
    } finally { parts.end(); ssh.close(); }
    record.state = 'undone';
    record.undo = report;
    record.undoneAt = new Date().toISOString();
    this.changed(record);
    return { transfer_id: record.id, status: 'undone', ...report };
  }

  cancel(record) {
    if (record.state === 'queued') { record.state = 'cancelled'; this.changed(record); }
    else if (record.state === 'running') this.controllers.get(record.id)?.abort();
    else throw new Error(tr('这次传输{0}，不能取消', statusText(record.state)));
  }

  // ---- reading --------------------------------------------------------------------------------------
  get(id) {
    const record = this.records.find(r => r.id === id);
    if (!record) throw new Error(tr('没有这次传输（transfer_id 来自 upload_files / download_files / sync_files / copy_between_hosts）'));
    return record;
  }

  describe(record) {
    const [host, from] = this.names([record.hostId, record.sourceHostId || record.hostId]);
    return {
      transfer_id: record.id, kind: record.kind, ...(record.mode === 'sync' ? { mode: 'sync' } : {}),
      host, ...(record.sourceHostId ? { from_host: from } : {}),
      status: record.state, status_text: statusText(record.state),
      by: record.by, items: record.items.slice(0, 20).map(i => itemView(record, i)),
      progress: record.progress,
      ...(record.mode === 'sync' ? { unchanged: record.unchanged, changed: record.files } : {}),
      ...(record.overwrites.length ? { overwritten: record.overwrites.map(o => o.path).slice(0, 20) } : {}),
      ...(record.deleted.length ? { deleted: record.deleted.slice(0, 20) } : {}),
      ...(record.skipped?.length ? { skipped: record.skipped.slice(0, 20).map(s => ({ path: s.path, why: skipText(s.reason) })) } : {}),
      ...(record.renamed?.length ? { renamed: record.renamed.slice(0, 20) } : {}),
      ...(record.ownerChanged?.length ? { owner_not_kept: record.ownerChanged.slice(0, 20) } : {}),
      ...(record.backups.length ? { backups: record.backups.length } : {}),
      ...(record.verified ? { verified: record.verified } : {}),
      ...(record.error ? { error: record.error } : {}),
      ...(record.undo ? { undo: record.undo } : {}),
      ...(record.approval ? { approved: record.approval } : {}),
      next: record.state === 'running' || record.state === 'queued' ? tr('把 watch.command 放到后台运行，先做你自己的事；它在传完或出错时结束')
        : STOPPED.includes(record.state) ? tr('用 resume_transfer 从断开处接着传（已在位的 {0} 个文件会跳过）{1}', record.done.length, writesServer(record) ? tr('，或用 undo_transfer 还原') : '')
        : record.state === 'completed' && writesServer(record) && !record.backupsGone ? tr('需要还原就用 undo_transfer（备份保留 {0} 天）', KEEP_DAYS) : undefined,
    };
  }

  async status(record, waitSeconds = 0) {
    const seconds = Math.max(0, Math.min(45, Number(waitSeconds) || 0));
    if (seconds && (record.state === 'running' || record.state === 'queued')) {
      const before = record.state;
      await new Promise(resolve => {
        const waiter = { resolve, record, before };
        const timer = setTimeout(() => { this.waiters.delete(waiter); resolve(); }, seconds * 1000);
        waiter.resolve = () => { clearTimeout(timer); this.waiters.delete(waiter); resolve(); };
        this.waiters.add(waiter);
      });
    }
    return this.describe(record);
  }

  // Hosts a transfer is changing right now (delegated tasks wait for them, and they for tasks).
  busyHosts() { return new Set(this.records.filter(r => r.state === 'running' && writesServer(r)).map(r => r.hostId)); }
  queued() { return this.records.filter(r => r.state === 'queued'); }

  title(r) {
    const [host, from] = this.names([r.hostId, r.sourceHostId || r.hostId]);
    const verb = r.mode === 'sync' ? tr('同步') : null;
    if (r.kind === 'copy') return tr('从 {0} 复制 {1} 个文件到 {2}', from, r.files, host);
    return r.kind === 'upload' ? tr('{0} {1} 个文件到 {2}', verb || tr('上传'), r.files, host) : tr('从 {0} {1} {2} 个文件', host, verb || tr('下载'), r.files);
  }

  activity() {
    return this.records.filter(r => r.state === 'running').map(r => ({
      id: r.id, by: r.by, title: this.title(r), hosts: this.names([...new Set([r.sourceHostId, r.hostId].filter(Boolean))]), waiting: false,
    }));
  }

  recent(hostId, count = 5) {
    return this.records.filter(r => r.hostId === hostId || r.sourceHostId === hostId).slice(-count).reverse().map(r => ({
      transfer_id: r.id, kind: r.kind, ...(r.mode === 'sync' ? { mode: 'sync' } : {}), status: r.state, files: r.files, at: r.createdAt,
      ...(writesServer(r) && r.hostId === hostId && r.state !== 'undone' && r.backups.length ? { backups_on_host: r.backups.length } : {}),
    }));
  }

  // What the Files page shows (same shape as its own transfers, plus who asked).
  view(record) {
    const first = record.items[0];
    const name = first ? String(record.kind === 'download' ? first.remote : record.kind === 'copy' ? first.from : first.local).split(/[\\/]/).filter(Boolean).pop() : record.remote;
    return {
      transferId: record.id, hostId: record.hostId, direction: record.kind === 'download' ? 'download' : 'upload', by: record.by,
      name: record.mode === 'sync' ? tr('{0}（同步）', String(record.local).split(/[\\/]/).filter(Boolean).pop()) : record.items.length > 1 ? tr('{0} 等 {1} 项', name, record.items.length) : name,
      state: { queued: 'started', running: 'running', completed: 'done', undone: 'done', failed: 'failed' }[record.state] || 'cancelled',
      bytesDone: record.progress.bytes_done, bytesTotal: record.progress.bytes_total, filesDone: record.progress.files_done, filesTotal: record.progress.files_total,
      files: record.files, message: record.error || '', ...leftOut(record),
    };
  }

  changed(record) {
    this.save();
    if (record) { this.reported.set(record.id, Date.now()); this.onUpdate(this.view(record)); }
    for (const waiter of [...this.waiters]) if (waiter.record.state !== waiter.before) waiter.resolve();
    this.onChange();
  }
  save() { this.savedAt = Date.now(); writeJson(this.file, this.records); }
}

// How an item reads to the requester: local / remote for transfers with this computer, from / to
// between hosts.
function itemView(plan, item) {
  return plan.kind === 'copy' ? { from: item.from, to: item.to, files: item.files.length } : { local: item.local, remote: item.remote, files: item.files.length };
}

function remotePath(value, field) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.includes('\0') || value.length > 4096) throw new Error(tr('{0} 必须是服务器上的绝对路径', field));
  const normalized = path.posix.normalize(value).replace(/\/+$/, '') || '/';
  if (normalized === '/') throw new Error(tr('{0} 不能是 /', field));
  return normalized;
}

// Parents of `directory` that do not exist yet, outermost first.
async function missingParents(remote, directory) {
  const missing = [];
  for (let current = directory; current !== '/'; current = path.posix.dirname(current)) {
    const stat = await remote.stat(current);
    if (stat?.type === 'directory') break;
    if (stat) throw new Error(tr('{0} 已存在且不是目录', current));
    missing.unshift(current);
  }
  return missing;
}

// sha256sum on the server, in batches that keep the command short.
async function remoteSums(ssh, paths) {
  const sums = new Map();
  let batch = [];
  const flush = async () => {
    if (!batch.length) return;
    const output = await exec(ssh, 'sha256sum -- ' + batch.map(quote).join(' '));
    for (const line of output.split('\n')) {
      const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
      if (match) sums.set(match[2], match[1]);
    }
    batch = [];
  };
  for (const file of paths) {
    batch.push(file);
    if (batch.reduce((n, p) => n + p.length + 3, 0) > 30000) await flush();
  }
  await flush();
  return sums;
}

function exec(ssh, command) {
  return new Promise((resolve, reject) => {
    ssh.client.exec(command, (error, stream) => {
      if (error) return reject(error);
      let out = '';
      const timer = setTimeout(() => { stream.close(); reject(new Error(tr('校验超时'))); }, 120000);
      stream.setEncoding('utf8');   // a name may be cut in two between packets
      stream.on('data', chunk => { out += chunk; });
      stream.stderr.on('data', () => {});
      stream.on('close', () => { clearTimeout(timer); resolve(out); });
    });
  });
}

// The real path of a local path that may not exist yet: resolve the part that does.
function realish(target) {
  const rest = [];
  let current = path.resolve(target);
  for (;;) {
    try { return path.join(fs.realpathSync.native(current), ...rest); } catch {}
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(target);
    rest.unshift(path.basename(current));
    current = parent;
  }
}

// Windows and macOS file names ignore case (macOS also how accents are composed), so paths are
// compared without it; on Linux they are different files.
function comparable(target, platform = process.platform) {
  return platform === 'win32' || platform === 'darwin' ? target.normalize('NFC').toLowerCase() : target;
}

module.exports = { leftOut, FileTransfers, comparable, SECRET_FILES, LIMITS };
