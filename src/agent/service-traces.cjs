// Kernel, what a conversation leaves on its hosts (footprint.cjs): the baseline before the first change,
// the comparison after the run, and the offer to clean up.
// These are methods of AgentService (service.cjs), kept in a file of their own.
const { tr } = require('../i18n.cjs');
const { mayAsk } = require('./service-common.cjs');
const { randomUUID } = require('node:crypto');
const { now } = require('./store.cjs');
const { FILE_WRITES } = require('./tools.cjs');
const footprint = require('./footprint.cjs');
const { identityKey } = require('../host-os.cjs');

// The requester's words when asking for the clean-up (prompt.cjs tells the model how to go about it).
const CLEAN_REQUEST = '清理这个对话在服务器上留下的临时东西，保留我要的结果。';

class Traces {
  // Work done and something temporary left on the servers: ask whoever started the conversation
  // (the person, or the delegating agent) whether to clean it up. Temporary is what this
  // conversation made only for the work (footprint.attribute), or what the assistant named as such
  // in its report; results and other programs' changes are never a reason to ask. Once per piece of
  // work: not after a run that was itself the cleanup, nor when this run changed nothing. The caller notifies.
  offerCleanup(run) {
    const { task } = run;
    if (this.runs.has(task.id) || task.status !== 'completed' || run.cleaning || !run.based.size) return;
    const hosts = new Set(Object.entries(task.footprint || {})
      .filter(([hostId, record]) => task.hostIds.includes(hostId) && record.result
        && (record.temporary ? record.temporary.length : !footprint.empty(record.result)))   // records from before 3.2.4 have no split
      .map(([hostId]) => hostId));
    for (const item of task.report?.temporary || []) {
      const hostId = item.hostId || (run.based.size === 1 ? [...run.based][0] : null);
      if (hostId && task.hostIds.includes(hostId)) hosts.add(hostId);
    }
    if (!hosts.size) return;
    task.cleanupOffer = { id: randomUUID(), status: 'pending', at: now(), hostIds: [...hosts] };
    this.store.save(task, true);
  }

  // Clean up after the work: an ordinary request to the assistant, which has the record of what was
  // left in its state and decides itself what was temporary. Its commands pass the guard and the risk
  // gate like any other. Accepting an offer, the clean-up button and clean_up_leftovers all come here.
  cleanup({ id, credentials = {}, requestId, by = '', note = '' }) {
    this.ensureIdle(id);
    const task = this.store.get(id);
    const offer = task.cleanupOffer;
    if (requestId && (offer?.status !== 'pending' || offer.id !== requestId)) throw new Error(tr('这一步已经变化，请查看最新状态'));
    if (offer?.status === 'pending') {
      offer.status = 'accepted';
      const who = String(by || '').slice(0, 40);
      if (who) { offer.by = who; if (note) offer.note = String(note).trim().slice(0, 500); }
    }
    task.cleaning = true;
    return this.resume({ id, message: tr(CLEAN_REQUEST), credentials });
  }

  declineCleanup({ id, requestId, by = '', note = '' }) {
    this.ensureHere(id);
    if (this.runs.has(id)) throw new Error(tr('这个对话还在执行，可以直接补充要求，或先暂停'));
    const task = this.store.get(id);
    const offer = task.cleanupOffer;
    if (offer?.status !== 'pending' || offer.id !== requestId) throw new Error(tr('这一步已经变化，请查看最新状态'));
    offer.status = 'declined';
    const who = String(by || '').slice(0, 40);
    const why = String(note || '').trim().slice(0, 500);
    if (who) { offer.by = who; if (why) offer.note = why; }
    this.event(task, 'notice', who ? tr('{0} 决定保留留在服务器上的东西{1}', who, why ? tr('：') + why : '') : tr('保留留在服务器上的东西，没有清理'));
    this.store.save(task, true);
    return task;
  }

