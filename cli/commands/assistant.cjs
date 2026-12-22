// 助手 (#/assistant, #/resume): everything about conversations in one place, as on the desktop's
// assistant page. 新对话 picks the hosts and opens a conversation of its own (no shell involved);
// below it the conversations, grouped by host, ↵ opens one again. → manages one: add hosts (never
// remove: what was done on a host stays part of it), undo, clean up, archive, delete.
const { t } = require('../i18n.cjs');
const { codes, sheenPaint, cells } = require('../style.cjs');
const prompt = require('../prompt.cjs');
const { waitLabel } = require('../../src/app/term-text.mjs');
const clean = require('./clean.cjs');
const undo = require('./undo.cjs');
const model = require('./model.cjs');

const MAX_HOSTS = 20;   // the kernel's limit for one conversation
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

// The hosts of a conversation, with those joining at its next run.
const hostsOf = task => [...task.hostIds, ...(task.pendingHostIds || [])];
const SPIN = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'];   // as in the conversation itself
const isLive = ctx => ctx.agent.state().tasks.some(task => task.status === 'running');

const titleOf = task => task.title || t('未命名对话');
// A host by id; one you went to by address (not in ~/.ssh/config) is looked up again. null: gone.
function hostOf(ctx, id) {
  try { return ctx.hosts.get(id); } catch {}
  const m = /^(?:([^@]+)@)?(.+?)(?::(\d+))?$/.exec(id.replace(/^ssh:/, ''));
  const host = m && ctx.hosts.resolve?.({ host: m[2], user: m[1] || '', port: Number(m[3]) || 0 });
  return host?.id === id ? host : null;
}
const nameOf = (ctx, id) => { const host = hostOf(ctx, id); return host?.local ? ctx.info().machine || host.name : host?.name || id; };

// Without a model there is nobody to talk to: the page that sets one up first (as on the desktop),
// then next().
const hasModel = ctx => { const s = ctx.agent.state().settings; return !!(s.baseUrl && s.model && !s.keyBroken); };
function modelFirst(ctx, panel, next) {
  const go = () => { panel.back(); return next(); };
  const page = {
    title: t('先连接一个模型'),
    message: { code: codes.hint, text: ctx.agent.state().settings.keyBroken ? t('保存的模型密钥无法读取，请重新添加。') : t('对话由模型完成。任何支持工具调用的 OpenAI 兼容接口都可以。') },
    items: () => [
      ...(hasModel(ctx) ? [{ label: t('继续'), hint: t('使用当前的模型，选择主机并开始'), run: go }] : []),
      {
        label: t('添加模型…'), hint: t('填写 API 地址、模型名称和密钥，保存后测试连接'),
        run: async () => {
          const channel = await panel.ask(() => model.add(ctx));
          if (!channel) return;
          panel.note(t('已添加模型通道 {0}', channel.name));
          page.index = 0;
          page.message = { code: codes.hint, text: t('正在测试 {0}…', channel.name) };
          panel.draw();
          page.message = await model.check(ctx, channel);
          if (page.message.code === codes.success) await go();
        },
      },
      { label: t('模型设置'), hint: t('切换、测试或删除已有的模型通道'), view: () => model.view(ctx, panel) },
    ],
  };
  return page;
}

// Signs in where needed, then closes the panel and opens the conversation (id: an existing one).
async function open(ctx, panel, { hostIds, id = null }) {
  if (!hasModel(ctx)) { panel.push(modelFirst(ctx, panel, () => open(ctx, panel, { hostIds, id }))); return; }
  const hosts = hostIds.map(hostId => hostOf(ctx, hostId));
  const gone = hostIds.filter((_, i) => !hosts[i]);
  if (gone.length) { panel.view.message = { code: codes.warning, text: t('{0} 已不在 ~/.ssh/config 中，无法继续这个对话。', gone.join(t('、'))) }; return; }
  if (id && ctx.agent.elsewhere?.(id)) { panel.view.message = { code: codes.warning, text: t('这个对话正在另一个 opsyn 中执行，请在那里查看，或等它结束。') }; return; }
  if (!await ctx.signin.prepare(ctx, panel, hosts, { lenient: !!id })) return;   // an old one can be read while a server is down
  panel.result.chat = { hostIds, id };
  panel.close();
}

