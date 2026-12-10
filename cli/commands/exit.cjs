// 退出 opsyn (the same as exit or Ctrl+D at the shell prompt).
const { t } = require('../i18n.cjs');
const prompt = require('../prompt.cjs');

module.exports = {
  name: 'exit',
  group: () => t('通用'),
  aliases: ['quit'],
  title: () => t('退出 opsyn'),
  hint: () => t('也可以在命令行输入 exit 或按 Ctrl+D'),
  async run(ctx, panel) {
    // Conversations working in the background end with opsyn: said before it happens.
    const running = ctx.agent.state().runningIds?.length || 0;
    if (running) {
      const ask = () => prompt.choose(ctx.keys, { title: t('有 {0} 个对话正在执行，退出会中断它们。', running), options: [{ label: t('仍然退出'), hint: t('下次可以打开对话接着做') }, { label: t('取消') }], index: 1 });
      if (await (panel ? panel.ask(ask) : ask()) !== 0) return;
    }
    panel?.close();
    ctx.quit();
  },
};
