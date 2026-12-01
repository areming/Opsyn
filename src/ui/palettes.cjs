// Colour palettes (设置 → 外观 → 配色). A palette is a different set of surface, text and accent
// colours; the light / dark switch is separate, so every palette has both. Semantic colours
// (success, warning, danger), ANSI and data colours stay the same everywhere.
// tokens.css is generated from this file by scripts/palettes.cjs; the title bar colours (main
// process) and the contrast check (test/palettes.test.cjs) read it too.
const PALETTES = {
  opsyn: {
    name: '墨蓝', note: '默认：墨蓝底、薄荷绿',
    dark: null, light: null,   // the base tokens in tokens.css
    swatch: ['#0f131a', '#161c25', '#7fe0c6'], swatchLight: ['#eef2f6', '#ffffff', '#0f7f69'],
    title: { dark: { color: '#0f131a', symbolColor: '#929eb0' }, light: { color: '#eef2f6', symbolColor: '#566779' } },
  },
  clay: {
    name: '陶土', note: '暖米色与赤陶色，接近 Claude',
    dark: {
      bg: '#262624', 'sidebar-bg': '#1f1e1d', panel: '#2b2a27', 'surface-raised': '#34332f', 'surface-inset': '#1d1c1a', hover: '#3d3c37',
      line: '#3a3934', 'line-strong': '#57554d', text: '#ede9df', 'text-strong': '#faf9f5', muted: '#aca89d', hint: '#a19d92',
      accent: '#d97757', 'accent-hover': '#e38b6d', 'accent-ink': '#1f0e07', 'accent-soft': '#d977571f', 'accent-text': '#ea9677',
      'terminal-bg': '#1f1e1c', 'terminal-text': '#e5e1d6', 'terminal-muted': '#959185', 'terminal-selection': '#4d3b30',
      'hl-prompt': '#ea9677', 'data-cpu': '#d97757', 'panel-from': '#2f2e2b',
    },
    light: {
      bg: '#f5f4ee', 'sidebar-bg': '#ecebe3', panel: '#fffefb', 'surface-raised': '#f0eee6', 'surface-inset': '#faf9f5', hover: '#e8e6dc',
      line: '#e0ddd2', 'line-strong': '#c3bfb1', text: '#29261f', 'text-strong': '#141413', muted: '#66625a', hint: '#68645b',
      accent: '#b5532f', 'accent-hover': '#9c4526', 'accent-ink': '#ffffff', 'accent-soft': '#f6e3d9', 'accent-text': '#9e4826',
      'terminal-bg': '#fdfcf8', 'terminal-text': '#29261f', 'terminal-muted': '#68645b', 'terminal-selection': '#f0d9cb',
      'hl-prompt': '#9e4826', 'data-cpu': '#c15f3c', 'panel-from': '#fffefb',
    },
    swatch: ['#262624', '#2b2a27', '#d97757'], swatchLight: ['#f5f4ee', '#fffefb', '#b5532f'],
    title: { dark: { color: '#262624', symbolColor: '#aca89d' }, light: { color: '#f5f4ee', symbolColor: '#66625a' } },
  },
  graphite: {
    name: '石墨', note: '中性灰与靛蓝，克制',
    dark: {
      bg: '#121214', 'sidebar-bg': '#0d0d0f', panel: '#19191c', 'surface-raised': '#222226', 'surface-inset': '#0e0e10', hover: '#2b2b30',
      line: '#27272c', 'line-strong': '#43434b', text: '#e7e7ea', 'text-strong': '#f7f7f8', muted: '#a0a0aa', hint: '#90909a',
      accent: '#9aa5ff', 'accent-hover': '#b5bdff', 'accent-ink': '#161a4a', 'accent-soft': '#9aa5ff1f', 'accent-text': '#a9b2ff',
      'terminal-bg': '#0c0c0e', 'terminal-text': '#dcdce0', 'terminal-muted': '#878791', 'terminal-selection': '#34365a',
      'hl-prompt': '#a9b2ff', 'data-cpu': '#9aa5ff', 'panel-from': '#1d1d21',
    },
    light: {
      bg: '#f4f4f6', 'sidebar-bg': '#e9e9ed', panel: '#ffffff', 'surface-raised': '#f1f1f4', 'surface-inset': '#f8f8fa', hover: '#e6e6eb',
      line: '#dcdce2', 'line-strong': '#b6b6c1', text: '#23232a', 'text-strong': '#111116', muted: '#5c5c68', hint: '#5e5e6a',
      accent: '#4b55c8', 'accent-hover': '#3d46ad', 'accent-ink': '#ffffff', 'accent-soft': '#e3e5fb', 'accent-text': '#3f48b5',
      'terminal-bg': '#fcfcfd', 'terminal-text': '#23232a', 'terminal-muted': '#5e5e6a', 'terminal-selection': '#d9dcf7',
      'hl-prompt': '#3f48b5', 'data-cpu': '#4b55c8', 'panel-from': '#ffffff',
    },
    swatch: ['#121214', '#19191c', '#9aa5ff'], swatchLight: ['#f4f4f6', '#ffffff', '#4b55c8'],
    title: { dark: { color: '#121214', symbolColor: '#a0a0aa' }, light: { color: '#f4f4f6', symbolColor: '#5c5c68' } },
  },
  moss: {
    name: '苔原', note: '深苔绿与青柠，最“活”',
    dark: {
      bg: '#10140f', 'sidebar-bg': '#0b0e0a', panel: '#171c15', 'surface-raised': '#20261d', 'surface-inset': '#0c0f0b', hover: '#283024',
      line: '#252c22', 'line-strong': '#3f4a39', text: '#e4eadf', 'text-strong': '#f4f8f0', muted: '#9caa93', hint: '#8d9a85',
      accent: '#b8e06a', 'accent-hover': '#cbec8f', 'accent-ink': '#1f2d07', 'accent-soft': '#b8e06a1f', 'accent-text': '#bfe47a',
      'terminal-bg': '#0b0f0a', 'terminal-text': '#dbe3d4', 'terminal-muted': '#838f7b', 'terminal-selection': '#33452a',
      'hl-prompt': '#bfe47a', 'data-cpu': '#b8e06a', 'panel-from': '#1b2118',
    },
    light: {
      bg: '#f2f4ee', 'sidebar-bg': '#e7ebe0', panel: '#ffffff', 'surface-raised': '#eef1e8', 'surface-inset': '#f8f9f5', hover: '#e2e7d9',
      line: '#d6dccc', 'line-strong': '#b1baa2', text: '#222a1c', 'text-strong': '#11170c', muted: '#56614b', hint: '#58634d',
      accent: '#447318', 'accent-hover': '#386014', 'accent-ink': '#ffffff', 'accent-soft': '#e2eed3', 'accent-text': '#3b6515',
      'terminal-bg': '#fbfcf9', 'terminal-text': '#222a1c', 'terminal-muted': '#58634d', 'terminal-selection': '#dbe8c8',
      'hl-prompt': '#3b6515', 'data-cpu': '#4a7d1c', 'panel-from': '#ffffff',
    },
    swatch: ['#10140f', '#171c15', '#b8e06a'], swatchLight: ['#f2f4ee', '#ffffff', '#447318'],
    title: { dark: { color: '#10140f', symbolColor: '#9caa93' }, light: { color: '#f2f4ee', symbolColor: '#56614b' } },
  },
};

