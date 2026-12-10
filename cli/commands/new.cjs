// 新对话 (#/new): the next "#" question starts a new conversation (otherwise follow-ups continue the
// current one). Typed in a conversation of 助手: a new one there, with the same hosts.
const { t } = require('../i18n.cjs');
const { style } = require('../style.cjs');

module.exports = {
  name: 'new',
  hidden: true,
  group: () => t('对话'),
  aliases: ['clear'],
  title: () => t('新对话'),
  hint: () => t('下一个 # 问题开始新对话；不选则接着当前对话'),
  run(ctx) {
    ctx.assistant.reset();
    ctx.out(style.hint('  ⎿ ' + (ctx.assistant.chatting ? t('新对话已开始，主机不变') : t('下一个 # 问题将开始新对话'))) + '\r\n' + (ctx.assistant.chatting ? '\r\n' : ''));
  },
};
