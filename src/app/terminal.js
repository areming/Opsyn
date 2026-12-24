// Terminal: tabs of SSH shells (xterm.js), search, copy/paste, "ask the assistant".
import { tr } from './i18n.mjs';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { api, html, ico, render, $, $$, on, fail, menu, contextMenu, message, toast, uid, sectionItems, hostLauncher, authFailed } from './ui.js';
import { groupHosts } from './host-order.mjs';
import { SemanticHighlights } from './terminal-highlights.js';
import { view } from './telemetry.js';
import { keyLabel, tabKey, terminalKey } from './keys.mjs';
import { TRIES, leftOver, triesAfter, waitBefore } from './reconnect.mjs';
import { createTerminalAI, trackLine, questionOf } from './terminal-ask.js';
import { outputFlow } from './output-flow.mjs';
import { openPin } from './pin.js';

// Terminal fonts offered in settings. JetBrains Mono ships with the app.
export const TERMINAL_FONTS = {
  jetbrains: { label: tr('JetBrains Mono（内置）'), short: 'JetBrains', family: '"JetBrains Mono", "Cascadia Code", Consolas, Menlo, monospace' },
  cascadia: { label: 'Cascadia Code', short: 'Cascadia', family: '"Cascadia Code", "Cascadia Mono", Consolas, Menlo, monospace' },
  system: { label: tr('系统等宽字体'), short: tr('系统'), family: 'Consolas, "SF Mono", Menlo, monospace' },
};
const fontFamily = key => (TERMINAL_FONTS[key] || TERMINAL_FONTS.jetbrains).family;
// Pinned to a card, a terminal is a glance away: the smallest size the settings offer shows the most.
const PINNED_SIZE = 11;
const fontSize = (size, pinned) => (pinned ? PINNED_SIZE : size || 14);
const fontsReady = document.fonts.load('500 14px "JetBrains Mono"').catch(() => {});


