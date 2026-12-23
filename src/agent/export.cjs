// A conversation as one Markdown file, to keep or to show to someone: what was asked, what was done
// on which server, what a person allowed, what changed and how it ended. Pure: the caller hides
// secrets in the result (main.cjs) and asks the person to look it over before passing it on.
const { tr } = require('../i18n.cjs');
const { brief } = require('./footprint.cjs');

const MAX_OUTPUT = 4000;   // characters of one step's output: its end says how it went
const line = text => String(text ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();
// A fence longer than any run of backticks inside, so that nothing in the text can close it.
function fenced(text, language = '') {
  const body = String(text ?? '').replace(/\s+$/, ''), longest = Math.max(2, ...[...body.matchAll(/`+/g)].map(m => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${body}\n${fence}`;
}
const quoted = text => String(text ?? '').trim().split(/\r?\n/).map(l => ('> ' + l).trimEnd()).join('\n');
const when = value => { const d = new Date(value); return Number.isNaN(+d) ? '' : `${d.getFullYear()}-${[d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')} ${[d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, '0')).join(':')}`; };
const edits = list => (list || []).flatMap(e => [['-', e.old], ['+', e.new]].flatMap(([mark, text]) => (text ? String(text).replace(/\r?\n$/, '').split(/\r?\n/).map(l => mark + l) : []))).join('\n');
const CHECKED = { passed: 'x', failed: ' ', unknown: ' ' };

// names(ids) → the hosts' names; output: with what the commands printed.
function conversationMarkdown(task, { names, output = false }) {
  const several = (task.hostIds || []).length > 1, on = id => (several && id ? tr('（{0}）', names([id])[0] || id) : '');
  const out = [`# ${line(task.title) || tr('对话')}`, ''];
  const usage = task.usage?.calls ? tr('{0} 轮，{1} tokens', task.usage.calls, task.usage.tokens || 0) : '';
  for (const [label, value] of [
    [tr('服务器'), names(task.hostIds || []).join(tr('、'))], [tr('开始时间'), when(task.createdAt || task.events?.[0]?.at)],
    [tr('发起方'), task.origin?.kind === 'agent' ? task.origin.name : tr('用户')], [tr('模型'), task.model], [tr('用量'), usage],
  ]) if (value) out.push(`- ${label}${tr('：')}${line(value)}`);
  out.push('');

  const waiting = new Map();   // approvals by request, told with the step they are about
  for (const e of task.events || []) if (e.requestId && (e.type === 'approval' || e.type === 'notice')) waiting.set(e.requestId, e);
  const told = new Set();
  for (const event of task.events || []) {
    if (event.type === 'user') out.push(`## ${event.by || (task.origin?.kind === 'agent' ? task.origin.name : tr('用户'))} · ${when(event.at)}`, '', quoted(event.content), ...(event.attachments || []).map(a => `\n${tr('附件：{0}', line(a.name))}`), '');
    else if (event.type === 'assistant') { if (!event.superseded && event.content) out.push(String(event.content).trim(), ''); }
    else if (event.type === 'question') out.push(...(event.request.concern ? [`**${tr('不同意见')}**${tr('：')}${line(event.request.concern.about)}`, '', quoted(`${event.request.concern.evidence || ''}\n${event.request.concern.suggestion || ''}`), ''] : []), ...(event.request.questions || []).map(q => `**${tr('提问')}**${tr('：')}${line(q.question)}`), '');
    else if (event.type === 'answer') out.push(`**${tr('回答')}**${tr('：')}`, '', quoted(event.content), '');
    else if (event.type === 'proposal') {
      const p = event.proposal;
      out.push(`### ${tr('方案 v{0}：{1}', p.revision, line(p.title))}`, '', String(p.summary || '').trim(), '', ...(p.steps || []).map((s, i) => `${i + 1}. ${line(typeof s === 'string' ? s : s.title || s.step || s.description)}`), '');
    } else if (event.type === 'approval-request') {
      const r = event.request, answer = waiting.get(r.id);
      if (answer) told.add(answer.id);
      out.push(`- **${tr('需要确认')}**${on(r.hostId)}${tr('：')}${line(r.reason)}${r.purpose ? tr('（{0}）', line(r.purpose)) : ''} → ${answer ? line(answer.content) + (answer.by ? ` · ${line(answer.by)}` : '') + ` · ${when(answer.at)}` : tr('没有确认')}`, '');
    } else if (event.type === 'approval' || event.type === 'notice') { if (!told.has(event.id) && event.content) out.push(`- ${line(event.content)}`, ''); }
    else if (event.type === 'verify') { if (event.status !== 'running') out.push(`- ${tr('独立核验')}${tr('：')}${{ passed: tr('通过'), failed: tr('没有通过') }[event.status] || tr('无法判断')}`, ...(event.findings || []).map(f => `  - ${line(f)}`), ''); }
    else if (event.type === 'tool') out.push(...step(event));
    else if (event.type === 'result') out.push(...result(event.report));
  }

  function step(event) {
    const a = event.args || {}, r = event.result || {};
    const label = { run: a.purpose || tr('运行命令'), inspect: tr('只读检查 {0}', [a.topic, a.target].filter(Boolean).join(' ')), read_file: tr('读取 {0}', a.path), write_file: tr('写入 {0}', a.path), edit_file: tr('修改 {0}', a.path), upload: tr('上传附件到 {0}', r.path || a.directory || ''), web: a.query ? tr('搜索 {0}', a.query) : tr('读取网页 {0}', a.url || ''), cancel: tr('停止后台命令 {0}', a.id || '') }[event.name];
    if (!label) return [];
    const how = event.status === 'completed' ? (r.exitCode ? tr('退出码 {0}', r.exitCode) : '') : { failed: tr('失败'), timeout: tr('超时'), interrupted: tr('中断'), running: tr('进行中'), awaiting_approval: tr('等待确认') }[event.status] || tr('未执行');
    const lines = [`- ${line(label)}${on(a.hostId)}${how ? ` — ${how}` : ''}`, ''];
    if (event.name === 'run' && a.command) lines.push(fenced(a.command, 'sh'), '');
    if (event.name === 'edit_file' && event.status === 'completed' && a.edits?.length) lines.push(fenced(edits(a.edits), 'diff'), '');
    if (r.error) lines.push(quoted(r.error), '');
    else if (output && r.output) { const text = String(r.output); lines.push(fenced(text.length > MAX_OUTPUT ? tr('（前面省略 {0} 个字符）', text.length - MAX_OUTPUT) + '\n' + text.slice(-MAX_OUTPUT) : text), ''); }
    return lines;
  }
  function result(report) {
    if (!report) return [];
    return [`### ${tr('结果')}${tr('：')}${line(report.headline)}`, '', String(report.summary || '').trim(), '',
      ...(report.checks || []).map(c => `- [${CHECKED[c.status] || ' '}] ${line(c.label)}${c.status === 'failed' ? tr('（未通过）') : c.status === 'unknown' ? tr('（未验证）') : ''}${c.evidence ? `${tr('：')}${line(c.evidence)}` : ''}`), '',
      ...(report.artifacts?.length ? [...report.artifacts.map(a => `- ${line(a.label)}${tr('：')}${line(a.value)}`), ''] : [])];
  }

  const changes = (task.fileChanges || []).filter(c => ['applied', 'cleaned'].includes(c.state));
  if (changes.length) out.push(`## ${tr('改动过的文件')}`, '', ...[...new Set(changes.map(c => `- \`${line(c.path)}\`${on(c.hostId)}`))], '');
  const left = Object.entries(task.footprint || {}).map(([id, record]) => [id, record?.result ? String(brief(record.result) || '').trim() : '']).filter(([, text]) => text);
  if (left.length) out.push(`## ${tr('留在服务器上的改动')}`, '', ...left.flatMap(([id, text]) => [...(several ? [`${names([id])[0]}${tr('：')}`, ''] : []), fenced(text), '']));
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
module.exports = { conversationMarkdown };
