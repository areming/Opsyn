// 退出 opsyn (the same as exit or Ctrl+D at the shell prompt).
const { t } = require('../i18n.cjs');

module.exports = {
  name: 'exit',
  group: () => t('通用'),
  aliases: ['quit'],
  title: () => t('退出 opsyn'),
  hint: () => t('也可以在命令行输入 exit 或按 Ctrl+D'),
  run(ctx, panel) {
    panel?.close();
    ctx.quit();
  },
};
