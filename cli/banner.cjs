// The main screen's header, printed once when opsyn starts: the Opsyn mark (a tile with › and the
// four-point star), the lowercase wordmark with its accent s, the version, and what the assistant
// will use. Colours follow the default palette (墨蓝 / 薄荷绿); 256 colours when the terminal has no
// true colour, none with NO_COLOR.
const { t } = require('./i18n.cjs');
const { row, cellWidth } = require('../src/app/term-text.mjs');

// Pad to a number of terminal cells (a Chinese character takes two).
const pad = (text, cells) => text + ' '.repeat(Math.max(0, cells - [...text].reduce((n, ch) => n + cellWidth(ch), 0)));

function palette(env = process.env) {
  if (env.NO_COLOR) return { accent: s => s, dim: s => s, bold: s => s, line: s => s };
  const truecolor = /truecolor|24bit/i.test(env.COLORTERM || '');
  const accent = truecolor ? '38;2;127;224;198' : '38;5;122';   // #7fe0c6
  const line = truecolor ? '38;2;86;103;121' : '38;5;60';        // the tile's border, quiet
  const sgr = code => s => `\x1b[${code}m${s}\x1b[0m`;
  return { accent: sgr(accent), dim: sgr('2'), bold: sgr('1'), line: sgr(line) };
}

// info: { version, model, host, directory, mcp } (already worded); width: the terminal's columns.
function banner(info, width = 80, env = process.env) {
  const c = palette(env);
  const wordmark = c.bold('op') + c.bold(c.accent('s')) + c.bold('yn');
  const label = (name, value) => '  ' + c.dim(pad(name, 6)) + ' ' + value;
  const lines = [
    '',
    ' ' + c.line('╭────╮'),
    ' ' + c.line('│') + ' ' + c.bold('›') + c.accent('✦') + ' ' + c.line('│') + '  ' + wordmark + '  ' + c.dim(info.version),
    ' ' + c.line('╰────╯') + '  ' + c.dim(t('你和你的智能体的运维协作者')),
    '',
    label(t('模型'), info.model),
    label(t('主机'), info.host),
    label(t('目录'), info.directory),
    ...(info.mcp ? [label('MCP', info.mcp)] : []),
    '',
    '  ' + c.dim(t('直接输入命令执行 · # 向助手提问 · # /help 查看命令')),
    '',
  ];
  return lines.map(text => (text.includes('\x1b') ? text : row(width, ['', text]))).join('\r\n') + '\r\n';
}

module.exports = { banner, palette };
