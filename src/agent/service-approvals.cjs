// Kernel, the risk gate: judges a call and what it would run (risk.cjs), and holds it until a person
// allows exactly this one. service.cjs calls it before every change; guard() there comes first.
// These are methods of AgentService (service.cjs), kept in a file of their own.
const { tr } = require('../i18n.cjs');
const { randomUUID, createHash } = require('node:crypto');
const { FILE_WRITES, MUTATING, editsText } = require('./tools.cjs');
const { isReadOnly } = require('./readonly.cjs');
const footprint = require('./footprint.cjs');
const { riskOf, approvalKey, opaqueExecution, inlineProgramRisk, scriptTargets, scriptRisk, levelRules } = require('./risk.cjs');
const scope = require('./scope.cjs');
const { clip, runningJobs, delegated } = require('./service-common.cjs');

const SCRIPT_LIMIT = 64 * 1024;   // a script larger than this is not read whole: its run needs approval

const SCRIPT_FILES = 8;           // scripts read for one command, the ones they run included

function scopeText(args) {
  return [args.summary, '', tr('会改动：'), ...args.change.map(p => '  ' + p), ...(args.keep.length ? [tr('不碰：'), ...args.keep.map(p => '  ' + p)] : [])].join('\n');
}

class Approvals {
  // A host's security level and the extra rules it turns on (read live: making a host stricter
  // takes effect at the next step, also in a conversation that is running).
  hostLevel(hostId) {
    let level = 'standard';
    try { level = this.hosts.get(hostId)?.securityLevel || 'standard'; } catch {}
    return { level, rules: levelRules(level, this.store.settings.securityLevels) };
  }

  // The script files a command runs, read from the server (P49 R1): the risk rules judge their
  // content as they judge the command, and an approval is bound to that content. The scripts they
  // run are read too, two levels down. What cannot be read whole is reported as a problem.
  async scriptsOf(run, hostId, command) {
    const found = [], seen = new Set();
    const queue = scriptTargets(command).map(target => ({ ...target, depth: 0 }));
    while (queue.length) {
      const target = queue.shift();
      if (seen.has(target.path)) continue;
      if (found.length >= SCRIPT_FILES) { found.push({ path: target.path, problem: tr('调用的脚本太多，没有逐个检查') }); break; }
      seen.add(target.path);
      const script = { path: target.path, kind: target.kind };
      found.push(script);
      if (target.unresolved) { script.problem = tr('路径取决于变量、通配符或无法确定的目录，无法事先读取'); continue; }
      if (target.rewritten) { script.problem = tr('同一条命令里先写入再运行，无法事先读取将要运行的内容'); continue; }
      try {
        const file = await run.remote.readFile(hostId, target.path, SCRIPT_LIMIT);
        if (file.truncated || file.sha256 == null) { script.problem = tr('超过 64 KB，无法完整检查'); continue; }
        Object.assign(script, { sha256: file.sha256, content: file.content });
        if (target.depth < 2) queue.push(...scriptTargets(file.content).map(next => ({ ...next, depth: target.depth + 1 })));
      } catch (error) {
        // A compiled program run by its path is judged by its name, as an installed one is.
        if (error.binary && target.kind === 'direct') { script.program = true; continue; }
        script.problem = tr('无法读取（{0}）', clip(String(error.message || error), 200));
      }
    }
    return found.filter(script => !script.program);
  }

  // Why running these scripts needs approval, or ''.
  scriptReason(scripts, level) {
    for (const script of scripts) {
      if (script.problem) return tr('运行内容无法检查的脚本 {0}：{1}', script.path, script.problem);
      const risk = scriptRisk(script.content, script.kind, level);
      if (risk) return tr('脚本 {0} 中：{1}', script.path, risk);
    }
    return '';
  }

