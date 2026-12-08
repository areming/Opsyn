// /new: the next "#" question starts a new conversation (otherwise follow-ups continue the current one).
const { t } = require('../i18n.cjs');
const { sgr } = require('../prompt.cjs');

module.exports = {
  name: 'new',
  summary: () => t('开始新对话'),
  run(ctx) {
    ctx.assistant.reset();
    ctx.out(sgr('2', t('  下一个 # 问题将开始新对话')) + '\r\n');
  },
};
