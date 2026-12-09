// 历史对话 (#/conversations, #/resume): the conversations kept in opsyn's data folder, newest first.
// ↵ on one: the next "#" question continues it. It belongs to a host; if that is another server,
// 开始 on the home page turns into "连接 web1" (as on 主机), and once there "#" continues it.
// → on one: continue, clean up what it left on the servers, or delete its record.
const { t } = require('../i18n.cjs');
const { codes } = require('../style.cjs');
const prompt = require('../prompt.cjs');
const clean = require('./clean.cjs');

const STATUS = () => ({
  running: [t('执行中'), codes.accent], awaiting_input: [t('等你回答'), codes.warning], awaiting_approval: [t('等你确认'), codes.warning],
  plan_ready: [t('方案待确认'), codes.accent], awaiting_reply: [t('等你回复'), codes.accent], needs_input: [t('需要补充'), codes.warning],
  completed: [t('已完成'), codes.success], failed: [t('失败'), codes.danger], paused: [t('已暂停'), codes.muted], idle: [t('未开始'), codes.muted],
});

// "21:30" today, "12-08 21:30" this year, else "2025-12-08".
function when(iso, today = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const two = n => String(n).padStart(2, '0');
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (d.toDateString() === today.toDateString()) return time;
  if (d.getFullYear() === today.getFullYear()) return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}`;
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

const hostOf = (ctx, task) => {
  const id = task.hostIds?.[0] || 'localhost';
  try { return ctx.hosts.get(id); } catch { return { id, name: id, missing: true }; }
};
const home = (ctx, panel) => require('./index.cjs').home(ctx, panel, { launch: true, intro: null });

// Continue task: at once if "#" is already about its host; else via 连接 (a host opsyn knows) or
// by saying where to go. Inside ssh on another server, coming back first is the only way.
function resume(ctx, panel, task) {
  const host = hostOf(ctx, task);
  const ssh = ctx.target.inSsh();
  const here = ssh ? ssh.host?.id : 'localhost';
  const title = task.title || t('未命名对话');
  if (here !== host.id && ssh) {
    panel.view.message = { code: codes.warning, text: t('这个对话在 {0} 上，当前在 {1} 上。先在命令行输入 exit 回到本机，再继续它。', host.name, ssh.target.host) };
    return;
  }
  ctx.assistant.continue(task.id, host.id);
  const page = home(ctx, panel);
  if (here === host.id) page.message = { code: codes.success, text: t('✔ 下一个 # 问题接着「{0}」', title) };
  else if (host.missing) page.message = { code: codes.warning, text: t('「{0}」在 {1} 上。先 ssh 登上它，再用 # 提问即可接着对话。', title, host.name) };
  else {
    ctx.connect = { name: host.name, command: `ssh ${host.name}` };
    page.message = { code: codes.success, text: t('✔ 连接 {0} 后，下一个 # 问题接着「{1}」', host.name, title) };
  }
  panel.replace(page);
}

async function remove(ctx, panel, task) {
  const left = task.recoverable || task.traces;
  const options = left
    ? [{ label: t('删除并清理'), hint: t('同时删掉 opsyn 在服务器上的撤销备份和工作目录；任务做过的改动保留') }, { label: t('只删除记录'), hint: t('服务器上原样保留') }, { label: t('取消') }]
    : [{ label: t('删除记录') }, { label: t('取消') }];
  const choice = await panel.ask(() => prompt.choose(ctx.keys, { title: t('删除「{0}」？', task.title || t('未命名对话')), options, index: options.length - 1 }));
  if (choice === null || choice === options.length - 1) return;
  const result = await ctx.agent.remove(task.id, { clean: !!left && choice === 0 });
  if (ctx.assistant.conversation === task.id) ctx.assistant.reset();
  panel.note(result?.cleaned ? t('已删除「{0}」，清理了服务器上 {1} 项 opsyn 的文件', task.title, result.cleaned) : t('已删除「{0}」', task.title));
  panel.back();
}

function manage(ctx, panel, task) {
  return {
    title: task.title || t('未命名对话'),
    items: () => [
      { label: t('接着这个对话'), hint: t('下一个 # 问题接着它'), run: () => resume(ctx, panel, ctx.agent.task(task.id)) },
      { label: t('清理'), hint: t('让助手清理这个对话在服务器上留下的临时东西'), view: () => clean.view(ctx, panel, task.id) },
      { label: t('删除记录'), hint: t('从 opsyn 的对话记录里删除'), run: () => remove(ctx, panel, ctx.agent.state().tasks.find(s => s.id === task.id) || task) },
    ],
  };
}

function view(ctx, panel) {
  const page = {
    title: t('历史对话'),
    keys: t('↑↓ 选择 · ↵ 接着对话 · → 清理或删除 · Esc 返回'),
    items: () => {
      const status = STATUS();
      return ctx.agent.state().tasks.map(task => {
        const [word, code] = status[task.status] || [task.status, codes.muted];
        const current = ctx.assistant.conversation === task.id;
        return {
          label: (task.title || t('未命名对话')).slice(0, 40),
          value: `${current ? t('当前 · ') : ''}${word} · ${hostOf(ctx, task).name} · ${when(task.updatedAt)}`,
          valueCode: current ? codes.accent : code,
          hint: t('↵ 接着这个对话 · → 清理或删除'),
          run: () => resume(ctx, panel, ctx.agent.task(task.id)),
          more: () => manage(ctx, panel, task),
        };
      });
    },
  };
  if (!ctx.agent.state().tasks.length) page.message = { code: codes.hint, text: t('还没有对话。在命令行用 # 提问就会开始一个。') };
  return page;
}

module.exports = {
  name: 'conversations',
  group: () => t('对话'),
  aliases: ['resume', 'history'],
  title: () => t('历史对话'),
  hint: () => t('接着以前的对话，清理或删除'),
  view,
  when,
};
