// What the model sees of a long conversation (P15). task.messages keeps the full record; this
// module decides what is sent. Cheapest layer first:
//
//   1. Old reasoning is not sent back once the user has spoken again.
//   2. Slim: messages before task.slimUntil go in a short form. Tool output keeps its head and
//      tail, written file contents and long scripts are replaced by their size (the file is on
//      the server; read_file shows it). The boundary moves in large steps, so the request prefix
//      stays the same, and cached, between moves.
//   3. Compact: when even the slim history is too long, messages before task.contextStart are
//      replaced by one memory message: everything the user said, verbatim; the approved plan;
//      the files the kernel saw changed; and a progress summary the model wrote for itself.
//
// Nothing here tells the model to "check the server again": facts it found stay in the summary.

const SLIM_HIGH = 32000;      // characters of full-form history before the slim boundary moves
const SLIM_KEEP = 12000;      // characters kept in full form after it moves
const COMPACT_HIGH = 60000;   // characters of (slim) history before compacting
const COMPACT_KEEP = 20000;   // characters of recent history kept after compacting
const SAID_LIMIT = 24000;     // characters of the user's own words carried in the memory message
// A request the model refused as too long halves all of these for the conversation (service.cjs
// shrink; task.contextFit.scale), down to this; then even fresh results are sent clipped.
const SCALE_MIN = 1 / 8;
const FRESH_LIMIT = 16000;    // characters of one fresh tool result, times the scale, once it has shrunk
const EDGE = 300;             // characters kept at each end of a slimmed text

// Marks text the kernel left out. write_file, edit_file and run refuse arguments containing it, so a model
// copying the short form from its history can never write the placeholder to a server.
const OMITTED = '［Opsyn 已省略';

const size = message => JSON.stringify(message).length;
const scaleOf = task => task.contextFit?.scale || 1;

// Messages the kernel adds with role "user" (reminders, observations, replays) start like this.
// Written out in full, in both languages: a person's own message may well start with a bracket
// ("[ERROR] …", a JSON list), and what they said must survive compacting.
const KERNEL_PREFIXES = [
  '[系统提醒，非用户消息]', '[System reminder, not from the user]',
  '[系统在继续前查看了现场，非用户消息]', '[The system checked the servers before continuing; not from the user]',
  '[Opsyn] ', '继续完成任务', '已按用户允许执行', '执行前核实现场',
];
function isUserAuthored(message) {
  return message?.role === 'user' && typeof message.content === 'string' && !KERNEL_PREFIXES.some(p => message.content.startsWith(p));
}

function clipMiddle(text, edge = EDGE) {
  if (text.length <= edge * 2 + 80) return text;
  return text.slice(0, edge) + `\n…${OMITTED} ${text.length - edge * 2} 字符，需要时重新查看］…\n` + text.slice(-edge);
}

function slimToolContent(content, edge = EDGE) {
  if (content.length <= edge * 3) return content;
  let data;
  try { data = JSON.parse(content); } catch { return clipMiddle(content, edge); }
  if (!data || typeof data !== 'object') return clipMiddle(content, edge);
  const out = {};
  for (const [key, value] of Object.entries(data)) out[key] = typeof value === 'string' ? clipMiddle(value, edge) : value;
  return JSON.stringify(out);
}

function slimCall(call) {
  let args;
  try { args = JSON.parse(call.function.arguments); } catch { return call; }
  let changed = false;
  if (typeof args.content === 'string' && args.content.length > 600) {
    args.content = `${OMITTED}写入的 ${args.content.length} 字符内容；要看文件现状用 read_file］`;
    changed = true;
  }
  if (Array.isArray(args.edits) && JSON.stringify(args.edits).length > 600) {
    const brief = s => (typeof s === 'string' && s.length > 120 ? s.slice(0, 80) + `…${OMITTED}其余 ${s.length - 80} 字符］` : s);
    args.edits = args.edits.map(e => ({ ...e, old: brief(e?.old), new: brief(e?.new) }));
    changed = true;
  }
  if (typeof args.command === 'string' && args.command.length > 900) {
    args.command = args.command.slice(0, 400) + `\n…${OMITTED}命令其余 ${args.command.length - 400} 字符］`;
    changed = true;
  }
  return changed ? { ...call, function: { ...call.function, arguments: JSON.stringify(args) } } : call;
}

