// Small things more than one part of the kernel uses (service.cjs and its service-*.cjs parts).
const { tr } = require('../i18n.cjs');
const footprint = require('./footprint.cjs');

// A call as the user would name it: what it is for, or what it runs.
function callLabel(call) {
  let args = {};
  try { args = JSON.parse(call.function?.arguments || '{}'); } catch {}
  const what = args.purpose || args.command || args.path || (args.topic ? args.topic + (args.target ? ' ' + args.target : '') : '') || args.query || args.url || '';
  return (call.function?.name || '') + (what ? ' ' + String(what).replace(/\s+/g, ' ').slice(0, 60) : '');
}
const ROUND_BUDGET = 48000;
const PAGE_MIN = 2000;
const RUNNING_STATES = new Set(['running']);
// What is kept of a reply: what the model wrote, redacted; provider fields (signatures and the like,
// model.cjs) kept byte for byte, since the provider checks them when they go back (P49 R10).
function redactReply(redact, message) {
  const out = { ...message };
  for (const key of ['content', 'reasoning_content']) if (typeof out[key] === 'string') out[key] = redact.text(out[key]);
  if (out.tool_calls) out.tool_calls = out.tool_calls.map(call => ({ ...call, function: redact.deep(call.function) }));
  return out;
}
function clip(text, limit) {
  if (!text || text.length <= limit) return text || '';
  const head = Math.floor(limit * 0.25);
  return text.slice(0, head) + tr('\n…（省略 {0} 字符）…\n', text.length - limit) + text.slice(-(limit - head));
}
function streakOf(task) {
  return (task.streak ||= { rounds: 0, attempts: {}, reviewedAt: 0 });
}
// Model usage per conversation, for the meter on the assistant page: every call the conversation
// paid for (its own rounds, the progress summary, the title), what went in and out, how long the
// model took, and how big the last request was (the context the next one starts from).
function meter(task, { result, model, ms, kind = 'round', failed = false }) {
  const u = (task.usage ||= { calls: 0, failed: 0, prompt: 0, completion: 0, cached: 0, tokens: 0, ms: 0, lastPrompt: 0, models: {} });
  u.ms += Math.max(0, Math.round(ms || 0));
  if (failed) { u.failed++; return; }
  const usage = result?.usage || {};
  u.calls++;
  u.prompt += usage.prompt || 0;
  u.completion += usage.completion || 0;
  u.cached += usage.cached || 0;
  u.tokens += result?.tokens || 0;
  if (kind === 'round' && usage.prompt) u.lastPrompt = usage.prompt;
  if (model) {
    u.models[model] = (u.models[model] || 0) + 1;
    (u.modelTokens ||= {})[model] = (u.modelTokens[model] || 0) + (result?.tokens || 0);
  }
}
// The record as the assistant reads it: its own part, what of it looks temporary, and the rest.
function footprintText(record) {
  return [
    footprint.brief(record.result),
    record.temporary?.length ? tr('看起来是临时的：{0}', record.temporary.join(tr('；'))) : '',
    footprint.othersBrief(record.others),
  ].filter(Boolean).join('\n');
}
// Commands still running on the hosts of this run; they end with its connections.
function runningJobs(run) { return [...(run.remote.jobs?.values() || [])].filter(job => RUNNING_STATES.has(job.status)); }
// Another agent is the requester (delegation over MCP).
function delegated(task) { return task.origin?.kind === 'agent'; }

// What Opsyn said since the requester last spoke: an answer from an earlier exchange is not news.
function lastAssistant(task) {
  for (let i = task.events.length - 1; i >= 0; i--) {
    const e = task.events[i];
    if (e.type === 'user') return '';
    if ((e.type === 'assistant' || e.type === 'result') && e.content && !e.superseded) return e.content;
  }
  return '';
}

// Questions while signing in (a one-time code) go to the window only for conversations begun there:
// for the others nobody may be at the computer.
function mayAsk(task) { return !['agent', 'remote'].includes(task.origin?.kind); }

// Calls of one reply that are carried out. The rest are answered with this, so the model can go on.
const CALLS_PER_REPLY = 16;
const notCarriedOut = () => ({ notExecuted: true, error: tr('一次回复最多执行 {0} 个工具调用，这一个没有执行。还需要就在下一轮调用；很多处相似的改动，用一条命令或一个脚本一次做完', CALLS_PER_REPLY) });

module.exports = { CALLS_PER_REPLY, notCarriedOut, callLabel, ROUND_BUDGET, PAGE_MIN, RUNNING_STATES, redactReply, clip, streakOf, meter, footprintText, runningJobs, delegated, mayAsk, lastAssistant };
