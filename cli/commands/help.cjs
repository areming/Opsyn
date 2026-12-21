// 帮助: how to use opsyn.
const { t } = require('../i18n.cjs');
const { codes, pad, cells } = require('../style.cjs');

function lines() {
  const section = text => [[codes.strong, text]];
  const entry = (key, text) => [[codes.accent, key], ['', text]];
  const keys = [
    [t('普通命令'), t('和平常的 shell 一样执行')],
    [t('# 问题'), t('向助手提问或交代任务，做完把 shell 交还；接着问继续同一段对话')],
    ['#', t('回到主页')],
    [t('助手'), t('主页里的「助手」：选择一台或多台主机，直接开始对话，不经过命令行')],
    [t('#/命令'), t('直接打开对应页面，Tab 可补全，例如 #/model')],
    ['Shift+Tab', t('切换模式：自动，或先出方案（只查看，确认方案后才改动）')],
    [t(' # 注释'), t('行首先打空格，就是普通的 shell 注释')],
  ];
  const width = Math.max(...keys.map(([key]) => cells(key))) + 3;
  const working = [
    ['Esc', t('中断助手')],
    [t('打字 ↵'), t('补充要求；答完后接着问')],
    ['↑↓ ↵', t('在确认菜单里选择')],
    [t('/命令'), t('在答完后的回复框里也能用；助手的对话里用 /hosts 查看和增加主机，/new 开始新对话')],
    ['Ctrl+Z', t('在助手的对话里：放到后台继续执行，可以同时进行多个对话')],
  ];
  const width2 = Math.max(...working.map(([key]) => cells(key))) + 3;
  // What the program holds, whichever model (the desktop's Settings → Security notes says the same).
  const rules = [
    [t('风险'), t('由程序判定，不靠模型自觉：脚本按内容判断，看不清的执行先请你确认')],
    [t('完成'), t('改过的主机改完要再看一次；进度清单没做完也不能报告完成')],
  ];
  return [
    section(t('用法')),
    ...keys.map(([key, text]) => entry(pad(key, width), text)),
    [],
    section(t('助手工作时')),
    ...working.map(([key, text]) => entry(pad(key, width2), text)),
    [],
    section(t('规矩由程序守住')),
    ...rules.map(([key, text]) => entry(pad(key, width2), text)),
    [],
    section(t('命令')),
    ...require('./index.cjs').COMMANDS.map(c => entry(pad('/' + c.name, 10), c.title() + ' · ' + c.hint())),
  ];
}

module.exports = {
  name: 'help',
  group: () => t('通用'),
  title: () => t('帮助'),
  hint: () => t('用法、快捷键和全部命令'),
  view: () => ({ title: t('帮助'), lines }),
};
