// A terminal or conversation pinned out of the main window: which windows may open, and where one
// opens. The window is transparent: the main page draws a card in it, with a pin stuck in its
// corner (src/app/pin.js); main.cjs keeps it on top.

// t: a terminal; a: an assistant conversation. Both open as a card of A4's proportions (1 : √2,
// upright), then sized freely (pin.js); the window adds room around the card for its shadow (PAD).
const RATIO = Math.SQRT2;
const PAD = { width: 28, height: 36 };
const a4 = cardWidth => ({ width: cardWidth + PAD.width, height: Math.round(cardWidth * RATIO) + PAD.height });
const DEFAULTS = { t: a4(420), a: a4(420) };
const DEFAULT = DEFAULTS.t;
const MIN = { width: 320, height: 200 };
// Away from the screen's edge, so it reads as something put there, not docked.
const MARGIN = 40, STEP = 28;

// window.open names the page gives its pinned windows: opsyn-pin-<kind>-<key>.
const PIN_NAME = /^opsyn-pin-([ta])-[\w-]{1,64}$/;
const isPinName = name => typeof name === 'string' && PIN_NAME.test(name);
const pinKind = name => (isPinName(name) ? PIN_NAME.exec(name)[1] : '');

const isInt = (n, low, high) => Number.isInteger(n) && n >= low && n <= high;
const validBounds = b => !!b && typeof b === 'object'
  && isInt(b.x, -100000, 100000) && isInt(b.y, -100000, 100000)
  && isInt(b.width, MIN.width, 10000) && isInt(b.height, MIN.height, 10000);

// Enough of it on some screen to grab its bar and bring it back (a screen may have gone since).
function onScreen(b, displays) {
  return displays.some(d => {
    const w = Math.min(b.x + b.width, d.x + d.width) - Math.max(b.x, d.x);
    const top = b.y >= d.y - 4 && b.y <= d.y + d.height - 40;   // its bar inside this screen
    return top && w >= 120;
  });
}

// saved: where one was last left; open: the pinned windows already open (a new one steps down and
// left from them so none hides another); near: the work area of the screen the main window is on,
// where a first one goes, top right.
function pinBounds({ saved, open = [], displays = [], near, kind = 't' }) {
  const size = DEFAULTS[kind] || DEFAULT;
  const width = Math.min(validBounds(saved) ? saved.width : size.width, near.width - 2 * MARGIN);
  const height = Math.min(validBounds(saved) ? saved.height : size.height, near.height - 2 * MARGIN);
  let b = validBounds(saved) && onScreen(saved, displays)
    ? { x: saved.x, y: saved.y, width, height }
    : { x: near.x + near.width - width - MARGIN, y: near.y + MARGIN, width, height };
  for (let i = 0; i < 12 && open.some(o => Math.abs(o.x - b.x) < STEP && Math.abs(o.y - b.y) < STEP); i++) {
    const area = displays.find(d => b.x >= d.x && b.x < d.x + d.width && b.y >= d.y && b.y < d.y + d.height) || near;
    b = { ...b, x: Math.max(area.x, b.x - STEP), y: Math.min(area.y + area.height - height, b.y + STEP) };
  }
  return b;
}

function pinWindowOptions({ saved, open, displays, near, kind }) {
  return {
    ...pinBounds({ saved, open, displays, near, kind }),
    minWidth: MIN.width, minHeight: MIN.height,
    // No system frame or shadow: the card draws its own edge, shadow and pin; no taskbar button,
    // it is always in sight. Resized from the card's corner (pin.js).
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    alwaysOnTop: true, skipTaskbar: true,
    minimizable: false, maximizable: false, fullscreenable: false,
    autoHideMenuBar: true, title: 'Opsyn',
  };
}

// ---- docking ------------------------------------------------------------------------------------
// Dropped near a screen edge, a card docks there as a strip (watch: name, state, the latest line).
// The strip does not change size: the pointer resting on it fades in a preview beside it, the card's
// own content at the card's size, live and read only (the window holds both; the empty part lets the
// pointer through). The strip is dragged as a strip: let go at an edge it docks there, elsewhere it
// opens as a card. A double click opens the card against the edge; leaving it for another window
// folds it back.
const SNAP = 24;                          // px between the pointer letting go and an edge that count as "at it"
const STRIP = { width: 320, height: 60 };
const PEEK = 120;                         // the preview's least height
const ROOM = 16;                          // around the preview, for its shadow
const GAP = 8;                            // between strips at the same edge, and a strip and its details

