// Opsyn 2.0 renderer entry: app shell, navigation, theme, prompts, command palette.
import { tr, LOCALE } from './i18n.mjs';
import { hydrateIcons, icon } from '../ui/icons.js';
import { api, html, raw, ico, render, $, $$, on, dialog, toast, fail, createStore, escape, setCollapsedGroups, brandMark, brandWordmark, hoverTips, pacedMotion } from './ui.js';
import { createHostsPage } from './hosts.js';
import { createTerminalPage } from './terminal.js';
import { createFilesPage } from './files.js';
import { createAssistantPage } from './assistant.js';
import { createSettingsPage, settingsSections } from './settings.js';
import { createTelemetry } from './telemetry.js';
import { MAC, keyLabel, mod } from './keys.mjs';
import { openHelp } from './guide.js';
import { canUpdateInApp, downloadPercent, startUpdate, restartToUpdate } from './update.js';

const PAGES = [
  { id: 'hosts', label: tr('主机'), icon: 'host' },
  { id: 'terminal', label: tr('终端'), icon: 'terminal' },
  { id: 'files', label: tr('文件'), icon: 'folder' },
  { id: 'assistant', label: tr('助手'), icon: 'assistant' },
];

const store = createStore({ hosts: [], forwards: {}, preferences: {}, page: 'hosts' });
const listeners = new Map();   // event type -> Set(handler)
const app = {
  store,
  api,
  navigate,
  hostLabel,
  credentials,
  credentialsFor,
  signsInAlone,
  forgetCredentials: hostIds => { for (const id of hostIds) for (const host of route(id)) sessionSecrets.delete(host.id); },
  on(type, handler) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(handler); },
  setPreferences,
};
app.telemetry = createTelemetry(app);

// The page's own static text (index.html) and language.
document.documentElement.lang = LOCALE;
for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = tr(node.textContent.trim());

// ---- shell ----------------------------------------------------------------------
function renderShell() {
  render($('#app'), html`
    <nav class="rail" aria-label="${tr('主导航')}">
      <div class="rail-brand"><a href="#hosts" data-page="hosts" data-tip="${tr('Opsyn · 回到主机')}">${brandMark(34, 'Opsyn')}</a></div>
      <div class="rail-nav">
        ${PAGES.map(p => html`<a class="rail-item" href="#${p.id}" data-page="${p.id}">${ico(p.icon)}${p.label}</a>`)}
      </div>
      <div class="rail-bottom">
        <a class="rail-item" href="#settings" data-page="settings">${ico('settings')}${tr('设置')}</a>
      </div>
    </nav>
    <header class="topbar">
      <span class="topbar-brand" translate="no">${brandWordmark(22)}</span>
      <h1 class="visually-hidden" id="page-title">${tr('主机')}</h1>
      <div class="toast-region" id="toasts" aria-live="polite"></div>
      <div class="global-search" id="global-search-box">
        ${ico('search', 'sm')}
        <input id="global-search" type="text" role="combobox" aria-controls="search-results" aria-expanded="false" aria-autocomplete="list" aria-keyshortcuts="${MAC ? 'Meta+K' : 'Control+K'}" aria-label="${tr('搜索主机或操作')}" placeholder="${tr('搜索主机或操作…')}" autocomplete="off" spellcheck="false">
        <kbd class="kbd">${keyLabel('Ctrl K')}</kbd>
      </div>
      <button class="btn btn-ghost btn-icon" type="button" id="help-button" aria-label="${tr('使用说明')}" data-tip="${tr('使用说明')}">${ico('question')}</button>
      <button class="btn btn-ghost btn-icon" type="button" id="theme-toggle"></button>
    </header>
    <main class="content" id="main">
      ${[...PAGES, { id: 'settings' }].map(p => html`<section class="view" id="view-${p.id}" data-view="${p.id}" hidden></section>`)}
    </main>`);
}

const pages = {};