// On a card the terminal has no ground of its own: the card's, partly see-through, shows.
const themeFor = tab => (tab.pin ? { ...terminalTheme(), background: 'rgba(0, 0, 0, 0)' } : terminalTheme());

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
  // Split view (page layout only): 1, 2 or 4 panes. Each pane is a group with tabs of its own, shown
  // in its own strip when split (in the page's strip when not); a tab is dragged, or moved from its
  // menu, to another pane. The focused pane's shown tab is the active one; the cursor marks it.
  const LAYOUTS = [[1, tr('整屏'), 'layout-single'], [2, tr('左右两屏'), 'columns'], [4, tr('四屏'), 'layout-quad']];
  let layout = [1, 2, 4].includes(store.get().preferences.terminalLayout) ? store.get().preferences.terminalLayout : 1;
  const groups = [];   // { el, head, body, blank, tabs, current }, one per pane
  let focused = 0;

  render(element, html`
    <div class="terminal-page">
      <div class="terminal-tabs" role="tablist" aria-label="${tr('终端')}" id="term-tabs"></div>
      <div class="terminal-search" id="term-search" hidden>
        <div class="input-group">${ico('search', 'sm')}<input class="input" id="term-search-input" type="text" placeholder="${tr('在终端中查找…')}" aria-label="${tr('在终端中查找')}" autocomplete="off"></div>
        <button class="btn btn-icon btn-sm btn-ghost" type="button" data-search="prev" aria-label="${tr('上一个')}" data-tip="${tr('上一个 (Shift+Enter)')}">${ico('chevron-up', 'sm')}</button>
        <button class="btn btn-icon btn-sm btn-ghost" type="button" data-search="next" aria-label="${tr('下一个')}" data-tip="${tr('下一个 (Enter)')}">${ico('chevron-down', 'sm')}</button>
        <button class="btn btn-icon btn-sm btn-ghost" type="button" data-search="close" aria-label="${tr('关闭查找')}" data-tip="${tr('关闭查找 (Esc)')}">${ico('close', 'sm')}</button>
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
  const ai = createTerminalAI({ app, changed: tab => { if (tab.pin) outputFor(tab); } });

  const stateOf = t => ({ ready: 'connected', connecting: 'connecting', closed: 'disconnected', failed: 'failed' }[t.status] || 'connecting');

  // Live state of the active tab's host under the terminal.
  function drawStatus() {
    statusBar.hidden = !active;
    if (!active) return;
    const host = store.get().hosts.find(h => h.id === active.hostId);
    const state = stateOf(active);
    const label = { connected: tr('已连接'), connecting: tr('连接中…'), disconnected: tr('已断开'), failed: tr('连接失败') }[state];
    render(statusBar, html`
      <span class="status" data-state="${state}"><span class="dot"></span>${label}</span>
      ${host?.operatingSystem?.name ? html`<span class="terminal-status-os truncate">${host.operatingSystem.name}</span>` : ''}
      <div class="terminal-telemetry" data-telemetry="${active.hostId}" data-variant="bar">${active.status === 'ready' ? view('bar', app.telemetry.get(active.hostId), app.telemetry.history(active.hostId)) : ''}</div>`);
  }
  app.telemetry.subscribe(hostId => { if (active?.hostId === hostId && active.status === 'ready') app.telemetry.patch(statusBar, hostId); });

  function publish() {
    const others = (store.get().sessions || []).filter(s => s.kind !== 'terminal');
    store.set({ sessions: [...others, ...tabs.map(t => ({ id: t.id, hostId: t.hostId, kind: 'terminal', status: t.status === 'waiting' ? 'connecting' : t.status }))] });
  }

  const tabRow = (t, g) => html`
    <div class="terminal-tab" role="tab" draggable="true" tabindex="${t === g.current ? 0 : -1}" aria-selected="${t === g.current}" data-active="${t === active}" data-tab="${t.id}" data-tip="${app.hostLabel(t.hostId)}">
      <span class="status" data-state="${stateOf(t)}"><span class="dot"></span></span>
      <span class="truncate">${app.hostLabel(t.hostId)}</span>
      ${t.pin ? html`<span class="terminal-tab-pin" role="img" aria-label="${tr('已钉到小窗')}" data-tip="${tr('已钉到小窗')}">${ico('pin', 'sm')}</span>` : ''}
      <button class="tab-close" type="button" data-close="${t.id}" aria-label="${tr('关闭 {0}', app.hostLabel(t.hostId))}" data-tip="${tr('关闭')}">${ico('close', 'sm')}</button>
    </div>`;
  const newButton = index => html`<button class="btn btn-icon btn-sm btn-ghost terminal-new" type="button" data-new="${index}" aria-label="${tr('新建终端')}" data-tip="${tr('新建终端')} (${keyLabel('Ctrl Shift T')})">${ico('plus', 'sm')}</button>`;

  function drawTabs() {
    const split = layout > 1;
    render(tabStrip, html`
      ${split ? '' : html`${groups[0]?.tabs.map(t => tabRow(t, groups[0])) || ''}${newButton(0)}`}
      ${tabs.length ? html`<button class="btn btn-sm btn-ghost terminal-ask" type="button" data-ask-open ${active ? '' : 'disabled'} data-tip="${tr('在命令行输入 # 加一句话，回车')}">${ico('assistant', 'sm')}${tr('问 AI')}</button>
        <button class="btn btn-icon btn-sm btn-ghost terminal-pin" type="button" data-pin-toggle ${active ? '' : 'disabled'} aria-pressed="${String(!!active?.pin)}" aria-label="${active?.pin ? tr('放回主窗口') : tr('钉到小窗')}" data-tip="${active?.pin ? tr('放回主窗口') : tr('钉到小窗：始终在最上层，可以边做别的边看')}">${ico('pin', 'sm')}</button>
        <div class="segmented terminal-layout" role="radiogroup" aria-label="${tr('分屏')}" id="term-layout">
          ${LAYOUTS.map(([n, label, icon]) => html`<button type="button" role="radio" data-layout="${n}" aria-checked="${layout === n}" aria-label="${label}" data-tip="${label}">${ico(icon, 'sm')}</button>`)}
        </div>` : ''}`);
    groups.forEach((g, i) => render(g.head, split && i < layout ? html`${g.tabs.map(t => tabRow(t, g))}${newButton(i)}` : html``));
    drawPinned();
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

          ${hostLauncher(groupHosts(hosts, preferences.hostOrder, preferences.groupOrder), { attr: 'open', online: id => app.telemetry.online(id) })}`
        : html`<button class="btn btn-primary" type="button" data-add>${ico('plus')}${tr('添加主机')}</button>`}
      </div>`);
  }

  function group(index) {
    while (groups.length <= index) {
      const el = document.createElement('section');
      el.className = 'terminal-group';
      const head = document.createElement('div');
      head.className = 'terminal-tabs group-tabs';
      head.setAttribute('role', 'tablist');
      head.setAttribute('aria-label', tr('第 {0} 屏', groups.length + 1));
      const body = document.createElement('div');
      body.className = 'group-body';
      const blank = document.createElement('div');
      blank.className = 'terminal-blank';
      blank.innerHTML = tr('<span>点 + 新建终端，或把标签拖到这里</span>');
      // The shown tab is pinned out to its own window: say so here, with the way back.
      const pinned = document.createElement('div');
      pinned.className = 'terminal-pinned';
      pinned.hidden = true;
      body.append(blank, pinned);
      el.append(head, body);
      panes.append(el);
      groups.push({ el, head, body, blank, pinned, tabs: [], current: null });
    }
    return groups[index];
  }
  const groupOf = tab => groups.find(g => g.tabs.includes(tab));
  const shown = () => groups.slice(0, layout);

  function select(tab) {
    if (tab) tab.background = false;
    const g = tab && groupOf(tab);
    if (g) { g.current = tab; focused = groups.indexOf(g); }
    place();
    drawTabs();
    if (tab) requestAnimationFrame(() => { fitVisible(); if (!tab.pin) tab.term.focus(); });
  }

  // Lay the panes out: each pane shows its current tab, an empty one says how to fill it.
  function place() {
    for (let i = 0; i < layout; i++) group(i);
    if (focused >= layout) focused = layout - 1;
    panes.dataset.layout = String(layout);
    groups.forEach((g, i) => {
      g.el.hidden = i >= layout;
      if (!g.tabs.includes(g.current)) g.current = g.tabs[0] || null;
      for (const t of g.tabs) {
        if (t.pin) continue;   // in its own window
        if (t.pane.parentNode !== g.body) g.body.append(t.pane);
        t.pane.hidden = t !== g.current;
      }
      g.blank.hidden = g.tabs.length > 0;
      g.pinned.hidden = !g.current?.pin;
    });
    active = groups[focused]?.current || null;
  }

  // Fewer panes: the tabs of those that go join the last one kept. More: each new pane takes a tab
  // that was not on screen, so splitting shows something at once.
  function setLayout(n) {
    if (n === layout) return;
    const was = active;
    layout = n;
    for (let i = 0; i < layout; i++) group(i);
    const last = groups[layout - 1];
    for (const g of groups.slice(layout)) { last.tabs.push(...g.tabs); g.tabs = []; g.current = null; }
    for (const g of shown()) {
      if (g.tabs.length) continue;
      const donor = shown().filter(d => d.tabs.length > 1).sort((a, b) => b.tabs.length - a.tabs.length)[0];
      const spare = donor?.tabs.find(t => t !== donor.current && t !== was);
      if (!spare) continue;
      donor.tabs.splice(donor.tabs.indexOf(spare), 1);
      g.tabs.push(spare);
      g.current = spare;
    }
    app.setPreferences({ terminalLayout: n });
    if (was) { const g = groupOf(was); g.current = was; focused = groups.indexOf(g); }
    place();
    drawTabs();
    requestAnimationFrame(() => { fitVisible(); if (!active?.pin) active?.term.focus(); });
  }

  // A tab to another pane (dragged there, or from its menu), before `before` or at the end.
  function moveTab(tab, to, before = null) {
    const from = groupOf(tab);
    if (!from || !to || before === tab) return;
    const at = from.tabs.indexOf(tab);
    from.tabs.splice(at, 1);
    if (from.current === tab) from.current = from.tabs[Math.min(at, from.tabs.length - 1)] || null;
    const index = before ? to.tabs.indexOf(before) : -1;
    to.tabs.splice(index < 0 ? to.tabs.length : index, 0, tab);
    select(tab);
  }

  function fitVisible() { for (const g of shown()) if (g.current) fitTab(g.current); }

  function fitTab(tab) {
    if (!tab || tab.pane.hidden || !tab.pane.clientWidth) return;
    try {
      tab.fit.fit();
      if (tab.status === 'ready') api.resize(tab.id, tab.term.cols, tab.term.rows).catch(() => {});
    } catch { /* not visible yet */ }
  }

  const unseen = tab => tab.background && element.hidden && tabs.includes(tab);

  // One click on the hosts page: connect without leaving it. A host already open (or opening) is left
  // alone; one whose terminal dropped is reconnected.
  function connectHost(hostId) {
    const own = tabs.filter(t => t.hostId === hostId);
    if (own.some(t => t.status === 'ready' || t.status === 'connecting')) return;
    const dropped = own[0];
    if (dropped) { dropped.background = true; return connect(dropped); }
    open(hostId, null, { background: true });
  }

  // The cursor blinks by the clock, in the one terminal that has the focus. xterm's own way (off in
  // app.css) is an endless animation, drawn at the screen's rate for as long as the terminal is open.
  let blinking = null;   // { pane, win, timer }
  function blink(tab) {
    steady();
    const pane = tab.pane, win = pane.ownerDocument.defaultView;
    blinking = { pane, win, timer: win.setInterval(() => pane.toggleAttribute('data-cursor-off'), 500) };
  }
  function steady() {
    if (!blinking) return;
    const { pane, win, timer } = blinking;
    blinking = null;
    pane.removeAttribute('data-cursor-off');
    if (!win.closed) win.clearInterval(timer);
  }

  // The connection was lost while in use: open the shell again, by itself, a few times (reconnect.mjs).
  // Only when nothing has to be asked, and nothing typed or run before is sent again. Enter tries at
  // once, Ctrl+C stops it. All of it is told on one line of the terminal.
  const note = (tab, text) => tab.term.write('\r\x1b[2K\x1b[2m' + text + '\x1b[0m');
  function reconnect(tab) {
    const wait = waitBefore(tab.tried);
    if (wait === null) return stopRetrying(tab, tr('自动重连没有成功。'));
    tab.status = 'waiting';
    note(tab, tr('连接意外断开，{0} 秒后重连（{1}/{2}）· Enter 立即重连，Ctrl+C 停止', wait, tab.tried + 1, TRIES));
    tab.retryTimer = setTimeout(() => connectAgain(tab), wait * 1000);
    drawTabs(); publish();
  }
  async function connectAgain(tab) {
    clearTimeout(tab.retryTimer);
    if (!tabs.includes(tab)) return;
    if (!app.signsInAlone(tab.hostId)) return stopRetrying(tab);   // the host was changed or deleted meanwhile
    tab.tried++;
    tab.again = true;
    tab.status = 'connecting';
    note(tab, tr('正在重连（{0}/{1}）…', tab.tried, TRIES));
    const id = tab.id = tab.pane.dataset.pane = uid('t');
    drawTabs(); publish();
    let result;
    try { result = await api.connect(id, tab.hostId, await app.credentials(tab.hostId), { cols: tab.term.cols, rows: tab.term.rows }, true); }
    catch (error) { result = { message: message(error), retry: false }; }
    if (!tabs.includes(tab) || tab.id !== id) return;   // closed, or stopped, while it connected
    if (result === true) { reached(tab); return opened(tab); }
    tab.again = false;
    if (result.retry) reconnect(tab); else stopRetrying(tab, result.message);
  }
  // Told on the first sign of the new shell, whichever message comes first: before its first words.
  function reached(tab) {
    if (!tab.again) return;
    tab.again = false;
    note(tab, tr('已重新连接。'));
    tab.term.write('\r\n');
  }
  function stopRetrying(tab, text = '') {
    clearTimeout(tab.retryTimer);
    if (tab.again) { api.disconnect(tab.id).catch(() => {}); tab.id = tab.pane.dataset.pane = uid('t'); }
    tab.again = false;
    tab.status = text ? 'failed' : 'closed';
    note(tab, text ? `\x1b[22;31m${text}\x1b[39;2m ` + tr('按 Enter 重新连接。') : tr('连接已断开。按 Enter 重新连接。'));
    tab.term.write('\r\n');
    drawTabs(); publish();
  }
  function opened(tab) {
    tab.status = 'ready';
    tab.since = Date.now();
    tab.line = '';
    tab.nested = false;
    drawTabs(); publish();
    fitTab(tab);
  }

  async function connect(tab, { force = false, reason = '' } = {}) {
    if (tab.dialing && !force) return;   // Enter pressed again while the password is being asked
    clearTimeout(tab.retryTimer);
    tab.tried = 0;
    tab.dialing = true;
    let credentials;
    try { credentials = await app.credentials(tab.hostId, { force, reason }); } finally { tab.dialing = false; }
    if (!tabs.includes(tab)) return;   // closed while it was asked
    if (!credentials && unseen(tab)) return close(tab);
    if (!credentials) { tab.status = 'closed'; tab.term.writeln(tr('\r\n[2m已取消连接。按 Enter 重新连接。[0m')); drawTabs(); publish(); return; }
    tab.status = 'connecting';
    drawTabs(); publish();
    tab.id = uid('t');
    tab.pane.dataset.pane = tab.id;
    try {
      await api.connect(tab.id, tab.hostId, credentials, { cols: tab.term.cols, rows: tab.term.rows });
      if (!tabs.includes(tab)) return;
      opened(tab);
    } catch (error) {
      if (!tabs.includes(tab)) return;   // closed while it connected
      const text = message(error);
      tab.status = 'failed';
      drawTabs(); publish();
      if (authFailed(text)) return connect(tab, { force: true, reason: tr('登录失败，请检查后重试。') });
      if (unseen(tab)) {
        const hostId = tab.hostId;
        close(tab);
        toast(tr('{0} 连接失败：{1}', app.hostLabel(hostId), text), { tone: 'danger', action: tr('重试'), onAction: () => connectHost(hostId) });
        return;
      }
      tab.term.writeln(tr('\r\n[31m连接失败：{0}[0m', text));
      tab.term.writeln(tr('[2m按 Enter 重新连接。[0m'));
    }
  }

  // into: the pane whose + was clicked; else the first empty pane on screen, else the focused one.
  // background: opened from the hosts page (one click), which stays where it is.
  function open(hostId, into = null, { background = false } = {}) {
    for (let i = 0; i < layout; i++) group(i);
    const target = groups[into ?? -1] && into < layout ? groups[into] : shown().find(g => !g.tabs.length) || groups[focused];
    const pane = document.createElement('div');
    pane.className = 'terminal-pane';
    target.body.append(pane);
    const preferences = store.get().preferences;
    const term = new Terminal({
      fontFamily: fontFamily(preferences.terminalFont),
      fontSize: preferences.terminalFontSize || 14,
      lineHeight: 1.25,
      // 500: at 400 the strokes look thin on the dark ground and pale on the light one.
      fontWeight: 500,
      fontWeightBold: 700,
      cursorBlink: true,
      cursorStyle: 'bar',
      cursorWidth: 2,
      scrollback: 10000,
      allowProposedApi: true,
      allowTransparency: true,   // pinned to a card, it shows the card's see-through ground (pin.js)
      theme: terminalTheme(),
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.open(pane);
    const highlights = new SemanticHighlights(term, preferences.terminalHighlights !== false);
    // key: stays the same across reconnects (the id does not); names the tab's pinned window.
    const tab = { id: uid('t'), key: uid('p'), hostId, term, fit, search, pane, highlights, status: 'connecting', line: '', background, pin: null, tried: 0, again: false };
    // The bundled font may still be loading: re-measure once it is ready.
    fontsReady.then(() => { term.options.fontFamily = fontFamily(store.get().preferences.terminalFont); fitTab(tab); });
    tabs.push(tab);
    // opsyn (the terminal edition) running in this tab says so (ESC ] 6973 ; nest ; 1 BEL) and
    // handles "#" itself until it says it has ended (… nest ; 0).
    term.parser.registerOscHandler(6973, data => {
      if (data === 'nest;1' || data === 'nest;0') tab.nested = data === 'nest;1';
      return true;
    });

    term.onData(data => {
      if (tab.ai) { ai.key(tab, data); return; }   // the assistant has this terminal until it hands it back
      if (tab.status === 'ready') {
        // "# 问题" + Enter: the shell gets it as a comment (does nothing, and the question stays
        // in the scrollback); the assistant takes over this terminal.
        const question = data === '\r' && !tab.nested ? questionOf(tab) : null;
        if (question) {
          tab.line = '';
          if (!app.store.get().preferences.askedInTerminal) app.setPreferences({ askedInTerminal: true });
          ai.begin(tab, question);
          return;
        }
        trackLine(tab, data);
        if (data.includes('\r')) tab.ran = true;   // a command was sent: back at the prompt, it has ended
        api.write(tab.id, data);
      }
      else if (tab.status === 'waiting' || tab.again) {   // reconnecting by itself: other keys go nowhere
        if (data === '\x03') stopRetrying(tab);
        else if (data === '\r' && tab.status === 'waiting') connectAgain(tab);
      }
      else if ((tab.status === 'closed' || tab.status === 'failed') && data === '\r') connect(tab);
    });
    term.attachCustomKeyEventHandler(event => {
      if (event.type !== 'keydown') return true;
      if (tabKey(event)) return false;   // the page's own (below), not for the shell
      const action = terminalKey(event, { selected: term.hasSelection() });
      if (action === 'copy' || action === 'copy-clear') copySelection(tab);
      if (action === 'copy-clear') term.clearSelection();
      if (action === 'find' && !tab.pin) openSearch();   // the search bar is in the main window
      // 'paste': the browser fires a paste event on xterm's textarea and xterm pastes from it.
      // Only keep xterm from also sending the key itself (^V).
      return !action;
    });
    pane.addEventListener('contextmenu', event => {
      const selection = term.getSelection();
      contextMenu(event, [
        { label: tr('复制'), icon: 'copy', hint: keyLabel('Ctrl C'), run: () => copySelection(tab) },
        { label: tr('粘贴'), icon: 'clipboard', hint: keyLabel('Ctrl V'), run: () => paste(tab) },
        ...(tab.ai || tab.status !== 'ready' ? [] : [selection.trim()
          ? { label: tr('问 AI'), icon: 'assistant', run: () => ai.prompt(tab, { question: tr('看看选中的这段输出是什么情况，有问题就处理'), context: selection.trim().slice(-6000) }) }
          : { label: tr('问 AI'), icon: 'assistant', hint: tr('# 问题 ↵'), run: () => ai.prompt(tab) }]),
        'separator',
        ...(tab.pin ? [] : [{ label: tr('查找'), icon: 'search', hint: keyLabel('Ctrl F'), run: openSearch }]),
        { label: tr('清屏'), icon: 'refresh', run: () => term.clear() },
        'separator',
        pinItem(tab),
      ], term.textarea);
    });

    // Clicking into a pane focuses it (without moving anything).
    term.textarea?.addEventListener('focus', () => { const g = groupOf(tab); if (active !== tab && g?.current === tab) { focused = groups.indexOf(g); place(); drawTabs(); } });
    term.textarea?.addEventListener('focus', () => blink(tab));
    term.textarea?.addEventListener('blur', steady);
    term.onCursorMove(() => { if (blinking?.pane === pane) blink(tab); });   // typed or printed: shown at once
    target.tabs.push(tab);
    if (background) { if (!target.current) target.current = tab; place(); drawTabs(); publish(); }
    else select(tab);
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

  // ---- pinned out to a window of its own (pin.js) ----------------------------------------
  const pinItem = tab => (tab.pin
    ? { label: tr('放回主窗口'), icon: 'pin', run: () => unpin(tab) }
    : { label: tr('钉到小窗'), icon: 'pin', run: () => pin(tab) });

  // xterm schedules its next frame and the cursor's blink on the window it is in. Moved to another
  // window, one still waiting in the old one would never run if that window closes (a frame in the
  // closed window: the terminal stops drawing). Start them again in the new one. (xterm internals:
  // its version is pinned; the shell and pin smokes check drawing after a move.)
  function rehome(tab, from) {
    steady();   // the focus that follows starts it in the new window
    const debouncer = tab.term._core?._renderService?._renderDebouncer;
    if (debouncer?._animationFrame !== undefined) {
      try { from.cancelAnimationFrame(debouncer._animationFrame); } catch { /* already closed */ }
      debouncer._animationFrame = undefined;
    }
    tab.term.options.cursorBlink = false;
    tab.term.options.cursorBlink = true;
    tab.term.refresh(0, tab.term.rows - 1);
  }

  // A pinned terminal's strip (folded at a screen edge) says what it printed last, and that it is
  // printing: output in the last moment is work going on; back at the prompt after that, it has ended.
  // While the assistant works in it (# 提问), the strip follows the assistant instead: its step,
  // what it waits for you to allow or answer (marked), how it ended.
  const BUSY_FOR = 1500;
  function outputFor(tab) {
    tab.lastOutput = Date.now();
    // Quiet from the last output on, not the first of a burst: else it would say "running" for good.
    clearTimeout(tab.idleTimer);
    tab.idleTimer = setTimeout(() => showActivity(tab), BUSY_FOR + 50);
    if (tab.activityTimer) return;
    tab.activityTimer = setTimeout(() => { tab.activityTimer = null; showActivity(tab); }, 250);
  }
  function showActivity(tab) {
    if (!tab.pin) return;
    const lines = lastLines(tab.term, 9);
    const name = app.hostLabel(tab.hostId);
    const glance = tab.status === 'ready' && tab.ai?.glance();
    if (glance) { tab.ran = false; return tab.pin.set({ name, ...glance }); }
    const state = stateOf(tab), busy = Date.now() - (tab.lastOutput || 0) < BUSY_FOR;
    const atPrompt = /[$#>%]\s*$/.test(lines.at(-1) || '');
    const last = [...lines].reverse().find((l, i) => l.trim() && !(i === 0 && atPrompt)) || '';
    const label = state !== 'connected' ? undefined : busy ? tr('运行中') : atPrompt && tab.ran ? tr('已结束') : undefined;
    tab.pin.set({ name, state, label, busy, activity: last.trim() });
  }
  // The screen's last lines up to the cursor (blank ones at the end left off).
  function lastLines(term, count) {
    const b = term.buffer.active;
    let end = b.baseY + b.cursorY;
    while (end > 0 && !b.getLine(end)?.translateToString(true).trim()) end--;
    const lines = [];
    for (let y = Math.max(0, end - count + 1); y <= end; y++) lines.push(b.getLine(y)?.translateToString(true) ?? '');
    return lines;
  }

  async function pin(tab) {
    if (tab.pin) return tab.pin.focus();
    if (tab.pinning) return;
    tab.pinning = true;
    let handle;
    try {
      handle = await openPin({
        app, kind: 't', key: tab.key, onBack: () => unpin(tab), onResize: () => fitTab(tab), onOpen: () => tab.term.focus(),
        // The preview scrolls the scrollback itself: xterm would turn the wheel into keys for a
        // full-screen program (less, vim), sent to the server. Gone, it is at the newest again.
        onWheel: event => {
          const lines = event.deltaMode === 1 ? event.deltaY : event.deltaY / 33;
          tab.term.scrollLines(Math.sign(lines) * Math.max(1, Math.round(Math.abs(lines))));
        },
        onPeek: shown => { if (!shown) tab.term.scrollToBottom(); },
      });
    }
    catch (error) { return fail(error); }
    finally { tab.pinning = false; }
    if (!tabs.includes(tab)) return handle.close();   // closed while the window opened
    tab.pin = handle;
    showActivity(tab);
    handle.body.append(tab.pane);
    tab.pane.hidden = false;
    tab.term.open(tab.pane);   // xterm notices it is in another window now (its frames, pixel ratio)
    rehome(tab, window);
    tab.term.options.fontSize = fontSize(store.get().preferences.terminalFontSize, true);
    tab.term.options.theme = themeFor(tab);
    place();
    drawTabs();
    handle.win.requestAnimationFrame(() => { fitTab(tab); tab.term.focus(); });
    handle.focus();
  }

  // Back into its pane, shown there; the window goes.
  function unpin(tab) {
    const handle = tab.pin;
    if (!handle) return;
    tab.pin = null;
    place();
    tab.term.open(tab.pane);
    rehome(tab, handle.win);
    tab.term.options.fontSize = fontSize(store.get().preferences.terminalFontSize, false);
    tab.term.options.theme = themeFor(tab);
    handle.close();
    if (tabs.includes(tab)) select(tab);
  }

  function drawPinned() {
    for (const t of tabs) showActivity(t);
    for (const g of groups) {
      const t = g.current?.pin ? g.current : null;
      g.pinned.hidden = !t;
      if (t) render(g.pinned, html`
        <span class="empty-icon">${ico('pin', 'lg')}</span>
        <p class="terminal-pinned-text">${tr('{0} 已钉到小窗', app.hostLabel(t.hostId))}</p>
        <div class="terminal-pinned-actions">
          <button class="btn btn-sm" type="button" data-pin-show="${t.key}">${tr('显示小窗')}</button>
          <button class="btn btn-sm" type="button" data-pin-back="${t.key}">${tr('放回这里')}</button>
        </div>`);
    }
  }

  function close(tab) {
    if (!tabs.includes(tab)) return;
    clearTimeout(tab.retryTimer);
    if (blinking?.pane === tab.pane) steady();
    if (tab.pin) { const handle = tab.pin; tab.pin = null; handle.close(); }
    ai.detach(tab);
    api.disconnect(tab.id).catch(() => {});
    tab.highlights.dispose();
    tab.term.dispose();
    tab.pane.remove();
    tabs.splice(tabs.indexOf(tab), 1);
    const g = groupOf(tab);
    const at = g.tabs.indexOf(tab);
    g.tabs.splice(at, 1);
    if (g.current === tab) g.current = g.tabs[Math.min(at, g.tabs.length - 1)] || null;   // its neighbour takes the pane
    publish();
    if (tab !== active) { place(); drawTabs(); requestAnimationFrame(fitVisible); return; }
    select(g.current || shown().map(x => x.current).find(Boolean) || null);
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
  // Tabs live in the page's strip (one pane) or in each pane's own strip (split): handled on the page.
  const page = $('.terminal-page', element);
  on(page, 'click', '[data-close]', (event, button) => { event.stopPropagation(); const tab = byId(button.dataset.close); if (tab) close(tab); });
  on(tabStrip, 'click', '[data-ask-open]', () => { if (active) ai.prompt(active); });
  on(tabStrip, 'click', '[data-pin-toggle]', () => { if (active) (active.pin ? unpin(active) : pin(active)); });
  const byKey = key => tabs.find(t => t.key === key);
  on(panes, 'click', '[data-pin-show]', (_e, button) => byKey(button.dataset.pinShow)?.pin?.focus());
  on(panes, 'click', '[data-pin-back]', (_e, button) => { const tab = byKey(button.dataset.pinBack); if (tab) unpin(tab); });
  // The page going (reload): its pinned windows have nothing left to show.
  window.addEventListener('beforeunload', () => { for (const t of tabs) t.pin?.close(); });
  on(tabStrip, 'click', '[data-layout]', (_e, button) => setLayout(Number(button.dataset.layout)));
  on(page, 'click', '[data-tab]', (_e, tabEl) => select(byId(tabEl.dataset.tab)));
  // current: the host in view has the focus, so Enter opens another terminal on it.
  function chooseHost(anchor, into, current = '') {
    const { hosts, preferences } = store.get();
    if (!hosts.length) return app.navigate('hosts', { add: true });
    menu(anchor, sectionItems(groupHosts(hosts, preferences.hostOrder, preferences.groupOrder), h => ({ label: h.name, icon: 'host', first: h.id === current, run: () => open(h.id, into) })));
  }
  on(page, 'click', '[data-new]', (_e, button) => chooseHost(button, Number(button.dataset.new) || 0));
  // New, close and switch tabs from the keyboard, wherever the focus is on this page. Through every pane, in order.
  document.addEventListener('keydown', event => {
    const action = element.hidden ? '' : tabKey(event);
    if (!action || document.querySelector('dialog[open], .menu[data-popup]')) return;
    event.preventDefault();
    if (action === 'new') {
      const button = $(`[data-new="${focused}"]`, page), box = button.getBoundingClientRect(), back = active && !active.pin ? active.term : button;
      return chooseHost({ x: box.left, y: box.bottom + 4, focus: { focus: () => back.focus() } }, focused, active?.hostId);
    }
    if (action === 'close') { if (active) close(active); return; }
    const all = shown().flatMap(g => g.tabs), step = action === 'next' ? 1 : -1;
    if (all.length > 1) select(all[(all.indexOf(active) + step + all.length) % all.length]);
  });
  // Clicking an empty pane focuses it, so the next terminal goes there.
  on(panes, 'click', '.terminal-blank', (_e, blank) => { const g = groups.find(x => x.blank === blank); if (g) { focused = groups.indexOf(g); place(); drawTabs(); } });
  page.addEventListener('keydown', event => {
    const tabEl = event.target.closest?.('[data-tab]');
    if (!tabEl || !['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
    const g = groupOf(byId(tabEl.dataset.tab));
    const index = g.tabs.indexOf(byId(tabEl.dataset.tab)), step = event.key === 'ArrowRight' ? 1 : -1;
    const next = g.tabs[(index + step + g.tabs.length) % g.tabs.length];
    select(next);
    $(`[data-tab="${next.id}"]`, page)?.focus();
  });
  // Another pane, from the tab's menu (the keyboard way to do what dragging does).
  const PANE_NAMES = { 2: [tr('左屏'), tr('右屏')], 4: [tr('左上屏'), tr('右上屏'), tr('左下屏'), tr('右下屏')] };
  page.addEventListener('contextmenu', event => {
    const tabEl = event.target.closest?.('[data-tab]');
    if (!tabEl) return;
    const tab = byId(tabEl.dataset.tab), from = groupOf(tab);
    contextMenu(event, [
      ...(layout > 1 ? shown().filter(g => g !== from).map(g => ({ label: tr('移到{0}', PANE_NAMES[layout][groups.indexOf(g)]), icon: 'arrow-right', run: () => moveTab(tab, g) })) : []),
      ...(layout > 1 ? ['separator'] : []),
      pinItem(tab),
      { label: tr('关闭'), icon: 'close', hint: keyLabel('Ctrl Shift W'), run: () => close(tab) },
    ], tabEl);
  });
  // Dragging a tab: onto another pane (its strip or its terminal), or between tabs to reorder.
  let dragged = null;
  const dropTarget = target => {
    const el = target.closest?.('.terminal-group');
    if (el) return layout > 1 ? groups.find(g => g.el === el) : null;
    return target.closest?.('#term-tabs') && layout === 1 ? groups[0] : null;
  };
  const markDrop = g => { for (const x of groups) x.el.dataset.drop = String(x === g && (x !== groupOf(dragged) || layout === 1)); };
  page.addEventListener('dragstart', event => {
    const tabEl = event.target.closest?.('[data-tab]');
    if (!tabEl) return;
    dragged = byId(tabEl.dataset.tab);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', app.hostLabel(dragged.hostId));
  });
  page.addEventListener('dragover', event => {
    const g = dragged && dropTarget(event.target);
    if (!g) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    markDrop(g);
  });
  page.addEventListener('drop', event => {
    const g = dragged && dropTarget(event.target);
    if (!g) return;
    event.preventDefault();
    const before = event.target.closest?.('[data-tab]'), tab = dragged;
    // The dragged tab is redrawn by the move, so its dragend never reaches the page: finish here.
    dragged = null;
    markDrop(null);
    moveTab(tab, g, before ? byId(before.dataset.tab) : null);
  });
  page.addEventListener('dragleave', event => { if (dragged && !page.contains(event.relatedTarget)) markDrop(null); });
  page.addEventListener('dragend', () => { dragged = null; markDrop(null); });
  on(empty, 'click', '[data-open]', (_e, button) => open(button.dataset.open));
  on(empty, 'click', '[data-add]', () => app.navigate('hosts', { add: true }));

  const byId = id => tabs.find(t => t.id === id);
  const decode = data => Uint8Array.from(atob(data), c => c.charCodeAt(0));
  const flow = outputFlow((id, bytes) => api.shown(id, bytes));
  app.on('data', event => {
    const tab = byId(event.id), bytes = decode(event.data);
    if (tab) reached(tab);
    if (!tab || ai.hold(tab, bytes)) return flow.skip(event.id, bytes.length);
    flow.write(tab.term, event.id, bytes);
    if (tab.pin) outputFor(tab);
  });
  app.on('stage', event => { const tab = byId(event.id); if (tab && !tab.again) tab.term.writeln(`\x1b[2m${event.message}\x1b[0m`); });
  app.on('fault', event => { const tab = byId(event.id); if (!tab || tab.again) return; ai.detach(tab); tab.term.writeln(`\r\n\x1b[31m${event.message}\x1b[0m`); });
  app.on('status', event => {
    const tab = byId(event.id);
    if (event.status === 'closed') flow.forget(event.id);
    if (tab && event.status === 'ready') reached(tab);
    if (!tab || event.status !== 'closed' || tab.status !== 'ready') return;
    ai.detach(tab);
    tab.term.write(leftOver(tab.term.buffer.active.type === 'alternate'));
    if (!event.ended && app.signsInAlone(tab.hostId)) {
      tab.tried = triesAfter(tab.tried, Date.now() - tab.since);
      tab.term.write('\r\n');
      return reconnect(tab);
    }
    tab.status = 'closed';
    tab.term.writeln(tr('\r\n[2m连接已断开。按 Enter 重新连接。[0m'));
    drawTabs(); publish();
  });

  new ResizeObserver(fitVisible).observe(panes);
  new MutationObserver(() => { for (const t of tabs) t.term.options.theme = themeFor(t); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
  store.subscribe(state => {
    const { terminalFontSize: size, terminalFont, terminalHighlights } = state.preferences;
    const family = fontFamily(terminalFont);
    for (const t of tabs) {
      const wanted = fontSize(size, !!t.pin);
      if (t.term.options.fontSize !== wanted || t.term.options.fontFamily !== family) {
        t.term.options.fontSize = wanted;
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
    connectHost,
    // reuse (a double click on a host): its tab if it has one, newest connected first.
    show(params) {
      const own = params?.reuse ? tabs.filter(t => t.hostId === params.hostId) : [];
      const mine = own.filter(t => t.status === 'ready').at(-1) || own.at(-1);
      if (mine) select(mine);
      else if (params?.hostId) open(params.hostId);
      else if (active) requestAnimationFrame(() => { fitVisible(); if (!active.pin) active.term.focus(); });
    },
  };
}
