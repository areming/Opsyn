// 新对话: the next "#" question starts a new conversation (otherwise follow-ups continue the current one).
// An action: from the panel it says so there; "#/new" does it straight away.
const { t } = require('../i18n.cjs');
const { codes, style } = require('../style.cjs');
const { usage } = require('./status.cjs');

module.exports = {
  name: 'new',
  group: () => t('对话'),
  aliases: ['clear'],
  title: () => t('新对话'),
  hint: () => t('下一个 # 问题开始新对话；不选则接着当前对话'),
  summary: ctx => {
    const u = usage(ctx);
    return u ? t('当前对话 {0} 次调用 · {1} tokens', u.calls, u.tokens) : t('还没有对话');
  },
  run(ctx, panel) {
    ctx.assistant.reset();
    if (!panel) { ctx.out(style.hint('  ⎿ ' + t('下一个 # 问题将开始新对话')) + '\r\n'); return; }
    panel.view.message = { code: codes.success, text: t('✔ 下一个 # 问题将开始新对话') };
    panel.note(t('下一个 # 问题将开始新对话'));
  },
};