// The edge a card is let go at: where the pointer is (the nearest edge within SNAP), or ''. Not the
// card's own edges: a tall card would dock wherever it was dropped.
function dockEdge(p, area) {
  const gaps = {
    top: p.y - area.y,
    bottom: area.y + area.height - 1 - p.y,
    left: p.x - area.x,
    right: area.x + area.width - 1 - p.x,
  };
  const [edge, gap] = Object.entries(gaps).sort((x, y) => x[1] - y[1])[0];
  return gap <= SNAP ? edge : '';
}

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const along = edge => (edge === 'top' || edge === 'bottom' ? 'x' : 'y');

// A box of a size against the edge, at a place along it (kept on the screen).
function against(edge, size, at, area) {
  const x = edge === 'left' ? area.x : edge === 'right' ? area.x + area.width - size.width : clamp(at.x, area.x, area.x + area.width - size.width);
  const y = edge === 'top' ? area.y : edge === 'bottom' ? area.y + area.height - size.height : clamp(at.y, area.y, area.y + area.height - size.height);
  return { x: Math.round(x), y: Math.round(y), width: size.width, height: size.height };
}

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// The strip for a card dropped at bounds: where its middle (top, bottom) or top (sides) was, moved
// along the edge past strips already there (taken).
function stripBounds(edge, dropped, area, taken = []) {
  const k = along(edge), size = k === 'x' ? 'width' : 'height';
  const at = k === 'x' ? { x: dropped.x + (dropped.width - STRIP.width) / 2, y: 0 } : { x: 0, y: dropped.y };
  let strip = against(edge, STRIP, at, area);
  const step = STRIP[size] + GAP, start = strip[k];
  for (let i = 1; taken.some(t => overlaps(t, strip)) && i < 40; i++) {
    const offset = Math.ceil(i / 2) * step * (i % 2 ? 1 : -1);   // after, before, further after …
    strip = against(edge, STRIP, { ...strip, [k]: start + offset }, area);
  }
  return strip;
}

// The docked window: the strip, and its preview away from the edge (below it on the sides, above
// when there is more room there), the size of the card it was (size: the card's window, PAD in it),
// as much of it as the screen has room for. pop: where the preview is; strip, peek: where they are
// in the window.
function dockedWindow(edge, strip, area, size = DEFAULT) {
  const want = { width: Math.max(STRIP.width, size.width - PAD.width), height: Math.max(PEEK, size.height - PAD.height) };
  const roomBelow = area.y + area.height - (strip.y + STRIP.height + GAP) - ROOM;
  const roomAbove = strip.y - area.y - GAP - ROOM;
  const below = edge === 'top' || (edge !== 'bottom' && (roomBelow >= want.height || roomBelow >= roomAbove));
  const width = Math.min(want.width, area.width - 2 * ROOM);
  const height = Math.max(PEEK, Math.min(want.height, below ? roomBelow : roomAbove));
  const centred = edge === 'left' ? strip.x : edge === 'right' ? strip.x + strip.width - width : strip.x + (strip.width - width) / 2;
  const peek = { x: Math.round(clamp(centred, area.x + (edge === 'left' ? 0 : ROOM), area.x + area.width - width - (edge === 'right' ? 0 : ROOM))), y: below ? strip.y + STRIP.height + GAP : strip.y - GAP - height, width, height };
  const left = Math.max(area.x, Math.min(strip.x, peek.x - ROOM));
  const right = Math.min(area.x + area.width, Math.max(strip.x + strip.width, peek.x + width + ROOM));
  const top = below ? strip.y : Math.max(area.y, peek.y - ROOM);
  const bottom = below ? Math.min(area.y + area.height, peek.y + height + ROOM) : strip.y + STRIP.height;
  return {
    bounds: { x: left, y: top, width: right - left, height: bottom - top },
    pop: below ? 'below' : 'above',
    strip: { x: strip.x - left, y: strip.y - top },
    peek: { x: peek.x - left, y: peek.y - top, width, height },
  };
}

// The open card against the edge, over where its strip is (the pointer that opened it is on it).
function cardBounds(edge, strip, size, area) {
  const at = along(edge) === 'x' ? { x: strip.x + (strip.width - size.width) / 2, y: 0 } : { x: 0, y: strip.y };
  return against(edge, size, at, area);
}

const inside = (p, b) => p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;

// Saved per kind: { t: bounds, a: bounds }.
const validSaved = v => !!v && typeof v === 'object' && Object.keys(v).length <= 2 && Object.entries(v).every(([k, b]) => k in DEFAULTS && validBounds(b));

module.exports = { inside, overlaps, dockEdge, stripBounds, dockedWindow, cardBounds, PIN_SNAP: SNAP, PIN_STRIP: STRIP, PIN_PEEK: PEEK, PIN_GAP: GAP, a4, PIN_PAD: PAD, PIN_RATIO: RATIO, isPinName, pinKind, validBounds, validSaved, pinBounds, pinWindowOptions, PIN_DEFAULT: DEFAULT, PIN_MIN: MIN };
