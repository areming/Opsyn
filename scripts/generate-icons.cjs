// Regenerate the app icons from the vector sources (run when the logo changes; builds use the
// committed files):
//   npx electron scripts/generate-icons.cjs
// assets/opsyn.svg is the full mark (48 px and up); assets/opsyn-small.svg has heavier strokes
// for 16–32 px. Chromium rasterizes each size directly from the vector, so small sizes stay crisp.
// Writes assets/opsyn.png (512), opsyn.ico (PNG frames 16–256) and opsyn.icns (16–1024).
// Every palette (src/ui/palettes.cjs) also gets assets/palettes/<id>.ico and <id>.png in its dark
// colours (the default one is opsyn.ico itself) and <id>-light in its light ones, mixed the way the
// in-app brand mark is (app.css .brand-mark). The main process puts them on the tray and the window
// (src/app-icon.cjs).
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { PALETTES } = require('../src/ui/palettes.cjs');

const assets = path.join(__dirname, '..', 'assets');
const source = size => fs.readFileSync(path.join(assets, size <= 32 ? 'opsyn-small.svg' : 'opsyn.svg'), 'utf8');
const SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

// color-mix(in srgb, a p, b)
const mix = (a, p, b) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * p + parseInt(b.slice(i, i + 2), 16) * (1 - p)).toString(16).padStart(2, '0')).join('');
// The default palette's light colours (tokens.css; the dark ones are in the svg itself).
const DEFAULT_LIGHT = { accent: '#0f7f69', panel: '#ffffff', 'text-strong': '#0e1a26' };
// Swap the default mark's colours for a palette's tokens. The light tile is tinted more than the
// in-app one (16% → 6%) and has a firmer edge: taskbars follow Windows, not Opsyn, and on a light
// one a near-white tile would disappear.
function recolor(svg, t, light) {
  const colors = light ? {
    '#1d3e48': mix(t.accent, 0.26, t.panel), '#0d1a21': mix(t.accent, 0.14, t.panel),
    '#9fe7d5': t.accent, '#7fe0c6': t.accent, '#d2f8ee': mix(t.accent, 0.7, t['text-strong']),
  } : {
    '#1d3e48': mix(t.accent, 0.24, t['sidebar-bg']), '#0d1a21': mix(t.accent, 0.08, t['sidebar-bg']),
    '#9fe7d5': t.accent, '#7fe0c6': t.accent, '#d2f8ee': mix(t.accent, 0.45, t['text-strong']),
  };
  const out = svg.replace(/#[0-9a-f]{6}/gi, c => colors[c.toLowerCase()] || c);
  return light ? out.replace('stroke-opacity="0.16"', 'stroke-opacity="0.4"') : out;
}
// Every palette in both themes: [file name, tokens (none: the svg as it is), light].
const LOOKS = Object.entries(PALETTES).flatMap(([id, p]) => [[id, p.dark, false], [id + '-light', p.light || DEFAULT_LIGHT, true]]);

// "Working" frames for the tray: the star (the assistant's thinking glyph) twinkles: it shrinks,
// then swells and turns a little, and comes back. (Turned much further, it reads as a square at
// tray size.)
const TRAY_FRAMES = 8;
function turnStar(svg, frame) {
  const t = (1 - Math.cos((2 * Math.PI * frame) / TRAY_FRAMES)) / 2;   // 0 → 1 → 0
  const angle = 25 * t, scale = 0.8 + 0.36 * t;
  return svg.replace(/<path d="M(\d+) \d+Q[^"]*" fill="#d2f8ee"\/>/, (star, x) =>
    `<g transform="translate(${x} 150) rotate(${angle.toFixed(2)}) scale(${scale.toFixed(3)}) translate(-${x} -150)">${star}</g>`);
}

async function rasterize(window, size, { tokens, light, frame } = {}) {
  const shaped = frame === undefined ? source(size) : turnStar(source(size), frame);
  const svg = tokens ? recolor(shaped, tokens, light) : shaped;
  const url = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
  const data = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const image = new Image(${size}, ${size});
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = ${size};
      canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
      resolve(canvas.toDataURL('image/png').split(',')[1]);
    };
    image.onerror = reject;
    image.src = ${JSON.stringify(url)};
  })`);
  return Buffer.from(data, 'base64');
}

// ICO with PNG frames (Windows Vista and later).
function ico(frames) {
  const header = Buffer.alloc(6 + 16 * frames.length);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach(([size, png], i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, at); header.writeUInt8(size >= 256 ? 0 : size, at + 1);
    header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8); header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...frames.map(([, png]) => png)]);
}

// ICNS with PNG payloads.
function icns(entries) {
  const chunks = entries.map(([type, png]) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii'); head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii'); head.writeUInt32BE(8 + chunks.reduce((n, c) => n + c.length, 0), 4);
  return Buffer.concat([head, ...chunks]);
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await window.loadURL('data:text/html,<meta charset="utf-8">');
  const png = {};
  for (const size of SIZES) png[size] = await rasterize(window, size);
  fs.writeFileSync(path.join(assets, 'opsyn.png'), png[512]);
  fs.writeFileSync(path.join(assets, 'opsyn.ico'), ico(ICO_SIZES.map(s => [s, png[s]])));
  fs.writeFileSync(path.join(assets, 'opsyn.icns'), icns([['icp4', png[16]], ['icp5', png[32]], ['icp6', png[64]], ['ic07', png[128]], ['ic08', png[256]], ['ic09', png[512]], ['ic10', png[1024]]]));
  fs.mkdirSync(path.join(assets, 'palettes'), { recursive: true });
  for (const [id, tokens, light] of LOOKS) {
    if (!tokens) continue;   // the default palette, dark: opsyn.ico / opsyn.png
    const frames = [];
    for (const size of ICO_SIZES) frames.push([size, await rasterize(window, size, { tokens, light })]);
    fs.writeFileSync(path.join(assets, 'palettes', id + '.ico'), ico(frames));
    fs.writeFileSync(path.join(assets, 'palettes', id + '.png'), frames.at(-1)[1]);
  }
  // Tray frames, every palette and theme: assets/tray/<id>-<n>.ico (16–32) and .png (32, Linux).
  fs.mkdirSync(path.join(assets, 'tray'), { recursive: true });
  for (const [id, tokens, light] of LOOKS) {
    for (let n = 0; n < TRAY_FRAMES; n++) {
      const frames = [];
      for (const size of [16, 20, 24, 32]) frames.push([size, await rasterize(window, size, { tokens, light, frame: n })]);
      fs.writeFileSync(path.join(assets, 'tray', `${id}-${n}.ico`), ico(frames));
      fs.writeFileSync(path.join(assets, 'tray', `${id}-${n}.png`), frames.at(-1)[1]);
    }
  }
  console.log('Generated opsyn.png, opsyn.ico, opsyn.icns, assets/palettes/* and assets/tray/*');
  app.quit();
});
