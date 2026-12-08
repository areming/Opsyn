// Opsyn's own commands, typed in the shell as "# /name ...". One file per command, each exporting
// { name, summary, run(ctx, args) }. ctx: { agent, config, keys, assistant, out, status(), quit() }.
const { t } = require('../i18n.cjs');
const { sgr } = require('../prompt.cjs');

const COMMANDS = [
  require('./help.cjs'),
  require('./status.cjs'),
  require('./model.cjs'),
  require('./new.cjs'),
  require('./config.cjs'),
  require('./exit.cjs'),
];

const find = name => COMMANDS.find(c => c.name === name) || null;

async function run(ctx, line) {
  const [name = '', ...args] = line.trim().replace(/^\//, '').split(/\s+/);
  const command = find(name.toLowerCase());
  if (!command) {
    ctx.out(sgr('33', '  ' + t('没有 /{0} 这个命令。', name)) + ' ' + sgr('2', t('输入 # /help 查看全部命令')) + '\r\n');
    return;
  }
  await command.run(ctx, args);
}

module.exports = { COMMANDS, find, run };
