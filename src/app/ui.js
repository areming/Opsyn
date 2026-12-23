// Small DOM helpers shared by every page. No framework: pages render HTML strings built
// with html`` (which escapes interpolations) and attach behaviour with event delegation.
import { tr, LOCALE } from './i18n.mjs';
import { icon } from '../ui/icons.js';

export const api = window.opsyn;

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ESCAPES[c]);

// Marks a string as already-safe HTML so html`` does not escape it again.
class Safe { constructor(value) { this.value = value; } toString() { return this.value; } }
export const raw = value => new Safe(String(value));

export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((value, i) => {
    if (Array.isArray(value)) out += value.map(v => (v instanceof Safe ? v.value : escape(v))).join('');
    else if (value instanceof Safe) out += value.value;
    else if (value === false || value === null || value === undefined) out += '';
    else out += escape(value);
    out += strings[i + 1];
  });
  return new Safe(out);
}

// tr() for a sentence with HTML pieces in it (keys, code): the sentence is translated and escaped,
// the pieces go in as they are. tr() alone would escape them again.
export function trHtml(text, ...pieces) {
  const parts = tr(text, ...pieces.map((_, i) => `\uE000${i}\uE001`)).split(/\uE000(\d+)\uE001/);
  return html(parts.filter((_, i) => i % 2 === 0), ...parts.filter((_, i) => i % 2 === 1).map(i => pieces[Number(i)]));
}

export const ico = (name, size) => raw(icon(name, size ? { size } : {}));

export function $(selector, root = document) { return root.querySelector(selector); }
export function $$(selector, root = document) { return [...root.querySelectorAll(selector)]; }

// Render by patching, not replacing: nodes that are still there stay (hover, focus, caret, scroll,
// text selection, open <details>), only what changed is touched, and CSS transitions get to play.
// Rows are matched by a key attribute so a list that reorders moves its rows instead of rebuilding.
export function render(element, content) {
  const template = document.createElement('template');
  template.innerHTML = content instanceof Safe ? content.value : escape(content);
  if (!element.firstChild) { element.append(template.content); return; }
  morphChildren(element, template.content);
}

const KEYS = ['id', 'data-key', 'data-host', 'data-path', 'data-tab', 'data-task', 'data-section', 'data-group', 'data-session'];
function keyOf(node) {
  if (node.nodeType !== 1) return null;
  for (const name of KEYS) { const value = node.getAttribute(name); if (value !== null) return `${node.tagName}:${name}=${value}`; }
  return null;
}
const sameKind = (a, b) => a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.tagName === b.tagName && a.getAttribute('type') === b.getAttribute('type')));

function morphChildren(from, to) {
  const keyed = new Map();
  for (const node of from.childNodes) { const key = keyOf(node); if (key && !keyed.has(key)) keyed.set(key, node); }
  let cursor = from.firstChild;
  for (const next of [...to.childNodes]) {
    const key = keyOf(next);
    let match = null;
    if (key) { match = keyed.get(key) || null; if (match && !sameKind(match, next)) match = null; }
    else if (cursor && !keyOf(cursor) && sameKind(cursor, next)) match = cursor;
    if (!match) { from.insertBefore(next, cursor); continue; }
    if (key) keyed.delete(key);
    if (match === cursor) cursor = cursor.nextSibling; else from.insertBefore(match, cursor);
    morphNode(match, next);
  }
  while (cursor) { const after = cursor.nextSibling; cursor.remove(); cursor = after; }
}

function morphNode(from, to) {
  if (from.nodeType !== 1) { if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue; return; }
  const tag = from.tagName;
  // Form controls: what the page renders wins only when it changed; otherwise the user's edit stays.
  const valueChanged = tag === 'INPUT' && from.getAttribute('value') !== to.getAttribute('value');
  const checkedChanged = tag === 'INPUT' && from.hasAttribute('checked') !== to.hasAttribute('checked');
  for (const { name } of [...from.attributes]) {
    if (!to.hasAttribute(name) && !(tag === 'DETAILS' && name === 'open')) from.removeAttribute(name);
  }
  for (const { name, value } of [...to.attributes]) {
    if (tag === 'DETAILS' && name === 'open') continue;   // the user's own expand / collapse stays
    if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  }
  if (valueChanged) from.value = to.getAttribute('value') ?? '';
  if (checkedChanged) from.checked = to.hasAttribute('checked');
  if (tag === 'TEXTAREA') {
    if (from.defaultValue !== to.defaultValue) { from.defaultValue = to.defaultValue; from.value = to.defaultValue; }
    return;
  }
  morphChildren(from, tag === 'TEMPLATE' ? to.content : to);
}

