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
  <a href="#its-own-agent-harness">Agent harness</a> ·
  <a href="docs/mcp.md">Connect an agent</a> ·
  <a href="https://github.com/areming/Opsyn/releases">Changelog</a>
</p>

<p align="center"><img src="docs/images/assistant-approval-en.png" alt="The assistant found an old process holding the port behind a 502; before stopping it and restarting the service it shows the exact command and waits for approval" width="880"></p>

Opsyn is an SSH terminal and file client with a server assistant that plays by the rules. Say what you need: it checks the server, does the work and verifies it. It speaks up when it disagrees, asks before anything risky, and keeps your keys on your machine.

Over MCP, agents like Claude Code and Codex can hand server work to it too: your agent knows the project, Opsyn knows the servers. Risky steps are approved by whoever started the work; passwords and first connections stay with you.

The full overview and a product demo are at **[www.opsyn.online](https://www.opsyn.online)**. The app speaks English and Chinese.

## Getting started

1. **Install** from [Releases](https://github.com/areming/Opsyn/releases/latest): `Opsyn-Setup-*.exe` for Windows; for macOS (preview) `Opsyn-*-arm64.dmg` (M1 and later) or `Opsyn-*-x64.dmg` (Intel); for Linux see the [terminal edition](#linux-terminal-edition).
2. **Add hosts** with the **+** at the top right of the hosts page, or import `~/.ssh/config`. Check the server fingerprint on the first connection.
3. **Set up a model** in Settings → Model: the address and key of DeepSeek, OpenRouter, OpenAI, Anthropic or a local Ollama. The model must support tool calls. Model requests follow the system proxy, and go direct when it doesn't work.
4. **Say what you need**: type `# the disk is nearly full` in a terminal and press Enter, or open the assistant page, pick hosts and describe the job.

<details>
<summary>Installers aren't signed yet, so the system stops the first launch</summary>

- **Windows**: click "More info" → "Run anyway".
- **macOS**: open it once, then go to System Settings → Privacy & Security and click "Open Anyway" near the bottom.

</details>

## Connect Claude Code and other agents

Turn on Settings → MCP, copy the link, then:

```sh
claude mcp add --transport http opsyn <link>
```

Then just tell your agent "deploy this to the prod box". Setup for Codex, Gemini CLI, Cursor, VS Code, Windsurf and Claude Desktop, plus the tool list: [docs/mcp.md](docs/mcp.md) (Chinese).

## Away from the computer

Connect your own Telegram bot in Settings → Remote control, then give the assistant work and read its progress and reports on your phone. It answers only the account you link and touches only the hosts you select; risky steps are shown in full and wait for your tap. The computer has to stay on. Steps: [docs/remote.md](docs/remote.md) (Chinese).

## Its own agent harness

The model thinks and decides the next step; Opsyn's own harness holds the rules, whichever model you use.

- **Risk is decided by the program**: every command goes through the risk rules. A script is read first and judged by what it does; anything whose content can't be seen always asks. An approval covers that one command and that version of the script.
- **Done needs evidence**: every server it changed must be looked at again after the last change before it can report done. The program enforces this; it doesn't rely on the model.
- **Changes can be taken back**: files are compared and backed up before writing, and undone in one click; installed software and started services are listed, and "clean up" removes them.

The internal benchmark has 19 scenarios on real servers, judged by a check command on the server, never by the model's own report. Results for 4.0.0:

| Model | Passed | False "done" | Rounds | Tokens | Time |
| --- | --- | --- | --- | --- | --- |
| DeepSeek v4.1 Flash | 19 / 19 | 0 | 149 | 1.65M | 9 min |
| Claude Opus 5.5 | 19 / 19 | 0 | 146 | 2.34M | 13 min |

A false "done" is work reported finished that wasn't. More on the harness at [www.opsyn.online](https://www.opsyn.online/#harness).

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
- Model requests use the proxy from the environment: `https_proxy`, `all_proxy`, `no_proxy`.

## Safety in brief

- The assistant works only on the hosts chosen for the job, with the rights of the SSH account you picked, and never types into your terminal.
- Command output goes to the model service you configured; passwords, private keys and common tokens are hidden before sending.
- Passwords, key passphrases and model keys are encrypted by the OS and stay on this machine. No account, no cloud; connected agents never see a password.
- Nothing is installed on your servers, and backups kept for undo are removed after 30 days. On your computer there is no autostart and no background service, and uninstalling offers to delete your data too. What stays where, and how to remove it: [docs/storage.md](docs/storage.md) (Chinese).

More in the app under Settings → Safety and at [www.opsyn.online](https://www.opsyn.online).

## Build from source

Requires Node.js 24.13+.

```sh
npm ci
npm start          # run
npm run dist:win   # Windows installer (dist:mac on macOS)
```

Licensed under [MIT](LICENSE).