function navigate(page, params) {
  if (!pages[page]) page = 'hosts';
  const previous = store.get().page;
  if (previous !== page) pages[previous]?.hide?.();
  for (const view of $$('.view')) view.hidden = view.dataset.view !== page;
  for (const item of $$('.rail-item')) {
    if (item.dataset.page === page) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  $('#page-title').textContent = page === 'settings' ? tr('设置') : PAGES.find(p => p.id === page).label;
  search.reset(page, previous !== page);
  store.set({ page });
  api.viewing(page).catch(() => {});
  if (location.hash !== '#' + page) history.replaceState(null, '', '#' + page);
  pages[page].show?.(params);
}

// ---- theme & preferences --------------------------------------------------------
function applyTheme() {
  const light = store.get().preferences.theme === 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  const palette = store.get().preferences.palette;
  if (palette && palette !== 'opsyn') document.documentElement.dataset.palette = palette; else delete document.documentElement.dataset.palette;
  const toggle = $('#theme-toggle');
  const label = light ? tr('切换到暗色主题') : tr('切换到亮色主题');
  toggle.innerHTML = icon(light ? 'moon' : 'sun');
  toggle.setAttribute('aria-label', label);
  toggle.dataset.tip = label;
}

async function setPreferences(patch) {
  try {
    const preferences = await api.savePreferences(patch);
    store.set({ preferences });
    applyTheme();
  } catch (error) { fail(error); }
}

// ---- hosts & credentials -----------------------------------------------------------
function hostLabel(id) {
  const host = store.get().hosts.find(h => h.id === id);
  return host ? host.name : tr('已删除的主机');
}

function route(hostId) {
  const hosts = store.get().hosts, chain = [];
  let current = hosts.find(h => h.id === hostId);
  while (current && chain.length < 8) {
    chain.unshift(current);
    current = current.jumpHostId ? hosts.find(h => h.id === current.jumpHostId) : null;
  }
  return chain;
}

// Whether credentials() would ask nothing: every password on the way is saved, or was typed since the app started.
function signsInAlone(hostId) {
  const hops = route(hostId);
  return hops.length > 0 && hops.every(h => h.auth !== 'password' || h.hasPassword || sessionSecrets.has(h.id));
}

// For several hosts; null: the person gave up. (A host deleted since is left to the main process: it takes
// it out of the conversation, or says so.)
async function credentialsFor(hostIds) {
  const result = {};
  for (const hostId of hostIds.filter(id => store.get().hosts.some(h => h.id === id))) {
    const entry = await credentials(hostId);
    if (!entry) return null;
    Object.assign(result, entry);
  }
  return result;
}

// Ask for whatever a connection route needs that is not saved: passwords or key passphrases.
// force: ask again even if a password is saved (after an authentication failure).
// Secrets typed but not saved are kept in memory for this app session, shared by the
// terminal, files and assistant, so one host is not asked for three times.
const sessionSecrets = new Map();   // host id -> { password } | { passphrase }
async function credentials(hostId, { force = false, reason = '' } = {}) {
  const result = {};
  for (const host of route(hostId)) {
    if (!force && sessionSecrets.has(host.id)) { result[host.id] = sessionSecrets.get(host.id); continue; }
    const needsPassword = host.auth === 'password' && (force || !host.hasPassword);
    const needsPassphrase = host.auth === 'key' && force;
    if (!needsPassword && !needsPassphrase) continue;
    const label = needsPassword ? tr('密码') : tr('私钥口令');
    if (!document.hasFocus()) api.showWindow().catch(() => {});   // asked from a pinned window: the question is here
    const { value, data } = await dialog({
      icon: 'key', title: tr('连接 {0}', host.name),
      body: html`
        ${reason ? html`<p class="field-error">${ico('status-error', 'sm')}${reason}</p>` : ''}
        <p class="text-muted mono">${host.username}@${host.address}${host.port !== 22 ? ':' + host.port : ''}</p>
        <div class="field">
          <label class="field-label" for="cred-secret">${label}</label>
          <input class="input" id="cred-secret" name="secret" type="password" autocomplete="off" ${needsPassword ? raw('required') : ''} autofocus>
        </div>
        ${needsPassword ? html`<label class="check"><input type="checkbox" name="remember" ${store.get().delegateOn ? raw('checked') : ''}><span data-tip="${tr('用系统加密保存在本机，不会上传。其他智能体派来的活要用保存的密码连接')}">${tr('记住密码')}</span></label>` : ''}`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('连接'), value: 'ok', tone: 'primary' }],
    });
    if (value !== 'ok') return null;
    if (needsPassword) {
      result[host.id] = { password: data.secret };
      if (!data.remember) sessionSecrets.set(host.id, result[host.id]);
      if (data.remember) {
        sessionSecrets.delete(host.id);   // one typed before (and refused) would be used instead of the saved one
        try {
          const { hasPassword, ...saved } = host;
          const hosts = await api.saveHost({ ...saved, password: data.secret, rememberPassword: true });
          store.set({ hosts });
        } catch (error) { fail(error); }
      }
    } else {
      result[host.id] = { passphrase: data.secret };
      sessionSecrets.set(host.id, result[host.id]);
    }
  }
  return result;
}

