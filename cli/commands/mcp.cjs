// MCP: let other agents (Claude Code, Codex, Gemini CLI) hand server work to Opsyn while opsyn runs.
// On / off, the one-line setup for each agent, what they have handed over now, a new token.
const { t } = require('../i18n.cjs');
const { codes } = require('../style.cjs');
const prompt = require('../prompt.cjs');

// "已开启 · 127.0.0.1:47321" and its colour, for this page, the home page and 状态.
function state(ctx) {
  const m = ctx.mcp?.info();
  if (!m || !m.on) return [t('已关闭'), codes.muted];
  if (m.serving) return [t('已开启 · 127.0.0.1:{0} · 随本进程运行', m.port), codes.success];
  if (m.other) return [t('已开启 · 由另一个 opsyn 提供（端口 {0}）', m.port), codes.accent];
  return [t('已开启 · 未能监听：{0}', m.error || t('正在重试')), codes.warning];
}

// The setup commands: what an agent's own CLI takes to connect (the token is in the link).
function setup(ctx) {
  const m = ctx.mcp.info();
  return {
    title: t('接入命令'),
    lines: () => [
      [[codes.hint, t('在要接入的智能体所在的终端里运行其中一条（链接里含令牌，请当作密码保管）：')]],
      [],
      ...m.commands.flatMap(c => [[[codes.strong, c.name]], [['', '  ' + c.command]], []]),
      [[codes.hint, t('其他支持 HTTP 的 MCP 客户端：填入链接 {0}', m.link)]],
    ],
  };
}

function activity(ctx) {
  const list = ctx.mcp.info().activity || [];
  return {
    title: t('委托中的工作'),
    lines: () => (list.length ? list.map(a => [['', a.title || ''], [codes.hint, '  ' + [a.by, (a.hosts || []).join('、'), a.waiting ? t('等发起方回应') : t('执行中')].filter(Boolean).join(' · ')]]) : [[[codes.hint, t('现在没有委托来的工作。')]]]),
  };
}

function view(ctx, panel) {
  return {
    title: 'MCP',
    items: () => {
      const m = ctx.mcp.info();
      const [word, code] = state(ctx);
      return [
        {
          label: m.on ? t('关闭 MCP') : t('开启 MCP'), value: word, valueCode: code,
          hint: m.on ? t('关闭后其他智能体连不上；之后启动 opsyn 也不再提供') : t('开启后，每次运行 opsyn 都提供，退出即关闭；只监听 127.0.0.1，需要令牌'),
          run: async () => { await ctx.mcp.setEnabled(!m.on); panel.note(m.on ? t('MCP 已关闭') : t('MCP 已开启')); },
        },
        ...(m.on ? [
          { label: t('接入命令'), hint: t('Claude Code、Codex、Gemini CLI 的一行接入命令'), view: () => setup(ctx) },
          { label: t('委托中的工作'), value: m.activity?.length ? String(m.activity.length) : '', hint: t('其他智能体交来、还在进行的对话；风险确认由发起方回答'), view: () => activity(ctx) },
          {
            label: t('更换令牌'), hint: t('旧链接立即失效，已接入的智能体需要用新命令重新接入'),
            run: async () => {
              const sure = await panel.ask(() => prompt.choose(ctx.keys, { title: t('更换令牌？'), options: [{ label: t('更换令牌') }, { label: t('取消') }], index: 1 }));
              if (sure !== 0) return;
              await ctx.mcp.rotate();
              panel.view.message = { code: codes.success, text: t('✔ 已更换令牌，请用新的接入命令重新接入') };
            },
          },
        ] : []),
      ];
    },
  };
}

module.exports = {
  name: 'mcp',
  group: () => t('连接'),
  title: () => 'MCP',
  hint: () => t('让 Claude Code 等智能体把服务器工作交给 Opsyn'),
  view,
  state,
};
