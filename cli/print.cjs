// `opsyn -p "问题" [--host 名称]`: one question, the answer on standard output, for scripts (as
// `claude -p`). Text piped in (`journalctl -u nginx | opsyn -p "为什么启动失败"`) goes with the
// question as what you were looking at. Progress goes to standard error when it is a terminal.
//
// The assistant works as in the shell, with every guard. What needs a person — a risky step, a
// question, a plan or the scope of a change — is not answered here: the conversation is paused, what
// it waits for is printed, and `opsyn` then #/resume continues it. Exit status: 0 answered,
// 1 failed or checks not passed, 2 usage, 3 needs you.
const { t } = require('./i18n.cjs');
const knownHosts = require('./known-hosts.cjs');
const { sshTarget } = require('./foreground.cjs');
const { visible } = require('../src/app/term-text.mjs');   // text from servers and the model never drives the terminal

const WAITING = new Set(['awaiting_approval', 'awaiting_input', 'plan_ready']);
const MAX_CONTEXT = 8000;

// argv after the program name → { question, host } or { error }.
function parseArgs(argv) {
  let question = null, host = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-p' || arg === '--print') question = argv[++i] ?? '';
    else if (arg.startsWith('--print=')) question = arg.slice(8);
    else if (arg === '--host' || arg.startsWith('--host=')) {
      host = arg === '--host' ? argv[++i] ?? '' : arg.slice(7);
      // An empty name (`--host $H` with H unset) must not quietly mean this machine.
      if (!host.trim() || host.startsWith('-')) return { error: t('--host 后面需要主机名称。') };
    }
    else return { error: t('不认识的参数：{0}', arg) };
  }
  if (!question || !question.trim()) return { error: t('用法：opsyn -p "问题" [--host 名称]') };
  return { question: question.trim(), host };
}

// Piped text, read to its end. Started by ssh, a CI job or another program, standard input is often
// open with nothing ever written to it: without a first byte in `wait` ms, go on without it.
function readStdin(stdin = process.stdin, { wait = 10000, onSilent = () => {} } = {}) {
  if (stdin.isTTY) return Promise.resolve('');
  return new Promise(resolve => {
    let text = '';
    const timer = setTimeout(() => { stdin.pause(); stdin.unref?.(); onSilent(); resolve(''); }, wait);
    stdin.setEncoding('utf8');
    stdin.on('data', chunk => { clearTimeout(timer); text = (text + chunk).slice(-MAX_CONTEXT * 2); });   // the end counts: a log's latest lines
    stdin.on('end', () => { clearTimeout(timer); resolve(text); });
    stdin.on('error', () => { clearTimeout(timer); resolve(text); });
  });
}

// What Opsyn said since the question (the answer), as delegation reads it.
function answerOf(task) {
  for (let i = task.events.length - 1; i >= 0; i--) {
    const e = task.events[i];
    if (e.type === 'user') break;
    if ((e.type === 'assistant' || e.type === 'result') && e.content && !e.superseded) return e.content;
  }
  return task.report?.headline || '';
}

// What the conversation waits for, in a line or a few.
function waitingFor(task) {
  const request = task.interaction?.status === 'pending' ? task.interaction : null;
  if (request?.kind === 'approval' && request.tool === 'scope') return t('确认改动范围：{0}', request.scope?.summary || '');
  if (request?.kind === 'approval') return t('确认一步操作（{0}）：{1}', request.reason || '', request.command || request.path || request.purpose || '');
  if (request) return t('回答问题：{0}', (request.questions || []).map(q => q.question).join(' / ') || request.concern || '');
  if (task.status === 'plan_ready' && task.proposal) return t('确认方案：{0}', task.proposal.title);
  return t('你的回复');
}

// io: { out, err, stdin, errTTY }. Resolves the exit status.
async function runOnce({ argv, agent, hosts, io = {} }) {
  const out = io.out || (text => process.stdout.write(process.stdout.isTTY ? visible(text) : text));
  const err = io.err || (text => process.stderr.write(text));
  const showProgress = io.errTTY ?? process.stderr.isTTY;
  const args = parseArgs(argv);
  if (args.error) { err(args.error + '\n'); return 2; }

  const settings = agent.state().settings;
  if (!settings.baseUrl || !settings.model || settings.keyBroken) { err(t('还没有配置模型。先运行 opsyn，在「模型」里添加。') + '\n'); return 1; }
  let host = hosts.get('localhost');
  if (args.host && !['localhost', require('node:os').hostname()].includes(args.host)) {
    host = hosts.configured().find(h => h.name.toLowerCase() === args.host.toLowerCase()) || hosts.resolve(sshTarget(['ssh', args.host]) || {});
    if (!host) { err(t('~/.ssh/config 里没有名为 {0} 的主机。', args.host) + '\n'); return 2; }
    if (!knownHosts.known(host)) { err(t('{0} 的主机密钥还没有记录。请先在命令行执行 ssh {1} 连接一次，按提示确认指纹后再试。', host.name, host.name) + '\n'); return 1; }
  }

  let context = (await readStdin(io.stdin, { wait: io.stdinWait, onSilent: () => err(t('标准输入 10 秒内没有内容，按没有附带内容继续。') + '\n') })).trim();
  if (context.length > MAX_CONTEXT) context = context.slice(-MAX_CONTEXT);
  const { id } = agent.start({ prompt: args.question, hostIds: [host.id], context, origin: 'terminal' });

  // Notices (the model service retrying, a fallback channel) always go to standard error: a script's
  // log should say why it waits. The steps only when a person is watching.
  const shown = new Map();
  const progress = task => {
    for (const e of task.events) {
      if (e.type === 'notice' && e.content && shown.get(e.id) !== e.content) { shown.set(e.id, e.content); err('! ' + visible(e.content) + '\n'); continue; }
      if (!showProgress || shown.has(e.id) || e.type !== 'tool' || e.status === 'running') continue;
      shown.set(e.id, true);
      err(`\x1b[2m  ⎿ ${visible(e.args?.purpose || e.name)}\x1b[0m\n`);
    }
  };
  for (;;) {
    await new Promise(resolve => setTimeout(resolve, 300));
    const task = agent.task(id);
    progress(task);
    if (WAITING.has(task.status) || task.interaction?.status === 'pending') {
      await agent.pause(id).catch(() => {});
      const said = answerOf(task);
      if (said) out(said.trim() + '\n');
      err(t('需要你决定：{0}', visible(waitingFor(task))) + '\n' + t('运行 opsyn，在「助手」（#/resume）里接着这个对话。') + '\n');
      return 3;
    }
    if (agent.runs.has(id) || task.status === 'running') continue;
    const answer = answerOf(task);
    if (answer) out(answer.trim() + '\n');
    if (task.status === 'failed') { err(t('失败：{0}', visible(task.notice || '')) + '\n'); return 1; }
    if (task.status === 'needs_input') { err(t('有验收项没有通过。运行 opsyn，在「助手」（#/resume）里查看并接着处理。') + '\n'); return 1; }
    if (task.status === 'paused') { err(t('已暂停：{0}', visible(task.notice || '')) + '\n'); return 1; }
    return 0;
  }
}

module.exports = { runOnce, parseArgs, answerOf };