  // Risk gate (see risk.cjs): hold a dangerous call until the user allows exactly this call. A command
  // is judged with what it runs that its text does not show: script files by their content, and forms
  // whose content cannot be known beforehand (decoded, eval, piped into a shell) always.
  async holdForApproval(run, name, args, event) {
    const { task } = run;
    const outside = this.outsideScope(run, name, args);
    const level = this.hostLevel(args.hostId);
    const scripts = name === 'run' ? await this.scriptsOf(run, args.hostId, args.command) : [];
    const risk = riskOf(name, args, level) || (name === 'run' ? opaqueExecution(args.command) || inlineProgramRisk(args.command) || this.scriptReason(scripts, level) : null);
    // The person left it to the assistant which hosts the work is about: before the first change on
    // each of them they are asked whether it is the right one.
    const first = !!task.origin?.open && MUTATING.has(name) && !(task.chosen || []).includes(args.hostId) && !(name === 'run' && isReadOnly(args.command));
    const reason = name === 'scope' ? tr('开工前对齐范围')
      : [first ? tr('第一次在 {0} 上改动，请确认是这台', this.hosts.get(args.hostId)?.name || args.hostId) : '', risk, outside.length ? tr('超出约定范围：{0}{1}', outside.slice(0, 5).join(tr('、')), outside.length > 5 ? tr(' 等') : '') : ''].filter(Boolean).join(tr('；'));
    if (!reason) return null;
    const key = createHash('sha256').update(approvalKey(name, args, scripts)).digest('hex');
    const approved = (task.approvals || []).indexOf(key);
    if (approved >= 0) { task.approvals.splice(approved, 1); return null; }   // allowed once
    // Looks run side by side: another of this group is already waiting for the user, who answers one step at a time.
    if (task.status !== 'running') return { notExecuted: true, status: 'refused', error: tr('任务已暂停等待用户，本工具未执行') };
    // Waiting for the user ends this run, and with it whatever still runs over its connections: a change
    // under way would be cut off halfway. It ends first.
    if (runningJobs(run).some(job => !run.lookingJobs.has(job.id))) {
      throw Object.assign(new Error(tr('这一步需要用户确认，而还有命令在运行，等待确认会中断它。先 wait 等它结束或 cancel，再调用这一步')), { refused: true });
    }
    const request = {
      id: randomUUID(), kind: 'approval', status: 'pending', key, reason, tool: name, hostId: args.hostId, at: Date.now(),
      ...(args.purpose ? { purpose: run.redact.text(args.purpose) } : {}),
      ...(name === 'run' ? { command: run.redact.text(args.command) } : name === 'upload' ? { path: tr('{0}（上传附件）', args.directory) }
        : name === 'scope' ? { scope: run.redact.deep({ summary: args.summary, change: args.change, keep: args.keep }), command: run.redact.text(scopeText(args)) } : { path: args.path }),
      ...(name === 'edit_file' ? { changes: clip(run.redact.text(editsText(args.edits)), 6000) } : {}),
      // What the approver must see to judge it: each script the command runs, as it is now.
      ...(scripts.length ? { scripts: scripts.map(script => ({ path: script.path, ...(script.problem ? { problem: script.problem } : { content: clip(run.redact.text(script.content), 6000) }) })) } : {}),
      ...(outside.length ? { outside } : {}), ...(first ? { first } : {}),
    };
    // read: how much of the file the model had seen; the run that carries this out starts without it.
    this.held.set(task.id, { key, name, args: structuredClone(args), read: FILE_WRITES.has(name) ? run.read.get(args.hostId + '\0' + args.path) : undefined });
    task.interaction = request;
    task.status = 'awaiting_approval';
    this.event(task, 'approval-request', reason, { request: structuredClone(request), toolEvent: event.id });
    return { notExecuted: true, waitingForUser: true, status: 'awaiting_approval', reason: tr('需要用户确认：{0}', reason) };
  }

  // Delegated change work, past its agreed scope: what it would change that was there before (a file
  // written over, or a path a command writes to) and is neither in the scope nor made by this conversation.
  outsideScope(run, name, args) {
    const { task } = run;
    if (!delegated(task) || !task.scope || !args.hostId) return [];
    const where = { change: task.scope.change, created: task.created || [], scratch: [footprint.workDirectory(task.id)] };
    if (FILE_WRITES.has(name)) return name === 'write_file' && args.sha256 === 'missing' ? [] : scope.outside([args.path], where);
    if (name === 'run') return scope.outside(scope.writeTargets(args.command), where);
    return [];
  }
}

module.exports = { Approvals };