function slimMessage(message, { slim, dropReasoning, scale = 1 }) {
  if (message.role === 'tool') {
    if (slim) return { ...message, content: slimToolContent(message.content) };
    return scale < 1 ? { ...message, content: slimToolContent(message.content, Math.floor(FRESH_LIMIT * scale / 3)) } : message;
  }
  if (message.role === 'assistant') {
    let out = message;
    if (message.reasoning_content && (dropReasoning || slim)) {
      out = { ...out };
      if (dropReasoning) delete out.reasoning_content;
      else out.reasoning_content = message.reasoning_content.slice(-1500);
    }
    // A provider's own reasoning record (OpenRouter reasoning_details: possibly signed or encrypted)
    // goes back whole or not at all: never clipped (P49 R10).
    if (message.reasoning_details && dropReasoning) { out = { ...out }; delete out.reasoning_details; }
    // Likewise a native protocol's thinking blocks or encrypted reasoning (native.cjs): earlier turns go
    // without them, which both protocols allow (the oldest ones left out, never one in the middle).
    if (message.native && dropReasoning) { out = { ...out }; delete out.native; }
    if (slim && message.tool_calls) out = { ...out, tool_calls: message.tool_calls.map(slimCall) };
    return out;
  }
  if (slim && message.role === 'user' && !isUserAuthored(message) && message.content.length > 1200) {
    return { ...message, content: clipMiddle(message.content, 500) };
  }
  return message;
}

function lastIndex(list, predicate) {
  for (let i = list.length - 1; i >= 0; i--) if (predicate(list[i])) return i;
  return -1;
}

// The history after the original request, as it is sent.
function history(task) {
  const start = task.contextStart || 1;
  const slimUntil = task.slimUntil || 0;
  const lastSaid = lastIndex(task.messages, isUserAuthored);
  return task.messages.slice(start).map((message, i) => slimMessage(message, {
    slim: start + i < slimUntil,
    dropReasoning: start + i < lastSaid,
    scale: scaleOf(task),
  }));
}

// The newest assistant message and the results after it have not been read by the model yet.
function unread(task) {
  return Math.max(lastIndex(task.messages, m => m.role === 'assistant'), task.contextStart || 1);
}

// Move the slim boundary when the full-form part has grown past SLIM_HIGH. Returns true if it moved.
function advanceSlim(task) {
  const from = Math.max(task.slimUntil || 0, task.contextStart || 1);
  const limit = unread(task);
  let total = 0;
  for (let i = from; i < task.messages.length; i++) total += size(task.messages[i]);
  if (total <= SLIM_HIGH * scaleOf(task)) return false;
  let cut = task.messages.length, kept = 0;
  while (cut > from && kept + size(task.messages[cut - 1]) <= SLIM_KEEP * scaleOf(task)) kept += size(task.messages[--cut]);
  cut = Math.min(cut, limit);
  if (cut <= from) return false;
  task.slimUntil = cut;
  return true;
}

// Where to compact, or 0 when the history still fits. Only what the model has already read counts:
// one large round of fresh results must be read whole and is no reason to compact. The kept part
// starts at a message that is not a tool result (a result must follow the call that asked for it).
function compactionPoint(task) {
  const start = task.contextStart || 1;
  const sent = history(task).map(size);
  if (sent.slice(0, unread(task) - start).reduce((sum, n) => sum + n, 0) <= COMPACT_HIGH * scaleOf(task)) return 0;
  let cut = task.messages.length, kept = 0;
  while (cut > start && kept + sent[cut - 1 - start] <= COMPACT_KEEP * scaleOf(task)) kept += sent[--cut - start];
  cut = Math.min(cut, unread(task));
  while (cut > start && task.messages[cut]?.role === 'tool') cut--;
  return cut > start ? cut : 0;
}

