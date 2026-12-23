// A terminal or conversation pinned out of the window: a small window over every other one (main.cjs
// keeps it on top, src/pin.cjs places it). The window is transparent; this page draws a card in it,
// like a note pinned up, with a pin in its top-right corner (unpin it: it goes back).
// It is a blank page this page fills and drives; it loads no code of its own.
import { tr } from './i18n.mjs';
import { api, html, ico, render, hoverTips, pacedMotion } from './ui.js';

// Docked at a screen edge, main.cjs sizes the window for its mode (strip, peek, card) and this page
// lays the card out for it: name -> apply.
const docks = new Map();
const overs = new Map();
let listening = false;

// Attributes the page's look hangs on (theme, palette, platform, language).
function mirror(from, to) {
  for (const { name } of [...to.attributes]) if (!from.hasAttribute(name)) to.removeAttribute(name);
  for (const { name, value } of [...from.attributes]) if (to.getAttribute(name) !== value) to.setAttribute(name, value);
}

const STATE_LABEL = { connected: '已连接', connecting: '连接中…', disconnected: '已断开', failed: '连接失败' };
// It opens at A4's proportions (src/pin.cjs: a4()); the corner grip then sizes width and height
// freely, down to the window's smallest (src/pin.cjs: MIN).
const MIN = { width: 320, height: 200 };