// ---- prompts from the main process (host keys, destructive confirmations) ----------
const openPrompts = new Map();
async function showPrompt({ id, options }) {
  const buttons = options.buttons || [tr('取消'), tr('确定')];
  const tone = options.type === 'warning' || options.type === 'error' ? 'danger' : 'primary';
  const { value } = await dialog({
    icon: tone === 'danger' ? 'status-warning' : 'shield', tone: tone === 'danger' ? 'danger' : 'accent', title: options.message,
    // One paragraph per line; fingerprints get their own monospace block so they can be compared.
    body: html`<div class="prompt-detail">${String(options.detail || '').split(/\n+/).filter(Boolean).map(line => /^(SHA256|MD5):/.test(line.trim())
      ? html`<code class="fingerprint">${line.trim()}</code>`
      : html`<p>${line}</p>`)}</div>`,
    actions: buttons.map((label, index) => ({
      label, value: String(index),
      tone: index === buttons.length - 1 && buttons.length > 1 ? tone : '',
    })),
    onOpen: element => openPrompts.set(id, element),
  });
  if (!openPrompts.delete(id)) return;   // already answered or timed out in the main process
  const index = Number(value);
  api.answerPrompt(id, Number.isInteger(index) ? index : 0).catch(() => {});
}

// What a server asks while signing in (a one-time code): its own words, set apart as such. The answer
// goes to that server only and is not kept.
async function showQuestion({ id, options: { host, title, text, questions, again } }) {
  if (!document.hasFocus()) api.showWindow().catch(() => {});
  const { value, data } = await dialog({
    icon: 'key', title: tr('登录 {0}', host.name),
    body: html`
      ${again ? html`<p class="field-error">${ico('status-error', 'sm')}${tr('服务器没有接受，请重新输入。')}</p>` : ''}
      <p class="text-muted mono">${host.username}@${host.address}${host.port !== 22 ? ':' + host.port : ''}</p>
      ${title || text ? html`<p class="signin-said">${[title, text].filter(Boolean).join('\n')}</p>` : ''}
      ${questions.map((q, i) => html`<div class="field">
        <label class="field-label" for="signin-${i}">${q.text.replace(/[:：]\s*$/, '') || tr('验证码')}</label>
        <input class="input" id="signin-${i}" name="answer${i}" type="${q.hidden ? 'password' : 'text'}" autocomplete="${q.hidden ? 'one-time-code' : 'off'}" spellcheck="false" maxlength="1000" ${i ? '' : raw('autofocus')}>
      </div>`)}
      <p class="field-help">${tr('以上问题来自服务器。输入的内容只发给这台服务器，不会保存。')}</p>`,
    actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('登录'), value: 'ok', tone: 'primary' }],
    onOpen: element => openPrompts.set(id, element),
  });
  if (!openPrompts.delete(id)) return;   // too late, or the connection ended
  api.answerQuestion(id, value === 'ok' ? questions.map((_q, i) => String(data?.['answer' + i] ?? '')) : null).catch(() => {});
}