// ---- 选择主机 ----
// Space or ↵ ticks and unticks a host; the last row starts (Tab goes to it and back).
// onDone(hostIds): the newly chosen ones. locked: already in the conversation, shown and kept.
function picker(ctx, panel, { title, chosen = [], locked = [], action, onDone }) {
  ctx.hosts.reload();
  const picked = new Set(chosen);
  const list = () => [ctx.hosts.get('localhost'), ...ctx.hosts.configured()];
  const STATE = {
    checking: [t('检查登录…'), codes.hint], ready: [t('准备就绪'), codes.success], password: [t('需要密码'), codes.warning],
    unknown: [t('首次连接'), codes.warning],
  };
  const redraw = () => { if (!panel.closed && !panel.busy && panel.view === page) panel.draw(); };
  const look = host => { ctx.signin.check(host).then(redraw, () => {}); };
  function toggle(host, on = !picked.has(host.id)) {
    if (locked.includes(host.id) || on === picked.has(host.id)) return;
    page.message = null;
    if (!on) { picked.delete(host.id); return; }
    if (picked.size + locked.length >= MAX_HOSTS) { page.message = { code: codes.warning, text: t('一个对话最多 {0} 台主机。', MAX_HOSTS) }; return; }
    picked.add(host.id);
    if (ctx.signin.state(host.id)?.state !== 'ready') look(host);
  }
  const page = {
    title,
    keys: t('↑↓ 移动 · 空格或 ↵ 勾选 / 取消 · a 全选 · Tab 到「{0}」 · Esc 返回', action),
    onKey(key, row) {
      if (key === ' ') { if (row?.host) { toggle(row.host); panel.draw(); } return true; }
      if (key === 'a') { const all = list().filter(h => !locked.includes(h.id)), on = all.some(h => !picked.has(h.id)); for (const host of all) toggle(host, on); panel.draw(); return true; }
      if (key === '\t') { const end = page.items().length - 1; panel.choose(page.index === end ? 0 : end); return true; }
      return key === 'l' || key === '\x1b[C' || key === '\x1bOC';   // → has nothing to open here
    },
    items: () => [
      ...list().map(host => {
        const fixed = locked.includes(host.id);
        const on = fixed || picked.has(host.id);
        const state = on && !fixed ? ctx.signin.state(host.id) : null;
        const [word, code] = fixed ? [t('已在对话中'), codes.hint] : state?.state === 'blocked' ? [state.text, codes.danger] : STATE[state?.state] || ['', ''];
        const address = host.local ? t('运行 opsyn 的这台机器') : `${host.username ? host.username + '@' : ''}${host.address}${Number(host.port) && Number(host.port) !== 22 ? ':' + host.port : ''}`;
        return { host, label: `[${on ? 'x' : ' '}] ${host.local ? nameOf(ctx, host.id) : host.name}`, value: word ? `${address} · ${word}` : address, valueCode: code || codes.muted, run: () => toggle(host) };
      }),
      {
        label: t('添加主机…'), gap: true, hint: t('写进 ~/.ssh/config'),
        run: async () => {
          const name = await require('./host.cjs').add(ctx, panel, { stay: true });
          if (name) toggle(ctx.hosts.get(name), true);
        },
      },
      {
        label: action, gap: true, value: picked.size ? t('已选 {0} 台', picked.size) : t('还没有勾选主机'), valueCode: picked.size ? codes.accent : codes.hint,
        run: async () => {
          if (!picked.size) { page.message = { code: codes.warning, text: t('请先勾选主机（空格或 ↵）。') }; return; }
          await onDone(list().map(h => h.id).filter(id => picked.has(id)));
        },
      },
    ],
  };
  for (const host of list()) if (picked.has(host.id) && ctx.signin.state(host.id)?.state !== 'ready') look(host);
  return page;
}

const fresh = (ctx, panel, chosen = []) => picker(ctx, panel, { title: t('新对话'), chosen, action: t('开始对话'), onDone: hostIds => open(ctx, panel, { hostIds }) });

// 加主机: to a conversation in the record (id), or to the one just being started (id null).
function addHosts(ctx, panel, { id, hostIds }) {
  return picker(ctx, panel, {
    title: t('加主机'), locked: hostIds, action: t('加入对话'),
    onDone: async added => {
      const hosts = added.map(hostId => ctx.hosts.get(hostId));
      if (!await ctx.signin.prepare(ctx, panel, hosts)) return;
      const all = [...new Set([...hostIds, ...added])];
      if (id) ctx.agent.addHosts({ id, hostIds: added });
      await open(ctx, panel, { hostIds: all, id });
    },
  });
}

