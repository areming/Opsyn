// /model: the model channels (same store as the desktop app's 设置 › 模型): switch, add, test, remove.
// Configure once, switch with one choice.
const { t } = require('../i18n.cjs');
const { input, choose, sgr } = require('../prompt.cjs');

async function add(ctx) {
  const baseUrl = await input(ctx.keys, { label: t('API 地址'), hint: t('兼容 OpenAI 的接口地址，例如 https://api.deepseek.com/v1') });
  if (!baseUrl) return null;
  const model = await input(ctx.keys, { label: t('模型'), hint: t('模型名称，例如 deepseek-chat') });
  if (!model) return null;
  const apiKey = await input(ctx.keys, { label: t('API 密钥'), hint: t('只保存在本机的 Opsyn 数据目录；本机接口可留空'), secret: true });
  if (apiKey === null) return null;
  const name = await input(ctx.keys, { label: t('名称'), hint: t('可留空，自动取名') });
  if (name === null) return null;
  const before = new Set(ctx.agent.state().settings.channels.map(c => c.id));
  const settings = ctx.agent.configure({ op: 'save', channel: { baseUrl, model, apiKey, name, use: true } });
  return settings.channels.find(c => !before.has(c.id)) || null;
}

async function test(ctx, channel) {
  ctx.out(sgr('2', t('  正在测试 {0}…', channel.name)) + '\r\n');
  try {
    const result = await ctx.agent.test({ id: channel.id });
    ctx.out(result.toolCalling
      ? sgr('32', t('  ✔ 可以使用：模型能正常调用工具')) + '\r\n'
      : sgr('33', t('  ! 能连上，但模型没有调用工具，助手无法用它工作；换一个支持工具调用的模型')) + '\r\n');
  } catch (error) {
    ctx.out(sgr('31', '  ✕ ' + (error?.message || String(error))) + '\r\n');
  }
}

module.exports = {
  name: 'model',
  summary: () => t('模型通道：切换、添加、测试、删除'),
  async run(ctx) {
    const settings = ctx.agent.state().settings;
    const options = [
      ...settings.channels.map(c => ({
        label: c.id === settings.activeId ? t('{0}（正在使用）', c.name) : t('改用 {0}', c.name),
        hint: c.keyBroken ? t('密钥无法读取，请重新添加') : c.baseUrl,
        run: async () => { if (c.id !== settings.activeId) ctx.agent.configure({ op: 'use', id: c.id }); },
      })),
      { label: t('添加通道…'), run: async () => { const channel = await add(ctx); if (channel) await test(ctx, channel); } },
      ...(settings.activeId ? [{ label: t('测试当前通道'), run: () => test(ctx, settings.channels.find(c => c.id === settings.activeId)) }] : []),
      ...(settings.channels.length ? [{
        label: t('删除通道…'),
        run: async () => {
          const index = await choose(ctx.keys, { title: t('删除哪个通道？'), options: settings.channels.map(c => ({ label: c.name, hint: c.baseUrl })) });
          if (index !== null) ctx.agent.configure({ op: 'remove', id: settings.channels[index].id });
        },
      }] : []),
    ];
    const index = await choose(ctx.keys, { title: t('模型'), options, index: Math.max(0, settings.channels.findIndex(c => c.id === settings.activeId)) });
    if (index === null) return;
    await options[index].run();
  },
  add, test,
};
