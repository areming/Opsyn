// 这个对话的主机 (/hosts), typed in a conversation of 助手: its machines, each with how opsyn signs in
// and its safety level, and more of them. Once the conversation has started hosts can only be added.
// At the shell prompt "#/hosts" is the 主机 page.
const { t } = require('../i18n.cjs');
const { codes } = require('../style.cjs');
const { SAFETY } = require('../target.cjs');
const host = require('./host.cjs');

const STATE = () => ({ checking: t('检查登录…'), ready: t('准备就绪'), password: t('需要密码'), unknown: t('首次连接') });

function machines(ctx, panel) {
  const now = () => ctx.assistant.chatting || { hostIds: [], id: null };
  const find = id => { try { return ctx.hosts.get(id); } catch { return null; } };
  const address = h => (h.local ? t('运行 opsyn 的这台机器') : `${h.username ? h.username + '@' : ''}${h.address}${Number(h.port) && Number(h.port) !== 22 ? ':' + h.port : ''}`);
  const name = h => (h.local ? ctx.info().machine || h.name : h.name);
  const one = h => ({
    title: name(h),
    items: () => [
      host.levelItem(ctx, panel, h),
      ...(now().id || now().hostIds.length < 2 ? [] : [{
        label: t('移出这个对话'), hint: t('对话还没开始，可以移出'),
        run: () => { ctx.assistant.setHosts(now().hostIds.filter(id => id !== h.id)); panel.back(); },
      }]),
    ],
  });
  const page = {
    title: t('这个对话的主机'),
    keys: t('↑↓ 选择 · ↵ 打开 · Esc 返回对话'),
    items: () => [
      ...now().hostIds.map(id => {
        const h = find(id);
        if (!h) return { label: id, value: t('已不在 ~/.ssh/config 中'), valueCode: codes.warning };
        const state = ctx.signin.state(id);
        const level = (SAFETY()[h.securityLevel] || SAFETY().standard).split(' · ')[0];
        return {
          label: name(h),
          parts: [[codes.muted, address(h) + ' · '], [state?.state === 'ready' ? codes.success : state?.state === 'checking' ? codes.hint : codes.warning, state?.text || STATE()[state?.state] || t('检查登录…')], [codes.muted, ' · ' + level]],
          hint: now().id ? t('↵ 安全级别。对话开始后只能增加主机，不能移出') : t('↵ 安全级别，或移出这个对话'),
          view: () => one(h),
        };
      }),
      { label: t('加主机…'), gap: true, hint: t('选择更多主机加入这个对话'), view: () => require('./assistant.cjs').addHosts(ctx, panel, now()) },
    ],
  };
  for (const id of now().hostIds) {
    const h = find(id);
    if (h && ctx.signin.state(id)?.state !== 'ready') ctx.signin.check(h).then(() => { if (!panel.closed && !panel.busy && panel.view === page) panel.draw(); }, () => {});
  }
  return page;
}

module.exports = {
  name: 'hosts',
  hidden: true,
  group: () => t('对话'),
  title: () => t('对话的主机'),
  hint: () => t('在助手的对话里使用：查看这个对话的主机，增加主机'),
  view: (ctx, panel) => (ctx.assistant.chatting ? machines(ctx, panel) : host.view(ctx, panel)),
};
