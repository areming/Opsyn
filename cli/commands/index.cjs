// Opsyn's own commands, each a page of the panel (cli/panel.cjs). The panel's home page lists them
// under 开始; "#" opens the home page, "#/name" (or an unambiguous start of it, Tab completes) opens
// that page; Esc closes.
//
// A command file exports { name, aliases?, title(), hint(), summary?(ctx), view?(ctx, panel), run?(ctx, panel) }:
// view() for a page, run() for an action (new conversation, exit), which also runs straight from "#/name".
// hidden: not on the home page (what 助手 already offers for each conversation), only as "#/name".
// ctx: { agent, config, keys, assistant, signin, terminal(), out, status(), info(), quit() }.
const { t } = require('../i18n.cjs');
const { codes } = require('../style.cjs');
const { Panel, sleep } = require('../panel.cjs');
const { header, WIDTH } = require('../banner.cjs');

// In the home page's order: grouped by what they are about (group()); 连接 (主机 first: opsyn is an
// SSH tool first) right under 开始, 退出 last.
const COMMANDS = [
  require('./host.cjs'),
  require('./model.cjs'),
  require('./mcp.cjs'),
  require('./assistant.cjs'),
  require('./new.cjs'),
  require('./hosts.cjs'),
  require('./add.cjs'),
  require('./undo.cjs'),
  require('./clean.cjs'),
  require('./status.cjs'),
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

// The home page: the brand and what the assistant will use, then 开始 and every command with what
// it does. result.shell: the shell was asked for (a conversation of 助手 is not returned to). launch: opened by starting opsyn (the wordmark is written out; 开始 rather than 返回命令行).
// Typing on it goes to the shell.
function home(ctx, panel, { launch = false, intro = 'short' } = {}) {
  return {
    title: '',
    describe: true,
    // On a short terminal the brand stays and the model / host lines go (they are under 状态 too).
    header: (width, frame) => header(ctx.info(), width, frame, { fields: (process.stdout.rows || 24) >= 26 }),
    keys: t('↑↓ 选择 · ↵ 打开 · 直接输入命令进入命令行'),
    onType: text => { ctx.connect = null; panel.result.typed = text; panel.close(); },
    onBack: () => { ctx.connect = null; panel.close(); },
    intro: launch ? writeOut(intro === 'long' ? 26 : 10) : null,
    items: () => [
      // After a host was chosen on 主机: 开始 connects to it (ctx.connect: { name, command }).
      ctx.connect
        ? { label: t('连接 {0}', ctx.connect.name), hint: t('在 shell 里执行 {0}', ctx.connect.command), run: () => { panel.result.typed = ctx.connect.command + '\r'; ctx.connect = null; panel.close(); } }
        : { label: launch ? t('开始') : t('返回命令行'), hint: t('在你的 shell 里工作，# 问题 随时向助手提问'), run: () => { panel.result.shell = true; panel.close(); } },
      ...COMMANDS.filter(c => !c.hidden).map((c, i) => ({
        label: c.title(),
        hint: c.hint(ctx),
        group: c.group(),
        gap: i === 0,   // a blank row between 开始 and the groups
        ...(c.view ? { view: () => c.view(ctx, panel) } : { run: () => c.run(ctx, panel) }),
      })),
    ],
  };
}

// The wordmark written from left to right, then version and tagline coming in. ms per column.
const writeOut = ms => async panel => {
  for (let reveal = 1; reveal <= WIDTH && !panel.skip; reveal++) { panel.draw({ reveal, fade: 0 }); await sleep(ms); }
  for (const fade of [0.25, 0.5, 0.75]) { if (panel.skip) break; panel.draw({ reveal: WIDTH, fade }); await sleep(ms * 2); }
};

// line: what followed "#": "" (the home page), "/name …". Resolves { typed } (see Panel.open).
async function run(ctx, line = '') {
  const [name = '', ...args] = line.trim().replace(/^\//, '').split(/\s+/);
  const panel = new Panel(ctx);
  if (!name) return panel.open(home(ctx, panel));
  const command = find(name);
  if (!command) {
    const page = home(ctx, panel);
    page.message = { code: codes.warning, text: t('没有 /{0} 这个命令，请从上面选择。', name) };
    return panel.open(page);
  }
  if (args.length && command.direct) return (await command.direct(ctx, args.join(' '))) || {};   // "#/host web1"
  if (command.run) { await command.run(ctx, null); return {}; }
  return panel.open(command.view(ctx, panel));
}

// Starting opsyn: the home page (after the first-run setup, the first time).
async function launch(ctx) {
  const panel = new Panel(ctx);
  const page = home(ctx, panel, { launch: true, intro: ctx.config.get('setupDone') ? 'short' : 'long' });
  if (ctx.config.get('setupDone')) return panel.open(page);
  return panel.open(require('../welcome.cjs').first(ctx, panel, page));
}

module.exports = { COMMANDS, NAMES, find, home, run, launch };