// Delegated events: on(root, 'click', '[data-action="x"]', handler)
export function on(root, type, selector, handler) {
  root.addEventListener(type, event => {
    const target = event.target.closest(selector);
    if (target && root.contains(target)) handler(event, target);
  });
}

// ---- formatting -----------------------------------------------------------------
export function bytes(value) {
  if (!Number.isFinite(value)) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = value, unit = 0;
  while (n >= 1024 && unit < units.length - 1) { n /= 1024; unit++; }
  return `${n >= 10 || unit === 0 ? Math.round(n) : n.toFixed(1)} ${units[unit]}`;
}

export function when(value) {
  if (!value) return '';
  const date = new Date(value);
  const now = new Date();
  const time = date.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (date.toDateString() === now.toDateString()) return tr('今天 {0}', time);
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return tr('昨天 {0}', time);
  return date.toLocaleDateString(LOCALE, { month: 'numeric', day: 'numeric' }) + ' ' + time;
}

export function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return tr('{0} 秒', (ms / 1000).toFixed(1));
  const seconds = Math.round(ms / 1000);   // rounded first, so 119.6 s is 2 min 0 s, not 1 min 60 s
  if (seconds < 60) return tr('{0} 秒', seconds);
  return tr('{0} 分 {1} 秒', Math.floor(seconds / 60), seconds % 60);
}

export const message = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// ---- toasts -----------------------------------------------------------------------
// A short notice at the top centre. One at a time: a new one replaces the last. It leaves on its
// own (success / info quickly, warnings and errors later, notices with an action later still),
// waits while the pointer is on it, and a click dismisses it.
export function toast(text, { tone, action, onAction, timeout } = {}) {
  const region = $('#toasts');
  for (const old of region.children) old.remove();
  const item = document.createElement('div');
  item.className = 'toast';
  item.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
  if (tone) item.dataset.tone = tone;
  const iconName = { success: 'check', danger: 'status-error', warning: 'status-warning' }[tone] || 'status-info';
  render(item, html`${ico(iconName, 'sm')}<span class="toast-text">${text}</span>${action ? html`<button class="btn btn-sm btn-ghost" type="button">${action}</button>` : ''}`);
  let timer = null;
  const close = () => {
    clearTimeout(timer);
    if (!item.isConnected || item.dataset.leaving) return;
    item.dataset.leaving = '';
    setTimeout(() => item.remove(), 160);
  };
  const life = timeout ?? (action ? 8000 : tone === 'danger' ? 7000 : tone === 'warning' ? 4500 : 1800);
  const arm = () => { clearTimeout(timer); timer = setTimeout(close, life); };
  item.addEventListener('pointerenter', () => clearTimeout(timer));
  item.addEventListener('pointerleave', arm);
  item.addEventListener('click', event => {
    if (action && event.target.closest('.btn')) onAction?.();
    close();
  });
  region.append(item);
  arm();
  return close;
}

// Inline "done" on the button that copied: its icon turns into a check for a moment, no notice.
export function copied(button) {
  if (!button) return toast(tr('已复制'));
  const icon = button.querySelector('.icon');
  if (!icon || button.dataset.copied !== undefined) return;
  const before = icon.outerHTML;
  button.dataset.copied = '';
  icon.outerHTML = ico('check', 'sm').value;
  setTimeout(() => { const now = button.querySelector('.icon'); if (now) now.outerHTML = before; delete button.dataset.copied; }, 1200);
}

// A sign-in that typing the password or passphrase again may fix. Not one with ssh-agent: nothing is
// asked for there, so trying again by itself would go round for ever.
export const authFailed = text => /authentication|认证|密码|passphrase/i.test(text) && !/ssh-agent/i.test(text);
export const fail = error => toast(message(error), { tone: 'danger' });

