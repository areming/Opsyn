// /status: what opsyn is running with — version, where it keeps its data, language, model, hosts,
// MCP and the current conversation.
const { t, getLanguage } = require('../i18n.cjs');
const { sgr } = require('../prompt.cjs');
const { cellWidth } = require('../../src/app/term-text.mjs');

const pad = (text, cells) => text + ' '.repeat(Math.max(0, cells - [...text].reduce((n, ch) => n + cellWidth(ch), 0)));

module.exports = {
  name: 'status',
  summary: () => t('版本、模型、主机、对话用量'),
  run(ctx) {
    const s = ctx.status();
    const settings = ctx.agent.state().settings;
    const active = settings.channels.find(c => c.id === settings.activeId);
    const fallback = settings.channels.find(c => c.id === settings.fallbackId);
    const model = active
      ? `${active.name}（${active.baseUrl}）· ${active.hasKey ? t('密钥已保存') : t('没有密钥')}`
      : sgr('33', t('未配置，用 # /model 添加'));
    let conversation = t('还没有');
    if (ctx.assistant.conversation) {
      try {
        const u = ctx.agent.task(ctx.assistant.conversation).usage || {};
        conversation = t('{0} 次模型调用 · {1} tokens（缓存 {2}%）', u.calls || 0, (u.prompt || 0) + (u.completion || 0), u.prompt ? Math.round((u.cached || 0) / u.prompt * 100) : 0);
      } catch { /* removed meanwhile */ }
    }
    const rows = [
      [t('版本'), s.version],
      [t('数据目录'), t('{0}（仅本用户可访问，API 密钥也存放在这里）', s.directory)],
      [t('语言'), getLanguage() === 'en' ? 'English' : '中文'],
      [t('模型'), model],
      [t('备用模型'), fallback ? fallback.name : t('无')],
      [t('主机'), s.host],
      ['MCP', t('测试版暂未包含')],
      [t('当前对话'), conversation],
    ];
    ctx.out(rows.map(([name, value]) => '  ' + sgr('2', pad(name, 10)) + ' ' + value).join('\r\n') + '\r\n');
  },
};
