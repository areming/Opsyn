// The brand at the top of the Opsyn home page. The wordmark is the brand's: lowercase "opsyn" with
// the s in the accent colour, drawn here as a small pixel font in half blocks (each text row holds
// two pixel rows). Version and tagline sit beside it; what the assistant will use below, aligned.
// When opsyn starts, the wordmark is written out from left to right (reveal), and the line that
// stays above the shell prompt afterwards is compact().
const { t } = require('./i18n.cjs');
const { codes, cells, pad, paint, blend } = require('./style.cjs');
const { row } = require('../src/app/term-text.mjs');

// 4 × 6 pixels per letter: four rows of x-height, two of descender (p, y).
const LETTERS = {
  o: ['.##.', '#..#', '#..#', '.##.', '....', '....'],
  p: ['###.', '#..#', '#..#', '###.', '#...', '#...'],
  s: ['.###', '##..', '..##', '###.', '....', '....'],
  y: ['#..#', '#..#', '#..#', '.###', '...#', '###.'],
  n: ['###.', '#..#', '#..#', '#..#', '....', '....'],
};
const HALF = { '##': '█', '#.': '▀', '.#': '▄', '..': ' ' };
const WIDTH = 5 * 4 + 4;   // cells: five letters and the gaps between them

// Three text rows of the wordmark, the s in the accent colour. reveal: how many columns are written
// so far (the column being written is drawn in the accent colour).
function wordmark(reveal = WIDTH) {
  return [0, 1, 2].map(r => {
    let line = '', column = 0;
    [...'opsyn'].forEach((letter, i) => {
      const pixels = LETTERS[letter];
      for (let x = 0; x <= 4; x++) {
        const ch = x === 4 ? (i < 4 ? ' ' : '') : HALF[pixels[r * 2][x] + pixels[r * 2 + 1][x]];
        if (!ch) continue;
        const code = column >= reveal ? null : column === reveal - 1 && reveal < WIDTH ? codes.accent : letter === 's' ? codes.accent : codes.strong;
        line += code === null ? ' ' : paint(code)(ch);
        column++;
      }
    });
    return line;
  });
}

// The home page's top rows. info: { version, model, host, directory } (already worded; model may be
// [code, text]); width: the terminal's columns; reveal: columns of the wordmark written (see wordmark);
// fade: 0–1, how far version and tagline have come in; fields: false for the brand alone.
function header(info, width = 80, frame = null, { fields = true } = {}) {
  const { reveal = WIDTH, fade = 1 } = frame || {};
  const mark = wordmark(reveal);
  const beside = width >= WIDTH + 40;   // version and tagline next to the wordmark, or below it
  const shown = (token, text) => (fade >= 1 ? paint(codes[token])(text) : fade <= 0 ? '' : paint(blend('line', token, fade))(text));
  const version = shown('muted', info.version), tagline = shown('hint', t('你和你的智能体的运维协作者'));
  const top = beside
    ? [mark[0] + '   ' + version, mark[1] + '   ' + tagline, mark[2]]
    : [...mark, '', version, tagline];
  const labels = [t('模型'), t('主机'), t('安全级别'), t('目录')];
  const labelWidth = Math.max(...labels.map(cells)) + 2;
  // A value is text, or [code, text] to colour it (the model when none is set).
  const field = (label, value) => row(width, [codes.hint, '  ' + pad(label, labelWidth)], Array.isArray(value) ? value : ['', value]);
  if (!fields) return ['', ...top.map(line => '  ' + line)];
  return [
    '',
    ...top.map(line => '  ' + line),
    '',
    field(labels[0], info.model),
    field(labels[1], info.host),
    field(labels[2], info.safety || ''),
    field(labels[3], info.directory),
  ];
}

// One line above the shell prompt once you start: "opsyn 3.2.9 · DeepSeek · localhost   # 问题 提问 · # 回车 主页".
function compact(info, width = 80) {
  const model = Array.isArray(info.model) ? info.model : ['', info.model];
  return row(width,
    [codes.strong, 'op'], [codes.accentStrong, 's'], [codes.strong, 'yn'],
    [codes.muted, ' ' + info.version.split(' ')[0]],
    [codes.hint, ' · '], model, [codes.hint, ' · ' + (info.machine || info.host)],
    [codes.hint, '   ' + t('# 问题 提问 · # 回车 主页')]);
}

module.exports = { header, compact, wordmark, WIDTH };