  // Before the first change on a host in a run: make sure the host holds this task's baseline. A
  // record, never a gate: when it cannot be taken the change still goes ahead and the gap is shown.
  async footprintBaseline(run, hostId) {
    const { task } = run;
    if (run.based.has(hostId) || typeof run.remote.quietRun !== 'function') return;
    run.based.add(hostId);
    const record = ((task.footprint ||= {})[hostId] ||= {});
    record.identity = identityKey(this.hosts.get(hostId));
    try {
      const { stdout } = await run.remote.quietRun(hostId, footprint.baselineScript(task.id), 60);
      if (/^@@baseline/m.test(stdout)) {
        if (record.baselineAt) record.restarted = now();   // the old one was gone (the server restarted?)
        record.baselineAt = now();
        delete record.error;
      } else if (/^@@exists/m.test(stdout)) {
        record.baselineAt ||= now();
        delete record.error;
      } else {
        record.error = /^@@error (.*)$/m.exec(stdout)?.[1] || tr('没能记录改动前的状态');
      }
    } catch (error) {
      if (run.controller.signal.aborted) throw error;
      record.error = tr('没能记录改动前的状态：') + error.message;
    }
    this.store.save(task);
  }

  // After a run: compare each host it changed with the baseline. In the host's queue, so the picture
  // is not taken halfway through another conversation's change.
  async scanFootprints(run) {
    const { task } = run;
    for (const hostId of run.based) {
      const record = task.footprint?.[hostId];
      if (!record?.baselineAt) continue;
      try {
        const { stdout } = await this.withHostLock(hostId, () => run.remote.quietRun(hostId, footprint.scanScript(task.id), 120));
        const result = footprint.parseScan(stdout);
        if (result.missing) { record.missing = true; record.result = null; delete record.others; delete record.temporary; }
        else {
          const split = footprint.attribute(result, this.trail(task, hostId));
          record.result = run.redact.deep(split.ours);
          if (split.others) record.others = run.redact.deep(split.others); else delete record.others;
          record.temporary = run.redact.deep(split.temporary);
          delete record.missing;
        }
        record.scannedAt = now();
        delete record.error;
      } catch (error) {
        record.error = tr('没能统计留下的改动：') + error.message;
      }
    }
    this.store.save(task, true);
    this.notify({ type: 'agent', taskId: task.id });
  }

  // What this conversation itself did on a host, for telling its changes from everyone else's:
  // the commands it ran, the paths it wrote or uploaded to, files the requester handed over, and
  // its results (the agreed scope, the paths it reported).
  trail(task, hostId) {
    const commands = [], paths = [], existed = [];
    for (const e of task.events || []) {
      if (e.type !== 'tool' || e.args?.hostId !== hostId || e.status === 'refused') continue;
      if (e.name === 'run' && typeof e.args.command === 'string') commands.push(e.args.command);
      if (FILE_WRITES.has(e.name) && typeof e.args.path === 'string') { paths.push(e.args.path); if (e.args.sha256 && e.args.sha256 !== 'missing') existed.push(e.args.path); }
      if (e.name === 'upload' && typeof e.args.directory === 'string') paths.push(e.args.directory);
    }
    const arrived = task.arrived?.[hostId] || [];
    const only = task.hostIds.length === 1;
    const reported = (task.report?.artifacts || []).filter(a => a.hostId === hostId || (!a.hostId && only)).map(a => a.value);
    return { commands, paths: [...paths, ...arrived], existed, kept: [...(task.scope?.change || []), ...reported, ...arrived] };
  }

  // A connection to the hosts that hold a task's footprint, refused when a host now points elsewhere.
  footprintRemote(task, hostIds, credentials) {
    const routes = new Map();
    const auth = {};
    for (const hostId of hostIds) {
      const record = task.footprint?.[hostId];
      if (!task.hostIds.includes(hostId) || !record) throw new Error(tr('主机不在这个对话里'));
      if (record.identity && identityKey(this.hosts.get(hostId)) !== record.identity) throw new Error(tr('主机连接信息已变化，不能按旧记录清理'));
      this.addRoute(hostId, routes, auth, credentials);
    }
    return this.remoteFactory({ routes, credentials: auth, verify: this.verify, ask: mayAsk(task) ? this.ask : null, signal: new AbortController().signal, recoveryId: task.id });
  }
}

module.exports = { Traces };