// ---- search (Ctrl K) ----------------------------------------------------------------
// One box for everything. On the hosts page it filters the cards as you type (Enter opens a
// terminal on the first match) and lists only matching actions below the box, reached with the arrow
// keys, or with Enter when no host matches; elsewhere it lists matching hosts and actions.
const search = (() => {
  let panel = null, matches = [], active = 0;
  const input = () => $('#global-search');
  const actions = () => [
    ...(filtering() ? [] : store.get().hosts).flatMap(h => [
      { label: h.name, verb: tr('终端'), hint: h.address, icon: 'terminal', run: () => navigate('terminal', { hostId: h.id }) },
      { label: h.name, verb: tr('文件'), hint: h.address, icon: 'folder', run: () => navigate('files', { hostId: h.id }) },
      { label: h.name, verb: tr('助手'), hint: h.address, icon: 'assistant', run: () => navigate('assistant', { hostIds: [h.id] }) },
    ]),
    { label: tr('添加主机'), icon: 'plus', run: () => navigate('hosts', { add: true }) },
    { label: tr('新建助手任务'), icon: 'assistant', run: () => navigate('assistant', { compose: true }) },
    ...settingsSections().map(([id, label]) => ({ label, verb: tr('设置'), icon: 'settings', run: () => navigate('settings', { section: id }) })),
    { label: tr('使用说明'), icon: 'question', run: () => openHelp() },
    { label: tr('切换主题'), icon: store.get().preferences.theme === 'light' ? 'moon' : 'sun', run: () => setPreferences({ theme: store.get().preferences.theme === 'light' ? 'dark' : 'light' }) },
  ];
  const filtering = () => store.get().page === 'hosts';
  function close() {
    panel?.remove();
    panel = null;
    input()?.setAttribute('aria-expanded', 'false');
    input()?.removeAttribute('aria-activedescendant');
  }
  function draw() {
    const box = input();
    const q = box.value.trim().toLowerCase();
    if (filtering() && (store.get().hostQuery || '') !== box.value) store.set({ hostQuery: box.value });
    matches = filtering() && !q ? [] : actions().filter(a => !q || [a.label, a.verb, a.hint].join(' ').toLowerCase().includes(q)).slice(0, 10);
    if (filtering() && !matches.length) return close();
    active = Math.min(active, Math.max(0, matches.length - 1));
    if (!panel) {
      panel = document.createElement('ul');
      panel.className = 'search-results';
      panel.id = 'search-results';
      panel.setAttribute('role', 'listbox');
      panel.setAttribute('aria-label', tr('搜索结果'));
      panel.popover = 'manual';
      document.body.append(panel);
      panel.showPopover?.();
      panel.addEventListener('pointerdown', event => event.preventDefault());   // keep focus in the box
      on(panel, 'click', '[data-index]', (_e, row) => pick(Number(row.dataset.index)));
      box.setAttribute('aria-expanded', 'true');
    }
    const rect = $('#global-search-box').getBoundingClientRect();
    Object.assign(panel.style, { left: rect.left + 'px', top: rect.bottom + 6 + 'px', width: rect.width + 'px' });
    render(panel, matches.length
      ? html`${matches.map((a, i) => html`<li class="search-result" role="option" id="search-option-${i}" data-index="${i}" aria-selected="${i === active}">${ico(a.icon, 'sm')}<span class="search-result-label truncate">${a.label}</span>${a.verb ? html`<span class="search-result-verb">${a.verb}</span>` : ''}<span class="search-result-hint mono truncate">${a.hint || ''}</span></li>`)}`
      : html`<li class="search-empty">${tr('没有匹配的结果')}</li>`);
    if (matches[active]) box.setAttribute('aria-activedescendant', 'search-option-' + active); else box.removeAttribute('aria-activedescendant');
  }
  function pick(index) {
    const chosen = matches[index];
    input().value = '';
    close();
    input().blur();
    chosen?.run();
  }
  function bind() {
    const box = input();
    const first = () => (filtering() ? -1 : 0);   // on the hosts page the cards come first
    box.addEventListener('focus', () => { active = first(); draw(); });
    box.addEventListener('input', () => { active = first(); draw(); });
    box.addEventListener('blur', () => setTimeout(close, 0));
    box.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); if (box.value) { box.value = ''; draw(); } else { close(); box.blur(); } return; }
      if (filtering() && event.key === 'Enter' && active < 0) {
        const host = document.querySelector('#view-hosts [data-host]');
        if (host) { box.blur(); navigate('terminal', { hostId: host.dataset.host }); }
        else if (panel) pick(0);
        return;
      }
      if (filtering() && !panel) return;
      if (event.key === 'ArrowDown') { event.preventDefault(); active = Math.min(active + 1, matches.length - 1); draw(); }
      if (event.key === 'ArrowUp') { event.preventDefault(); active = Math.max(active - 1, first()); draw(); }
      if (event.key === 'Enter') { event.preventDefault(); if (matches[active]) pick(active); }
    });
    addEventListener('resize', () => { if (panel) draw(); });
  }
  // Leaving a page clears the box; the hosts page names what the box does there.
  function reset(page, leaving) {
    const box = input();
    if (!box) return;
    if (leaving) {
      box.value = '';
      close();
      if (store.get().hostQuery) store.set({ hostQuery: '' });
    }
    box.placeholder = tr('搜索主机或操作…');
  }
  return { bind, reset, focus: () => { input().focus(); input().select(); } };
})();

