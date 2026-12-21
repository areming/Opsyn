// The first run: two steps before the home page, each with a way to skip.
//   1 主题 — follow the terminal, dark or light; moving the choice recolours the page at once
//   2 模型 — keep the model already set up (the data folder may have one), or add one and test it
// Then the home page, focused on 开始. Both can be changed later (设置 › 主题, 模型); Esc on the
// first step skips the setup.
const { t } = require('./i18n.cjs');
const { codes, applyTheme } = require('./style.cjs');
const { header, WIDTH } = require('./banner.cjs');
const { row } = require('../src/app/term-text.mjs');
const { sleep } = require('./panel.cjs');
const model = require('./commands/model.cjs');

const THEMES = ctx => [
  ['auto', t('跟随终端'), t('按终端的背景色选择，当前为{0}', ctx.detectedTheme === 'light' ? t('浅色') : t('深色'))],
  ['dark', t('深色'), t('适合深色背景的终端')],
  ['light', t('浅色'), t('适合浅色背景的终端')],
];
const themeFor = (ctx, value) => (value === 'auto' ? ctx.detectedTheme || 'dark' : value);

// The brand, a welcome, and a line of sample colours (the preview of the theme being chosen).
function brand(ctx, width, frame, sample) {
  const rows = header(ctx.info(), width, frame, { fields: false });
  rows.push('', row(width, [codes.strong, '  ' + t('欢迎使用 Opsyn')], [codes.hint, '  ' + t('先做两项简单的设置，之后随时可以修改')]));
  if (sample) rows.push(row(width, [codes.hint, '  ' + t('预览') + '  '], [codes.accent, 'opsyn'], [codes.hint, '  ·  '], [codes.success, '✔ ' + t('已完成')], [codes.hint, '  ·  '], [codes.warning, '! ' + t('需要确认')], [codes.hint, '  ·  '], [codes.danger, '✕ ' + t('失败')]));
  return rows;
}

function finish(ctx, panel, homePage, text) {
  ctx.config.set('setupDone', true);
  homePage.message = text ? { code: codes.success, text } : null;
  homePage.index = 0;
  panel.replace(homePage);
}

function themeStep(ctx, panel, homePage) {
  const saved = ctx.config.get('theme') || 'auto';
  const page = {
    title: t('主题'), step: '1/2',
    header: (width, frame) => brand(ctx, width, frame, !frame),
    intro: async p => {
      for (let reveal = 1; reveal <= WIDTH && !p.skip; reveal++) { p.draw({ reveal, fade: 0 }); await sleep(26); }
      for (const fade of [0.25, 0.5, 0.75]) { if (p.skip) break; p.draw({ reveal: WIDTH, fade }); await sleep(52); }
    },
    keys: t('↑↓ 选择，立即预览 · ↵ 下一步 · Esc 跳过设置'),
    onBack: () => { applyTheme(themeFor(ctx, ctx.config.get('theme') || 'auto')); finish(ctx, panel, homePage, ''); },
    index: Math.max(0, THEMES(ctx).findIndex(([value]) => value === saved)),
    items: () => THEMES(ctx).map(([value, label, hint]) => ({
      label, hint,
      focus: () => applyTheme(themeFor(ctx, value)),
      run: () => {
        ctx.config.set('theme', value);
        applyTheme(themeFor(ctx, value));
        panel.push(modelStep(ctx, panel, homePage));
      },
    })),
  };
  return page;
}

function modelStep(ctx, panel, homePage) {
  const done = () => finish(ctx, panel, homePage, t('✔ 设置完成。主题和模型可以在「设置」「模型」里修改'));
  const page = {
    title: t('模型'), step: '2/2',
    header: width => brand(ctx, width, null, false),
    keys: t('↑↓ 选择 · ↵ 确认 · Esc 上一步'),
    items: () => {
      const settings = ctx.agent.state().settings;
      const active = settings.channels.find(c => c.id === settings.activeId);
      const usable = active && !active.keyBroken;
      return [
        ...(usable ? [{ label: t('使用 {0}', active.name), hint: t('已配置的模型，{0}', active.model), run: done }] : []),
        {
          label: usable ? t('添加其他模型…') : t('添加模型…'),
          hint: t('支持工具调用的模型均可：OpenAI 兼容、Anthropic 或 Responses 格式'),
          run: async () => {
            const channel = await panel.ask(() => model.add(ctx));
            if (!channel) return;
            page.message = { code: codes.hint, text: t('正在测试 {0}…', channel.name) };
            panel.draw();
            page.message = await model.check(ctx, channel, fn => panel.ask(fn));
            page.index = 0;   // 使用 the new one
          },
        },
        ...(usable ? [] : [{ label: t('稍后再说'), hint: t('第一次用 # 提问时会再提示添加'), run: () => finish(ctx, panel, homePage, '') }]),
      ];
    },
  };
  return page;
}

// The first page of the setup; homePage is where it ends.
const first = (ctx, panel, homePage) => themeStep(ctx, panel, homePage);

module.exports = { first, themeFor, THEMES };
