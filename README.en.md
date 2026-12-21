<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/opsyn-lockup-dark.svg">
    <img src="docs/images/opsyn-lockup-light.svg" alt="Opsyn" width="360" height="104">
  </picture>
</h1>

<p align="center"><b>The ops partner for you and your agents.</b></p>

<p align="center">
  <a href="README.md">中文</a> · <b>English</b>
</p>

<p align="center">
  <a href="https://www.opsyn.online"><b>Overview &amp; demo</b></a> ·
  <a href="https://github.com/areming/Opsyn/releases/latest">Download</a> ·
  <a href="docs/mcp.md">Connect an agent</a> ·
  <a href="https://github.com/areming/Opsyn/releases">Changelog</a>
</p>

<p align="center"><img src="docs/images/hosts.png" alt="Hosts page: grouped host cards, online hosts showing live CPU, memory, disk and network" width="880"></p>

Opsyn is an SSH terminal and file client with a server assistant that plays by the rules. Say what you need: it checks the server, does the work and verifies it. It speaks up when it disagrees, asks before anything risky, and keeps your keys on your machine.

Over MCP, agents like Claude Code and Codex can hand server work to it too: your agent knows the project, Opsyn knows the servers. Risky steps are approved by whoever started the work; passwords and first connections stay with you.

The full overview and a product demo are at **[www.opsyn.online](https://www.opsyn.online)**. The app's interface is in Chinese.

## Getting started

1. **Install**: from [Releases](https://github.com/areming/Opsyn/releases/latest), take `Opsyn-Setup-*.exe` for Windows, or for macOS (preview) `Opsyn-*-arm64.dmg` (M1 and later) or `Opsyn-*-x64.dmg` (Intel). Installers aren't signed yet, so the system stops the first launch: on Windows click "More info" → "Run anyway"; on macOS go to System Settings → Privacy & Security and click "Open Anyway" near the bottom.
2. **Add hosts**: the **+** button (添加主机, Add host) at the top right of the hosts page: address, user, password or key, optional jump host. Already have `~/.ssh/config`? Import it in one go. Check the server fingerprint on the first connection.
3. **Set up a model**: Settings → 模型 (Model). Any OpenAI-compatible API works (DeepSeek, OpenRouter, OpenAI, local Ollama…); an address ending in `/messages` or `/responses` is asked in Anthropic's or OpenAI's Responses format natively as long as the model supports tool calls. Save several channels and switch with a click.
4. **Use it**:
   - In a terminal, type `# a question` and press Enter, e.g. `# disk is almost full`. The assistant looks around and acts in that terminal and writes its answer there; Esc gives the prompt back.
   - Or open the assistant page, pick hosts and describe the job: it inspects first, proposes a plan, then runs it and verifies each goal.
   - Deleting data, restarting services or touching the firewall stops first and shows the exact command. Edited files can be undone; say "clean up" to remove temporary files the work left behind.
   - The pin on a terminal tab or a conversation's title bar puts it in a small card above every other window, in sight while you do something else; drop it at a screen edge and it folds into a strip: hover for details, double-click to open.

## Linux terminal edition

Opsyn in a Linux terminal, on a server or a desktop: your own bash works as usual, and `#` plus a sentence asks the assistant. Hosts are the ones in `~/.ssh/config`; host keys are trusted only from `known_hosts`.

```sh
curl -fsSL https://opsyn.online/install.sh | sh
opsyn
```

It installs one file, `opsyn` (Linux x86_64, no Node needed), and changes no shell configuration and installs no system service. You can also download `opsyn-linux-x64.gz` and its `.sha256` from [Releases](https://github.com/areming/Opsyn/releases/latest) and run `sh install.sh`.

- The first run sets up a model. Then choose Start on the home page to reach the command line and ask, for example, `# the disk is nearly full`; `#` on its own returns to the home page.
- After `ssh web1` inside opsyn, `#` asks about web1. The Hosts page connects, adds (written to `~/.ssh/config`, with key login set up if you like), edits and deletes hosts, and sets a safety level per host.
- `Shift+Tab` switches between auto and plan first: in plan first the assistant only looks, and changes start once you accept its plan.
- Assistant on the home page takes one or more hosts and starts a conversation directly, without the shell; `/hosts` shows its hosts and adds more, and `Ctrl+Z` leaves it working in the background, so several conversations can run at once. Hosts with a working key are ready at once; for the others you type the password once (kept in memory only) and can have your public key installed. Earlier conversations are opened, archived and deleted here.
- `#/undo` puts changed files back, `#/clean` removes what the work left behind, and `#/mcp` lets Claude Code and other agents connect.
- In scripts: `journalctl -u nginx | opsyn -p "why does it fail to start"` prints the answer on standard output; steps that need your approval are never decided there.

## Connect Claude Code and other agents

Turn on Settings → MCP, copy the link, then:

```sh
claude mcp add --transport http opsyn <link>
```

Then just tell your agent "deploy this to the prod box". Setup for Codex, Gemini CLI, Cursor, VS Code, Windsurf and Claude Desktop, plus the tool list: [docs/mcp.md](docs/mcp.md) (Chinese).

## Safety in brief

- The assistant works only on the hosts chosen for the job, with the rights of the SSH account you picked, and never types into your terminal.
- Command output goes to the model service you configured; passwords, private keys and common tokens are hidden before sending.
- Passwords, key passphrases and model keys are encrypted by the OS and stay on this machine. No account, no cloud; connected agents never see a password.

More in the app under Settings → 安全说明 (Safety) and at [www.opsyn.online](https://www.opsyn.online).

## Build from source

Requires Node.js 24.13+.

```sh
npm ci
npm start          # run
npm run dist:win   # Windows installer (dist:mac on macOS)
```

Licensed under [MIT](LICENSE).
