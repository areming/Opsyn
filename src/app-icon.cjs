// The app's icon outside its window: tray and taskbar, one per palette and theme (dark / light).
const fs = require('node:fs');
const path = require('node:path');
const { PALETTES } = require('./ui/palettes.cjs');

const root = path.join(__dirname, '..');
// <palette> in the dark theme, <palette>-light in the light one (scripts/generate-icons.cjs).
function variant({ theme, palette } = {}) {
  const id = typeof palette === 'string' && Object.hasOwn(PALETTES, palette) ? palette : 'opsyn';
  return theme === 'light' ? id + '-light' : id;
}
const extension = platform => (platform === 'win32' ? '.ico' : '.png');
function iconFile(look, platform = process.platform) {
  const id = variant(look);
  return id === 'opsyn'
    ? path.join(root, 'assets', 'opsyn' + extension(platform))
    : path.join(root, 'assets', 'palettes', id + extension(platform));
}
const trayFrameFile = (look, n, platform = process.platform) => path.join(root, 'assets', 'tray', `${variant(look)}-${n}${extension(platform)}`);

// A BGRA (premultiplied) square picture with a warm dot at its lower right, cut out from what is below
// it by a clear ring: something is waiting. Works at 16 px, where text or a number would not.
const DOT = [0x4d, 0xb3, 0xf5];   // blue, green, red
function withDot(bitmap, size) {
  const out = Buffer.from(bitmap), r = size * 0.24, ring = r + Math.max(1, size * 0.07), c = size - r - 0.5;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x + 0.5 - c, y + 0.5 - c), at = (y * size + x) * 4;
    const cover = radius => Math.min(1, Math.max(0, radius - d + 0.5));
    const keep = 1 - cover(ring), dot = cover(r);
    for (let i = 0; i < 4; i++) out[at + i] = Math.round(out[at + i] * keep + (i < 3 ? DOT[i] : 255) * dot);
  }
  return out;
}

// Windows matches an installed copy's window to its Start menu shortcut and shows the shortcut's
// icon on the taskbar, whatever icon the window has. A window with an identity of its own (an
// AppUserModelID no shortcut carries) shows the window's icon. Windows 11 reads that icon once per
// identity, so every look has its own: changing the look changes the icon at once.
// Opsyn pinned to the taskbar is the exception: the pin is a shortcut too, and a window with another
// identity would get a second button beside it. Then the window takes the pin's identity, and icon.
const pinnedDir = appData => path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar');
// readLink: Electron's shell.readShortcutLink. Returns the identity to give the window; '' leaves
// it as Windows has it (a pin without one).
function taskbarIdentity(look, { dir, exe, readLink }) {
  const same = (a, b) => path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase();
  let names = [];
  try { names = fs.readdirSync(dir).filter(name => /\.lnk$/i.test(name)); } catch {}
  for (const name of names) {
    try {
      const link = readLink(path.join(dir, name));
      if (link.target && same(link.target, exe)) return link.appUserModelId || '';
    } catch {}   // not readable: not ours
  }
  return 'local.opsyn.desktop.' + variant(look);
}

module.exports = { variant, iconFile, withDot, trayFrameFile, taskbarIdentity, pinnedDir };
