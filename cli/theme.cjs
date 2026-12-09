// Which theme to draw with: the setting (/config › 主题: auto | dark | light). auto asks the terminal
// for its background colour (OSC 11, answered by most terminals, also over SSH), else reads
// COLORFGBG, else takes dark.
const REPLY = /\x1b\]11;rgb:([0-9a-f]+)\/([0-9a-f]+)\/([0-9a-f]+)(?:\x07|\x1b\\)/i;
const ANY_REPLY = /\x1b\]11;[^\x07\x1b]*(?:\x07|\x1b\\)/g;

// 'light' | 'dark' from "rgb:RRRR/GGGG/BBBB" parts (1–4 hex digits each).
function fromReply(match) {
  const [r, g, b] = match.slice(1, 4).map(h => parseInt(h, 16) / (16 ** h.length - 1));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? 'light' : 'dark';
}

function fromEnvironment(env = process.env) {
  const last = String(env.COLORFGBG || '').split(';').pop();
  if (!/^\d+$/.test(last)) return null;
  const background = Number(last);
  return background === 7 || background >= 9 ? 'light' : 'dark';
}

// Asks the terminal (stdin in raw mode). Resolves { theme, rest }: rest is other input that came in
// meanwhile, for the caller to pass on.
function ask(stdin, stdout, ms = 250) {
  return new Promise(resolve => {
    let buffer = '';
    const finish = theme => {
      clearTimeout(timer);
      stdin.off('data', onData);
      resolve({ theme, rest: buffer.replace(ANY_REPLY, '') });
    };
    const onData = data => {
      buffer += data.toString('utf8');
      const match = buffer.match(REPLY);
      if (match) { buffer = buffer.replace(ANY_REPLY, ''); finish(fromReply(match)); }
    };
    const timer = setTimeout(() => finish(null), ms);
    stdin.on('data', onData);
    stdout.write('\x1b]11;?\x1b\\');
  });
}

// A reply that arrives late must not reach the shell as typed text.
const stripLateReply = text => text.replace(ANY_REPLY, '');

async function resolveTheme(setting, stdin, stdout) {
  if (setting === 'dark' || setting === 'light') return { theme: setting, rest: '' };
  const answer = await ask(stdin, stdout);
  return { theme: answer.theme || fromEnvironment() || 'dark', rest: answer.rest };
}

module.exports = { resolveTheme, fromReply, fromEnvironment, stripLateReply, REPLY };
