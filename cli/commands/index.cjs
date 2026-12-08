// Opsyn's own commands, each a page of the panel (cli/panel.cjs). "#" opens the panel at the top,
// "#/name" (or an unambiguous start of it, Tab completes) opens that page; Esc closes.
//
// A command file exports { name, aliases?, title(), hint(), summary?(ctx), view?(ctx, panel), run?(ctx, panel) }:
// view() for a page, run() for an action (new conversation, exit), which also runs straight from "#/name".
// ctx: { agent, config, keys, assistant, out, status(), quit() }.
const { t } = require('../i18n.cjs');
const { codes } = require('../style.cjs');
const { Panel } = require('../panel.cjs');

const COMMANDS = [
  require('./status.cjs'),
  require('./model.cjs'),
  require('./new.cjs'),
  require('./config.cjs'),
  require('./help.cjs'),
  require('./exit.cjs'),
];
const NAMES = COMMANDS.map(c => c.name);

// Exact name or alias, else the one command whose name starts with it.
function find(name) {
  name = name.toLowerCase();
  const exact = COMMANDS.find(c => c.name === name || c.aliases?.includes(name));
  if (exact) return exact;
  const starting = COMMANDS.filter(c => c.name.startsWith(name));
  return starting.length === 1 ? starting[0] : null;
}

// The first page: every command, with what it is set to now.
function home(ctx, panel) {
  return {
    title: '',
    items: () => COMMANDS.map(c => ({
      label: c.title(),
      value: c.summary?.(ctx) || '',
      hint: c.hint(),
      ...(c.view ? { view: () => c.view(ctx, panel) } : { run: () => c.run(ctx, panel) }),
    })),
  };
}

// line: what followed "#": "" (the panel), "/name …".
async function run(ctx, line = '') {
  const name = line.trim().replace(/^\//, '').split(/\s+/)[0];
  const panel = new Panel(ctx);
  if (!name) return panel.open(home(ctx, panel));
  const command = find(name);
  if (!command) {
    const page = home(ctx, panel);
    page.message = { code: codes.warning, text: t('没有 /{0} 这个命令，请从上面选择。', name) };
    return panel.open(page);
  }
  if (command.run) return command.run(ctx, null);
  return panel.open(command.view(ctx, panel));
}

module.exports = { COMMANDS, NAMES, find, home, run };