// kind: 't' (terminal) or 'a' (conversation); key: stable for what is pinned (one window each).
// onBack: the pin was pulled, or the window closed another way (Alt+F4). onOpen: a docked card was
// opened to work in. onWheel(event): the wheel over the preview, for content that scrolls its own way
// (a terminal: its scrollback, not keys to the server); without it the content scrolls as a page.
// onPeek(shown): the preview shown or gone. Resolves once the styles and the terminal font are in.
export async function openPin({ app, kind = 't', key, onBack, onResize, onOpen, onWheel, onPeek }) {
  const name = `opsyn-pin-${kind}-${key}`;
  const win = window.open('about:blank', name);
  if (!win) throw new Error(tr('无法打开小窗'));
  const doc = win.document;
  mirror(document.documentElement, doc.documentElement);
  const watch = new MutationObserver(() => mirror(document.documentElement, doc.documentElement));
  watch.observe(document.documentElement, { attributes: true });
  doc.head.innerHTML = '<meta charset="utf-8"><meta name="color-scheme" content="dark light">';
  const sheets = [...document.querySelectorAll('link[rel="stylesheet"]')].map(link => {
    const copy = doc.createElement('link');
    copy.rel = 'stylesheet';
    copy.href = link.href;   // absolute: the blank page has no base of its own
    doc.head.append(copy);
    return new Promise(resolve => { copy.onload = copy.onerror = resolve; });
  });
  doc.body.className = 'pin-page';
  hoverTips(doc);
  pacedMotion(doc);
  doc.body.dataset.kind = kind;
  render(doc.body, html`
    <div class="pin-window">
      <section class="pin-card">
        <header class="pin-bar">
          <span class="pin-label"><span class="status" data-state="connecting" role="img"><span class="dot"></span></span><span class="pin-title truncate"></span></span>
          <span class="pin-state"></span>
        </header>
        <p class="pin-activity truncate"></p>
        <div class="pin-body"></div>
        <span class="pin-progress" aria-hidden="true"></span>
        <span class="pin-grip" aria-hidden="true"></span>
      </section>
      <button class="pin-tack" type="button" aria-pressed="true" aria-label="${tr('取消钉住，放回主窗口')}" data-tip="${tr('取消钉住，放回主窗口')}">${ico('pin')}</button>
    </div>`);
  const card = doc.querySelector('.pin-card');
  const body = doc.querySelector('.pin-body');
  const status = doc.querySelector('.pin-bar .status');
  const title = doc.querySelector('.pin-title');
  const activity = doc.querySelector('.pin-activity');
  const stateWord = doc.querySelector('.pin-state');

  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    docks.delete(name); overs.delete(name);
    watch.disconnect();
    onBack();
  };
  doc.querySelector('.pin-tack').addEventListener('click', finish);
  // Closed some other way: what it shows goes back before the page goes.
  win.addEventListener('pagehide', finish);
  // Fitted to the card only: docked, the window holds the strip and the preview, and the content
  // keeps the card's size in the preview (a terminal keeps its columns and rows on the server).
  win.addEventListener('resize', () => { if (!strip()) onResize?.(); });

  const frame = doc.querySelector('.pin-window');
  frame.dataset.mode = 'free';
  // Docked as a strip it is only watched: the pointer resting on it fades in a preview beside it, the
  // card's own content, live and read only (the strip stays where it is). A double click opens the
  // card against the edge; a drag moves the strip (main.cjs: let go away from an edge, it is a card).
  const strip = () => frame.dataset.mode === 'strip';
  let peekTimer = null;
  const showPeek = on => {
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => {
      const shown = on && strip() && frame.dataset.dragging !== 'true';
      if (shown) for (const list of body.querySelectorAll('.stream')) list.scrollTop = list.scrollHeight;   // the newest in sight
      if (String(shown) !== frame.dataset.peek) onPeek?.(shown);
      frame.dataset.peek = String(shown);
    }, on ? 400 : 150);
  };
  // The preview is only looked at, and scrolled: the wheel works in it, nothing else does (a press,
  // a key, a menu, focus). The things to press in it are not shown (app.css).
  const look = event => {
    if (!strip()) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'focusin') event.target.blur?.();
  };
  for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'keydown', 'keypress', 'paste', 'dragstart', 'focusin']) body.addEventListener(type, look, true);
  body.addEventListener('wheel', event => {
    if (!strip() || !onWheel) return;
    event.preventDefault();
    event.stopPropagation();
    onWheel(event);
  }, { capture: true, passive: false });
  overs.set(name, over => showPeek(over));   // main.cjs: the pointer came onto the strip or left it
  card.addEventListener('dblclick', () => { if (strip()) api.pinOpen(name).catch(() => {}); });
  card.addEventListener('pointerdown', event => {
    if (!strip() || event.button !== 0) return;
    event.preventDefault();
    card.setPointerCapture(event.pointerId);
    const box = card.getBoundingClientRect();
    const from = { x: event.screenX, y: event.screenY, grab: { x: event.clientX - box.left, y: event.clientY - box.top } };
    let out = false;
    // Moved far enough: the strip follows the pointer (main.cjs) until it is let go.
    const move = e => {
      if (out || Math.hypot(e.screenX - from.x, e.screenY - from.y) < 5) return;
      out = true;
      showPeek(false);
      api.pinDrag(name, from.grab).catch(() => {});
    };
    const end = () => {
      card.removeEventListener('pointermove', move);
      card.removeEventListener('pointerup', end);
      card.removeEventListener('pointercancel', end);
      if (out) api.pinDrop(name).catch(() => {});
    };
    card.addEventListener('pointermove', move);
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', end);
  });
  const open = () => api.pinOpen(name).catch(() => {});
  // strip, peek: where the strip and its preview are in the window (src/pin.cjs: dockedWindow).
  docks.set(name, ({ edge, mode, pop, dragging, strip: at, peek: room }) => {
    const was = frame.dataset.mode;
    if (edge) frame.dataset.edge = edge; else delete frame.dataset.edge;
    frame.dataset.mode = mode;
    frame.dataset.pop = pop || '';
    frame.dataset.dragging = String(!!dragging);
    clearTimeout(peekTimer);
    frame.dataset.peek = 'false';
    const place = { '--strip-x': at?.x, '--strip-y': at?.y, '--peek-x': room?.x, '--peek-y': room?.y, '--peek-w': room?.width, '--peek-h': room?.height };
    for (const [key, value] of Object.entries(place)) {
      if (value == null) frame.style.removeProperty(key); else frame.style.setProperty(key, value + 'px');
    }
    if (mode === 'strip') doc.activeElement?.blur?.();   // typing into a strip would go unseen
    else if (was === 'strip') win.requestAnimationFrame(() => onResize?.());   // the card's size again
    if (mode === 'card' && was !== 'card') onOpen?.();
  });
  if (app && !listening) {
    listening = true;
    app.on('pin-dock', message => docks.get(message.name)?.(message));
    app.on('pin-over', message => overs.get(message.name)?.(message.over));
  }

  // Resized from the card's bottom-right corner (a transparent window has no system edge to drag),
  // width and height each follow the pointer.
  const grip = doc.querySelector('.pin-grip');
  grip.addEventListener('pointerdown', event => {
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    const from = { x: event.screenX, y: event.screenY, width: win.outerWidth, height: win.outerHeight };
    const move = e => {
      win.resizeTo(Math.max(MIN.width, Math.round(from.width + e.screenX - from.x)), Math.max(MIN.height, Math.round(from.height + e.screenY - from.y)));
    };
    const end = () => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', end); grip.removeEventListener('pointercancel', end); };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  });

  await Promise.all(sheets);
  await doc.fonts.load('500 14px "JetBrains Mono"').catch(() => {});
  return {
    win, body,
    // state: a .status state; label: what it says (defaults for a connection's states);
    // attention: it waits for the person (the card is marked, so it is seen from across the screen).
    // activity: one line of where it is (the strip shows it); busy: work is going on now. Each call
    // gives the whole state: left out, busy is off (kept, a finished task's bar ran on for good).
    set({ name, state, label, attention = false, activity: line, busy = false }) {
      if (line !== undefined && activity.textContent !== line) activity.textContent = line;
      card.dataset.busy = String(!!busy);
      if (title.textContent !== name) { title.textContent = name; doc.title = name; }
      status.dataset.state = state;
      status.dataset.tip = status.ariaLabel = stateWord.textContent = label ?? tr(STATE_LABEL[state] || '');
      card.dataset.attention = String(attention);
    },
    focus() { if (frame.dataset.edge) open(); else win.focus(); },
    // After what it showed has been moved out of it.
    close() { closed = true; watch.disconnect(); docks.delete(name); overs.delete(name); if (!win.closed) win.close(); },
  };
}
