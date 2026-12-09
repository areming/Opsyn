// 主机: which host "#" is about. 跟随 shell (the default): this machine at opsyn's own prompt, the
// server you ssh'd to inside it. Or one host, pinned: this machine or a host from ~/.ssh/config.
// "#/host web1" pins web1 straight away; "#/host follow" (or 跟随) goes back to following.
const { t } = require('../i18n.cjs');
const { codes, style } = require('../style.cjs');
const knownHosts = require('../known-hosts.cjs');

const FOLLOW = ['follow', '跟随'];

function choose(ctx, id, panel) {
  const before = ctx.config.get('host') || 'follow';
  ctx.config.set('host', id);
  if (before === id) return '';
  const text = id === 'follow' ? t('# 改为跟随 shell') : t('# 改为固定问 {0}', ctx.target.label(ctx.hosts.get(id)));
  panel?.note(text);
  return text;
}

function view(ctx, panel) {
  ctx.hosts.reload();
  const page = {
    title: t('主机'),
    items: () => {
      const current = ctx.config.get('host') || 'follow';
      const mark = id => (current === id ? '✔' : '');
      const pick = id => () => { choose(ctx, id, panel); panel.back(); };
      const local = ctx.hosts.get('localhost');
      const configured = ctx.hosts.configured();
      return [
        { label: t('跟随 shell'), value: mark('follow'), valueCode: codes.accent, hint: t('在本机提示符下问这台机器；用 ssh 登上其他服务器后，问那台服务器'), run: pick('follow') },
        { label: ctx.target.label(local), value: mark('localhost'), valueCode: codes.accent, hint: t('运行 opsyn 的这台机器 · 谨慎'), run: pick('localhost') },
        ...configured.map(host => {
          const recorded = knownHosts.known(host);
          return {
            label: host.name,
            value: current === host.id ? '✔' : recorded ? '' : t('未记录主机密钥'),
            valueCode: current === host.id ? codes.accent : codes.warning,
            hint: `${host.username}@${host.address}${Number(host.port) !== 22 ? ':' + host.port : ''}` + (recorded ? '' : ' · ' + t('先在命令行 ssh {0} 连接一次', host.name)),
            run: pick(host.id),
          };
        }),
      ];
    },
  };
  if (!ctx.hosts.configured().length) page.message = { code: codes.hint, text: t('~/.ssh/config 里还没有主机。写进去的主机会列在这里；没写的服务器，ssh 登上去后 # 也会跟过去。') };
  return page;
}

module.exports = {
  name: 'host',
  group: () => t('连接'),
  aliases: ['hosts'],
  title: () => t('主机'),
  hint: () => t('# 问哪台机器：跟随 shell，或固定一台'),
  view,
  // "#/host web1": pin web1 (a host from ~/.ssh/config, by name); "#/host follow": follow again.
  direct(ctx, name) {
    ctx.hosts.reload();
    if (FOLLOW.includes(name)) { ctx.out(style.hint('  ⎿ ' + (choose(ctx, 'follow') || t('# 已在跟随 shell'))) + '\r\n'); return; }
    const host = ctx.hosts.configured().find(h => h.name.toLowerCase() === name.toLowerCase())
      || (['localhost', ctx.target.label(ctx.hosts.get('localhost')).split('（')[0]].includes(name) ? ctx.hosts.get('localhost') : null);
    if (!host) { ctx.out(style.warning('  ' + t('~/.ssh/config 里没有名为 {0} 的主机。', name)) + '\r\n'); return; }
    ctx.out(style.hint('  ⎿ ' + (choose(ctx, host.id) || t('# 已经固定问 {0}', ctx.target.label(host)))) + '\r\n');
  },
};
