// 模型: the model channels (the same store as the desktop app's 设置 › 模型). Each channel opens to
// 改用 / 测试连接 / 删除; 添加通道 asks for the address, model, key and name, then tests it.
const { t } = require('../i18n.cjs');
const { codes } = require('../style.cjs');
const { input, choose, sgr } = require('../prompt.cjs');

// The four questions of a new channel (also the first-run setup). Returns the saved channel, or null.
async function add(ctx) {
  const baseUrl = await input(ctx.keys, { label: t('API 地址'), hint: t('例如 https://api.deepseek.com/v1（以 /messages、/responses 结尾按原生格式）') });
  if (!baseUrl) return null;
  const model = await input(ctx.keys, { label: t('模型'), hint: t('模型名称，例如 deepseek-chat') });
  if (!model) return null;
  const apiKey = await input(ctx.keys, { label: t('API 密钥'), hint: t('只保存在这台机器的 Opsyn 数据目录，仅当前用户可读；Ollama 等本地服务可留空'), secret: true });
  if (apiKey === null) return null;
  const name = await input(ctx.keys, { label: t('名称'), hint: t('可留空，自动取名') });
  if (name === null) return null;
  const before = new Set(ctx.agent.state().settings.channels.map(c => c.id));
  const settings = ctx.agent.configure({ op: 'save', channel: { baseUrl, model, apiKey, name, use: true } });
  return settings.channels.find(c => !before.has(c.id)) || null;
}

// How hard the model thinks ('' leaves it to the service).
const EFFORTS = () => [['', t('默认')], ['low', t('低')], ['medium', t('中')], ['high', t('高')], ['xhigh', t('很高')], ['max', t('最高')]];
const effortLabel = value => EFFORTS().find(([id]) => id === (value || ''))?.[1] || value;

// The result of a test, as a message { code, text }. ask(fn) runs a question on a clear screen (the
// panel's ask; outside the panel, as it is).
async function check(ctx, channel, ask = fn => fn()) {
  try {
    const result = await ctx.agent.test({ id: channel.id });
    // The address does not offer its format; the same service's OpenAI-compatible one works: the person chooses.
    if (result.format) {
      const { channelId, from, to, message } = result.format;
      const chosen = await ask(() => {
        ctx.out(sgr(codes.warning, '  ' + message) + '\r\n');
        ctx.out(sgr(codes.hint, '  ' + t('同一服务的 OpenAI 兼容地址测试可用，密钥不变：')) + to + '\r\n\r\n');
        return choose(ctx.keys, { title: t('改用 OpenAI 兼容地址？'), options: [
          { label: t('改用这个地址'), hint: t('这个通道以后按 OpenAI 兼容格式请求') },
          { label: t('不改'), hint: t('这个通道现在无法使用') },
        ] });
      });
      if (chosen !== 0) return { code: codes.warning, text: t('! 地址没有更改，{0} 现在无法使用', channel.name) };
      ctx.agent.moveChannel({ id: channelId, from, to });
      return { code: codes.success, text: t('✔ {0} 已改用 {1}，可以使用', channel.name, to) };
    }
    if (result.toolCalling && result.effortRefused) return { code: codes.warning, text: t('! {0} 可以使用，但不支持所选的思考强度，将按服务的默认强度运行', channel.name) };
    return result.toolCalling
      ? { code: codes.success, text: t('✔ {0} 可以使用：模型能正常调用工具', channel.name) }
      : { code: codes.warning, text: t('! {0} 能连上，但模型没有调用工具，助手无法用它工作；请换一个支持工具调用的模型', channel.name) };
  } catch (error) {
    return { code: codes.danger, text: '✕ ' + (error?.message || String(error)) };
  }
}

// Outside the panel (first-run setup): print the test result.
async function test(ctx, channel) {
  ctx.out(sgr(codes.hint, t('  正在测试 {0}…', channel.name)) + '\r\n');
  const { code, text } = await check(ctx, channel);
  ctx.out(sgr(code, '  ' + text) + '\r\n');
}

