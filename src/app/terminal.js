// Terminal: tabs of SSH shells (xterm.js), search, copy/paste, "ask the assistant".
import { tr } from './i18n.mjs';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { api, html, ico, render, $, $$, on, fail, menu, contextMenu, message, uid, sectionItems, sectionRows } from './ui.js';
import { groupHosts } from './host-order.mjs';
import { SemanticHighlights } from './terminal-highlights.js';
import { view } from './telemetry.js';
import { createTerminalAI, trackLine, questionOf } from './terminal-ask.js';

// Windows and Linux: plain Ctrl+V / Ctrl+C work too (macOS uses ⌘, which never reaches the shell).
const PASTE_KEYS = !/Mac/.test(navigator.platform);

// Terminal fonts offered in settings. JetBrains Mono ships with the app.
export const TERMINAL_FONTS = {
  jetbrains: { label: tr('JetBrains Mono（内置）'), short: 'JetBrains', family: '"JetBrains Mono", "Cascadia Code", Consolas, monospace' },
  cascadia: { label: 'Cascadia Code', short: 'Cascadia', family: '"Cascadia Code", "Cascadia Mono", Consolas, monospace' },
  system: { label: tr('系统等宽字体'), short: tr('系统'), family: 'Consolas, "SF Mono", Menlo, monospace' },
};
const fontFamily = key => (TERMINAL_FONTS[key] || TERMINAL_FONTS.jetbrains).family;
const fontsReady = document.fonts.load('14px "JetBrains Mono"').catch(() => {});

const AUTH_FAILURE = /authentication|认证|密码|passphrase|All configured authentication methods failed/i;

function terminalTheme() {
  const style = getComputedStyle(document.documentElement);
  const get = name => style.getPropertyValue(name).trim();
  const ansi = name => get('--ansi-' + name);
  return {
    background: get('--terminal-bg'),
    foreground: get('--terminal-text'),
    cursor: get('--accent'),
    cursorAccent: get('--terminal-bg'),
    selectionBackground: get('--terminal-selection'),
    black: ansi('black'), red: ansi('red'), green: ansi('green'), yellow: ansi('yellow'),
    blue: ansi('blue'), magenta: ansi('magenta'), cyan: ansi('cyan'), white: ansi('white'),
    brightBlack: ansi('bright-black'), brightRed: ansi('bright-red'), brightGreen: ansi('bright-green'), brightYellow: ansi('bright-yellow'),
    brightBlue: ansi('bright-blue'), brightMagenta: ansi('bright-magenta'), brightCyan: ansi('bright-cyan'), brightWhite: ansi('bright-white'),
  };
}

