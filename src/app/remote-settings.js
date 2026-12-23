// Settings → 远程控制: the bot's token, binding the person's chat account (QR code or link), and which
// hosts can be worked on from there. The rules are in src/remote.cjs.
import { tr, LOCALE } from './i18n.mjs';
import { api, html, raw, ico, on, confirm, dialog, toast, fail, copied, sectionRows } from './ui.js';
import { groupHosts } from './host-order.mjs';

const STATES = { online: [tr('已连接'), 'connected'], connecting: [tr('连接中…'), 'connecting'], offline: [tr('连不上，正在自动重试'), 'failed'], conflict: [tr('被占用'), 'failed'], replaced: [tr('已在别处启用'), 'failed'], refused: [tr('令牌无效'), 'failed'], off: [tr('已关闭'), 'disconnected'] };
const TIME = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat(LOCALE, { year: 'numeric', month: 'numeric', day: 'numeric' });

export function createRemoteSection(element, app, redraw) {
  const { store } = app;
  let info = null, connecting = false, changing = false, binding = null;
  const load = async () => { try { info = await api.remoteInfo(); } catch (error) { fail(error); } };
  const take = next => { info = next; redraw(); };

  function tokenForm() {
    return html`
      <form class="card settings-card" data-form="remote" autocomplete="off">
        <div class="field">
          <label class="field-label" for="r-token">${tr('机器人令牌')}</label>
          <input class="input mono" id="r-token" name="token" type="password" required autocomplete="off" spellcheck="false" placeholder="123456789:AA…" aria-describedby="r-token-help">
          <p class="field-help" id="r-token-help">${tr('在 Telegram 里打开 @BotFather，发送 /newbot 并按提示起名，把它给出的令牌粘贴到这里。每台电脑各用一个机器人；令牌用系统加密保存在本机。')}</p>
        </div>
        <div class="btn-group settings-actions">
          <button class="btn" type="button" data-action="remote-botfather">${ico('external', 'sm')}${tr('打开 @BotFather')}</button>
          ${changing ? html`<button class="btn" type="button" data-action="remote-keep">${tr('取消')}</button>` : ''}
          <button class="btn btn-primary" type="submit" ${connecting ? raw('disabled aria-busy="true"') : ''}>${connecting ? tr('正在连接…') : tr('连接')}</button>
        </div>
      </form>`;
  }

  function rows() {
    const [word, tone] = STATES[info.state] || STATES.off, ready = info.hosts.filter(id => !info.blocked[id]).length, { owner, bot } = info;
    return html`
      <div class="card settings-card">
        <div class="setting">
          <label class="setting-text" for="s-remote-on"><span>${tr('开启')}</span><span class="text-xs ${info.error ? 'text-danger' : 'text-muted'}" aria-live="polite">${info.error || tr('电脑关机、睡眠或 Opsyn 退出时不在线')}</span></label>
          <input class="switch" type="checkbox" role="switch" id="s-remote-on" ${info.enabled ? raw('checked') : ''}>
        </div>
        <div class="setting">
          <span class="setting-text"><span>${tr('机器人')}</span><span class="text-xs text-muted"><span class="status" data-state="${tone}"><span class="dot"></span>${word}</span> · <span translate="no">@${bot?.username || ''}</span></span></span>
          <div class="btn-group">
            ${info.state === 'replaced' ? html`<button class="btn btn-sm btn-primary" type="button" data-action="remote-take">${tr('在这台电脑上使用')}</button>` : ''}
            <button class="btn btn-sm" type="button" data-action="remote-change">${tr('更换令牌')}</button>
            <button class="btn btn-sm btn-ghost" type="button" data-action="remote-forget">${ico('trash', 'sm')}${tr('移除')}</button>
          </div>
        </div>
        ${info.enabled ? html`
          <div class="setting">
            <span class="setting-text"><span>${tr('绑定的账号')}</span><span class="text-xs text-muted">${owner ? html`${owner.name}${owner.username ? html` <span translate="no">@${owner.username}</span>` : ''} · ${tr('{0} 绑定', DAY.format(new Date(owner.at)))}` : tr('未绑定，机器人不会理会任何人')}</span></span>
            <div class="btn-group">
              ${owner ? html`<button class="btn btn-sm btn-ghost" type="button" data-action="remote-unbind">${tr('解除绑定')}</button>` : ''}
              <button class="btn btn-sm ${owner ? '' : 'btn-primary'}" type="button" data-action="remote-bind">${owner ? tr('换绑…') : tr('绑定…')}</button>
            </div>
          </div>
          <div class="setting">
            <span class="setting-text"><span>${tr('可以操作的主机')}</span><span class="text-xs text-muted">${info.hosts.length ? tr('已选 {0} 台', info.hosts.length) + (ready < info.hosts.length ? tr('，其中 {0} 台需要先保存密码并连接一次', info.hosts.length - ready) : '') : tr('还没有选择，暂时不能远程操作')}</span></span>
            <button class="btn btn-sm ${owner && !info.hosts.length ? 'btn-primary' : ''}" type="button" data-action="remote-hosts">${tr('选择主机…')}</button>
          </div>
          ${links()}` : ''}
      </div>`;
  }

  const section = () => !info ? '' : html`
    <section class="settings-section" id="settings-remote" aria-labelledby="s-remote">
      <header><h2 class="title-lg" id="s-remote">${tr('远程控制')}</h2><p class="text-muted">${tr('不在电脑前时，用 Telegram 给助手布置任务、看汇报、批准有风险的步骤')}</p></header>
      ${info.hasToken && !changing ? rows() : tokenForm()}
      <p class="text-xs text-muted">${tr('任务内容和汇报会经过 Telegram 的服务器，机器人聊天不是端到端加密；密码、私钥和常见令牌会先隐藏。')}</p>
    </section>`;

  // The ways a task needs, one line each; tried when asked.
  function links() {
    const { links: last, checking } = info, row = (what, item) => html`<li data-state="${item.ok ? 'pass' : 'fail'}">${ico(item.ok ? 'check' : 'close', 'sm')}<span>${what}<span class="${item.ok ? 'text-muted' : 'text-danger'} text-xs"> ${item.ok ? (item.ms === undefined ? '' : tr('{0} 秒', (item.ms / 1000).toFixed(1))) : item.error}</span></span></li>`;
    return html`
      <div class="setting">
        <span class="setting-text"><span>${tr('链路')}</span><span class="text-xs text-muted" aria-live="polite">${checking ? tr('正在检查…') : last ? tr('{0} 检查', TIME.format(new Date(last.at))) : tr('检查模型和选中的主机现在能不能连上')}</span></span>
        <button class="btn btn-sm" type="button" data-action="remote-check" ${checking ? raw('disabled aria-busy="true"') : ''}>${tr('检查')}</button>
      </div>
      ${last ? html`<ul class="checks remote-links">
        ${row('Telegram', { ok: info.state === 'online', error: (STATES[info.state] || STATES.off)[0] })}
        ${row(last.model.name ? tr('模型 {0}', last.model.name) : tr('模型'), last.model)}
        ${last.hosts.map(h => row(h.name, h))}
      </ul>` : ''}`;
  }

  async function bind() {
    let made;
    try { made = await api.remotePair(); } catch (error) { return fail(error); }
    const size = Math.sqrt(made.qr.length), path = [...made.qr].map((dot, i) => dot === '1' ? `M${i % size} ${Math.floor(i / size)}h1v1h-1z` : '').join('');
    await dialog({
      icon: 'link', title: tr('绑定 Telegram'),
      body: html`
        <div class="bind">
          <svg class="qr" viewBox="-3 -3 ${size + 6} ${size + 6}" role="img" aria-label="${tr('绑定二维码')}" shape-rendering="crispEdges"><path d="${path}"/></svg>
          <div class="bind-text">
            <p>${tr('用你的手机扫码，在打开的 Telegram 聊天里点“开始”。之后这个机器人只听你的账号，其他人发消息不会得到回应。')}</p>
            <p class="text-muted">${tr('电脑上装了 Telegram，也可以直接打开链接。')}</p>
            <div class="btn-group">
              <button class="btn btn-sm" type="button" data-bind="open">${ico('external', 'sm')}${tr('打开链接')}</button>
              <button class="btn btn-sm" type="button" data-bind="copy">${ico('copy', 'sm')}${tr('复制链接')}</button>
            </div>
            <p class="field-help">${tr('10 分钟内有效，只能用一次，请勿转发。绑定后，这个账号可以操作选中的主机，包括批准有风险的步骤；建议给 Telegram 开启两步验证。')}</p>
          </div>
        </div>`,
      actions: [{ label: tr('取消'), value: 'cancel' }],
      onOpen: box => {
        binding = box;
        on(box, 'click', '[data-bind="open"]', () => api.remoteOpen('bind').catch(fail));
        on(box, 'click', '[data-bind="copy"]', (_e, button) => api.writeClipboard(made.pairing.link).then(() => copied(button)).catch(fail));
      },
    });
    if (binding) { binding = null; api.remoteCancelPair().catch(() => {}); }   // closed without being used: the code ends with it
  }

  async function pickHosts() {
    const { hosts, preferences } = store.get();
    const { value, form } = await dialog({
      icon: 'host', title: tr('可以远程操作的主机'),
      body: html`<p class="text-muted">${tr('没有选中的主机在聊天里看不到，也不能操作。')}</p><ul class="list import-list">${sectionRows(groupHosts(hosts, preferences.hostOrder, preferences.groupOrder), h => html`
        <li class="row"><label class="check import-check"><input type="checkbox" name="host" value="${h.id}" ${info.hosts.includes(h.id) ? raw('checked') : ''}><span class="row-main"><span class="row-title">${h.name}</span><span class="row-meta">${info.blocked[h.id] ? html`<span data-tip="${info.blocked[h.id]}">${tr('需要先在电脑上连接一次')}</span>` : html`<span class="mono">${h.address}</span>`}</span></span></label></li>`)}</ul>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('保存'), value: 'ok', tone: 'primary' }],
    });
    if (value !== 'ok') return;
    try { take(await api.remoteHosts([...form.querySelectorAll('input[name="host"]:checked')].map(i => i.value))); toast(tr('已保存'), { tone: 'success' }); } catch (error) { fail(error); }
  }

  on(element, 'submit', '[data-form="remote"]', async (event, form) => {
    event.preventDefault();
    if (connecting) return;
    connecting = true;
    const token = form.elements.token.value;
    redraw();
    try { info = await api.remoteToken(token); changing = false; toast(tr('已连接机器人 @{0}', info.bot.username), { tone: 'success' }); }
    catch (error) { fail(error); }
    connecting = false;
    redraw();
    element.querySelector(info.hasToken && !changing ? '[data-action="remote-bind"]' : '#r-token')?.focus();
  });
  element.addEventListener('change', async event => {
    if (event.target.id !== 's-remote-on') return;
    try { info = await api.remoteEnable(event.target.checked); } catch (error) { fail(error); }
    redraw();
  });
  const act = (name, run) => on(element, 'click', `[data-action="remote-${name}"]`, run);
  act('botfather', () => api.remoteOpen('botfather').catch(fail));
  act('change', () => { changing = true; redraw(); element.querySelector('#r-token')?.focus(); });
  act('keep', () => { changing = false; redraw(); });
  act('take', async () => { try { take(await api.remoteEnable(true)); } catch (error) { fail(error); } });
  act('check', async () => {
    info = { ...info, checking: true };
    redraw();
    try { await api.remoteCheck(); } catch (error) { fail(error); }
    await load();
    redraw();
  });
  act('bind', bind);
  act('hosts', pickHosts);
  act('unbind', async () => {
    if (!await confirm({ icon: 'link', title: tr('解除绑定？'), text: tr('{0} 不能再通过 Telegram 操作 Opsyn。正在进行的任务不受影响。', info.owner.name), action: tr('解除绑定') })) return;
    try { take(await api.remoteUnbind()); } catch (error) { fail(error); }
  });
  act('forget', async () => {
    if (!await confirm({ title: tr('移除这个机器人？'), text: tr('保存的令牌和绑定会一起删除，正在进行的任务不受影响。机器人本身可以在 @BotFather 里删除。'), action: tr('移除') })) return;
    try { take(await api.remoteForget()); } catch (error) { fail(error); }
  });
  app.on('remote', async event => {
    if (event.bound !== undefined) { const box = binding; binding = null; box?.close(); toast(tr('已绑定 {0}', event.bound), { tone: 'success' }); }
    await load();
    if (!element.closest('[hidden]') && element.isConnected && !connecting) redraw();
  });
  return { load, section };
}
