// Kernel, the independent check before "completed" stands (P49 R3; off unless asked for): another
// context that can only look.
// These are methods of AgentService (service.cjs), kept in a file of their own.
const { tr } = require('../i18n.cjs');
const { now } = require('./store.cjs');
const { VERIFY_TOOLS, validate } = require('./tools.cjs');
const prompt = require('./prompt.cjs');
const { riskOf, opaqueExecution, inlineProgramRisk } = require('./risk.cjs');
const { isReadOnly } = require('./readonly.cjs');
const { CALLS_PER_REPLY, notCarriedOut, clip, footprintText, redactReply, callLabel } = require('./service-common.cjs');

const VERIFY_ROUNDS = 8;           // model calls the independent check may take (P49 R3)

class Checker {
  // The independent check (P49 R3): a fresh context with what was asked and what was claimed, the
  // conversation's own model, only looking tools, at most VERIFY_ROUNDS calls. Never changes anything.
  async checkIndependently(run, args) {
    const { task, settings, controller } = run;
    const name = id => run.resources.find(h => h.id === id)?.name || id;
    const said = task.events.filter(e => e.type === 'user' || e.type === 'answer').map(e => clip(e.content, 2000)).slice(-12);
    const changes = [...run.changed.keys()].map(hostId => ({ name: name(hostId), text: footprintText(task.footprint?.[hostId] || {}) || tr('（没有统计结果）') }));
    const brief = prompt.verifyBrief({ said, checks: task.approvedPlan?.checks, progress: task.progress?.items, changes, report: args });
    const hosts = run.resources.map(h => `${h.id}（${h.name}）`).join('；');
    const messages = [{ role: 'system', content: prompt.VERIFY }, { role: 'user', content: run.redact.text(brief) + '\n主机：' + hosts }];
    const event = this.event(task, 'verify', '', { status: 'running', steps: [] });
    let verdict = { result: 'unclear', findings: [tr('核验没有在限定次数内得出结论')] };
    try {
      for (let round = 0; round < VERIFY_ROUNDS; round++) {
        controller.signal.throwIfAborted();
        if (round === VERIFY_ROUNDS - 1) messages.push({ role: 'user', content: '这是最后一次调用：现在就用 verdict 给出结论。' });
        const response = await this.complete({ baseUrl: settings.baseUrl, model: settings.model, apiKey: run.key, messages, tools: VERIFY_TOOLS, maxOutput: settings.maxOutput || 0, effort: settings.effort || '', signal: controller.signal });
        task.tokens += response.tokens || 0;
        const message = redactReply(run.redact, response.message);
        messages.push(message);
        const calls = response.message.tool_calls || [];
        if (!calls.length) { messages.push({ role: 'user', content: '用工具查看，查清楚后调用 verdict。' }); continue; }
        let done = false;
        for (const [i, call] of calls.entries()) {
          let out;
          if (i >= CALLS_PER_REPLY) { messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(notCarriedOut()) }); continue; }
          try {
            const a = JSON.parse(call.function.arguments || '{}');
            if (call.function.name === 'verdict') {
              validate(VERIFY_TOOLS[3].function.parameters, a);
              verdict = { result: a.result, findings: a.result === 'passed' ? [] : a.findings.filter(Boolean).slice(0, 8) };
              if (verdict.result !== 'passed' && !verdict.findings.length) verdict.findings = [tr('核验员没有写明原因')];
              done = true; out = { ok: true };
            } else {
              out = await this.verifyLook(run, call.function.name, a);
              event.steps.push({ label: callLabel(call), ok: !out.error && (out.exitCode === undefined || out.exitCode === 0) });
            }
          } catch (error) {
            out = { error: error.message };
            if (call.function.name !== 'verdict') event.steps.push({ label: callLabel(call), ok: false });
          }
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(out) });
        }
        this.store.save(task);
        this.notify({ type: 'agent', taskId: task.id });
        if (done) break;
      }
    } catch (error) {
      if (controller.signal.aborted) throw error;
      verdict = { result: 'unclear', findings: [tr('核验没有完成：{0}', clip(String(error.message || error), 300))] };
    }
    Object.assign(event, { status: verdict.result, findings: verdict.findings, finishedAt: now() });
    this.store.save(task);
    this.notify({ type: 'agent', taskId: task.id });
    return verdict;
  }

  // One look for the independent check: the host must be the task's, a command must only look.
  async verifyLook(run, name, args) {
    const tool = VERIFY_TOOLS.find(t => t.function.name === name);
    if (!tool) throw new Error(tr('核验只能查看：inspect、read_file、只读命令'));
    validate(tool.function.parameters, args);
    if (!run.task.hostIds.includes(args.hostId)) throw new Error(tr('主机不在本任务范围内'));
    if (name === 'run' && (!isReadOnly(args.command) || riskOf('run', args) || opaqueExecution(args.command) || inlineProgramRisk(args.command))) throw new Error(tr('核验只能执行只读命令，这条命令可能改动服务器，没有执行'));
    run.taken = 0;
    const result = await this.dispatch(run, name, name === 'run' ? { hostId: args.hostId, command: args.command, timeoutSeconds: 60 } : args);
    return run.redact.deep(result);
  }
}

module.exports = { Checker };
