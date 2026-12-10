// 主机: the servers in ~/.ssh/config, to connect to and to manage. ↵ on a host goes back to the home
// page with 开始 turned into "连接 web1": one more ↵ and opsyn's shell runs `ssh web1`; from then on
// "#" asks web1 (cli/target.cjs follows the ssh session). → on a host: edit, set up key sign-in,
// delete. 添加主机… writes a new "Host" block, and can set up key sign-in on the way (ssh-copy-id:
// the server's password is asked once, by ssh itself; opsyn keeps none).
//
// "#/host web1" connects straight away (the command goes to the shell).
const fs = require('node:fs');
const path = require('node:path');
const { t } = require('../i18n.cjs');
const { codes, style } = require('../style.cjs');
const prompt = require('../prompt.cjs');
const edit = require('../ssh-config-edit.cjs');
const { SAFETY } = require('../target.cjs');
const { LEVELS } = require('../hosts.cjs');

const shortAddress = host => `${host.username ? host.username + '@' : ''}${host.address}${Number(host.port) && Number(host.port) !== 22 ? ':' + host.port : ''}`;

// ssh-copy-id needs a key to copy: one in ssh-agent or ~/.ssh/id_*.pub; else one is made (ed25519).
function hasKey(home, env = process.env) {
  if (env.SSH_AUTH_SOCK) return true;
  try { return fs.readdirSync(path.join(home, '.ssh')).some(f => /^id_[\w-]+\.pub$/.test(f)); } catch { return false; }
}
const commandFor = (ctx, name, { setup = false } = {}) => (setup
  ? (hasKey(ctx.hosts.home) ? '' : "ssh-keygen -q -t ed25519 -N '' -f ~/.ssh/id_ed25519 && ") + `ssh-copy-id ${name} && ssh ${name}`
  : `ssh ${name}`);

// Back to the home page, focused on 开始, which now connects (ctx.connect). Inside an ssh session the
// command would run on that server, so it is refused there.
function connect(ctx, panel, host, options = {}) {
  const now = ctx.target.inSsh();
  if (now) {
    if (now.host?.name === host?.name) { panel.replace(home(ctx, panel)); return; }
    panel.view.message = { code: codes.warning, text: t('当前在 {0} 上。先在命令行输入 exit 回到本机，再连接其他主机。', now.target.host) };
    return;
  }
  ctx.connect = host?.local ? null : { name: host.name, command: commandFor(ctx, host.name, options) };
  panel.replace(home(ctx, panel));
}
const home = (ctx, panel) => require('./index.cjs').home(ctx, panel, { launch: true, intro: null });

// Asks for the address and the name (edit: starting from host's). → { name, address, user, port } or null.
async function details(ctx, host = null) {
  const keys = ctx.keys;
  let parsed = null;
  while (!parsed) {
    const text = await prompt.input(keys, {
      label: t('地址'), hint: t('用户名@地址，端口不是 22 时加 :端口，例如 root@203.0.113.5:2222'),
      initial: host ? shortAddress(host) : '',
    });
    if (text === null || text === '') return null;
    parsed = edit.parseAddress(text);
    if (!parsed) ctx.out(style.warning('  ' + t('无法识别这个地址，请按 用户名@地址:端口 的格式输入。')) + '\r\n');
  }
  const taken = name => ctx.hosts.configured().some(h => h.name.toLowerCase() === name.toLowerCase() && h.name !== host?.name);
  for (;;) {
    const name = await prompt.input(keys, {
      label: t('名称'), hint: t('之后在命令行用 ssh 名称 连接'),
      initial: host ? host.name : edit.suggestName(parsed.address),
    });
    if (name === null || name === '') return null;
    if (!edit.NAME.test(name)) ctx.out(style.warning('  ' + t('名称只能包含字母、数字、点、横线和下划线。')) + '\r\n');
    else if (taken(name)) ctx.out(style.warning('  ' + t('已经有名为 {0} 的主机。', name)) + '\r\n');
    else return { name, ...parsed };
  }
}

function save(ctx, change) {
  const file = ctx.hosts.file;
  const text = change(edit.readConfig(file));
  if (text === null) throw new Error(t('~/.ssh/config 里找不到这台主机自己的 Host 段（可能与其他主机共用，或来自 Include 的文件），请直接编辑该文件。'));
  edit.writeConfig(file, text);
  ctx.hosts.reload();
}

// stay: only the entry in the config (助手 signs in itself); resolves the name.
async function add(ctx, panel, { stay = false } = {}) {
  const host = await panel.ask(async () => {
    const value = await details(ctx);
    if (!value || stay) return value;
    const how = await prompt.choose(ctx.keys, {
      title: t('登录方式'),
      options: [
        { label: t('配置密钥登录（推荐）'), hint: t('连接时输入一次服务器密码，之后免密；opsyn 不保存密码') },
        { label: t('已经可以用密钥登录') },
      ],
    });
    if (how === null) return null;
    return { ...value, setup: how === 0 };
  });
  if (!host) return;
  save(ctx, text => edit.addHost(text, host));
  panel.note(t('已添加 {0}（{1}），写入 ~/.ssh/config', host.name, shortAddress({ username: host.user, ...host })));
  if (stay) return host.name;
  connect(ctx, panel, { name: host.name }, { setup: host.setup });
}