const channels = ctx => ctx.agent.state().settings;

function channelView(ctx, panel, id) {
  const page = {
    title: channels(ctx).channels.find(c => c.id === id)?.name || '',
    items: () => {
      const settings = channels(ctx);
      const channel = settings.channels.find(c => c.id === id);
      if (!channel) return [];
      const testing = async () => {
        page.message = { code: codes.hint, text: t('正在测试 {0}…', channel.name) };
        panel.draw();
        page.message = await check(ctx, channel, fn => panel.ask(fn));
      };
      return [
        ...(channel.id === settings.activeId ? [] : [{
          label: t('改用这个通道'), hint: t('之后的提问使用 {0}', channel.model),
          run: () => {
            ctx.agent.configure({ op: 'use', id: channel.id });
            page.message = { code: codes.success, text: t('✔ 已改用 {0}', channel.name) };
            panel.note(t('模型已改用 {0}', channel.name));
          },
        }]),
        { label: t('测试连接'), hint: t('发一个很小的请求，确认地址、密钥和工具调用都可用'), run: testing },
        {
          label: t('思考强度'), value: effortLabel(channel.effort), hint: t('越高思考越充分，也更慢、消耗更多 tokens。默认由服务决定'),
          view: () => ({
            title: t('思考强度'),
            items: () => EFFORTS().map(([value, label]) => ({
              label, value: value === (channel.effort || '') ? t('正在使用') : '', valueCode: codes.accent,
              run: () => {
                ctx.agent.configure({ op: 'save', channel: { id: channel.id, name: channel.name, baseUrl: channel.baseUrl, model: channel.model, effort: value } });
                panel.back();
                panel.view.message = { code: codes.success, text: t('✔ 思考强度已改为 {0}', label) };
              },
            })),
          }),
        },
        {
          label: t('删除通道'), hint: t('删除后需要重新填写地址和密钥'),
          view: () => ({
            title: t('删除'),
            items: () => [
              { label: t('删除「{0}」', channel.name), valueCode: codes.danger, run: () => {
                ctx.agent.configure({ op: 'remove', id: channel.id });
                panel.note(t('已删除模型通道 {0}', channel.name));
                panel.back(); panel.back();
                panel.view.message = { code: codes.success, text: t('✔ 已删除 {0}', channel.name) };
              } },
              { label: t('取消'), run: () => panel.back() },
            ],
          }),
        },
      ];
    },
  };
  return page;
}

module.exports = {
  name: 'model',
  group: () => t('连接'),
  title: () => t('模型'),
  hint: () => t('切换、添加、测试或删除模型通道'),
  summary: ctx => {
    const settings = channels(ctx);
    return settings.channels.find(c => c.id === settings.activeId)?.name || t('未配置');
  },
  view: (ctx, panel) => {
    const page = {
      title: t('模型'),
      items: () => {
        const settings = channels(ctx);
        return [
          ...settings.channels.map(c => ({
            label: c.name,
            value: c.keyBroken ? t('密钥无法读取') : c.id === settings.activeId ? t('正在使用') : '',
            valueCode: c.keyBroken ? codes.warning : c.id === settings.activeId ? codes.accent : codes.muted,
            hint: `${c.baseUrl} · ${c.model}`,
            view: () => channelView(ctx, panel, c.id),
          })),
          {
            label: t('添加通道…'), hint: t('支持工具调用的模型均可：OpenAI 兼容、Anthropic 或 Responses 格式'),
            run: async () => {
              const channel = await panel.ask(() => add(ctx));
              if (!channel) return;
              panel.note(t('已添加模型通道 {0}', channel.name));
              page.message = { code: codes.hint, text: t('正在测试 {0}…', channel.name) };
              panel.draw();
              page.message = await check(ctx, channel, fn => panel.ask(fn));
            },
          },
        ];
      },
    };
    return page;
  },
  add, test, check,
};
