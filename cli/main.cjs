// opsyn: Opsyn in the terminal (P33 test build; design in product/linux-tui.md).
//
// `opsyn` opens the Opsyn home page (cli/panel.cjs; the first time, a short setup comes first),
// focused on 开始; 开始 (or typing a command) goes to your own shell, which started meanwhile.
// Commands run exactly as in a plain terminal. A line starting with # goes to Opsyn:
//   # 问题      the assistant takes over the screen until it is done, then hands the shell back
//   #          the home page again
//   助手       (on the home page) a conversation on the hosts you choose, without the shell
//   # /命令     one of Opsyn's own commands (# /help lists them)
// Inside the desktop app's terminal, opsyn tells the app it is running (ESC ] 6973 ; nest ; 1|0 BEL)
// so the app leaves "#" to it.
//
// Output: shell bytes go straight to the terminal, except while the assistant or a command has the
// screen; then the shell's next prompt waits and follows when they are done.
// Input: keys go to the shell, or to the assistant / the command that has the screen.
const { EventEmitter } = require('node:events');
const { StringDecoder } = require('node:string_decoder');
const paths = require('./paths.cjs');
const { createConfig } = require('./config.cjs');
const { setLanguage, systemLanguage, t } = require('./i18n.cjs');
const VERSION = require('../package.json').version;
const { useProxy, fromEnvironment } = require('../src/agent/proxy.cjs');
useProxy(fromEnvironment(process.env));   // requests to the model, as curl would send them

const USAGE = () => [
  'opsyn ' + VERSION,
  '',
  t('用法：opsyn            进入 Opsyn（你的 shell 加上助手）'),
  t('      opsyn --version  显示版本'),
  t('      opsyn -p "问题" [--host 名称]  只问一次，回答打印到标准输出（适合脚本）'),
  t('      opsyn mcp serve  只提供 MCP（不进主界面，可放在 tmux 或 systemd 用户服务里）'),
  '',
  t('进入后：开始 进入命令行，命令照常执行；# 问题 向助手提问；单独输入 # 回到主页。'),
].join('\n');

// Plain text of recent output, for the assistant to see what you were looking at (redacted by the kernel).
function screenMemory() {
  let text = '';
  const plain = bytes => decoder.write(bytes)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '')
    .replace(/\r/g, '');
  const decoder = new StringDecoder('utf8');   // a character can be split between two chunks
  let alternate = false;   // a full-screen program (vim, less, top) has the terminal
  return {
    add(bytes) {
      const raw = bytes.toString('latin1');
      for (const m of raw.matchAll(/\x1b\[\?(?:1049|1047|47)([hl])/g)) alternate = m[1] === 'h';
      text = (text + plain(bytes)).slice(-24000);
    },
    alternate: () => alternate,
    recent: (lines = 40) => text.split('\n').slice(-lines).join('\n').trim(),
    lastLine: () => text.slice(text.lastIndexOf('\n') + 1),
  };
}

// `opsyn mcp serve`: only the MCP service, no shell and no screen (for tmux or a systemd user unit
// the person sets up). It serves whether or not MCP is turned on in the settings, and does not turn
// it on. Ends on Ctrl+C / SIGTERM.
function serveMcp(args, dir) {
  if (args[0] !== 'serve') { process.stderr.write(t('用法：opsyn mcp serve') + '\n'); process.exitCode = 2; return; }
  const { AgentService } = require('../src/agent/service.cjs');
  const { createHosts } = require('./hosts.cjs');
  const { vault } = require('./vault.cjs');
  const { verifyHost } = require('./target.cjs');
  const { createMcp } = require('./mcp.cjs');
  const hosts = createHosts({ config: require('./config.cjs').createConfig(dir) });
  let mcp = null, said = '';
  const agent = new AgentService({ shared: true, directory: dir, vault, hosts, verify: verifyHost, notify: () => mcp?.changed() });
  const say = () => {
    const m = mcp.info();
    const text = m.serving ? t('MCP 已在 {0} 提供。接入 Claude Code：{1}', `127.0.0.1:${m.port}`, m.commands[0].command)
      : m.other ? t('端口 {0} 由另一个 Opsyn 提供，它退出后由这里接管。', m.port)
      : t('未能监听端口 {0}：{1}，稍后重试。', m.port, m.error || '');
    if (text !== said) { said = text; process.stdout.write(text + '\n'); }
  };
  mcp = createMcp({ dir, agent, hosts, verify: verifyHost, vault, always: true, onChange: () => mcp && say() });
  const stop = async () => { await mcp.close(); agent.close(); process.exit(0); };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
  mcp.start();
}