// ---- 会话管理 ----
// Continue with "#" in the shell instead: at once if the shell is on its host, else via 连接.
function inShell(ctx, panel, task) {
  const id = task.hostIds[0] || 'localhost', host = hostOf(ctx, id);
  const ssh = ctx.target.inSsh();
  const here = ssh ? ssh.host?.id : 'localhost';
  if (here !== id && ssh) {
    panel.view.message = { code: codes.warning, text: t('这个对话在 {0} 上，当前在 {1} 上。先在命令行输入 exit 回到本机，再继续它。', nameOf(ctx, id), ssh.target.host) };
    return;
  }
  ctx.assistant.continue(task.id, id);
  const page = require('./index.cjs').home(ctx, panel, { launch: true, intro: null });
  if (here === id) page.message = { code: codes.success, text: t('✔ 下一个 # 问题接着「{0}」', titleOf(task)) };
  else if (!host) page.message = { code: codes.warning, text: t('「{0}」在 {1} 上。先 ssh 登上它，再用 # 提问即可接着对话。', titleOf(task), id) };
  else {
    ctx.connect = { name: host.name, command: `ssh ${host.name}` };
    page.message = { code: codes.success, text: t('✔ 连接 {0} 后，下一个 # 问题接着「{1}」', host.name, titleOf(task)) };
  }
  panel.replace(page);
}

async function remove(ctx, panel, task) {
  const left = task.recoverable || task.traces;
  const options = left
    ? [{ label: t('删除并清理'), hint: t('同时删掉 opsyn 在服务器上的撤销备份和工作目录；任务做过的改动保留') }, { label: t('只删除记录'), hint: t('服务器上原样保留') }, { label: t('取消') }]
    : [{ label: t('删除对话') }, { label: t('取消') }];
  const choice = await panel.ask(() => prompt.choose(ctx.keys, { title: t('删除「{0}」？', titleOf(task)), options, index: options.length - 1 }));
  if (choice === null || choice === options.length - 1) return;
  if (left && choice === 0 && !await ctx.signin.prepare(ctx, panel, task.hostIds.map(id => hostOf(ctx, id)).filter(Boolean))) return;
  const result = await ctx.agent.remove(task.id, { clean: !!left && choice === 0, credentials: ctx.signin.credentials() });
  ctx.assistant.forget(task.id);
  panel.note(result?.cleaned ? t('已删除「{0}」，清理了服务器上 {1} 项 opsyn 的文件', titleOf(task), result.cleaned) : t('已删除「{0}」', titleOf(task)));
  panel.back();
}

function manage(ctx, panel, task) {
  const now = () => ctx.agent.state().tasks.find(s => s.id === task.id) || task;
  const hostNames = task.hostIds.map(id => nameOf(ctx, id)).join(t('、'));
  return {
    title: titleOf(task),
    items: () => [
      { label: t('打开'), hint: t('接着这个对话'), run: () => open(ctx, panel, { hostIds: hostsOf(now()), id: task.id }) },
      { label: t('加主机…'), hint: t('目前：{0}。只能增加，不能移除', hostNames), view: () => addHosts(ctx, panel, { id: task.id, hostIds: hostsOf(now()) }) },
      { label: t('用这些主机开始新对话'), hint: hostNames, run: () => open(ctx, panel, { hostIds: hostsOf(now()) }) },
      ...(task.hostIds.length === 1 ? [{ label: t('在命令行里接着'), hint: t('下一个 # 问题接着它'), run: () => inShell(ctx, panel, task) }] : []),
      ...(now().recoverable && ctx.agent.task(task.id).recovery ? [{ label: t('撤销改动'), hint: t('把改过的文件恢复原样'), view: () => undo.view(ctx, panel, task.id) }] : []),
      { label: t('清理'), hint: t('让助手清理这个对话在服务器上留下的临时东西'), view: () => clean.view(ctx, panel, task.id) },
      {
        label: now().archived ? t('移回对话列表') : t('归档'), hint: now().archived ? t('重新显示在助手的列表里') : t('从列表收起，记录保留'),
        run: () => { const archived = !now().archived; ctx.agent.archive({ id: task.id, archived }); panel.note(archived ? t('已归档「{0}」', titleOf(task)) : t('已移回「{0}」', titleOf(task))); panel.back(); },
      },
      { label: t('删除对话…'), hint: t('从 opsyn 的对话记录里删除'), run: () => remove(ctx, panel, now()) },
    ],
  };
}

const WAITING = new Set(['awaiting_input', 'awaiting_approval', 'plan_ready', 'awaiting_reply', 'needs_input']);
const count = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));
// text cut to so many terminal cells, … at the end.
function fit(text, room) {
  if (cells(text) <= room) return text;
  let out = '', used = 1;
  for (const ch of text) { used += cells(ch); if (used > room) break; out += ch; }
  return out + '…';
}

