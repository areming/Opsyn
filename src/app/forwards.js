// Port forwarding of one host: the saved ones with a switch each, and a form to add or change one.
// The connections themselves live in the main process (src/forwards.cjs).
import { tr } from './i18n.mjs';
import { api, html, raw, ico, render, $, on, dialog, confirm, message } from './ui.js';

const AUTH_FAILURE = /authentication|认证|密码|passphrase|All configured authentication methods failed/i;
const SERVER_ITSELF = '127.0.0.1';

// How many are on, for the host card.
export const forwardsOn = (state, hostId) => Object.values(state.forwards?.[hostId] || {}).filter(f => f.state === 'on').length;

export function openForwards(app, hostId) {
  const { store } = app;
  const hostNow = () => store.get().hosts.find(h => h.id === hostId);
  const saved = () => hostNow()?.forwards || [];
  const live = id => store.get().forwards?.[hostId]?.[id] || { state: 'off', port: 0, problem: '' };
  let editing = saved().length ? null : 'new';   // the form: an id, 'new', or closed
  // Said inside the dialog: a toast would be behind it.
  let body = null, saving = false, problem = '', copied = '';
  const attempt = async action => { problem = ''; try { await action(); return true; } catch (error) { problem = message(error); draw(); return false; } };

  const target = f => (f.remoteHost === SERVER_ITSELF ? tr('服务器的 {0} 端口', f.remotePort) : `${f.remoteHost}:${f.remotePort}`);
  function row(f) {
    const now = live(f.id), isOn = now.state === 'on', busy = now.state === 'connecting';
    const name = f.name || target(f);
    const here = isOn ? `127.0.0.1:${now.port}` : f.localPort ? `127.0.0.1:${f.localPort}` : tr('本机自动端口');
    return html`
      <li class="row forward-row" data-forward="${f.id}">
        <input class="switch" type="checkbox" role="switch" data-toggle="${f.id}" aria-label="${tr('转发 {0}', name)}" ${now.state !== 'off' ? raw('checked') : ''} ${busy ? raw('aria-busy="true"') : ''}>
        <span class="row-main">
          <span class="row-title">${name}</span>
          <span class="row-meta">${busy ? tr('连接中…') : html`<span class="mono" translate="no">${here}</span> → ${target(f)}`}</span>
          <span role="status">${now.problem ? html`<span class="forward-problem" data-tone="${isOn ? 'warning' : 'danger'}">${ico(isOn ? 'status-warning' : 'status-error', 'sm')}<span>${now.problem}</span></span>` : ''}</span>
        </span>
        <span class="forward-tools">
          ${isOn ? html`
            <button class="btn btn-icon btn-sm btn-ghost" type="button" data-copy="${now.port}" data-of="${f.id}" aria-label="${tr('复制 {0} 的本机地址', name)}" data-tip="${copied === f.id ? tr('已复制地址') : tr('复制地址')}">${ico(copied === f.id ? 'check' : 'copy', 'sm')}</button>
            <button class="btn btn-icon btn-sm btn-ghost" type="button" data-open="${f.id}" aria-label="${tr('在浏览器打开 {0}', name)}" data-tip="${tr('在浏览器打开')}">${ico('external', 'sm')}</button>` : ''}
          <button class="btn btn-icon btn-sm btn-ghost" type="button" data-change="${f.id}" aria-label="${tr('编辑 {0}', name)}" data-tip="${tr('编辑')}">${ico('edit', 'sm')}</button>
          <button class="btn btn-icon btn-sm btn-ghost btn-danger-ghost" type="button" data-drop-forward="${f.id}" aria-label="${tr('删除 {0}', name)}" data-tip="${tr('删除')}">${ico('trash', 'sm')}</button>
        </span>
      </li>`;
  }
  function form(f) {
    return html`
      <div class="forward-form" id="fw-form" data-key="${editing}" role="group" aria-label="${f ? tr('编辑端口转发') : tr('添加端口转发')}">
        <div class="field-row forward-fields">
          <div class="field">
            <label class="field-label" for="fw-remote">${tr('服务器端口')}</label>
            <input class="input mono num" id="fw-remote" inputmode="numeric" value="${f?.remotePort || ''}" placeholder="${tr('例如 3306…')}" required pattern="[0-9]{1,5}" autocomplete="off">
          </div>
          <div class="field">
            <label class="field-label" for="fw-local">${tr('本机端口')}<span class="optional">${tr('可选')}</span></label>
            <input class="input mono num" id="fw-local" inputmode="numeric" value="${f?.localPort || ''}" placeholder="${tr('自动')}" pattern="[0-9]{0,5}" autocomplete="off">
          </div>
          <div class="field">
            <label class="field-label" for="fw-name">${tr('名称')}<span class="optional">${tr('可选')}</span></label>
            <input class="input" id="fw-name" value="${f?.name || ''}" maxlength="60" placeholder="${tr('例如 数据库…')}" autocomplete="off">
          </div>
          <div class="field">
            <label class="field-label" for="fw-host" data-tip="${tr('端口在服务器所在内网的另一台机器上时，填那台机器的地址')}">${tr('目标地址')}<span class="optional">${tr('可选')}</span></label>
            <input class="input mono" id="fw-host" value="${f && f.remoteHost !== SERVER_ITSELF ? f.remoteHost : ''}" placeholder="${tr('服务器本身')}" spellcheck="false" autocomplete="off">
          </div>
        </div>
        <div class="btn-group forward-actions">
          ${saved().length ? html`<button class="btn" type="button" data-form-cancel>${tr('取消')}</button>` : ''}
          <button class="btn btn-primary" type="button" data-form-save ${saving ? raw('disabled') : ''}>${f ? tr('保存') : tr('添加并开启')}</button>
        </div>
      </div>`;
  }
  function draw() {
    if (!body) return;
    const list = saved();
    if (editing && editing !== 'new' && !list.some(f => f.id === editing)) editing = null;
    render(body, html`
      <p class="text-muted">${tr('把服务器上的端口接到这台电脑，只有本机能访问，例如用本机软件连接不对外开放的数据库。')}</p>
      ${list.length ? html`<ul class="list" aria-label="${tr('端口转发')}">${list.map(row)}</ul>` : ''}
      ${editing ? form(list.find(f => f.id === editing)) : html`<div><button class="btn btn-ghost btn-sm" type="button" data-form-new>${ico('plus', 'sm')}${tr('添加端口转发')}</button></div>`}
      <div role="alert">${problem ? html`<p class="field-error">${ico('status-error', 'sm')}${problem}</p>` : ''}</div>
      <span class="visually-hidden" role="status">${copied ? tr('已复制地址') : ''}</span>`);
    for (const toggle of body.querySelectorAll('[data-toggle]')) toggle.checked = live(toggle.dataset.toggle).state !== 'off';   // as it is, not as clicked
  }

  async function start(id, retry = {}) {
    const credentials = await app.credentials(hostId, retry);
    if (!credentials) return draw();
    try { await api.startForward(hostId, id, credentials); }
    catch (error) {
      const text = message(error);
      if (AUTH_FAILURE.test(text)) return start(id, { force: true, reason: tr('登录失败，请检查后重试。') });
      draw();   // the reason is in its row
    }
  }
  async function save() {
    const value = id => $('#' + id, body).value.trim();
    for (const input of body.querySelectorAll('#fw-form input')) if (!input.reportValidity()) return;
    const id = editing === 'new' ? 'f' + crypto.randomUUID() : editing;
    const entry = { id, name: value('fw-name'), remoteHost: value('fw-host'), remotePort: value('fw-remote'), localPort: value('fw-local') };
    const wasOn = editing !== 'new' && live(id).state !== 'off';
    saving = true;
    const ok = await attempt(async () => {
      const list = saved();
      const hosts = await api.saveForwards(hostId, editing === 'new' ? [...list, entry] : list.map(f => (f.id === id ? entry : f)));
      const startNow = editing === 'new' || wasOn;
      editing = null;
      store.set({ hosts });
      if (startNow && live(id).state === 'off') start(id);   // a changed one was stopped by saving it
    });
    saving = false;
    draw();
    if (ok) $('[data-form-new]', body)?.focus();   // the form and the button that had the focus are gone
  }

  return dialog({
    icon: 'forward', title: tr('{0} 的端口转发', hostNow().name), wide: true,
    body: html`<div class="forwards" id="forwards"></div>`,
    actions: [{ label: tr('完成'), value: 'cancel' }],
    onOpen: element => {
      body = $('#forwards', element);
      draw();
      $('#fw-remote', body)?.focus();
      const leave = store.subscribe(draw);
      element.addEventListener('close', () => { leave?.(); body = null; });
      body.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || !event.target.closest('#fw-form') || event.target.tagName !== 'INPUT') return;
        event.preventDefault();
        save();
      });
      body.addEventListener('change', event => {
        const id = event.target.dataset?.toggle;
        if (!id) return;
        if (event.target.checked) start(id); else attempt(() => api.stopForward(hostId, id));
      });
      on(body, 'click', '[data-form-new]', () => { editing = 'new'; problem = ''; draw(); $('#fw-remote', body)?.focus(); });
      on(body, 'click', '[data-form-cancel]', () => { editing = null; problem = ''; draw(); $('[data-form-new]', body)?.focus(); });
      on(body, 'click', '[data-form-save]', save);
      on(body, 'click', '[data-change]', (_e, button) => { editing = button.dataset.change; draw(); $('#fw-remote', body)?.focus(); });
      on(body, 'click', '[data-copy]', (_e, button) => attempt(async () => {
        await api.writeClipboard('127.0.0.1:' + button.dataset.copy);
        const id = copied = button.dataset.of;
        draw();
        setTimeout(() => { if (copied === id) { copied = ''; draw(); } }, 1500);
      }));
      on(body, 'click', '[data-open]', (_e, button) => attempt(() => api.openForward(hostId, button.dataset.open)));
      on(body, 'click', '[data-drop-forward]', async (_e, button) => {
        const id = button.dataset.dropForward, f = saved().find(x => x.id === id);
        const ok = await confirm({ title: tr('删除端口转发“{0}”？', f.name || target(f)), text: live(id).state === 'on' ? tr('正在通过它的连接会断开，服务器上的内容不受影响。') : tr('只删除这条设置，服务器上的内容不受影响。'), action: tr('删除端口转发') });
        if (!ok || !body) return;
        if (await attempt(async () => store.set({ hosts: await api.saveForwards(hostId, saved().filter(x => x.id !== id)) }))) {
          if (!saved().length) editing = 'new';
          draw();
          $(editing ? '#fw-remote' : '[data-form-new]', body)?.focus();
        }
      });
    },
  });
}
