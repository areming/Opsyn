// /exit: leave opsyn (the same as exit or Ctrl+D at the shell prompt).
const { t } = require('../i18n.cjs');

module.exports = {
  name: 'exit',
  summary: () => t('退出 opsyn'),
  run(ctx) { ctx.quit(); },
};