// Everything the user said before the cut, newest last. The oldest go first if it is too long.
function said(task, cut) {
  const words = task.messages.slice(1, cut).filter(isUserAuthored).map(m => m.content.length > 4000 ? clipMiddle(m.content, 1800) : m.content);
  let total = 0, from = words.length;
  while (from > 0 && total + words[from - 1].length <= SAID_LIMIT * Math.max(scaleOf(task), 0.25)) total += words[--from].length;
  return { words: words.slice(from), dropped: from };
}

function memoryMessage(task, hostName = id => id) {
  const cut = task.contextStart || 1;
  if (cut <= 1) return null;
  const parts = ['[较早的对话已整理成下面的记录，非用户新消息。最初的请求见第一条消息。]'];
  const { words, dropped } = said(task, cut);
  if (words.length) {
    parts.push('## 用户之后说过的话（原文，按时间顺序；有冲突时以后面的为准）');
    if (dropped) parts.push(`（更早的 ${dropped} 条已省略，要点在进度摘要里）`);
    words.forEach((text, i) => parts.push(`${i + 1}. ${text}`));
  }
  const plan = task.approvedPlan;
  if (plan) {
    parts.push(`## 正在执行的已确认方案：${plan.title}`);
    parts.push('步骤：\n' + plan.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'));
    parts.push('验收标准：\n' + plan.checks.map(c => `- ${c}`).join('\n'));
  }
  const files = new Map();
  for (const record of task.fileChanges || []) files.set(record.hostId + '\0' + record.path, `${hostName(record.hostId)}:${record.path}${record.state === 'restored' ? '（已撤销）' : ''}`);
  if (files.size) parts.push('## 本对话用 write_file / edit_file 改过的文件\n' + [...files.values()].map(f => '- ' + f).join('\n'));
  parts.push('## 进度摘要（你之前为自己写的）\n' + (task.memory?.summary || '（没有生成摘要。需要的事实以服务器现状为准，但不要重复已经做过的探索。）'));
  return { role: 'user', content: parts.join('\n\n') };
}

// A kernel overview of a host already looked at in this conversation goes to the model as the lines
// that changed since then. The kernel still runs the whole overview (invariant 4 is about looking,
// not about what is sent); only the repeat of an unchanged picture is left out. Returns null when a
// change summary would not be much shorter than the overview itself.
function overviewChanges(before, after) {
  if (typeof before !== 'string' || typeof after !== 'string') return null;
  const was = before.split('\n'), now = after.split('\n');
  const had = new Set(was), has = new Set(now);
  const lines = [...now.filter(line => !had.has(line)).map(line => '+ ' + line), ...was.filter(line => !has.has(line)).map(line => '- ' + line)];
  const text = lines.join('\n');
  return text.length > after.length / 2 ? null : text;
}

const SUMMARY_REQUEST =`[系统请求，非用户消息] 这段对话较早的部分即将从你的上下文中移除。现在不要调用任何工具，只为接手的自己写一份工作记录（中文 Markdown，精炼，不超过 2500 字），包括：
1. 目标与最新要求：用户改过主意的写最新的；用户明确不要的东西也写上。
2. 已确认的事实：关键路径、配置位置、版本、端口、架构结论（例如哪些目录是挂载的、哪些文件是符号链接、什么工具不可用）。
3. 已做的改动和当前状态。
4. 失败过的做法和原因：之后不要再试。
5. 当前进度：哪些步骤已完成，剩下的步骤按顺序逐条列出，接着要做的第一步写具体（哪台主机、哪个文件、改什么）。
6. 还要用到的文件：路径和关键内容所在的行或段落，便于只重读需要的部分。
只写工具结果里确认过的事，不要猜测，不要写凭据。上一份记录里仍然有效的内容要保留。`;

module.exports = {
  OMITTED, SUMMARY_REQUEST, isUserAuthored, history, advanceSlim, compactionPoint, memoryMessage, overviewChanges, scaleOf,
  limits: { SCALE_MIN, SLIM_HIGH, SLIM_KEEP, COMPACT_HIGH, COMPACT_KEEP },
};