export function createTerminalPage(element, app) {
  const { store } = app;
  const tabs = [];   // { id, hostId, term, fit, search, pane, status }
  let active = null;
  // Split view (page layout only): 1, 2 or 4 panes. slots[i] is the tab shown in pane i (or null).
  // The focused pane is the active tab's; picking a tab that is not shown puts it there.
  const LAYOUTS = [[1, tr('整屏'), 'layout-single'], [2, tr('左右两屏'), 'columns'], [4, tr('四屏'), 'layout-quad']];
  let layout = [1, 2, 4].includes(store.get().preferences.terminalLayout) ? store.get().preferences.terminalLayout : 1;
  let slots = [];
  const blanks = [];   // placeholders for empty panes

  render(element, html`
    <div class="terminal-page">
      <div class="terminal-tabs" role="tablist" aria-label="${tr('终端')}" id="term-tabs"></div>
      <div class="terminal-search" id="term-search" hidden>
        <div class="input-group">${ico('search', 'sm')}<input class="input" id="term-search-input" type="text" placeholder="${tr('在终端中查找…')}" aria-label="${tr('在终端中查找')}" autocomplete="off"></div>
        <button class="btn btn-icon btn-sm btn-ghost" type="button" data-search="prev" aria-label="${tr('上一个')}" title="${tr('上一个 (Shift+Enter)')}">${ico('chevron-up', 'sm')}</button>
        <button class="btn btn-icon btn-sm btn-ghost" type="button" data-search="next" aria-label="${tr('下一个')}" title="${tr('下一个 (Enter)')}">${ico('chevron-down', 'sm')}</button>
        <button class="btn btn-icon btn-sm btn-ghost" type="button" data-search="close" aria-label="${tr('关闭查找')}" title="${tr('关闭查找 (Esc)')}">${ico('close', 'sm')}</button>
      </div>
      <div class="terminal-panes" id="term-panes"></div>
      <div class="terminal-status" id="term-status" hidden></div>
      <div class="terminal-empty" id="term-empty"></div>
    </div>`);
  const tabStrip = $('#term-tabs', element);
  const panes = $('#term-panes', element);
  const empty = $('#term-empty', element);
  const searchBar = $('#term-search', element);
  const searchInput = $('#term-search-input', element);
  const statusBar = $('#term-status', element);
  const ai = createTerminalAI({ app });

  // Live state of the active tab's host under the terminal.
  function drawStatus() {
    statusBar.hidden = !active;
    if (!active) return;
    const host = store.get().hosts.find(h => h.id === active.hostId);
    const state = { ready: 'connected', connecting: 'connecting', closed: 'disconnected', failed: 'failed' }[active.status] || 'connecting';
    const label = { connected: tr('已连接'), connecting: tr('连接中…'), disconnected: tr('已断开'), failed: tr('连接失败') }[state];
    render(statusBar, html`
      <span class="status" data-state="${state}"><span class="dot"></span>${label}</span>
      ${host?.operatingSystem?.name ? html`<span class="terminal-status-os truncate">${host.operatingSystem.name}</span>` : ''}
      <div class="terminal-telemetry" data-telemetry="${active.hostId}" data-variant="bar">${active.status === 'ready' ? view('bar', app.telemetry.get(active.hostId), app.telemetry.history(active.hostId)) : ''}</div>`);
  }
  app.telemetry.subscribe(hostId => { if (active?.hostId === hostId && active.status === 'ready') app.telemetry.patch(statusBar, hostId); });

  function publish() {
    const others = (store.get().sessions || []).filter(s => s.kind !== 'terminal');
    store.set({ sessions: [...others, ...tabs.map(t => ({ id: t.id, hostId: t.hostId, kind: 'terminal', status: t.status }))] });
  }

  function drawTabs() {
    render(tabStrip, html`
      ${tabs.map(t => html`
        <div class="terminal-tab" role="tab" tabindex="${t === active ? 0 : -1}" aria-selected="${t === active}" data-tab="${t.id}" data-shown="${layout > 1 && slots.includes(t)}" title="${app.hostLabel(t.hostId)}">
          <span class="status" data-state="${{ ready: 'connected', connecting: 'connecting', closed: 'disconnected', failed: 'failed' }[t.status] || 'connecting'}"><span class="dot"></span></span>
          <span class="truncate">${app.hostLabel(t.hostId)}</span>
          <button class="tab-close" type="button" data-close="${t.id}" aria-label="${tr('关闭 {0}', app.hostLabel(t.hostId))}" title="${tr('关闭')}">${ico('close', 'sm')}</button>
        </div>`)}
      <button class="btn btn-icon btn-sm btn-ghost terminal-new" type="button" data-new aria-label="${tr('新建终端')}" title="${tr('新建终端')}">${ico('plus', 'sm')}</button>
      ${tabs.length ? html`<button class="btn btn-sm btn-ghost terminal-ask" type="button" data-ask-open title="${tr('在命令行输入 # 加一句话，回车')}">${ico('assistant', 'sm')}${tr('问 AI')}</button>
        <div class="segmented terminal-layout" role="radiogroup" aria-label="${tr('分屏')}" id="term-layout">
          ${LAYOUTS.map(([n, label, icon]) => html`<button type="button" role="radio" data-layout="${n}" aria-checked="${layout === n}" aria-label="${label}" title="${label}">${ico(icon, 'sm')}</button>`)}
        </div>` : ''}`);
    empty.hidden = tabs.length > 0;
    panes.hidden = tabs.length === 0;
    drawStatus();
    if (!tabs.length) drawEmpty();
  }

  function drawEmpty() {
    const { hosts, preferences } = store.get();
    render(empty, html`
      <div class="card empty empty-page">
        <span class="empty-icon">${ico('terminal', 'lg')}</span>
        <h2 class="empty-title">${tr('打开一个终端')}</h2>
        ${hosts.length ? html`

          <ul class="list pick-list">${sectionRows(groupHosts(hosts, preferences.hostOrder, preferences.groupOrder), h => html`
            <li class="row"><button class="row-button" type="button" data-open="${h.id}">${ico('host', 'sm')}<span class="row-main"><span class="row-title">${h.name}</span><span class="row-meta mono">${h.username}@${h.address}</span></span>${ico('arrow-right', 'sm')}</button></li>`)}</ul>`
        : html`<button class="btn btn-primary" type="button" data-add>${ico('plus')}${tr('添加主机')}</button>`}
      </div>`);
  }

  function select(tab) {
    if (tab && !slots.includes(tab)) {
      const focused = slots.indexOf(active);
      slots[focused >= 0 ? focused : Math.max(0, slots.indexOf(null))] = tab;
    }
    active = tab;
    place();
    drawTabs();
    if (tab) requestAnimationFrame(() => { fitVisible(); tab.term.focus(); });
  }

  // Lay the panes out: as many as the layout has, empty ones filled with tabs not on screen.
  function place() {
    slots = Array.from({ length: layout }, (_, i) => (tabs.includes(slots[i]) ? slots[i] : null));
    for (let i = 0; i < layout; i++) {
      if (slots[i]) continue;
      const spare = tabs.find(t => !slots.includes(t));
      if (spare) slots[i] = spare;
    }
    if (active && !slots.includes(active)) slots[0] = active;
    panes.dataset.layout = String(layout);
    for (const t of tabs) {
      const index = slots.indexOf(t);
      t.pane.hidden = index < 0;
      t.pane.style.order = String(index);
      t.pane.dataset.focused = String(layout > 1 && t === active);
      t.pane.dataset.label = layout > 1 ? app.hostLabel(t.hostId) : '';
    }
    const empty = slots.map((t, i) => (t ? -1 : i)).filter(i => i >= 0);
    while (blanks.length < empty.length) {
      const blank = document.createElement('div');
      blank.className = 'terminal-blank';
      blank.innerHTML = tr('<span>点上方的 + 新建终端，会放在这里</span>');
      panes.append(blank);
      blanks.push(blank);
    }
    blanks.forEach((blank, i) => { blank.hidden = i >= empty.length || !tabs.length; blank.style.order = String(empty[i] ?? 0); });
  }

  function setLayout(n) {
    if (n === layout) return;
    layout = n;
    app.setPreferences({ terminalLayout: n });
    place();
    drawTabs();
    requestAnimationFrame(() => { fitVisible(); active?.term.focus(); });
  }

  function fitVisible() { for (const t of slots) if (t) fitTab(t); }

  function fitTab(tab) {
    if (!tab || tab.pane.hidden || !tab.pane.clientWidth) return;
    try {
      tab.fit.fit();
      if (tab.status === 'ready') api.resize(tab.id, tab.term.cols, tab.term.rows).catch(() => {});
    } catch { /* not visible yet */ }
  }

  async function connect(tab, { force = false, reason = '' } = {}) {
    const credentials = await app.credentials(tab.hostId, { force, reason });
    if (!credentials) { tab.status = 'closed'; tab.term.writeln(tr('\r\n[2m已取消连接。按 Enter 重新连接。[0m')); drawTabs(); publish(); return; }
    tab.status = 'connecting';
    drawTabs(); publish();
    tab.id = uid('t');
    tab.pane.dataset.pane = tab.id;
    try {
      await api.connect(tab.id, tab.hostId, credentials, { cols: tab.term.cols, rows: tab.term.rows });
      tab.status = 'ready';
      tab.line = '';
      drawTabs(); publish();
      fitTab(tab);
    } catch (error) {
      const text = message(error);
      tab.status = 'failed';
      drawTabs(); publish();
      if (AUTH_FAILURE.test(text)) return connect(tab, { force: true, reason: tr('登录失败，请检查后重试。') });
      tab.term.writeln(tr('\r\n[31m连接失败：{0}[0m', text));
      tab.term.writeln(tr('[2m按 Enter 重新连接。[0m'));
    }
  }

  function open(hostId) {
    const pane = document.createElement('div');
    pane.className = 'terminal-pane';
    panes.append(pane);
    const preferences = store.get().preferences;
    const term = new Terminal({
      fontFamily: fontFamily(preferences.terminalFont),
      fontSize: preferences.terminalFontSize || 14,
      lineHeight: 1.25,
      fontWeightBold: 700,
      cursorBlink: true,
      cursorStyle: 'bar',
      cursorWidth: 2,
      scrollback: 10000,
      allowProposedApi: true,
      theme: terminalTheme(),
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.open(pane);
    const highlights = new SemanticHighlights(term, preferences.terminalHighlights !== false);
    const tab = { id: uid('t'), hostId, term, fit, search, pane, highlights, status: 'connecting', line: '' };
    // The bundled font may still be loading: re-measure once it is ready.
    fontsReady.then(() => { term.options.fontFamily = fontFamily(store.get().preferences.terminalFont); fitTab(tab); });
    tabs.push(tab);

    term.onData(data => {
      if (tab.ai) { ai.key(tab, data); return; }   // the assistant has this terminal until it hands it back
      if (tab.status === 'ready') {
        // "# 问题" + Enter: the shell gets it as a comment (does nothing, and the question stays
        // in the scrollback); the assistant takes over this terminal.
        const question = data === '\r' ? questionOf(tab) : null;
        if (question) {
          tab.line = '';
          if (!app.store.get().preferences.askedInTerminal) app.setPreferences({ askedInTerminal: true });
          ai.begin(tab, question);
          return;
        }
        trackLine(tab, data);
        api.write(tab.id, data);
      }
      else if ((tab.status === 'closed' || tab.status === 'failed') && data === '\r') connect(tab);
    });
    term.attachCustomKeyEventHandler(event => {
      if (event.type !== 'keydown') return true;
      const key = event.key.toLowerCase();
      if (event.ctrlKey && event.shiftKey && key === 'c') { copySelection(tab); return false; }
      // Ctrl+Shift+V and (Windows / Linux) Ctrl+V: the browser fires a paste event on xterm's textarea
      // and xterm pastes from it. Only keep xterm from also sending the key itself (^V).
      if (event.ctrlKey && !event.altKey && key === 'v' && (event.shiftKey || PASTE_KEYS)) return false;
      // Like Windows Terminal: Ctrl+C copies when text is selected, else it interrupts.
      if (PASTE_KEYS && event.ctrlKey && !event.shiftKey && !event.altKey && key === 'c' && term.hasSelection()) { copySelection(tab); term.clearSelection(); return false; }
      if (event.ctrlKey && !event.shiftKey && key === 'f') { openSearch(); return false; }
      return true;
    });
    pane.addEventListener('contextmenu', event => {
      const selection = term.getSelection();
      contextMenu(event, [
        { label: tr('复制'), icon: 'copy', hint: PASTE_KEYS ? 'Ctrl C' : 'Ctrl Shift C', run: () => copySelection(tab) },
        { label: tr('粘贴'), icon: 'clipboard', hint: PASTE_KEYS ? 'Ctrl V' : 'Ctrl Shift V', run: () => paste(tab) },
        ...(tab.ai || tab.status !== 'ready' ? [] : [selection.trim()
          ? { label: tr('问 AI'), icon: 'assistant', run: () => ai.prompt(tab, { question: tr('看看选中的这段输出是什么情况，有问题就处理'), context: selection.trim().slice(-6000) }) }
          : { label: tr('问 AI'), icon: 'assistant', hint: tr('# 问题 ↵'), run: () => ai.prompt(tab) }]),
        'separator',
        { label: tr('查找'), icon: 'search', hint: 'Ctrl F', run: openSearch },
        { label: tr('清屏'), icon: 'refresh', run: () => term.clear() },
      ], term.textarea);
    });

    // Clicking into a pane focuses its tab (without moving anything).
    term.textarea?.addEventListener('focus', () => { if (active !== tab && slots.includes(tab)) { active = tab; place(); drawTabs(); } });
    const free = slots.indexOf(null);
    if (free >= 0) slots[free] = tab;
    select(tab);
    connect(tab);
    return tab;
  }


  async function copySelection(tab) {
    const text = tab.term.getSelection();
    if (!text) return;
    try { await api.writeClipboard(text); } catch (error) { fail(error); }
  }

  async function paste(tab) {
    if (tab.status !== 'ready') return;
    try { const text = await api.readClipboard(); if (text) tab.term.paste(text); } catch (error) { fail(error); }
  }

  function close(tab) {
    ai.detach(tab);
    api.disconnect(tab.id).catch(() => {});
    tab.highlights.dispose();
    tab.term.dispose();
    tab.pane.remove();
    const index = tabs.indexOf(tab);
    tabs.splice(index, 1);
    const slot = slots.indexOf(tab);
    if (slot >= 0) slots[slot] = null;
    publish();
    if (tab !== active) { place(); drawTabs(); requestAnimationFrame(fitVisible); return; }
    active = null;   // else place() would put the closed tab back into its pane and hide the rest
    place();   // the freed pane takes a tab that was off screen
    select(slots.find(Boolean) || tabs[Math.min(index, tabs.length - 1)] || null);
  }

  // ---- search ----------------------------------------------------------------------
  function openSearch() {
    if (!active) return;
    searchBar.hidden = false;
    const selection = active.term.getSelection();
    if (selection && !selection.includes('\n')) searchInput.value = selection;
    searchInput.select();
    searchInput.focus();
  }
  function find(direction) {
    if (!active || !searchInput.value) return;
    const options = { caseSensitive: false, decorations: { matchOverviewRuler: '#888', activeMatchColorOverviewRuler: '#888' } };
    if (direction === 'prev') active.search.findPrevious(searchInput.value, options);
    else active.search.findNext(searchInput.value, options);
  }
  function closeSearch() {
    searchBar.hidden = true;
    active?.search.clearDecorations();
    active?.term.focus();
  }
  searchInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); find(event.shiftKey ? 'prev' : 'next'); }
    if (event.key === 'Escape') { event.preventDefault(); closeSearch(); }
  });
  searchInput.addEventListener('input', () => find('next'));
  on(searchBar, 'click', '[data-search]', (_e, button) => {
    const action = button.dataset.search;
    if (action === 'close') closeSearch(); else find(action);
  });

  // ---- events --------------------------------------------------------------------------
  on(tabStrip, 'click', '[data-close]', (event, button) => { event.stopPropagation(); const tab = tabs.find(t => t.id === button.dataset.close); if (tab) close(tab); });
  on(tabStrip, 'click', '[data-ask-open]', () => { if (active) ai.prompt(active); });
  on(tabStrip, 'click', '[data-layout]', (_e, button) => setLayout(Number(button.dataset.layout)));
  on(tabStrip, 'click', '[data-tab]', (_e, element) => select(tabs.find(t => t.id === element.dataset.tab)));
  on(tabStrip, 'click', '[data-new]', async (_e, button) => {
    const { hosts, preferences } = store.get();
    if (!hosts.length) return app.navigate('hosts', { add: true });
    menu(button, sectionItems(groupHosts(hosts, preferences.hostOrder, preferences.groupOrder), h => ({ label: h.name, icon: 'host', run: () => open(h.id) })));
  });
  tabStrip.addEventListener('keydown', event => {
    const index = tabs.indexOf(active);
    if (event.key === 'ArrowRight' && tabs.length) { select(tabs[(index + 1) % tabs.length]); $(`[data-tab="${active.id}"]`, tabStrip)?.focus(); }
    if (event.key === 'ArrowLeft' && tabs.length) { select(tabs[(index - 1 + tabs.length) % tabs.length]); $(`[data-tab="${active.id}"]`, tabStrip)?.focus(); }
  });
  on(empty, 'click', '[data-open]', (_e, button) => open(button.dataset.open));
  on(empty, 'click', '[data-add]', () => app.navigate('hosts', { add: true }));

  const byId = id => tabs.find(t => t.id === id);
  const decode = data => Uint8Array.from(atob(data), c => c.charCodeAt(0));
  app.on('data', event => {
    const tab = byId(event.id);
    if (tab && !ai.hold(tab, decode(event.data))) tab.term.write(decode(event.data));
  });
  app.on('stage', event => byId(event.id)?.term.writeln(`\x1b[2m${event.message}\x1b[0m`));
  app.on('fault', event => { const tab = byId(event.id); if (tab) ai.detach(tab); tab?.term.writeln(`\r\n\x1b[31m${event.message}\x1b[0m`); });
  app.on('status', event => {
    const tab = byId(event.id);
    if (!tab || event.status !== 'closed' || tab.status !== 'ready') return;
    ai.detach(tab);
    tab.status = 'closed';
    tab.term.writeln(tr('\r\n[2m连接已断开。按 Enter 重新连接。[0m'));
    drawTabs(); publish();
  });

  new ResizeObserver(fitVisible).observe(panes);
  new MutationObserver(() => { const theme = terminalTheme(); for (const t of tabs) { t.term.options.theme = theme; t.highlights.refreshColors(); } })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
  store.subscribe(state => {
    const { terminalFontSize: size, terminalFont, terminalHighlights } = state.preferences;
    const family = fontFamily(terminalFont);
    for (const t of tabs) {
      if ((size && t.term.options.fontSize !== size) || t.term.options.fontFamily !== family) {
        if (size) t.term.options.fontSize = size;
        t.term.options.fontFamily = family;
        fitTab(t);
      }
      if (t.highlights.enabled !== (terminalHighlights !== false)) t.highlights.setEnabled(terminalHighlights !== false);
    }
    if (!tabs.length && !element.hidden) drawEmpty();
  });

  drawTabs();
  return {
    // Close every terminal of a host (the "disconnect" on a live host card).
    closeHost(hostId) {
      for (const tab of tabs.filter(t => t.hostId === hostId)) close(tab);
    },
    show(params) {
      if (params?.hostId) open(params.hostId);
      else if (active) requestAnimationFrame(() => { fitVisible(); active.term.focus(); });
    },
  };
}
