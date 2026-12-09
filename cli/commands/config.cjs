// 设置: opsyn's own settings — theme, animation, language.
const { t } = require('../i18n.cjs');
const { codes, applyTheme } = require('../style.cjs');

const LANGUAGES = () => [['system', t('跟随系统（$LANG）')], ['zh', '中文'], ['en', 'English']];
const languageName = ctx => LANGUAGES().find(([value]) => value === (ctx.config.get('language') || 'system'))[1];

const themeLabel = ctx => {
  const { THEMES } = require('../welcome.cjs');
  return THEMES(ctx).find(([value]) => value === (ctx.config.get('theme') || 'auto'))[1];
};

// A page of choices, one of them current (✔). save(value, label) when another is chosen.
function choices(panel, title, list, current, save, focus) {
  return {
    title,
    index: Math.max(0, list.findIndex(([value]) => value === current())),
    onBack: focus ? () => { focus(current()); panel.stack.pop(); panel.focusChosen(); panel.draw(); } : undefined,
    items: () => list.map(([value, label, hint]) => {
      const chosen = current() === value;
      return {
        label, hint, value: chosen ? '✔' : '', valueCode: codes.accent,
        focus: focus ? () => focus(value) : undefined,
        run: () => {
          if (!chosen) save(value, label);
          panel.back();
        },
      };
    }),
  };
}

function themeView(ctx, panel) {
  const { THEMES, themeFor } = require('../welcome.cjs');
  const current = () => ctx.config.get('theme') || 'auto';
  return choices(panel, t('主题'), THEMES(ctx), current, (value, label) => {
    ctx.config.set('theme', value);
    panel.note(t('主题改为 {0}', label));
  }, value => applyTheme(themeFor(ctx, value)));
}

function motionView(ctx, panel) {
  const list = [['on', t('开'), t('启动时写出字标，选择时淡入')], ['off', t('关'), t('所有界面立即显示')]];
  const current = () => (ctx.config.get('motion') === false ? 'off' : 'on');
  return choices(panel, t('动效'), list, current, (value, label) => {
    ctx.config.set('motion', value === 'on');
    panel.note(t('动效改为 {0}', label));
  });
}

function languageView(ctx, panel) {
  const current = () => ctx.config.get('language') || 'system';
  return choices(panel, t('界面语言'), LANGUAGES().map(([value, label]) => [value, label, '']), current, (value, label) => {
    ctx.config.set('language', value);
    panel.note(t('界面语言改为 {0}，重新运行 opsyn 后生效', label));
  });
}

module.exports = {
  name: 'config',
  group: () => t('通用'),
  aliases: ['settings', 'theme'],
  title: () => t('设置'),
  hint: () => t('主题、动效和界面语言'),
  summary: ctx => themeLabel(ctx),
  view: (ctx, panel) => ({
    title: t('设置'),
    items: () => [
      { label: t('主题'), value: themeLabel(ctx), hint: t('深色、浅色，或跟随终端的背景色'), view: () => themeView(ctx, panel) },
      { label: t('动效'), value: ctx.config.get('motion') === false ? t('关') : t('开'), hint: t('启动时写出字标，选择时淡入'), view: () => motionView(ctx, panel) },
      { label: t('界面语言'), value: languageName(ctx), hint: t('默认跟随系统的 $LANG，重新运行 opsyn 后生效'), view: () => languageView(ctx, panel) },
    ],
  }),
};
