// The main screen's header, printed once when opsyn starts. The wordmark is the brand's: lowercase
// "opsyn" with the s in the accent colour, drawn here as a small pixel font in half blocks (each
// text row holds two pixel rows). Version and tagline sit beside it; what the assistant will use
// below, aligned; one line of how to start.
const { t } = require('./i18n.cjs');
const { style, codes, cells, pad } = require('./style.cjs');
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

// Three text rows of the wordmark; the s in the accent colour.
function wordmark() {
  return [0, 1, 2].map(r => [...'opsyn'].map(letter => {
    const pixels = LETTERS[letter];
    let text = '';
    for (let x = 0; x < 4; x++) text += HALF[pixels[r * 2][x] + pixels[r * 2 + 1][x]];
    return letter === 's' ? style.accent(text) : style.strong(text);
  }).join(' '));
}

// info: { version, model, host, directory } (already worded; model may be [code, text]);
// width: the terminal's columns.
function banner(info, width = 80) {
  const mark = wordmark();
  const markWidth = cells(mark[0]);
  const beside = width >= markWidth + 40;   // version and tagline next to the wordmark, or below it
  const top = beside
    ? [mark[0] + '   ' + style.muted(info.version), mark[1] + '   ' + style.hint(t('你和你的智能体的运维协作者')), mark[2]]
    : [...mark, '', style.muted(info.version), style.hint(t('你和你的智能体的运维协作者'))];
  const labels = [t('模型'), t('主机'), t('目录')];
  const labelWidth = Math.max(...labels.map(cells)) + 2;
  // A value is text, or [code, text] to colour it (the model when none is set).
  const field = (label, value) => row(width, [codes.hint, '  ' + pad(label, labelWidth)], Array.isArray(value) ? value : ['', value]);
  return [
    '',
    ...top.map(line => '  ' + line),
    '',
    field(labels[0], info.model),
    field(labels[1], info.host),
    field(labels[2], info.directory),
    '',
    row(width, [codes.hint, '  ' + t('# 问题 向助手提问 · # 回车 打开面板 · 其他命令照常执行')]),
    '',
  ].join('\r\n') + '\r\n';
}

module.exports = { banner, wordmark };
