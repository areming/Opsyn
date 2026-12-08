// 设置: opsyn's own settings. This test build: the language.
const { t, getLanguage } = require('../i18n.cjs');
const { codes } = require('../style.cjs');

const LANGUAGES = () => [['system', t('跟随系统（$LANG）')], ['zh', '中文'], ['en', 'English']];
const languageName = ctx => LANGUAGES().find(([value]) => value === (ctx.config.get('language') || 'system'))[1];

function languageView(ctx, panel) {
  return {
    title: t('界面语言'),
    items: () => LANGUAGES().map(([value, label]) => {
      const current = (ctx.config.get('language') || 'system') === value;
      return {
        label, value: current ? '✔' : '', valueCode: codes.accent,
        run: () => {
          if (current) return panel.back();
          ctx.config.set('language', value);
          panel.note(t('界面语言改为 {0}，重新运行 opsyn 后生效', label));
          panel.back();
          panel.view.message = { code: codes.success, text: t('✔ 已保存，重新运行 opsyn 后生效') };
        },
      };
    }),
  };
}

module.exports = {
  name: 'config',
  aliases: ['settings'],
  title: () => t('设置'),
  hint: () => t('界面语言'),
  summary: ctx => languageName(ctx),
  view: (ctx, panel) => ({
    title: t('设置'),
    items: () => [{ label: t('界面语言'), value: languageName(ctx), hint: t('默认跟随系统的 $LANG'), view: () => languageView(ctx, panel) }],
  }),
};