// ---- update check ---------------------------------------------------------------------
// A newer release: a dot on 设置, and one toast per version (the details stay in Settings → 关于).
// On Windows the update downloads in the background (progress in Settings → 关于 and on the 设置
// tooltip) and a notice offers the restart when it is ready.
let lastDownloadState = '';
function updateArrived(update) {
  store.set({ update });
  const result = update?.result;
  const download = update?.download;
  const rail = $('.rail-item[data-page="settings"]');
  if (rail) {
    rail.dataset.update = String(!!result?.newer);
    const hint = download?.state === 'downloading' ? tr('正在下载新版本 {0}%', downloadPercent(download))
      : download?.state === 'ready' ? tr('新版本已下载好，重启后完成更新') : '';
    if (hint) rail.dataset.tip = hint; else rail.removeAttribute('data-tip');
  }
  const state = download ? `${download.state}:${download.version}` : '';
  if (state !== lastDownloadState) {
    lastDownloadState = state;
    if (download?.state === 'ready' && !download.error) toast(tr('Opsyn {0} 已下载好', download.version), { tone: 'success', action: tr('重启并更新'), onAction: () => restartToUpdate(download), timeout: 30000 });
    if (download?.state === 'failed') toast(tr('更新没有完成：{0}', download.error), { tone: 'danger', action: tr('重试'), onAction: () => startUpdate(), timeout: 15000 });
  }
  if (!result?.newer || store.get().preferences.updateSeen === result.latest) return;
  setPreferences({ updateSeen: result.latest });
  if (canUpdateInApp(update)) toast(tr('Opsyn {0} 可以更新了', result.latest), { action: tr('更新'), onAction: () => startUpdate(), timeout: 15000 });
  else toast(tr('Opsyn {0} 可以更新了', result.latest), { action: tr('查看'), onAction: () => api.openRelease(result.url).catch(fail), timeout: 15000 });
}

// ---- open terminals on the rail ----------------------------------------------------------
// 终端 carries the number of connected terminals; while one is connecting, the number (or a dot)
// breathes. Hosts are connected from the hosts page with one click, so this is where they show.
let terminalCount = '';
function showTerminalCount() {
  const terminals = (store.get().sessions || []).filter(s => s.kind === 'terminal');
  const ready = terminals.filter(s => s.status === 'ready').length;
  const connecting = terminals.filter(s => s.status === 'connecting').length;
  const key = ready + ':' + connecting;
  if (key === terminalCount) return;
  terminalCount = key;
  const rail = $('.rail-item[data-page="terminal"]');
  if (!rail) return;
  let badge = $('.rail-count', rail);
  if (!ready && !connecting) { badge?.remove(); rail.removeAttribute('data-tip'); return; }
  if (!badge) { badge = document.createElement('span'); badge.className = 'rail-count'; rail.append(badge); }
  badge.textContent = ready ? String(ready) : '';
  badge.dataset.connecting = String(connecting > 0);
  rail.dataset.tip = [ready ? tr('{0} 个终端已连接', ready) : '', connecting ? tr('{0} 个正在连接', connecting) : ''].filter(Boolean).join(tr('，'));
}