// ---- dialogs ----------------------------------------------------------------------
// dialog({ title, icon, tone, body, actions: [{ label, value, tone }], form }) -> Promise<{ value, data }>
// icon (with tone: accent, danger, warning) says what the dialog is about, before the title.
export function dialog({ title, icon = '', tone = 'accent', body = '', actions = [{ label: tr('确定'), value: 'ok', tone: 'primary' }], wide = false, onOpen }) {
  return new Promise(resolve => {
    const element = document.createElement('dialog');
    // Three choices or more get the wide dialog: in English their labels do not fit one row of the narrow one.
    element.className = 'dialog' + (wide || actions.length >= 3 ? ' dialog-wide' : '');
    const id = 'd' + Math.random().toString(36).slice(2);
    element.setAttribute('aria-labelledby', id);
    render(element, html`
      <form method="dialog" novalidate>
        <div class="dialog-header">
          ${icon ? html`<span class="dialog-mark" data-tone="${tone}">${ico(icon)}</span>` : ''}
          <h2 class="dialog-title" id="${id}">${title}</h2>
          <button class="btn btn-icon btn-ghost" value="cancel" formnovalidate aria-label="${tr('关闭')}" data-tip="${tr('关闭')}">${ico('close')}</button>
        </div>
        <div class="dialog-body">${body}</div>
        ${actions.length ? html`<div class="dialog-footer">
          ${actions.map(a => html`<button class="btn ${a.tone ? 'btn-' + a.tone : ''}" value="${a.value}" ${a.value === 'cancel' ? raw('formnovalidate') : ''}>${a.label}</button>`)}
        </div>` : ''}
      </form>`);
    document.body.append(element);
    const form = element.querySelector('form');
    form.addEventListener('submit', event => {
      const value = event.submitter?.value || 'ok';
      if (value !== 'cancel' && !form.checkValidity()) { event.preventDefault(); form.reportValidity(); return; }
      element.returnValue = value;
    });
    // Enter in a field presses the main button. Left to the browser it presses the form's first one:
    // the ✕ in the header, so a password typed and confirmed with Enter was a cancel.
    form.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.defaultPrevented || event.target.tagName !== 'INPUT') return;
      event.preventDefault();
      if (['checkbox', 'radio'].includes(event.target.type)) return;   // a choice, not the end of typing
      const main = form.querySelector('.dialog-footer .btn-primary, .dialog-footer .btn-danger');
      if (main) form.requestSubmit(main);
    });
    element.addEventListener('close', () => {
      const data = Object.fromEntries(new FormData(form));
      element.remove();
      resolve({ value: element.returnValue || 'cancel', data, form });
    });
    element.showModal();
    // The buttons stay on one row: a dialog too narrow for them (longer labels in English) widens by
    // what is missing, up to its max-width; only past that do they wrap. Measured by layout (the
    // opening animation scales the box, so its drawn size is not the real one).
    const footer = element.querySelector('.dialog-footer');
    if (footer) {
      footer.style.flexWrap = 'nowrap'; footer.style.justifyContent = 'flex-start';
      const first = footer.firstElementChild, last = footer.lastElementChild, style = getComputedStyle(footer);
      const missing = last.offsetLeft + last.offsetWidth - first.offsetLeft + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) - footer.clientWidth;
      footer.style.flexWrap = footer.style.justifyContent = '';
      if (missing > 0) element.style.width = element.offsetWidth + missing + 2 + 'px';   // 2: rounding
    }
    onOpen?.(element);
  });
}

export async function confirm({ title, text, action, tone = 'danger', icon = tone === 'danger' ? 'trash' : 'question' }) {
  const { value } = await dialog({
    title, icon, tone: tone === 'danger' ? 'danger' : 'accent',
    body: html`<p>${text}</p>`,
    actions: [{ label: tr('取消'), value: 'cancel' }, { label: action, value: 'ok', tone }],
  });
  return value === 'ok';
}

