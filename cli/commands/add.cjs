// 加主机 (/add), typed in a conversation of 助手: more hosts for it, then back to it.
const { t } = require('../i18n.cjs');
const { codes } = require('../style.cjs');

module.exports = {
  name: 'add',
  hidden: true,
  group: () => t('对话'),
  title: () => t('加主机'),
  hint: () => t('在助手的对话里使用：给这个对话增加主机'),
  view(ctx, panel) {
    const chat = ctx.assistant.chatting;
    if (chat) return require('./assistant.cjs').addHosts(ctx, panel, chat);
    return { title: t('加主机'), items: () => [], message: { code: codes.hint, text: t('在「助手」里打开一个对话，再用 /add 给它加主机。') } };
  },
};