// ---- delegated work ---------------------------------------------------------------------
// Another agent's task is under way: the brand star twinkles (as the tray icon does) and 助手
// carries a dot that says who asked for what. Waiting for that agent to decide: a still dot, as for
// the person's own conversations that stopped while they looked elsewhere (own).
function showDelegateActivity(list = [], own = []) {
  const working = list.filter(a => !a.waiting);
  document.documentElement.dataset.delegateWorking = String(working.length > 0);
  const rail = $('.rail-item[data-page="assistant"]');
  if (!rail) return;
  if (!list.length && !own.length) { delete rail.dataset.working; rail.removeAttribute('data-tip'); return; }
  rail.dataset.working = working.length ? 'true' : 'waiting';
  rail.dataset.tip = [...own.map(n => `${n.label}：${n.title}（${n.hosts.join('、')}）`), ...list.map(a => `${a.waiting ? tr('等 {0} 决定', a.by) : tr('{0} 发起', a.by)}：${a.title}（${a.hosts.join('、')}）`)].join('\n');
}

// ---- boot -----------------------------------------------------------------------------
async function boot() {
  renderShell();
  hoverTips();
  pacedMotion();
  const initial = await api.init();
  setCollapsedGroups(initial.preferences.collapsedGroups);
  store.set({ hosts: initial.hosts, preferences: initial.preferences, version: initial.version, update: initial.update, language: initial.language });
  document.documentElement.dataset.platform = initial.platform;   // window buttons sit in our top bar
  store.set({ forwards: initial.forwards || {} });
  for (const metrics of initial.metrics || []) app.telemetry.accept(metrics);
  api.delegateInfo().then(info => { store.set({ delegateOn: info.enabled }); showDelegateActivity(info.activity); }).catch(() => {});
  applyTheme();

  pages.hosts = createHostsPage($('#view-hosts'), app);
  pages.terminal = createTerminalPage($('#view-terminal'), app);
  app.closeTerminals = hostId => pages.terminal.closeHost(hostId);
  app.connectHost = hostId => pages.terminal.connectHost(hostId);
  store.subscribe(showTerminalCount);
  showTerminalCount();
  pages.files = createFilesPage($('#view-files'), app);
  pages.assistant = createAssistantPage($('#view-assistant'), app);
  pages.settings = createSettingsPage($('#view-settings'), app);
  hydrateIcons(document.body);

  api.onEvent(event => {
    if (event.type === 'hosts') store.set({ hosts: event.hosts });
    if (event.type === 'forwards') store.set({ forwards: event.forwards });
    if (event.type === 'navigate') navigate(event.page, event.params);   // from the tray menu
    if (event.type === 'update') updateArrived(event.update);
    if (event.type === 'delegate') api.delegateInfo().then(info => store.set({ delegateOn: info.enabled })).catch(() => {});
    // Another agent added a host: it waits for the person's password and first connection.
    if (event.type === 'delegate-activity') showDelegateActivity(event.activity, event.own);
    if (event.type === 'delegate-host') toast(tr('{0} 添加了主机 {1}：填写密码并连接一次就能用', event.by, event.name), { action: tr('去连接'), onAction: () => navigate('terminal', { hostId: event.hostId }), timeout: 15000 });
    if (event.type === 'app-prompt') showPrompt(event);
    if (event.type === 'app-question') showQuestion(event);
    if (event.type === 'app-prompt-closed') { const element = openPrompts.get(event.id); openPrompts.delete(event.id); element?.close(); }
    for (const handler of listeners.get(event.type) || []) handler(event);
  });

  $('#help-button').addEventListener('click', () => openHelp());
  $('#theme-toggle').addEventListener('click', () => setPreferences({ theme: store.get().preferences.theme === 'light' ? 'dark' : 'light' }));
  search.bind();
  on($('.rail'), 'click', '[data-page]', (event, item) => { event.preventDefault(); navigate(item.dataset.page); });
  document.addEventListener('keydown', event => {
    if (mod(event) && event.key.toLowerCase() === 'k') { event.preventDefault(); search.focus(); }
  });

  const migrated = initial.migration;
  if (migrated) {
    toast(tr('已从旧版本导入{0}{1}。', migrated.hosts ? tr(' {0} 台其他项目的主机', migrated.hosts) : '', migrated.settings ? tr('和模型设置') : ''), { tone: 'success', timeout: 8000 });
  }

  if (initial.update?.result) updateArrived(initial.update);
  navigate(location.hash.slice(1) || 'hosts');
  document.documentElement.dataset.ready = 'true';
}

boot().catch(error => {
  document.body.textContent = tr('启动失败：') + (error?.message || error);
});

export { escape };
