// Reads a shell command the way the shell will: quotes, comments, line continuations, redirections,
// heredocs and substitutions in one pass, then the commands inside other commands (bash -c '…',
// $(…), sudo, xargs, find -exec, docker exec, ssh …). risk.cjs judges what this finds.
//
// It is a reader for a safety gate, not a shell. Where it cannot be sure it keeps text in view as
// commands: a heredoc that never ends, or whose reader or next program in the pipe is not known to
// take plain data, is read as commands. A wrong guess that way costs one click.

const SHELLS = /^(?:ba|da|z|k|a)?sh$/;
const INTERPRETERS = /^(?:python[\d.]*|perl|ruby|node|nodejs|php[\d.]*|lua[\d.]*)$/;
// Programs that only take data on standard input.
const DATA_READERS = /^(?:cat|tee|mysql|mariadb|psql|sqlite3|redis-cli|mongo|mongosh|clickhouse-client|crontab|wc|grep|egrep|fgrep|sed|awk|gawk|sort|uniq|head|tail|cut|tr|jq|yq|base64|gpg|openssl|curl|diff|column|chpasswd|tac|nl|md5sum|sha256sum)$/;
const MAX_DEPTH = 6;      // commands inside commands followed this far, then given up as unknown
const MAX_NESTING = 40;   // the same for brackets within one text

const base = word => String(word || '').replace(/^.*\//, '');
const ANSI = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };

// ---- one pass over the text --------------------------------------------------------------------
// [{ after, words, stdin, outs, here: [{ content }], subs: [commands], procsub }]
//   after   the operator before it ('' for the first)       words   quotes removed, redirections left out
//   stdin   the file of "< file"                            outs    the files of "> file"
//   here    heredocs it reads                               subs    substitutions in its words, parsed
function parse(source, level = 0) {
  const text = String(source || '');
  let i = 0, lines = null;

  function list(close, nesting) {
    if (nesting > MAX_NESTING) { i = text.length; return [{ after: '', words: [], stdin: '', outs: [], here: [], subs: [], procsub: false, tooDeep: true }]; }
    const out = [], pending = [];
    let depth = 0, word = null, quoted = false, redirect = '';
    const fresh = after => ({ after, words: [], stdin: '', outs: [], here: [], subs: [], procsub: false });
    let cmd = fresh('');
    const add = piece => { word = (word ?? '') + piece; };
    const endWord = () => {
      if (word === null) return;
      if (redirect === '<') cmd.stdin = word;
      else if (redirect === '>') cmd.outs.push(word);
      else cmd.words.push(word);
      word = null; quoted = false; redirect = '';
    };
    const endCommand = op => {
      endWord(); redirect = '';
      if (cmd.words.length || cmd.stdin || cmd.outs.length || cmd.subs.length || pending.some(p => p.cmd === cmd)) out.push(cmd);
      cmd = fresh(op);
    };
    // $( … ) or `…` starting at i: its text stays in the word, its commands go to subs.
    const substitution = () => {
      const from = i;
      if (text[i] === '`') {
        let inner = '';
        for (i++; i < text.length && text[i] !== '`'; i++) { if (text[i] === '\\' && '`\\$'.includes(text[i + 1])) i++; inner += text[i] ?? ''; }
        i++;
        cmd.subs.push(parse(inner, nesting + 1));
      } else if (text.startsWith('$((', i) && arithmetic(i + 3) > 0) {
        i = arithmetic(i + 3);
        cmd.subs.push(...embedded(text.slice(from + 3, i), nesting + 1));
      } else { i += 2; cmd.subs.push(list(')', nesting + 1)); }
      add(text.slice(from, i));
    };
    const parameter = () => {   // ${ … }
      const from = i;
      let open = 0;
      for (; i < text.length; i++) {
        if (text[i] === '\\') { i++; continue; }
        if (text[i] === '{') open++;
        else if (text[i] === '}' && !--open) { i++; break; }
      }
      cmd.subs.push(...embedded(text.slice(from + 2, i), nesting + 1));
      add(text.slice(from, i));
    };

    while (i < text.length) {
      const c = text[i], next = text[i + 1];
      if (c === '\\') { if (next === '\n') { i += 2; continue; } add(next ?? ''); quoted = true; i += 2; continue; }
      if (c === "'") {
        const end = text.indexOf("'", i + 1);
        add(text.slice(i + 1, end < 0 ? text.length : end)); quoted = true;
        i = end < 0 ? text.length : end + 1; continue;
      }
      if (c === '$' && next === "'") {
        quoted = true; add('');
        for (i += 2; i < text.length && text[i] !== "'"; i++) {
          if (text[i] !== '\\') { add(text[i]); continue; }
          const code = /^\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|([0-7]{1,3}))/.exec(text.slice(i, i + 6));
          if (code) { add(String.fromCharCode(code[3] ? parseInt(code[3], 8) : parseInt(code[1] || code[2], 16))); i += code[0].length - 1; continue; }
          i++; add(ANSI[text[i]] ?? '\\' + (text[i] ?? ''));
        }
        i++; continue;
      }
      if (c === '"') {
        quoted = true; add('');
        for (i++; i < text.length && text[i] !== '"';) {
          if (text[i] === '\\') { const e = text[i + 1]; if (e !== '\n') add('"\\$`'.includes(e) ? e : '\\' + (e ?? '')); i += 2; }
          else if (text[i] === '`' || text.startsWith('$(', i)) substitution();
          else if (text.startsWith('${', i)) parameter();
          else add(text[i++]);
        }
        i++; continue;
      }
      if (c === '`' || (c === '$' && next === '(')) { substitution(); continue; }
      if (c === '$' && next === '{') { parameter(); continue; }
      if (c === '#' && word === null) { while (i < text.length && text[i] !== '\n') i++; continue; }
      if ((c === '<' || c === '>') && next === '(') {
        const from = i;
        i += 2; cmd.subs.push(list(')', nesting + 1)); cmd.procsub = true;
        add(text.slice(from, i)); continue;
      }
      if (c === '<' || c === '>' || (c === '&' && next === '>')) {
        if (word !== null && !quoted && /^\d+$/.test(word)) word = null; else endWord();   // the 2 of "2>"
        const [op] = /^(?:<<<|<<-|<<|<&|<>|<|&>>|&>|>>|>&|>\||>)/.exec(text.slice(i, i + 3));
        i += op.length;
        if (op === '<<<') continue;                                                          // its text stays a word
        if (op === '<<' || op === '<<-') {
          const m = /^[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s;|&<>()'"\\])+)/.exec(text.slice(i, i + 400));
          if (!m) continue;
          i += m[0].length;
          pending.push({ cmd, strip: op === '<<-', literal: /['"\\]/.test(m[1]), delimiter: m[1].replace(/\\(.)|['"]/g, '$1') });
          continue;
        }
        if (op.endsWith('&')) { const m = /^\s*(?:\d+-?|-)(?=[\s;|&()<>]|$)/.exec(text.slice(i, i + 12)); if (m) { i += m[0].length; continue; } }
        redirect = op[0] === '<' ? '<' : '>';
        continue;
      }
      if (c === '\n') {
        endCommand('\n'); i++;
        for (const here of pending.splice(0)) heredoc(here, nesting);
        continue;
      }
      if (c === '&' || c === '|' || c === ';') {
        const op = next === c || (c === '|' && next === '&') ? c + next : c;
        endCommand(op === '|&' ? '|' : op); i += op.length; continue;
      }
      if (c === '(') { depth++; endCommand('('); i++; continue; }
      if (c === ')') {
        i++;
        if (close && !depth) { endCommand(')'); return out; }
        if (depth) depth--;
        endCommand(')'); continue;
      }
      if (c === ' ' || c === '\t' || c === '\r') { endWord(); i++; continue; }
      add(c); i++;
    }
    endCommand('');
    return out;
  }

  // The end of an arithmetic expression opened before `from`, or 0 when it does not close as one.
  function arithmetic(from) {
    let open = 0;
    for (let j = from; j < text.length; j++) {
      if (text[j] === '(') open++;
      else if (text[j] === ')') { if (open) open--; else return text[j + 1] === ')' ? j + 2 : 0; }
    }
    return 0;
  }

  // The body of a heredoc, from the line at i. One that never ends is left in place, to be read as commands.
  function heredoc({ cmd, strip, literal, delimiter }, nesting) {
    lines ||= new Set(text.split(/\r?\n/).flatMap(line => [line, line.replace(/^\t+/, '')]));
    if (!lines.has(delimiter)) return;
    const body = [];
    for (let j = i; j < text.length;) {
      const end = text.indexOf('\n', j);
      const raw = text.slice(j, end < 0 ? text.length : end).replace(/\r$/, '');
      const line = strip ? raw.replace(/^\t+/, '') : raw;
      j = end < 0 ? text.length : end + 1;
      if (line === delimiter) {
        const content = body.join('\n');
        cmd.here.push({ content });
        if (!literal) cmd.subs.push(...embedded(content, nesting + 1));   // the shell runs these before the reader sees the text
        i = j;
        return;
      }
      body.push(line);
    }
  }

  return list(null, level);
}

// The substitutions in text that is otherwise not commands (a heredoc body, ${…}, arithmetic).
function embedded(text, level) {
  if (!/`|\$\(/.test(text)) return [];
  const plain = text.replace(/\\[\s\S]|"/g, m => (m === '"' ? '\\"' : m));   // quotes mean nothing here
  return parse('"' + plain + '"', level).flatMap(cmd => cmd.subs);
}

// ---- wrappers ----------------------------------------------------------------------------------
// Programs that run the rest of their words: the short options that take a value, and how many words
// come before the command.
const WRAPPERS = {
  sudo: { value: 'CDghpRrTtUu' }, doas: { value: 'Cu' }, env: { value: 'uC' }, nice: { value: 'n' }, ionice: { value: 'cnpPu' },
  timeout: { value: 'ks', skip: 1 }, nohup: {}, time: { value: 'fo' }, setsid: {}, stdbuf: { value: 'ioe' }, exec: { value: 'a' },
  command: {}, builtin: {}, busybox: {}, chronic: {}, unbuffer: {}, 'systemd-run': { value: 'pEuHMt' }, strace: { value: 'abeIoOpPsSuUX' },
};
const LONG_VALUES = /^--(?:user|group|chdir|host|prompt|role|type|chroot|close-from|command-timeout|other-user|signal|kill-after|adjustment|class|classdata|unset|unit|property|setenv|uid|gid|slice|description|working-directory|machine|format|output|input|error|workdir|env|env-file|detach-keys|index|container|namespace|context|kubeconfig|cluster|timeout|max-args|max-procs|max-chars|max-lines|delimiter|arg-file|eof|replace)$/;

// Words after the options. value: the short options that take a value.
function afterOptions(w, value = '') {
  while (/^-./.test(w[0] || '')) {
    const option = w[0];
    if (option === '--') return w.slice(1);
    if (option.startsWith('--')) { w = w.slice(LONG_VALUES.test(option) ? 2 : 1); continue; }
    const at = [...option].findIndex((c, i) => i > 0 && value.includes(c));
    w = w.slice(at > 0 && at === option.length - 1 ? 2 : 1);
  }
  return w;
}

function unwrap(words) {
  let w = words;
  for (;;) {
    if (/^(?:[{}!]|then|do|else|elif|if|while|until)$/.test(w[0] || '') || /^\w+\+?=/.test(w[0] || '')) { w = w.slice(1); continue; }
    const name = /^(?:\/(?:usr\/)?s?bin\/)?[\w-]+$/.test(w[0] || '') ? base(w[0]) : '';
    if (!Object.hasOwn(WRAPPERS, name)) return w;
    if (name === 'command' && /^-[vV]$/.test(w[1] || '')) return [];                          // asks where a program is
    if (name === 'env') { const at = w.findIndex(x => x === '-S' || x === '--split-string'); if (at > 0 && at < 4) { w = [...(parse(w[at + 1])[0]?.words || []), ...w.slice(at + 2)]; continue; } }
    const { value, skip = 0 } = WRAPPERS[name];
    w = afterOptions(w.slice(1), value).slice(skip);
  }
}

// ---- how a shell or an interpreter was called --------------------------------------------------
// { file, program, stdin, check }: the script it runs, the program written in the command, whether it
// reads its program from standard input, or that it only checks syntax.
function shellCall(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return args[i + 1] ? { file: args[i + 1] } : { stdin: true };
    if (a === '-') return { stdin: true };
    if (/^(?:[-+][a-zA-Z]*[oO]|--rcfile|--init-file)$/.test(a)) { i++; continue; }
    if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(a)) return { program: args.slice(i + 1).find(x => !/^[-+]/.test(x)) ?? '' };
    if (/^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)) return { check: true };
    if (/^-[a-zA-Z]*s[a-zA-Z]*$/.test(a)) return { stdin: true };
    if (/^[-+]/.test(a)) continue;
    return { file: a };
  }
  return { stdin: true };
}
function interpreterCall(name, args) {
  const language = name.replace(/[\d.]+$/, '');
  const programs = [];
  const done = rest => ({ ...(programs.length ? { program: programs.join('\n') } : {}), ...rest });
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-') return done(programs.length ? {} : { stdin: true });
    if (a === '--') return done(args[i + 1] && !programs.length ? { file: args[i + 1] } : programs.length ? {} : { stdin: true });
    if (!a.startsWith('-')) return done(programs.length && language !== 'lua' ? {} : { file: a });
    if (language === 'python') {
      const m = /^-[bBdEhiIOPqsSuvVx]*c([\s\S]*)$/.exec(a);
      if (m) { programs.push(m[1] || args[i + 1] || ''); return done({}); }
      if (/^-[bBdEhiIOPqsSuvVx]*m/.test(a)) return done({ module: true });
      if (/^-(?:W|X|Q)$|^--check-hash-based-pycs$/.test(a)) i++;
    } else if (language === 'node' || language === 'nodejs') {
      if (/^(?:-c|--check)$/.test(a)) return done({ check: true });
      if (/^(?:-e|-p|-pe|--eval|--print)$/.test(a)) { programs.push(args[++i] || ''); continue; }
      const m = /^--(?:eval|print)=([\s\S]*)$/.exec(a);
      if (m) programs.push(m[1]);
      else if (/^(?:-r|--require|--import|--loader|--experimental-loader|-C|--conditions)$/.test(a)) i++;
    } else if (language === 'php') {
      if (/^(?:-l|--syntax-check|-[imv])$/.test(a)) return done({ check: true });
      if (/^(?:-r|--run|-B|-R|-E)$/.test(a)) programs.push(args[++i] || '');
      else if (/^(?:-f|--file)$/.test(a)) return done({ file: args[i + 1] || '' });
      else if (/^-r./s.test(a)) programs.push(a.slice(2));
      else if (/^(?:-d|-c|-z|-S|-t)$/.test(a)) i++;
    } else if (language === 'lua') {
      if (a === '-e') programs.push(args[++i] || ''); else if (a === '-l') i++;
    } else {   // perl, ruby
      const m = /^-[a-zA-Z0-9]*?[eE]([\s\S]*)$/.exec(a);
      if (/^-w?c$/.test(a)) return done({ check: true });
      if (/^-[IrMm]./s.test(a)) continue;
      if (m) { programs.push(m[1] || args[++i] || ''); continue; }
      if (/^-[Ir]$/.test(a)) i++;
    }
  }
  return done(programs.length ? {} : { stdin: true });
}

// ---- every command that will run ---------------------------------------------------------------
// The commands of a text and the ones inside them, in order:
// [{ after, words, name, args, call, stdin, procsub, cwd, bulk, elsewhere, program, tooDeep, rewrites }]
//   call       how a shell or interpreter was called     bulk       run once per item (xargs, find -exec)
//   cwd        '' the login's home; null not known       elsewhere  runs in a container or on another host
//   program    heredoc text an interpreter reads         rewrites   files written earlier in the same text
function commandsOf(source) {
  const { posix } = require('node:path');
  const out = [], written = new Set();
  const home = p => (p === '~' ? '' : p.startsWith('~/') ? p.slice(2) : p);
  const resolve = (p, cwd) => { const to = home(p); return to.startsWith('/') ? posix.normalize(to) : cwd === null ? null : posix.join(cwd, to); };

  function walk(commands, { cwd, elsewhere, depth }) {
    if (depth > MAX_DEPTH) { out.push({ after: '', words: [], name: '', args: [], cwd, tooDeep: true }); return; }
    let at = cwd;
    commands.forEach((cmd, index) => {
      if (cmd.tooDeep) { out.push({ after: '', words: [], name: '', args: [], cwd, tooDeep: true }); return; }
      const inside = (list, more = {}) => walk(list, { cwd: at, elsewhere, depth: depth + 1, ...more });
      cmd.subs.forEach(sub => inside(sub));
      // The programs further down the pipe see what a heredoc's reader passes on.
      const downstream = [];
      for (let j = index + 1; commands[j]?.after === '|'; j++) downstream.push(base(unwrap(commands[j].words)[0]));
      run(unwrap(cmd.words), { after: cmd.after, bulk: false, elsewhere });

      function run(w, ctx) {
        const name = base(w[0]), args = w.slice(1);
        const nested = (words, more) => run(unwrap(words), { ...ctx, ...more });
        const within = (string, more = {}) => {
          const list = parse(string);
          if (list[0]) list[0].after = ctx.after;   // it reads the same pipe
          inside(list, { elsewhere: ctx.elsewhere, ...more });
        };
        const unit = { after: ctx.after, bulk: ctx.bulk, elsewhere: ctx.elsewhere, words: w, name, args, stdin: cmd.stdin, procsub: cmd.procsub, cwd: at, rewrites: new Set(written) };
        if (SHELLS.test(name)) unit.call = shellCall(args);
        else if (INTERPRETERS.test(name)) unit.call = interpreterCall(name, args);
        if (w.length) out.push(unit);

        if ((name === 'cd' || name === 'pushd') && !ctx.elsewhere) {
          const to = home(args[0] && args[0] !== '--' ? args[0] : args[1] || '~');
          at = /[$`~*?]/.test(to) || to === '-' || (at === null && !to.startsWith('/')) ? null : to.startsWith('/') ? to : posix.join(at, to);
          return;
        }
        // What it runs inside.
        let reader = name;   // who reads the heredoc, when that is a command inside this one
        if (SHELLS.test(name) && unit.call.program) within(unit.call.program);
        else if (name === 'su' || name === 'runuser') {
          const c = args.findIndex(a => a === '-c' || a === '--command' || a === '--session-command');
          if (c >= 0) within(args[c + 1] || '', { cwd: null });
          else if (name === 'runuser' && args.includes('--')) return nested(args.slice(args.indexOf('--') + 1));
        } else if (name === 'xargs') return nested(afterOptions(args, 'aEIdLnPs'), { bulk: true, after: '|' });
        else if (name === 'find') {
          args.forEach((a, i) => {
            if (!/^-(?:exec|execdir|ok|okdir)$/.test(a)) return;
            const end = args.findIndex((x, j) => j > i && (x === ';' || x === '+'));
            nested(args.slice(i + 1, end < 0 ? undefined : end), { bulk: true, after: '' });
          });
        } else if (name === 'ssh') {
          const [, ...remote] = afterOptions(args, 'BbcDEeFIiJLlmOoPpQRSWw');
          const command = afterOptions(remote);
          if (command.length) { within(command.join(' '), { elsewhere: true, cwd: '' }); reader = base(unwrap(parse(command.join(' '))[0]?.words || [])[0]); }
          else unit.remoteShell = true;
        } else if (/^(?:docker|podman|docker-compose|kubectl|oc|nerdctl)$/.test(name) && args.includes('exec')) {
          let rest = args.slice(args.indexOf('exec') + 1);
          const dashes = rest.indexOf('--');
          rest = /^(?:kubectl|oc)$/.test(name) && dashes >= 0 ? rest.slice(dashes + 1) : afterOptions(rest, 'euwnc').slice(1);
          if (rest.length) return nested(rest, { elsewhere: true });
        } else if (name === 'ip' && args.includes('exec')) return nested(args.slice(args.indexOf('exec') + 2));
        else if (name === 'chroot') return nested(afterOptions(args).slice(1), { elsewhere: true });
        else if (name === 'flock') {
          const rest = afterOptions(args, 'wE').slice(1);
          if (rest[0] === '-c' || rest[0] === '--command') within(rest[1] || ''); else return nested(rest);
        } else if (name === 'watch') within(afterOptions(args, 'nq').join(' '));

        // Its heredocs.
        for (const { content } of cmd.here) {
          if (INTERPRETERS.test(reader)) { unit.program = (unit.program || '') + content + '\n'; continue; }
          const data = DATA_READERS.test(reader) && !(/^(?:sed|awk|gawk)$/.test(reader) && args.some(a => /^-[a-zA-Z]*f/.test(a)))
            && downstream.every(p => DATA_READERS.test(p));
          if (!data) inside(parse(content), { elsewhere: false });
        }
      }

      // Files this command writes: a script run later in the same text is not the one on the server now.
      const w = unwrap(cmd.words), writer = base(w[0]), rest = w.slice(1).filter(a => !a.startsWith('-'));
      const targets = [...cmd.outs];
      if (writer === 'tee' || (writer === 'sed' && w.some(a => /^-[a-zA-Z]*i|^--in-place/.test(a)))) targets.push(...rest);
      else if (/^(?:cp|mv|install|ln|scp|rsync)$/.test(writer) && rest.length > 1) { targets.push(rest.at(-1)); for (const from of rest.slice(0, -1)) targets.push(rest.at(-1) + '/' + base(from)); }
      else if (writer === 'curl' || writer === 'wget') w.forEach((a, i) => {
        if (/^-[a-zA-Z]*[oO]$|^--output(?:-document)?$/.test(a) && w[i + 1]) targets.push(w[i + 1]);
        else if (/^--output(?:-document)?=/.test(a)) targets.push(a.replace(/^[^=]*=/, ''));
        if (/^(?:https?|ftp):\/\//.test(a)) targets.push(base(a.replace(/[?#].*$/, '')));
      });
      for (const target of targets) { const p = resolve(target, at); if (p) written.add(p); }
    });
  }

  walk(parse(source), { cwd: '', elsewhere: false, depth: 0 });
  return { commands: out, resolve };
}

module.exports = { SHELLS, INTERPRETERS, parse, unwrap, afterOptions, shellCall, interpreterCall, commandsOf };