// The conversations as items, grouped by the host they work on, the most recent group first. Each says
// how it stands, who gave the work, what it has used and when; where the window is narrow the time
// goes first, then the title gets shorter (whole in the line below the list).
function sessions(ctx, panel, archived) {
  const status = STATUS();
  const groups = new Map();
  for (const task of ctx.agent.state().tasks) {
    if (!!task.archived !== archived) continue;
    const key = task.hostIds.length === 1 ? nameOf(ctx, task.hostIds[0]) : task.hostIds.length ? t('多台主机') : t('未选主机');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(task);
  }
  const short = key => (key.length > 16 ? key.slice(0, 15) + '…' : key);
  const about = task => {
    const agent = task.origin?.kind === 'agent';
    const [word, code] = agent && WAITING.has(task.status) ? [t('等它回应'), codes.muted] : status[task.status] || [task.status, codes.muted];
    const calls = task.usage?.calls ?? task.rounds ?? 0, used = task.usage?.tokens || task.tokens || 0;
    const by = agent ? task.origin.name : t('你');
    return {
      code, state: [ctx.assistant.conversation === task.id ? t('当前') : '', word, task.hostIds.length > 1 ? t('{0} 台', task.hostIds.length) : ''].filter(Boolean).join(' · '),
      use: [by, calls ? t('{0} 轮', calls) : '', used ? count(used) : ''].filter(Boolean).join(' · '),
    };
  };
  const all = [...groups.values()].flat().map(about);
  const room = (panel.width?.() || 80) - 11 - Math.max(0, ...[...groups.keys()].map(key => cells(short(key))));   // the panel's margins
  const widest = Math.max(0, ...all.map(a => cells(a.state + a.use) + 3));
  const timed = room - widest - 14 >= 24;
  const titleRoom = Math.max(16, room - widest - (timed ? 14 : 0));
  return [...groups].flatMap(([key, tasks]) => tasks.map((task, i) => {
    const { code, state, use } = about(task);
    const several = task.hostIds.length > 1, title = titleOf(task), label = fit(title, titleRoom);
    // Under way: what it is doing now, moving while it does (the page is live).
    const step = task.status === 'running' && ctx.assistant.step?.(task.id);
    const frame = panel.motion ? Math.floor(Date.now() / 110) : 0;
    return {
      ...(step ? { parts: [[codes.accent, SPIN[frame % SPIN.length] + ' '], [codes.hint, `${step.seconds}s · ` + (several ? t('{0} 台', task.hostIds.length) + ' · ' : '')], ...waitLabel(step.text.slice(0, 40), step.waited, sheenPaint, panel.motion)] } : {}),
      group: short(key), gap: i === 0,
      label,
      ...(step ? {} : { parts: [[code, state], [codes.muted, ' · ' + use + (timed ? ' · ' + when(task.updatedAt) : '')]] }),
      hint: [label !== title ? title : '', several ? task.hostIds.map(id => nameOf(ctx, id)).join(t('、')) : '', step ? use : '', timed && !step ? '' : when(task.updatedAt)].filter(Boolean).join(' · ') || t('↵ 打开 · → 加主机、撤销、清理、归档或删除'),
      run: () => open(ctx, panel, { hostIds: hostsOf(task), id: task.id }),
      more: () => manage(ctx, panel, task),
    };
  }));
}

function view(ctx, panel) {
  return {
    title: t('助手'),
    live: () => isLive(ctx),
    keys: t('↑↓ 选择 · ↵ 打开 · → 管理对话 · Esc 返回'),
    items: () => {
      const archived = ctx.agent.state().tasks.filter(task => task.archived).length;
      return [
        { label: t('新对话…'), hint: t('选择一台或多台主机，直接开始对话'), view: () => (hasModel(ctx) ? fresh(ctx, panel) : modelFirst(ctx, panel, () => panel.push(fresh(ctx, panel)))) },
        ...sessions(ctx, panel, false),
        ...(archived ? [{ label: t('已归档'), value: String(archived), gap: true, hint: t('查看收起的对话'), view: () => ({ title: t('已归档'), keys: t('↑↓ 选择 · ↵ 打开 · → 管理对话 · Esc 返回'), items: () => sessions(ctx, panel, true) }) }] : []),
      ];
    },
  };
}

module.exports = {
  name: 'assistant',
  group: () => t('对话'),
  aliases: ['resume', 'conversations', 'history'],
  title: () => t('助手'),
  // ctx: on the home page, what goes on in the background comes first.
  hint: ctx => {
    const tasks = ctx?.agent.state().tasks?.filter(task => !task.archived) || [];
    const running = tasks.filter(task => task.status === 'running').length, waiting = tasks.filter(task => ['awaiting_approval', 'awaiting_input', 'plan_ready'].includes(task.status)).length;
    return [running ? t('{0} 个执行中', running) : '', waiting ? t('{0} 个等你处理', waiting) : ''].filter(Boolean).join(' · ') || t('选择主机开始对话，查看和管理以前的对话');
  },
  view, when, picker, addHosts,
};
