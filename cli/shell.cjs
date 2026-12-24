// Your own shell inside opsyn, untouched: bash runs in a pseudo-terminal (util-linux `script`, no
// native modules), opsyn passes keys in and output out. Nothing is emulated: completion, history,
// aliases, job control, vim and top all behave as in a plain terminal.
//
// The one addition is a small integration script, loaded after your own ~/.bashrc (your files are
// never changed). When Enter is pressed on a line that starts with "#", readline first tells opsyn
// the line with an invisible escape sequence: to bash the line is a comment (it does nothing and
// stays in history), to opsyn it is a question for the assistant or "# /command". Because readline
// itself reports the line, editing, history recall and paste all work. A line with a space before
// the # is left alone, which is the way to write a real comment.
//
// Markers: ESC ] 6973 ; <token> ; <kind> ; <value> BEL. kinds: tty (the pty's device, for resizing, and
// bash's pid), ask (the line, base64). The token is new each run and known only to bash's script (a file
// only you can read): whatever a file or a server prints cannot ask the assistant or name another pid.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');

const START = '\x1b]6973;', END = '\x07';

// What an opsyn started inside this one tells the desktop terminal (cli/main.cjs NEST), whole or so far. This
// one has said so already, and stays when that one ends: not passed on.
const NESTED = /^nest;[01]\x07/, NESTED_SO_FAR = /^(?:n|ne|nes|nest|nest;[01]?)?$/;

// Splits shell output into plain bytes and markers, in order, across chunk boundaries. A marker without
// the token is output like any other.
class MarkerParser {
  constructor({ token, onData, onMarker }) { Object.assign(this, { own: token + ';', onData, onMarker, carry: '' }); }
  feed(chunk) {
    let text = this.carry + Buffer.from(chunk).toString('latin1');   // byte-preserving
    this.carry = '';
    for (;;) {
      const at = text.indexOf(START);
      if (at < 0) break;
      const from = at + START.length, rest = text.slice(from, from + Math.max(this.own.length, 7));   // 7: "nest;1" and its end
      if (!rest.startsWith(this.own)) {
        this.emit(text.slice(0, at));
        if (this.own.startsWith(rest) || NESTED_SO_FAR.test(rest)) { this.carry = text.slice(at); return; }
        const nested = NESTED.exec(rest);
        if (!nested) this.emit(START);
        text = text.slice(from + (nested ? nested[0].length : 0));
        continue;
      }
      const end = text.indexOf(END, from);
      this.emit(text.slice(0, at));
      if (end < 0) { this.carry = text.slice(at); return; }
      const body = text.slice(from + this.own.length, end);
      const split = body.indexOf(';');
      this.onMarker(split < 0 ? body : body.slice(0, split), split < 0 ? '' : body.slice(split + 1));
      text = text.slice(end + 1);
    }
    // A marker may begin at the very end of this chunk.
    for (let n = Math.min(START.length - 1, text.length); n > 0; n--) {
      if (START.startsWith(text.slice(-n))) { this.carry = text.slice(-n); text = text.slice(0, -n); break; }
    }
    this.emit(text);
  }
  emit(text) { if (text) this.onData(Buffer.from(text, 'latin1')); }
}

const integration = token => String.raw`
stty rows "\${OPSYN_ROWS:-24}" cols "\${OPSYN_COLS:-80}" 2>/dev/null
[ -f ~/.bashrc ] && . ~/.bashrc
# opsyn: Enter on a line that starts with "#" tells opsyn the line first; readline then accepts it
# as usual (it lands in history and does nothing in bash). A leading space keeps a comment a comment.
__opsyn_enter() {
  case "$READLINE_LINE" in '#'*) printf '\033]6973;${token};ask;%s\007' "$(printf '%s' "$READLINE_LINE" | base64 | tr -d '\n')" ;; esac
}
bind -x '"\e[6973~": __opsyn_enter'
bind '"\e[6974~": accept-line'
bind '"\C-m": "\e[6973~\e[6974~"'
bind '"\C-j": "\e[6973~\e[6974~"'
printf '\033]6973;${token};tty;%s;%s\007' "$(tty)" "$$"
`.replace(/\\\$/g, '$');

// Tab completes "#/mo" to "#/model" (bash's completion for the first word of a line; a "#/…" word
// is ours, anything else gets bash's usual completion). Not added when the user's own setup already
// completes first words (complete -I), so theirs keeps working.
function completion(names) {
  if (!names.length) return '';
  const words = names.map(name => '#/' + name).join(' ');
  return String.raw`
__opsyn_complete() {
  local word="\${COMP_LINE:0:$COMP_POINT}"
  case "$word" in '#/'*) COMPREPLY=($(compgen -W "${words}" -- "$word")) ;; *) COMPREPLY=() ;; esac
}
complete -p -I >/dev/null 2>&1 || complete -I -o bashdefault -o default -F __opsyn_complete
`.replace(/\\\$/g, '$');
}

class Shell {
  constructor({ runtime, commands = [], onData, onMarker, onExit }) {
    Object.assign(this, { runtime, commands, onExit, device: '', token: randomBytes(16).toString('hex') });
    this.parser = new MarkerParser({
      token: this.token,
      onData,
      onMarker: (kind, value) => {
        if (kind === 'tty') {   // "<device>;<bash's pid>"
          const at = value.lastIndexOf(';');
          this.device = value.slice(0, at);
          this.pid = Number(value.slice(at + 1));
          this.resize();
          return;
        }
        if (kind === 'ask') onMarker('ask', Buffer.from(value, 'base64').toString('utf8'));
      },
    });
  }

  start() {
    const rc = path.join(this.runtime, 'bashrc');
    fs.writeFileSync(rc, integration(this.token) + completion(this.commands), { mode: 0o600 });
    const shell = 'bash';   // the integration is for bash; zsh and fish come later
    this.child = spawn('script', ['-qfec', `exec ${shell} --rcfile '${rc}' -i`, '/dev/null'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, OPSYN: '1', OPSYN_ROWS: String(process.stdout.rows || 24), OPSYN_COLS: String(process.stdout.columns || 80) },
    });
    this.child.stdout.on('data', chunk => this.parser.feed(chunk));
    this.child.stderr.on('data', chunk => this.parser.feed(chunk));
    this.child.on('error', error => this.onExit(127, error));
    this.child.on('exit', code => { this.ended = true; this.onExit(code ?? 0); });
  }

  write(data) { if (this.child?.stdin.writable) this.child.stdin.write(data); }

  // The pty's size follows the terminal; the kernel signals the program in front (SIGWINCH).
  resize() {
    if (!this.device) return;
    execFile('stty', ['-F', this.device, 'rows', String(process.stdout.rows || 24), 'cols', String(process.stdout.columns || 80)], () => {});
  }

  // Ends the shell: bash gets SIGHUP (it saves its history and hangs up its jobs, as when a terminal
  // closes) and script follows when bash is gone. script itself ignores SIGHUP, so it is never the
  // one signalled for a clean close. force (opsyn is exiting this moment): script is killed too,
  // which closes the pty, and the kernel hangs up whatever is still on it.
  close({ force = false } = {}) {
    if (this.ended) return;   // already gone (its pid may belong to someone else by now)
    if (this.pid > 1) { try { process.kill(this.pid, 'SIGHUP'); } catch {} }
    if (force || !(this.pid > 1)) { try { this.child?.kill('SIGKILL'); } catch {} }
  }
}

module.exports = { Shell, MarkerParser, integration };
