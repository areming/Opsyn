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

module.exports = { variant, iconFile, trayFrameFile, taskbarIdentity, pinnedDir };
