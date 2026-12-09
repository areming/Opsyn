// opsyn: Opsyn in the terminal (P33 test build; design in product/linux-tui.md).
//
// `opsyn` opens the Opsyn home page (cli/panel.cjs; the first time, a short setup comes first),
// focused on 开始; 开始 (or typing a command) goes to your own shell, which started meanwhile.
// Commands run exactly as in a plain terminal. A line starting with # goes to Opsyn:
//   # 问题      the assistant takes over the screen until it is done, then hands the shell back
//   #          the home page again
//   # /命令     one of Opsyn's own commands (# /help lists them)
// Inside the desktop app's terminal, opsyn tells the app it is running (ESC ] 6973 ; nest ; 1|0 BEL)
// so the app leaves "#" to it.
//
// Output: shell bytes go straight to the terminal, except while the assistant or a command has the
// screen; then the shell's next prompt waits and follows when they are done.
// Input: keys go to the shell, or to the assistant / the command that has the screen.
const { EventEmitter } = require('node:events');
const paths = require('./paths.cjs');
const { createConfig } = require('./config.cjs');
const { setLanguage, systemLanguage, t } = require('./i18n.cjs');
const VERSION = require('../package.json').version;

const USAGE = () => [
  'opsyn ' + VERSION,
  '',
  t('用法：opsyn            进入 Opsyn（你的 shell 加上助手）'),
  t('      opsyn --version  显示版本'),
  '',
  t('进入后：开始 进入命令行，命令照常执行；# 问题 向助手提问；单独输入 # 回到主页。'),
].join('\n');

// Plain text of recent output, for the assistant to see what you were looking at (redacted by the kernel).
function screenMemory() {
  let text = '';
  const plain = bytes => bytes.toString('utf8')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '')
    .replace(/\r/g, '');
  return {
    add(bytes) { text = (text + plain(bytes)).slice(-24000); },
    recent: (lines = 40) => text.split('\n').slice(-lines).join('\n').trim(),
  };
}

function main(argv = process.argv.slice(2)) {
  if (argv.includes('--version') || argv.includes('-v')) { process.stdout.write(VERSION + '\n'); return; }
  const dir = paths.ensurePrivate(paths.configDir());
  const config = createConfig(dir);
  const language = config.get('language');
  setLanguage(language === 'zh' || language === 'en' ? language : systemLanguage());
  if (argv.includes('--help') || argv.includes('-h')) { process.stdout.write(USAGE() + '\n'); return; }
  if (process.platform !== 'linux' && !process.env.OPSYN_ANY_PLATFORM) { process.stderr.write(t('Opsyn 终端版目前只支持 Linux。') + '\n'); process.exitCode = 1; return; }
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
  const { sgr } = require('./prompt.cjs');
  const { codes } = require('./style.cjs');

  const events = new EventEmitter();
  const hosts = createHosts();
  const agent = new AgentService({ directory: dir, vault, hosts, verify: async () => true, notify: message => events.emit(message.type, message) });
  // The machine opsyn runs on, by its own name; how careful the assistant is there, said in words.
  const machine = require('node:os').hostname();
  const hostLabel = t('{0}（{1}）', machine, require('./hosts.cjs').systemName());
  const safety = t('谨慎 · 危险操作和更多改动执行前需要你确认');
  const screen = screenMemory();
  const out = text => process.stdout.write(text);

  let held = null;          // the shell's output while a command has the screen
  let heldNewline = false;  // the newline ending the command line has been shown
  let keyHandler = null;    // the command's current prompt
  let commandRunning = false;
  let exiting = false;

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
  // assistant was holding back.
  const fromReplyBox = (line, pending) => withScreen(c => {
    c.out(sgr(codes.accentStrong, '› ') + line + '\r\n');
    return commands.run(c, line.replace(/^#\s*/, ''));
  }, pending);
  const assistant = createAssistant({ agent, events, shell, hostId: 'localhost', onCommand: fromReplyBox });

  const ctx = {
    agent, config, assistant, out,
    keys: { next: handler => { keyHandler = handler; } },
    status: () => ({ version: `${VERSION} · ${t('终端版测试')}`, directory: paths.tilde(dir), host: hostLabel, safety }),
    // What the home page shows: version, the model in use, the host, the working directory.
    info: () => {
      const settings = agent.state().settings;
      const active = settings.channels.find(c => c.id === settings.activeId);
      return {
        version: `${VERSION} · ${t('终端版测试')}`,
        model: active ? active.name : [codes.warning, t('未配置 · 在「模型」里添加')],
        host: hostLabel,
        machine,
        safety,
        directory: paths.tilde(process.cwd()),
      };
    },
    detectedTheme: null,   // the terminal's background, 'dark' | 'light' (set at start)
    // 退出 / #/exit: the shell ends, then opsyn (onExit); if the shell does not end within 2 s, opsyn
    // ends it.
    quit: () => { shell.close(); setTimeout(() => quit(0), 2000).unref(); },
  };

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
      for (let bytes of waiting) {
        if (first && bytes[0] === 13 && bytes[1] === 10) bytes = bytes.subarray(2);   // we are already on a fresh line
        first = false;
        out(bytes);
      }
      if (result?.typed) shell.write(result.typed);   // typed on the home page: it goes on to the shell
    }
  }

  function onLine(line) {
    if (/^#!/.test(line)) return;   // a shebang pasted at the prompt is not a question
    const text = line.replace(/^#\s*/, '').trim();
    if (!text || text.startsWith('/')) return withScreen(c => commands.run(c, text));   // "#": the home page; "#/name": that page
    const settings = agent.state().settings;
    if (!settings.baseUrl || !settings.model || settings.keyBroken) {
      return withScreen(async c => {
        c.out(sgr(codes.warning, t('  还没有配置模型，先添加一个（之后可在主页的「模型」里管理）。')) + '\r\n');
        const channel = await model.add(c);
        if (channel) { await model.test(c, channel); c.out(sgr(codes.hint, t('  好了，再问一次刚才的问题即可（↑ 可以找回）')) + '\r\n'); }
      });
    }
    assistant.ask(text, screen.recent());
  }

  function quit(code = 0) {
    if (exiting) return;
    exiting = true;
    try { process.stdin.setRawMode(false); } catch {}
    out(leaveScreen() + '\x1b[?25h' + NEST(0));
    try { agent.close(); } catch {}
    shell.close({ force: true });
    process.exit(code);
  }

  // ---- start ----
  process.stdin.setRawMode(true);
  process.stdin.resume();
  const key = data => {
    const text = stripLateReply(data.toString('utf8'));
    if (!text) return;
    if (assistant.active) return assistant.key(text);
    if (commandRunning) { keyHandler?.(text); return; }   // keys outside a prompt are dropped
    shell.write(text);
  };
  out(NEST(1));
  process.on('exit', () => { if (!exiting) process.stdout.write(leaveScreen() + '\x1b[?25h' + NEST(0)); });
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