// ---- tiny store --------------------------------------------------------------------
export function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) { state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }; listeners.forEach(fn => fn(state)); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// Single-selection groups (tabs, segmented) with roving tabindex and arrow keys.
// Safe to call after every render: render() keeps the container, so the listeners are added once
// and later calls only swap in the newest callback.
export function selectable(container, itemSelector, stateAttribute, onSelect) {
  if (!container) return;
  const items = () => $$(itemSelector, container);
  for (const el of items()) el.tabIndex = el.getAttribute(stateAttribute) === 'true' ? 0 : -1;
  const bound = container.selectableOptions;
  container.selectableOptions = { onSelect };
  if (bound) return;
  const choose = (item, focus) => {
    for (const el of items()) { el.setAttribute(stateAttribute, String(el === item)); el.tabIndex = el === item ? 0 : -1; }
    if (focus) item.focus();
    container.selectableOptions.onSelect?.(item);
  };
  container.addEventListener('click', event => { const item = event.target.closest(itemSelector); if (item) choose(item, false); });
  container.addEventListener('keydown', event => {
    const keys = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 };
    const current = event.target.closest(itemSelector);
    if (!current) return;
    const list = items(), index = list.indexOf(current);
    let next;
    if (event.key in keys) next = list[(index + keys[event.key] + list.length) % list.length];
    else if (event.key === 'Home') next = list[0];
    else if (event.key === 'End') next = list.at(-1);
    if (!next) return;
    event.preventDefault();
    choose(next, true);
  });
}

export function uid(prefix = 'x') {
  return prefix + '-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

// Popup menu. items: { label, icon, run, danger, hint, meta, checked, first } | 'separator'.
// first: has the focus when it opens (else the checked one, else the one on top).
// Opens below the anchor element, or at the pointer when the anchor is a { x, y, focus } point
// (right-click menus). options.match: as wide as the anchor (used as a dropdown).
// Opens in the anchor's window: a pinned terminal's menu opens in that small window (src/app/pin.js),
// whose elements are not instances of this window's Element.
const isElement = node => node?.nodeType === 1;
export function menu(anchor, items, options = {}) {
  const doc = isElement(anchor) ? anchor.ownerDocument : anchor.doc || document, view = doc.defaultView;
  doc.querySelector('.menu[data-popup]')?.remove();
  const element = doc.createElement('div');
  element.className = 'menu';
  element.dataset.popup = '';
  element.setAttribute('role', 'menu');
  render(element, html`${items.map((item, i) => item === 'separator'
    ? html`<hr class="menu-sep">`
    : item.heading ? html`<p class="menu-label truncate" role="presentation">${item.heading}</p>`
    : html`<button class="menu-item ${item.danger ? 'menu-item-danger' : ''}" type="button" role="menuitem" data-index="${i}" ${item.title ? raw(`data-tip="${escape(item.title)}"`) : ''}>${item.icon ? ico(item.icon, 'sm') : ''}<span class="menu-text">${item.meta ? html`<span class="truncate">${item.label}</span><span class="menu-meta mono" translate="no">${item.meta}</span>` : item.label}</span>${item.hint ? html`<kbd class="menu-hint">${item.hint}</kbd>` : ''}${item.checked ? html`<span class="menu-check">${ico('check', 'sm')}</span>` : ''}</button>`)}`);
  element.popover = 'manual';   // top layer: shows above modal dialogs too
  // A modal dialog makes everything outside it inert (unclickable): open inside the dialog.
  const host = (isElement(anchor) && anchor.closest('dialog[open]')) || doc.body;
  host.append(element);
  element.showPopover?.();
  if (options.match && isElement(anchor)) element.style.width = anchor.offsetWidth + 'px';
  const point = !isElement(anchor);
  const box = point ? { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y } : anchor.getBoundingClientRect();
  const width = element.offsetWidth, height = element.offsetHeight;
  // Open toward the page: start at the anchor's left edge, or end at its right edge when that
  // would run off the window. Never cover the navigation rail.
  const floor = (doc.querySelector('.rail')?.getBoundingClientRect().right ?? 0) + 8;
  const start = point || box.left + width <= view.innerWidth - 8 ? box.left : box.right - width;
  element.style.left = Math.max(point ? 8 : Math.min(floor, box.left), Math.min(start, view.innerWidth - width - 8)) + 'px';
  element.style.top = Math.max(8, box.bottom + height + 8 > view.innerHeight ? box.top - height - 4 : box.bottom + 4) + 'px';
  const close = () => { element.remove(); doc.removeEventListener('pointerdown', outside, true); doc.removeEventListener('keydown', key, true); (point ? anchor.focus : anchor)?.focus?.(); };
  const outside = event => { if (!element.contains(event.target)) close(); };
  const key = event => {
    const buttons = [...element.querySelectorAll('.menu-item')];
    const index = buttons.indexOf(doc.activeElement);
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.key === 'ArrowDown') { event.preventDefault(); buttons[(index + 1) % buttons.length].focus(); }
    if (event.key === 'ArrowUp') { event.preventDefault(); buttons[(index - 1 + buttons.length) % buttons.length].focus(); }
  };
  element.addEventListener('click', event => {
    const button = event.target.closest('[data-index]');
    if (!button) return;
    close();
    items[Number(button.dataset.index)].run();
  });
  doc.addEventListener('keydown', key, true);   // at once: a quick Esc or arrow is not lost
  setTimeout(() => doc.addEventListener('pointerdown', outside, true));
  (element.querySelector(`[data-index="${items.findIndex(item => item.first)}"]`) || element.querySelector('.menu-check')?.closest('.menu-item') || element.querySelector('.menu-item'))?.focus();
}

