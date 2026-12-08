// /help: how to use opsyn and the list of commands.
const { t } = require('../i18n.cjs');
const { sgr } = require('../prompt.cjs');

module.exports = {
  name: 'help',
  summary: () => t('查看用法和全部命令'),
  run(ctx) {
    const { COMMANDS } = require('./index.cjs');
    const lines = [
      sgr('1', '  ' + t('用法')),
      '  ' + t('直接输入命令    和平常的 shell 一样执行'),
      '  ' + t('# 问题          向助手提问或交代任务，助手做完把 shell 交还'),
      '  ' + t('# /命令         Opsyn 自己的命令（见下）'),
      '  ' + sgr('2', t('行首先打空格再打 #，就是普通的 shell 注释')),
      '',
      sgr('1', '  ' + t('命令')),
      ...COMMANDS.map(c => '  ' + sgr('36', ('/' + c.name).padEnd(10)) + ' ' + c.summary()),
      '',
      sgr('1', '  ' + t('助手工作时')),
      '  ' + t('Esc 中断 · 直接打字回车作为补充要求 · 确认菜单用 ↑↓ 和 ↵'),
      '  ' + t('答完后的回复框里：打字回车接着问 · /命令 直接执行 · Esc 回到命令行'),
    ];
    ctx.out(lines.join('\r\n') + '\r\n');
  },
};
