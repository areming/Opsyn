// 撤销改动: put the files the current conversation changed back as they were. As in the desktop app,
// this is offered when a task stopped part-way (paused or failed): the assistant backs up every
// file it writes, and the backups are removed once a task completes. Only files: what commands did
// (packages, services, firewall rules) is listed and cleaned under 清理 instead.
const { t } = require('../i18n.cjs');
const { codes } = require('../style.cjs');
const prompt = require('../prompt.cjs');

// The undo offer of conversation id (the current one by default): { id, records } or null.
function offer(ctx, id = ctx.assistant.conversation) {
  if (!id) return null;
  try {
    if (!ctx.agent.task(id).recovery) return null;
    const records = ctx.agent.recoverable(id);
    return records.length ? { id, records } : null;
  } catch { return null; }
}

const hostName = (ctx, id) => { try { return ctx.hosts.get(id).name; } catch { return id; } };

function view(ctx, panel, id = ctx.assistant.conversation) {
  const page = {
    title: t('撤销改动'),
    items: () => {
      const now = offer(ctx, id);
      if (!now) return [];
      return [
        {
          label: t('撤销这些改动'), hint: t('恢复成任务开始前的内容；之后又被改过的文件会跳过'),
          run: async () => {
            const sure = await panel.ask(() => prompt.choose(ctx.keys, {
              title: t('撤销 {0} 项改动？', now.records.length),
              options: [{ label: t('撤销改动') }, { label: t('取消') }],
            }));
            if (sure !== 0) return;
            const hosts = [...new Set(now.records.map(r => r.hostId))].map(hostId => ctx.hosts.get(hostId));
            if (!await ctx.signin.prepare(ctx, panel, hosts)) return;
            page.message = { code: codes.hint, text: t('正在撤销…') };
            panel.draw();
            const result = await ctx.agent.recover({ id: now.id, action: 'undo', credentials: ctx.signin.credentials() });
            const notice = ctx.agent.task(now.id).notice || '';
            page.message = { code: result.failed ? codes.warning : codes.success, text: (result.failed ? '! ' : '✔ ') + notice };
            panel.note(result.failed ? t('已撤销 {0} 项，{1} 项未能撤销', result.restored, result.failed) : t('已撤销 {0} 项文件改动', result.restored));
          },
        },
        {
          label: t('保留当前状态'), hint: t('不撤销；之后助手再操作前会先核实现场'),
          run: async () => {
            await ctx.agent.recover({ id: now.id, action: 'keep' });
            page.message = { code: codes.success, text: t('✔ 已保留当前状态') };
          },
        },
        ...now.records.map((record, i) => ({
          label: record.kind === 'staging' ? t('附件暂存 {0}', record.folder || '') : record.path,
          value: hostName(ctx, record.hostId),
          gap: i === 0,
          hint: record.kind === 'staging' ? t('助手上传附件用的临时目录，撤销时删除') : t('助手改过的文件，撤销时恢复原内容'),
        })),
      ];
    },
  };
  if (!offer(ctx, id)) {
    page.message = { code: codes.hint, text: id
      ? t('当前对话没有可撤销的文件改动。只有暂停或失败的任务保留文件备份，任务完成时备份已清理。')
      : t('还没有对话。助手改过文件、任务暂停或失败时，可以在这里撤销。') };
  }
  return page;
}

module.exports = {
  name: 'undo',
  hidden: true,
  group: () => t('对话'),
  title: () => t('撤销改动'),
  hint: () => t('任务暂停或失败时，把改过的文件恢复原样'),
  view,
  offer,
};