// `opsyn -p "问题" [--host 名称]` (cli/print.cjs): the answer on standard output, no screen.
function printOnce(argv, dir) {
  const { AgentService } = require('../src/agent/service.cjs');
  const { createHosts } = require('./hosts.cjs');
  const { vault } = require('./vault.cjs');
  const { verifyHost } = require('./target.cjs');
  const hosts = createHosts({ config: require('./config.cjs').createConfig(dir) });
  const agent = new AgentService({ shared: true, directory: dir, vault, hosts, verify: verifyHost, notify: () => {} });
  const stop = () => { agent.close(); process.exit(130); };
  process.on('SIGINT', stop);
  require('./print.cjs').runOnce({ argv, agent, hosts })
    .catch(error => { process.stderr.write((error?.message || String(error)) + '\n'); return 1; })
    .then(code => { agent.close(); process.exit(code); });
}

function main(argv = process.argv.slice(2)) {
  if (argv.includes('--version') || argv.includes('-v')) { process.stdout.write(VERSION + '\n'); return; }
  const dir = paths.ensurePrivate(paths.configDir());
  const config = createConfig(dir);
  const language = config.get('language');
  setLanguage(language === 'zh' || language === 'en' ? language : systemLanguage());
  if (argv.includes('--help') || argv.includes('-h')) { process.stdout.write(USAGE() + '\n'); return; }
  if (process.platform !== 'linux' && !process.env.OPSYN_ANY_PLATFORM) { process.stderr.write(t('Opsyn 终端版目前只支持 Linux。') + '\n'); process.exitCode = 1; return; }
  if (argv[0] === 'mcp') return serveMcp(argv.slice(1), dir);
  if (argv.some(a => a === '-p' || a === '--print' || a.startsWith('--print='))) return printOnce(argv, dir);
  // The shell inside opsyn has OPSYN=1: a second opsyn there would only stack one inside the other.
  if (process.env.OPSYN === '1') { process.stderr.write(t('当前已在 opsyn 中运行。输入 # 并回车可回到主页，输入 #/exit 退出 opsyn。') + '\n'); process.exitCode = 1; return; }
  if (!process.stdin.isTTY || !process.stdout.isTTY) { process.stderr.write(t('opsyn 需要在终端里运行。') + '\n'); process.exitCode = 1; return; }

  // The kernel, after the language is set (its messages are read in that language).
  const { AgentService } = require('../src/agent/service.cjs');
  const { createHosts } = require('./hosts.cjs');
  const { vault } = require('./vault.cjs');
  const { Shell } = require('./shell.cjs');
  const { createAssistant } = require('./assistant.cjs');
  const { compact } = require('./banner.cjs');
  const { resolveTheme, stripLateReply } = require('./theme.cjs');
  const { applyTheme } = require('./style.cjs');
  const { themeFor } = require('./welcome.cjs');
  const { leaveScreen } = require('./panel.cjs');
  const commands = require('./commands/index.cjs');
  const model = require('./commands/model.cjs');
  const { sgr, splitKeys } = require('./prompt.cjs');
  const { codes, cells } = require('./style.cjs');
  const { foreground } = require('./foreground.cjs');

  const events = new EventEmitter();
  const hosts = createHosts({ config });
  const { createTarget, verifyHost } = require('./target.cjs');
  const signin = require('./signin.cjs').createSignin({ hosts, verify: verifyHost });
  const { trackLine } = require('../src/app/terminal-ask.js');
  const { questionOnScreen } = require('../src/app/term-text.mjs');
  // Host keys are checked against known_hosts (cli/target.cjs verifyHost); never taken on trust.
  let mcp = null;
  const agent = new AgentService({ shared: true, directory: dir, vault, hosts, verify: verifyHost, notify: message => { events.emit(message.type, message); mcp?.changed(); } });
  // MCP (cli/mcp.cjs): served while this opsyn runs, once turned on.
  mcp = require('./mcp.cjs').createMcp({ dir, agent, hosts, verify: verifyHost, vault });
  const machine = require('node:os').hostname();
  const system = require('./hosts.cjs').systemName();
  const screen = screenMemory();
  const out = text => process.stdout.write(text);

  let held = null;          // the shell's output while a command has the screen
  let heldNewline = false;  // the newline ending the command line has been shown
  let keyHandler = null;    // the command's current prompt
  let commandRunning = false;
  let exiting = false;
  let ending = false;       // 退出 was chosen

  const shell = new Shell({
    runtime: paths.ensurePrivate(paths.runtimeDir()),
    commands: commands.NAMES,
    onData: bytes => {
      screen.add(bytes);
      if (assistant.active && assistant.hold(bytes)) return;
      if (held) {
        // The shell's newline after the "# /command" line passes; its next prompt waits.
        if (!heldNewline) {
          const at = bytes.indexOf(10);
          out(at < 0 ? bytes : bytes.subarray(0, at + 1));
          if (at < 0) return;
          heldNewline = true; bytes = bytes.subarray(at + 1);
        }
        if (bytes.length) held.push(bytes);
        return;
      }
      out(bytes);
    },
    onMarker: (kind, line) => { if (kind === 'ask') onLine(line); },
    onExit: code => quit(code),
  });
  // A command typed in the assistant's reply box: echo it, run it, then show the shell prompt the
  // assistant was holding back. Typed in a conversation of 助手, it is gone on with afterwards, unless
  // the command led somewhere else (the shell, another conversation, out).
  const fromReplyBox = (line, pending, chatting) => withScreen(async c => {
    c.out(sgr(codes.accentStrong, '› ') + line + '\r\n');
    const result = await commands.run(c, line.replace(/^#\s*/, '')) || {};
    if (!chatting || result.chat) return result;
    if (result.shell || result.typed || result.after || ending) { assistant.endChat(); return result; }
    return { chat: assistant.chatting };
  }, pending);
  // Esc in a conversation of 助手: back to its page.
  const backToAssistant = pending => withScreen(c => commands.run(c, '/assistant'), pending);
  const assistant = createAssistant({ agent, events, shell, hostId: 'localhost', onCommand: fromReplyBox, onChatEnd: backToAssistant, credentials: signin.credentials, motion: () => config.get('motion') !== false,
    status: id => { try { const host = hosts.get(id); return { host: host.local ? machine : host.name, level: host.securityLevel }; } catch { return {}; } },
    mcp: () => !!mcp?.info().serving });
  const target = createTarget({ hosts, shell, machine, system });

  // The host "#" is about now (the one ssh'd to in the shell, else this machine), worded: "web1（10.0.0.5）".
  const hostNow = () => {
    const now = target.now();
    const host = now.host || hosts.get('localhost');
    return { host, label: target.label(host), safety: target.safety(host) };
  };
  const ctx = {
    agent, config, assistant, out, hosts, target, mcp, signin, terminal,
    context: () => screen.recent(),   // what is on the screen, for the assistant
    keys: { next: handler => { keyHandler = handler; } },
    status: () => {
      // In a conversation of 助手: its hosts; else the host "#" is about.
      const ids = assistant.chatting?.hostIds || [];
      const about = ids.length ? ids.flatMap(id => { try { return [hosts.get(id)]; } catch { return []; } }) : [hostNow().host];
      return { version: `${VERSION} · ${t('终端版测试')}`, directory: paths.tilde(dir), host: about.map(target.label).join(t('、')), safety: [...new Set(about.map(target.safety))].join(' / ') };
    },
    // What the home page shows: version, the model in use, the host, the working directory.
    info: () => {
      const settings = agent.state().settings;
      const active = settings.channels.find(c => c.id === settings.activeId);
      const now = hostNow();
      return {
        version: `${VERSION} · ${t('终端版测试')}`,
        model: active ? active.name : [codes.warning, t('未配置 · 在「模型」里添加')],
        host: now.label,
        machine: now.host.local ? machine : now.host.name,
        safety: now.safety,
        directory: paths.tilde(process.cwd()),
      };
    },
    detectedTheme: null,   // the terminal's background, 'dark' | 'light' (set at start)
    // 退出 / #/exit: the shell ends, then opsyn (onExit); if the shell does not end within 2 s, opsyn
    // ends it.
    quit: () => { ending = true; shell.close(); setTimeout(() => quit(0), 2000).unref(); },
  };

  // A program of the system (ssh, asking about a host key) has the terminal itself until it ends.
  function terminal(file, args) {
    return new Promise(resolve => {
      const stay = () => {};   // its Ctrl+C is not ours
      process.on('SIGINT', stay);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      const done = code => {
        process.off('SIGINT', stay);
        if (exiting) return;
        process.stdin.setRawMode(true);
        process.stdin.resume();
        resolve(code);
      };
      const child = require('node:child_process').spawn(file, args, { stdio: 'inherit' });
      child.once('error', () => done(null));
      child.once('exit', done);
    });
  }

  // A command (or the first-run model setup) has the screen until it finishes. pending: shell output
  // already held back elsewhere (from the assistant); then we are on a fresh line and the shell's
  // newline has been seen.
  async function withScreen(action, pending = null) {
    commandRunning = true;
    held = pending ? [...pending] : []; heldNewline = !!pending;
    // Let the newline after the typed line arrive first (it is on its way), else start a line ourselves.
    for (let i = 0; i < 15 && !heldNewline; i++) await new Promise(resolve => setTimeout(resolve, 20));
    if (!heldNewline) { heldNewline = true; out('\r\n'); }
    let result = null;
    try { result = await action(ctx); }
    catch (error) { out(sgr(codes.danger, '  ✕ ' + (error?.message || String(error))) + '\r\n'); }
    finally {
      commandRunning = false;
      keyHandler = null;
      const waiting = held;
      held = null;
      out('\x1b[?25h');
      let first = true;
      if (result?.chat) { assistant.chat(result.chat, waiting); waiting.length = 0; }   // 助手: the shell's prompt waits until it is over
      for (let bytes of waiting) {
        if (first && bytes[0] === 13 && bytes[1] === 10) bytes = bytes.subarray(2);   // we are already on a fresh line
        first = false;
        out(bytes);
      }
      if (result?.typed) shell.write(result.typed);   // typed on the home page: it goes on to the shell
      if (result?.after) result.after();   // work for the assistant (#/clean), once the shell has the screen again
    }
  }

  // A "#" line. remote: typed into an ssh session in the shell; its Enter was held back, so the
  // remote shell still has the line: it is cleared and a fresh prompt asked for (Ctrl+U, Enter),
  // except for a question, where the assistant sends the Enter itself (the line stays as a comment).
  function onLine(line, { remote = false } = {}) {
    if (/^#!/.test(line)) { if (remote) shell.write('\r'); return; }   // a shebang pasted at the prompt is not a question
    const text = line.replace(/^#\s*/, '').trim();
    const screenFor = action => { if (remote) shell.write('\x15\r'); return withScreen(action); };
    if (!text || text.startsWith('/')) return screenFor(c => commands.run(c, text));   // "#": the home page; "#/name": that page
    const settings = agent.state().settings;
    const now = target.now();
    if (now.error) return screenFor(async c => { c.out(sgr(codes.warning, '  ' + now.error) + '\r\n'); });
    if (!settings.baseUrl || !settings.model || settings.keyBroken) {
      return screenFor(async c => {
        c.out(sgr(codes.warning, t('  还没有配置模型，先添加一个（之后可在主页的「模型」里管理）。')) + '\r\n');
        const channel = await model.add(c);
        if (channel) { await model.test(c, channel); c.out(sgr(codes.hint, t('  好了，再问一次刚才的问题即可（↑ 可以找回）')) + '\r\n'); }
      });
    }
    assistant.ask(text, screen.recent(), { hostId: now.host.id, remote });
  }

  // Keys typed while an ssh session is in front: "#" lines there are opsyn's too. What was typed on
  // the line is followed; when it cannot be (history, completion), the line on the screen decides.
  const typed = { line: '' };
  function sshLine(text) {
    if (text !== '\r') return false;
    const line = typed.line;
    if (line != null && !/^\s*#/.test(line)) return false;
    if (screen.alternate() || !target.inSsh()) return false;   // vim, less, top… have the keys
    if (line != null) {
      typed.line = '';
      onLine(line.trim(), { remote: true });
      return true;
    }
    const question = questionOnScreen(screen.lastLine());
    if (!question) return false;
    typed.line = '';
    onLine('# ' + question, { remote: true });
    return true;
  }

  // Shift+Tab at the prompt: 自动 / 先出方案 for the next question, said at the right end of the line
  // (nothing scrolls, the prompt stays as it is). Only on an empty line or one starting with "#" —
  // elsewhere it is the shell's (completion) — and never while another program has the keys. Inside ssh
  // only opsyn's "#" lines: an empty line there may be any program's.
  function switchMode(key) {
    if (key !== '\x1b[Z' || typed.line == null || screen.alternate()) return false;
    const asking = /^#/.test(typed.line);
    if (!asking && typed.line !== '') return false;
    if (foreground(shell.pid) && !(asking && target.inSsh())) return false;
    const width = process.stdout.columns || 80;
    const room = width - cells(screen.lastLine()) - 3;
    const labels = [t('模式：自动'), t('模式：先出方案')];
    if (Math.max(...labels.map(cells)) > room) return false;
    const plan = assistant.toggleMode() === 'plan';
    const label = labels[plan ? 1 : 0], widest = Math.max(...labels.map(cells));
    out(`\x1b7\x1b[${width - widest}G\x1b[K\x1b[${width - cells(label)}G` + sgr(plan ? codes.accent : codes.hint, label) + '\x1b8');
    return true;
  }

  function quit(code = 0) {
    if (exiting) return;
    exiting = true;
    try { process.stdin.setRawMode(false); } catch {}
    try { out(leaveScreen() + '\x1b[?25h' + NEST(0)); } catch {}   // the terminal may be gone already
    try { agent.close(); } catch {}
    shell.close({ force: true });
    process.exit(code);
  }

  // ---- start ----
  process.stdin.setRawMode(true);
  process.stdin.resume();
  const typedText = new StringDecoder('utf8');   // a long paste comes in chunks that can split a character
  const key = data => {
    const text = stripLateReply(typeof data === 'string' ? data : typedText.write(data));
    if (!text) return;
    // Key by key: a chunk can hold several (fast typing, or a slow link batching them), and an
    // Enter in the middle may hand the keys after it to the assistant or a command.
    for (const k of splitKeys(text)) {
      if (assistant.active) { assistant.key(k); continue; }
      if (commandRunning) { keyHandler?.(k); continue; }   // keys outside a prompt are dropped
      if (switchMode(k)) continue;
      if (sshLine(k)) continue;
      trackLine(typed, k);
      shell.write(k);
    }
  };
  out(NEST(1));
  // However opsyn ends, the shell ends with it: a `script` left without opsyn keeps its bash alive
  // and spins on the closed pipe. The terminal going away (SSH dropped) shows up as a write error
  // first when something is drawing (the assistant's spinner), before the SIGHUP.
  process.on('exit', () => {
    if (!exiting) { try { process.stdout.write(leaveScreen() + '\x1b[?25h' + NEST(0)); } catch {} }
    shell.close({ force: true });
  });
  for (const stream of [process.stdout, process.stdin]) stream.on('error', () => quit(0));
  process.stdin.on('end', () => quit(0));
  process.on('uncaughtException', error => {
    try { process.stderr.write(`opsyn: ${error?.stack || error}\n`); } catch {}
    shell.close({ force: true });
    process.exit(1);
  });
  // The theme first (auto asks the terminal for its background, which takes a moment), then the
  // home page; the shell starts behind it and its first prompt waits until you go there.
  const setting = config.get('theme') || 'auto';
  resolveTheme('auto', process.stdin, process.stdout).then(({ theme, rest }) => {
    ctx.detectedTheme = theme;
    applyTheme(themeFor(ctx, setting));
    process.stdin.on('data', key);
    process.stdout.on('resize', () => shell.resize());
    for (const signal of ['SIGTERM', 'SIGHUP']) process.on(signal, () => quit(0));
    shell.start();
    mcp.start();   // if turned on; quietly waits for the port if another opsyn has it
    withScreen(async c => {
      const result = await commands.launch(c);
      out(compact(c.info(), process.stdout.columns || 80) + '\r\n');
      return result;
    }, []);
    if (rest) key(rest);
  });
}

// Tells the desktop app's terminal (when that is where opsyn runs) that opsyn has "#" now (1) or not (0).
const NEST = on => `\x1b]6973;nest;${on}\x07`;

module.exports = { main };
