// 状态: what opsyn is running with — version, data folder, language, model, host, MCP, conversation.
const { t, getLanguage } = require('../i18n.cjs');
const { codes, pad, cells } = require('../style.cjs');

function usage(ctx) {
  if (!ctx.assistant.conversation) return null;
  try {
    const u = ctx.agent.task(ctx.assistant.conversation).usage || {};
    return { calls: u.calls || 0, tokens: (u.prompt || 0) + (u.completion || 0), cached: u.prompt ? Math.round((u.cached || 0) / u.prompt * 100) : 0 };
  } catch { return null; }
}

function rows(ctx) {
  const s = ctx.status();
  const settings = ctx.agent.state().settings;
  const active = settings.channels.find(c => c.id === settings.activeId);
  const fallback = settings.channels.find(c => c.id === settings.fallbackId);
  const u = usage(ctx);
  return [
    [t('版本'), [['', s.version]]],
    [t('数据目录'), [['', s.directory], [codes.hint, '  ' + t('仅本用户可访问，模型密钥也保存在这里')]]],
    [t('语言'), [['', getLanguage() === 'en' ? 'English' : '中文']]],
    [t('模型'), active
      ? [['', active.name], [codes.hint, '  ' + active.baseUrl], [active.hasKey ? codes.hint : codes.warning, ' · ' + (active.hasKey ? t('密钥已保存') : t('没有密钥'))]]
      : [[codes.warning, t('未配置，在「模型」里添加')]]],
    [t('备用模型'), [['', fallback ? fallback.name : t('无')]]],
    [t('主机'), [['', s.host]]],
    [t('安全级别'), [['', s.safety || '']]],
    [t('模式'), [['', ctx.assistant.mode.label], [codes.hint, '  ' + t('Shift+Tab 切换模式')]]],
    ['MCP', (([word, code]) => [[code, word]])(require('./mcp.cjs').state(ctx))],
    [t('当前对话'), u ? [['', t('{0} 次模型调用 · {1} tokens（缓存 {2}%）', u.calls, u.tokens, u.cached)]] : [[codes.hint, t('还没有')]]],
  ];
}

module.exports = {
  name: 'status',
  group: () => t('通用'),
  title: () => t('状态'),
  hint: () => t('版本、数据目录、模型、主机和本次对话的用量'),
  summary: ctx => ctx.status().version,
  usage,
  view: ctx => ({
    title: t('状态'),
    lines: () => {
      const all = rows(ctx);
      const width = Math.max(...all.map(([label]) => cells(label))) + 3;
      return all.map(([label, value]) => [[codes.hint, pad(label, width)], ...value]);
    },
  }),
};