function ansiNeutrals(t, light) {
  return light
    ? { black: t['terminal-text'], 'bright-black': t['terminal-muted'], white: t['terminal-muted'], 'bright-white': t['text-strong'] }
    : { black: t['surface-raised'], 'bright-black': t['terminal-muted'], white: t['terminal-text'], 'bright-white': t['text-strong'] };
}

// CSS for one palette: plain token overrides plus the few composite ones built from them.
function paletteCss(id) {
  const p = PALETTES[id];
  const block = (selector, t) => {
    const lines = Object.entries(t).filter(([k]) => k !== 'panel-from').map(([k, v]) => `  --${k}: ${v};`);
    const light = selector.includes('light');
    // The terminal's neutrals (black / white and their bright forms) follow the palette, so bold
    // text and programs that print "white" sit in the palette's own ink. Coloured ANSI stays.
    for (const [name, value] of Object.entries(ansiNeutrals(t, light))) lines.push(`  --ansi-${name}: ${value};`);
    const glow = t.accent + (light ? '33' : '2e');
    lines.push(`  --glow-live: 0 0 0 1px ${glow}, 0 12px 32px -16px ${t.accent}59;`);
    lines.push(`  --panel-gradient: linear-gradient(180deg, ${t['panel-from']} 0%, ${t.panel} 64%);`);
    return `${selector} {\n${lines.join('\n')}\n}`;
  };
  return [block(`:root[data-palette="${id}"]:not([data-theme="light"])`, p.dark), block(`:root[data-palette="${id}"][data-theme="light"]`, p.light)].join('\n');
}

module.exports = { PALETTES, paletteCss, ansiNeutrals };