// Hosts sectioned by group (sections from groupHosts in host-order.mjs), as menu items or as
// list rows: a group heading before each group's hosts, none when nothing is grouped.
// The ungrouped section's name is data ('未分组', shared with the main process); shown translated.
const sectionName = name => (name === '未分组' ? tr('未分组') : name);
export const sectionItems = (sections, toItem) =>
  sections.flatMap(s => [...(s.name ? [{ heading: sectionName(s.name) }] : []), ...s.hosts.map(toItem)]);
// In lists a group heading folds its hosts away; folded groups are remembered across restarts
// (preferences.collapsedGroups) and shared by every list, including ones inside dialogs.
const collapsedGroups = new Set();
export function setCollapsedGroups(names = []) { collapsedGroups.clear(); for (const name of names) collapsedGroups.add(name); }
export const sectionRows = (sections, toRow) =>
  sections.map(s => {
    if (!s.name) return html`${s.hosts.map(toRow)}`;
    const folded = collapsedGroups.has(s.name);
    return html`
      <li class="list-group" data-group-section="${s.name}" data-collapsed="${folded}">
        <button class="list-section" type="button" data-toggle-group="${s.name}" aria-expanded="${!folded}" data-tip="${tr(folded ? '展开“{0}”' : '收起“{0}”', sectionName(s.name))}">${ico('chevron-down', 'sm')}<span class="truncate">${sectionName(s.name)}</span><span class="count">${s.hosts.length}</span></button>
        <ul class="list-group-rows">${s.hosts.map(toRow)}</ul>
      </li>`;
  });
document.addEventListener('click', event => {
  const button = event.target.closest?.('[data-toggle-group]');
  if (!button) return;
  const name = button.dataset.toggleGroup, fold = !collapsedGroups.has(name);
  if (fold) collapsedGroups.add(name); else collapsedGroups.delete(name);
  for (const section of document.querySelectorAll(`[data-group-section="${CSS.escape(name)}"]`)) {
    section.dataset.collapsed = String(fold);
    const toggle = section.querySelector('[data-toggle-group]');
    toggle.setAttribute('aria-expanded', String(!fold));
    toggle.dataset.tip = tr(fold ? '展开“{0}”' : '收起“{0}”', sectionName(name));
  }
  api.savePreferences({ collapsedGroups: [...collapsedGroups] }).catch(() => {});
});

// The host picker on an empty page (终端, 文件): the hosts page's list in small — a heading per group
// outside the panel, then lines with the system's initial (lit and breathing while online), the name,
// where it goes and the system. The page scrolls, not the list. attr: the data- attribute the page
// listens for (it holds the host id); online(id): an open connection.
export function hostLauncher(sections, { attr, online = () => false }) {
  const line = h => {
    const os = h.operatingSystem?.name || '';
    const port = h.port && h.port !== 22 ? ':' + h.port : '';
    return html`
      <li><button class="launch-line" type="button" ${raw(`data-${attr}="${escape(h.id)}"`)} data-online="${online(h.id)}">
        <span class="host-glyph" data-light="${h.id}" aria-hidden="true">${os ? os.trim()[0].toUpperCase() : ico('host', 'sm')}</span>
        <span class="launch-main"><span class="launch-name truncate">${h.name}</span><span class="launch-target mono truncate" translate="no">${h.username}@${h.address}${port}</span></span>
        ${os ? html`<span class="launch-os truncate">${os.replace(/ LTS$/, '')}</span>` : ''}
        <span class="launch-go" aria-hidden="true">${ico('arrow-right', 'sm')}</span>
      </button></li>`;
  };
  return html`<div class="launcher">${sections.map(s => html`
    <section class="launch-section">
      ${s.name ? html`<h3 class="launch-title"><span class="truncate">${sectionName(s.name)}</span><span class="count">${s.hosts.length}</span></h3>` : ''}
      <ul class="launch-lines">${s.hosts.map(line)}</ul>
    </section>`)}</div>`;
}

