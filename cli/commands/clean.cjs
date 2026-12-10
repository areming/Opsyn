// 清理 (#/clean): what a conversation left on its servers — counted by opsyn before and after the
// changes (src/agent/footprint.cjs), not reported by the model — and the assistant cleaning up the
// temporary part of it, keeping the results you wanted. The clean-up is an ordinary assistant run in
// the shell: its commands pass the guard and the risk checks like any other. Without an id it is
// the current conversation; 助手 opens it for any. A conversation with several hosts, or one open in
// 助手, is cleaned there instead of in the shell.
const { t } = require('../i18n.cjs');
const { codes } = require('../style.cjs');

// "2 个软件包 · 1 个服务 · 工作目录 12 KB" for each host of task that has been counted.
function footprint(task) {
  const out = [];
  for (const [hostId, record] of Object.entries(task.footprint || {})) {
    const r = record.result;
    if (!task.hostIds.includes(hostId) || !r) continue;
    const n = list => list?.added?.length || 0;
    const total = {
      packages: n(r.packages) + n(r.pip) + n(r.npm), services: n(r.units) + n(r.enabled) + n(r.running),
      cron: n(r.cron), ports: n(r.ports), docker: n(r.containers) + n(r.images) + n(r.volumes), users: n(r.users),
      files: (r.files?.length || 0) + (r.dirs?.length || 0), processes: r.processes?.length || 0,
    };
    const names = { packages: t('软件包'), services: t('服务'), cron: t('定时任务'), ports: t('端口'), docker: 'Docker', users: t('账户'), files: t('文件'), processes: t('后台进程') };
    const parts = Object.entries(total).filter(([, v]) => v).map(([k, v]) => t('{0} 个{1}', v, names[k]));
    const kib = r.workdir?.kib || 0;
    if (kib) parts.push(t('工作目录 {0}', kib >= 1024 ? `${(kib / 1024).toFixed(1)} MB` : `${kib} KB`));
    if (parts.length) out.push({ hostId, text: parts.join(' · ') });
  }
  return out;
}

const QUESTION = () => t('清理这个对话在服务器上留下的临时东西，保留我要的结果。');

function view(ctx, panel, id = ctx.assistant.conversation) {
  const page = { title: t('清理'), items: () => [] };
  if (!id) { page.message = { code: codes.hint, text: t('还没有对话。助手做完事后，可以在这里清理它留在服务器上的临时东西。') }; return page; }
  const task = ctx.agent.task(id);
  const hostName = hostId => { try { return ctx.hosts.get(hostId).name; } catch { return hostId; } };
  const left = footprint(task);
  const offer = task.cleanupOffer?.status === 'pending' ? task.cleanupOffer : null;
  const settings = ctx.agent.state().settings;
  if (ctx.agent.state().runningIds.includes(id)) page.message = { code: codes.warning, text: t('这个对话还在执行，等它结束再清理。') };
  else if (!left.length && !offer) page.message = { code: codes.hint, text: t('没有发现这个对话留在服务器上的改动。') };
  else if (!settings.baseUrl || !settings.model) page.message = { code: codes.warning, text: t('清理由助手完成，请先在「模型」里添加模型。') };
  else {
    page.items = () => [
      {
        label: t('让助手清理'), hint: t('助手按记录删掉临时的东西，保留你要的结果；危险操作仍会先问你'),
        run: async () => {
          if (!await ctx.signin.prepare(ctx, panel, task.hostIds.map(hostId => ctx.hosts.get(hostId)))) return;
          if (ctx.assistant.chatting || task.hostIds.length > 1) panel.result.chat = { hostIds: task.hostIds, id, clean: QUESTION() };
          else panel.result.after = () => ctx.assistant.clean(id, task.hostIds[0] || 'localhost', QUESTION(), ctx.context());
          panel.close();
        },
      },
      ...(offer ? [{
        label: t('保留，不清理'), hint: t('留在服务器上的东西原样保留'),
        run: () => { ctx.agent.declineCleanup({ id, requestId: offer.id }); page.message = { code: codes.success, text: t('✔ 已保留，没有清理') }; page.items = () => []; },
      }] : []),
      ...left.map((item, i) => ({ label: hostName(item.hostId), value: item.text, gap: i === 0, hint: t('opsyn 对比第一次改动前后得出，不是模型报告的') })),
    ];
    page.message = { code: codes.hint, text: t('「{0}」留在服务器上的改动如下。', task.title || t('未命名对话')) };
  }
  return page;
}

module.exports = {
  name: 'clean',
  hidden: true,
  group: () => t('对话'),
  title: () => t('清理'),
  hint: () => t('让助手清理当前对话留在服务器上的临时东西'),
  view,   // (ctx, panel, id): 助手 passes the conversation; #/clean is the current one
  footprint,
  QUESTION,
};