// 安全级别: how much waits for the person on this host (src/agent/risk.cjs). Kept in opsyn's
// settings; the assistant reads it at every step, also in a conversation already running.
const levelName = level => SAFETY()[level].split(' · ')[0];
function levelItem(ctx, panel, host) {
  const current = () => ctx.hosts.get(host.id).securityLevel || 'standard';
  return {
    label: t('安全级别'), value: levelName(current()), hint: SAFETY()[current()],
    view: () => ({
      title: t('安全级别'),
      items: () => LEVELS.map(level => ({
        label: levelName(level), value: current() === level ? '✔' : '', valueCode: codes.accent, hint: SAFETY()[level].split(' · ')[1],
        run: () => {
          if (current() !== level) { ctx.hosts.setLevel(host.id, level); panel.note(t('{0} 的安全级别改为「{1}」', host.name, levelName(level))); }
          panel.back();
        },
      })),
    }),
  };
}

function manage(ctx, panel, host) {
  const own = () => edit.editable(edit.readConfig(ctx.hosts.file), host.name);
  return {
    title: host.name,
    items: () => [
      { label: t('连接'), hint: t('回到主页，按 ↵ 在 shell 里执行 ssh {0}', host.name), run: () => connect(ctx, panel, host) },
      { label: t('配置密钥登录'), hint: t('用 ssh-copy-id 装上本机公钥：输入一次服务器密码，之后免密'), run: () => connect(ctx, panel, host, { setup: true }) },
      levelItem(ctx, panel, host),
      {
        label: t('编辑'), hint: own() ? shortAddress(host) : t('与其他主机共用设置，请直接编辑 ~/.ssh/config'),
        run: async () => {
          if (!own()) throw new Error(t('~/.ssh/config 里找不到这台主机自己的 Host 段（可能与其他主机共用，或来自 Include 的文件），请直接编辑该文件。'));
          const value = await panel.ask(() => details(ctx, host));
          if (!value) return;
          save(ctx, text => edit.updateHost(text, host.name, value));
          panel.note(t('已修改 {0}', value.name));
          panel.back();   // to the list, which shows the change
        },
      },
      {
        label: t('删除'), hint: t('从 ~/.ssh/config 删除这台主机'),
        run: async () => {
          if (!own()) throw new Error(t('~/.ssh/config 里找不到这台主机自己的 Host 段（可能与其他主机共用，或来自 Include 的文件），请直接编辑该文件。'));
          const sure = await panel.ask(() => prompt.choose(ctx.keys, { title: t('删除 {0}？', host.name), options: [{ label: t('删除主机') }, { label: t('取消') }], index: 1 }));
          if (sure !== 0) return;
          save(ctx, text => edit.removeHost(text, host.name));
          panel.note(t('已删除 {0}', host.name));
          panel.back();
        },
      },
    ],
  };
}

function view(ctx, panel) {
  ctx.hosts.reload();
  return {
    title: t('主机'),
    keys: t('↑↓ 选择 · ↵ 连接 · → 安全级别、编辑或删除 · Esc 返回'),
    items: () => {
      const here = ctx.target.inSsh()?.host?.name;
      const local = ctx.hosts.get('localhost');
      const configured = ctx.hosts.configured();
      return [
        { label: ctx.target.label(local), value: here ? '' : t('当前'), valueCode: codes.accent, hint: t('运行 opsyn 的这台机器'), run: () => connect(ctx, panel, local), more: () => ({ title: ctx.target.label(local), items: () => [levelItem(ctx, panel, local)] }) },
        ...configured.map(host => ({
          label: host.name,
          value: here === host.name ? t('已连接') : shortAddress(host),
          valueCode: here === host.name ? codes.accent : codes.muted,
          hint: t('↵ 连接 · → 安全级别、编辑、配置密钥登录或删除'),
          run: () => connect(ctx, panel, host),
          more: () => manage(ctx, panel, host),
        })),
        { label: t('添加主机…'), gap: true, hint: t('写进 ~/.ssh/config，可顺手配置密钥登录'), run: () => add(ctx, panel) },
      ];
    },
  };
}

module.exports = {
  add,
  levelItem,
  name: 'host',
  group: () => t('连接'),
  title: () => t('主机'),
  hint: () => t('连接、添加和管理服务器'),
  view,
  commandFor,
  // "#/host web1": connect to web1 now (the command is typed into the shell).
  direct(ctx, name) {
    ctx.hosts.reload();
    const host = ctx.hosts.configured().find(h => h.name.toLowerCase() === name.toLowerCase());
    if (!host) { ctx.out(style.warning('  ' + t('~/.ssh/config 里没有名为 {0} 的主机。可以在主页「主机」里添加。', name)) + '\r\n'); return null; }
    const now = ctx.target.inSsh();
    if (now) { ctx.out(style.warning('  ' + t('当前在 {0} 上。先在命令行输入 exit 回到本机，再连接其他主机。', now.target.host)) + '\r\n'); return null; }
    return { typed: commandFor(ctx, host.name) + '\r' };
  },
};