// Right-click menu at the pointer. focus: the element that gets focus back afterwards.
export function contextMenu(event, items, focus = event.target.closest('button, a, [tabindex]')) {
  event.preventDefault();
  menu({ x: event.clientX, y: event.clientY, focus, doc: event.target.ownerDocument }, items);
}

// Hover hints. The system tooltip can't take the app's look, so a hint is data-tip="…" (never
// title) and shows in one drawn .tooltip per window: after a short rest, or at once when moving
// straight on from another hint; below the element (beside it on the rail), above when there is no
// room; gone on a press, a key, a scroll. A hint that changes while shown (live metrics) follows.
const TIP_DELAY = 450, TIP_WARM = 400, TIP_GAP = 8;
export function hoverTips(doc = document) {
  const view = doc.defaultView;
  const tip = doc.createElement('div');
  tip.className = 'tooltip';
  tip.id = 'hover-tip';
  tip.setAttribute('role', 'tooltip');
  tip.popover = 'manual';   // top layer: above modal dialogs and menus
  let target = null, timer = 0, lastShown = 0, described = false;
  const follow = new view.MutationObserver(() => (target?.dataset.tip ? show() : hide()));

  function place() {
    const box = target.getBoundingClientRect();
    const width = tip.offsetWidth, height = tip.offsetHeight;
    const vw = view.innerWidth, vh = view.innerHeight;
    let left, top;
    if (target.closest('.rail')) {
      left = box.right + TIP_GAP;
      top = box.top + (box.height - height) / 2;
    } else {
      left = box.left + (box.width - width) / 2;
      top = box.bottom + TIP_GAP;
      if (top + height > vh - TIP_GAP && box.top - TIP_GAP - height >= TIP_GAP) top = box.top - TIP_GAP - height;
    }
    tip.style.left = Math.round(Math.max(TIP_GAP, Math.min(left, vw - width - TIP_GAP))) + 'px';
    tip.style.top = Math.round(Math.max(TIP_GAP, Math.min(top, vh - height - TIP_GAP))) + 'px';
  }
  function show() {
    clearTimeout(timer);
    const text = target?.isConnected && target.dataset.tip?.trim();
    if (!text) return hide();
    if (tip.textContent !== text) tip.textContent = text;
    // Inside a modal dialog the rest of the page is inert: the hint lives in the dialog then.
    const host = target.closest('dialog[open]') || doc.body;
    if (tip.parentNode !== host) { tip.remove(); host.append(tip); }
    if (!tip.matches(':popover-open')) tip.showPopover?.();
    place();
    tip.dataset.open = '';
    if (!target.hasAttribute('aria-describedby')) { target.setAttribute('aria-describedby', tip.id); described = true; }
    follow.disconnect();
    follow.observe(target, { attributes: true, attributeFilter: ['data-tip'] });
    lastShown = Date.now();
  }
  function hide() {
    clearTimeout(timer);
    follow.disconnect();
    if (described) target?.removeAttribute('aria-describedby');
    described = false;
    if (tip.hasAttribute('data-open')) { lastShown = Date.now(); delete tip.dataset.open; tip.hidePopover?.(); }
    target = null;
  }
  function aim(element) {
    if (element === target) return;
    const warm = tip.hasAttribute('data-open') || Date.now() - lastShown < TIP_WARM;
    hide();
    if (!element) return;
    target = element;
    timer = setTimeout(show, warm ? 0 : TIP_DELAY);
  }
  doc.addEventListener('mouseover', event => aim(event.target.closest?.('[data-tip]') || null));
  doc.addEventListener('mouseout', event => { if (!event.relatedTarget) aim(null); });
  doc.addEventListener('focusin', event => {
    const element = event.target.closest?.('[data-tip]');
    if (element && event.target.matches(':focus-visible')) aim(element);
  });
  doc.addEventListener('focusout', () => aim(null));
  for (const type of ['pointerdown', 'keydown', 'wheel', 'scroll']) doc.addEventListener(type, () => aim(null), { capture: true, passive: true });
  view.addEventListener('blur', () => aim(null));
}

