// /config: opsyn's own settings. This test build: the language.
const { t } = require('../i18n.cjs');
const { choose, sgr } = require('../prompt.cjs');

module.exports = {
  name: 'config',
  summary: () => t('设置：界面语言'),
  async run(ctx) {
    const current = ctx.config.get('language') || 'system';
    const values = ['system', 'zh', 'en'];
    const index = await choose(ctx.keys, {
      title: t('界面语言'),
      options: [{ label: t('跟随系统（$LANG）') }, { label: '中文' }, { label: 'English' }],
      index: Math.max(0, values.indexOf(current)),
    });
    if (index === null || values[index] === current) return;
    ctx.config.set('language', values[index]);
    ctx.out(sgr('2', t('  已保存，重新运行 opsyn 后生效')) + '\r\n');
  },
};