// Motion that lasts (a light that breathes, the working star, the light over a label) is moved on by
// a clock, 18 times a second like the assistant in the terminal (terminal-ask.js). Left to the browser
// it is drawn at the screen's own rate: at 144 Hz one breathing dot took 40% of a processor core, a
// task pinned to a card more than a whole one. By their names in the styles; a spinner (spin) is
// short and stays with the browser.
export const PACED = new Set(['breathe', 'pulse', 'ripple', 'twinkle', 'glyph', 'shimmer', 'blink', 'pin-progress']);
const PACE = 55;   // ms
export function pacedMotion(doc = document) {
  const view = doc.defaultView, zero = new WeakMap();   // animation -> the clock when it began
  let clock = 0;
  const tick = () => {
    const now = view.performance.now();
    let going = false;
    for (const a of doc.getAnimations()) {
      if (!PACED.has(a.animationName) || a.playState === 'finished') continue;
      if (a.playState === 'running') { zero.set(a, now - (a.currentTime ?? 0)); a.pause(); }   // begun, or begun again
      const at = now - (zero.get(a) ?? now);
      if (at < a.effect.getComputedTiming().endTime) { a.currentTime = at; going = true; }
      else a.finish();
    }
    if (!going) { view.clearInterval(clock); clock = 0; }
  };
  doc.addEventListener('animationstart', event => {
    if (clock || !PACED.has(event.animationName)) return;
    clock = view.setInterval(tick, PACE);
    tick();
  });
}

// The Opsyn wordmark: lowercase letters drawn with the mark's round strokes, so it needs no font.
// The s is where "ops" and "syn" meet, in the accent colour. Small sizes take heavier strokes.
export function brandWordmark(height, label = 'Opsyn') {
  const stroke = height <= 20 ? 14 : 12;
  return raw(`<svg class="brand-wordmark" viewBox="0 38 296 94" height="${height}" width="${Math.round(height * 296 / 94)}" role="img" aria-label="${escape(label)}" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="${stroke}">
    <g class="brand-word"><circle cx="30" cy="70" r="24"/><path d="M72 46V124"/><circle cx="96" cy="70" r="24"/><path d="M188 46L209 94M230 46L198 124"/><path d="M246 46V94M246 66C246 54 256 46 268 46C280 46 290 54 290 66V94"/></g>
    <path class="brand-word-s" d="M172 52C168 46.5 161 46 154 46C142 46 136 52 136 58.5C136 66 144 69 154 70C164 71 172 74 172 82C172 89 165 94 154 94C146 94 139 91 136 86"/>
  </svg>`);
}

// The Opsyn mark drawn inline so it takes the palette's colours (the .ico / .png app icons keep
// the default ink-and-mint). The small form has heavier strokes for 32 px and below.
let markCount = 0;
export function brandMark(size, label = '') {
  const small = size <= 40, id = `brand-g${++markCount}`;
  const [chevron, width, star] = small
    ? ['M44 70 100 128 44 186', 36, 'M178 92Q190.76 137.24 236 150Q190.76 162.76 178 208Q165.24 162.76 120 150Q165.24 137.24 178 92Z']
    : ['M58 76 108 128 58 180', 26, 'M172 106Q179.04 142.96 216 150Q179.04 157.04 172 194Q164.96 157.04 128 150Q164.96 142.96 172 106Z'];
  return raw(`<svg class="brand-mark" viewBox="0 0 256 256" width="${size}" height="${size}" ${label ? `role="img" aria-label="${escape(label)}"` : 'aria-hidden="true"'}>
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="brand-top"/><stop offset="1" class="brand-bottom"/></linearGradient></defs>
    <rect x="6" y="6" width="244" height="244" rx="54" fill="url(#${id})" class="brand-tile"/>
    <path d="${chevron}" fill="none" class="brand-chevron" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="${star}" class="brand-star"/>
  </svg>`);
}
