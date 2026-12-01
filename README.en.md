<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/opsyn-lockup-dark.svg">
    <img src="docs/images/opsyn-lockup-light.svg" alt="Opsyn" width="360" height="104">
  </picture>
</h1>

<p align="center"><b>The ops collaborator for you and your agents.</b></p>

<p align="center">
  An SSH terminal and file manager with a server assistant that plays by the rules.<br>
  Say what you need: it checks the server, does the work and verifies it. It speaks up when it disagrees, asks before anything risky, and keeps your keys on your machine.
</p>

<p align="center">
  <a href="https://github.com/areming/Opsyn/releases/latest"><b>Download</b></a> ·
  <a href="docs/mcp.md">Connect an agent</a> ·
  <a href="#safety-boundaries">Safety</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="README.md">中文</a>
</p>

> The interface is in Chinese. Screenshots below are from the app as it ships.

<p align="center"><img src="docs/images/hosts.png" alt="Hosts page: grouped host cards, online hosts showing live CPU, memory, disk and network" width="880"></p>

## Ask right in the terminal

Type `# a question` at the prompt and press Enter. The assistant looks around and acts in that same terminal and writes its answer there; Esc hands the prompt back. Tabs, two or four panes, highlighted prompts, paths, IPs and errors, and the host's live load along the bottom.

<p align="center"><img src="docs/images/terminal-ask.png" alt="Asking about a nearly full disk in the terminal; the assistant finds the logs taking the space and offers a fix" width="880"></p>

## Check, act, verify

Describe the job. It inspects the server, makes the change, then verifies each goal for you. Deleting data, restarting services or touching the firewall stops first and shows the exact command; nothing runs until you allow it.

<table>
  <tr>
    <td width="50%"><img src="docs/images/assistant-approval.png" alt="The assistant asks before stopping an old process and restarting the service"></td>
    <td width="50%"><img src="docs/images/assistant-result.png" alt="After approval the fix is done and both checks pass"></td>
  </tr>
  <tr>
    <td align="center">Stopping a process or restarting a service: it asks first</td>
    <td align="center">"Done" only after every check passes</td>
  </tr>
</table>

- Edited files are backed up and can be undone; say "clean up" to remove temporary files and processes the work left behind.
- Your own quick tasks: pick a VPS, click "IP reputation", and it starts.
- Any OpenAI-compatible API (DeepSeek, OpenRouter, OpenAI, local Ollama…); save several channels, switch in one click, fall back automatically when rate-limited.

## Hand it to Claude Code, Codex and other agents

Your agent knows the project; Opsyn knows the servers. Connected over MCP, one piece of work is one conversation: Opsyn inspects, runs and verifies on its own, and raises it first when the facts don't match, a request looks risky or there's a better way.

```sh
claude mcp add --transport http opsyn <link>     # copy the link from Settings → MCP
```

- **Whoever starts it, decides**: risky steps go to the agent it works with, with the exact command, the kind of risk and whether it can be undone. An approval covers that one command, its reason is kept, and you can take over at any time.
- **Speaks your project's language**: agents can add hosts, see the whole environment, pull another machine in mid-task and move files between this computer and servers.
- **Passwords never pass through it**: entering a password and confirming a server fingerprint the first time are yours alone, inside Opsyn.

Setup for Codex, Gemini CLI, Cursor, VS Code, Windsurf and Claude Desktop, the full tool list and troubleshooting: **[docs/mcp.md](docs/mcp.md)** (Chinese).

<p align="center"><img src="docs/images/assistant-delegated.png" alt="An upgrade started by Claude Code, waiting for Claude Code to decide before restarting the service" width="880"></p>

## And the everyday things

- **Hosts**: grouped, with live CPU, memory, disk and network on online hosts; passwords, keys, multi-hop jump hosts, import from `~/.ssh/config`.
- **Files**: local and server side by side; drag across to upload or download; overwrite, skip or keep both on conflicts.
- **New computer**: pick hosts, model channels, quick tasks, safety rules and settings, and export one file; passwords and API keys come along only with an export password.
- **Look and desktop**: four palettes, each dark and light; Ctrl K to find hosts and actions; closing the window keeps it in the tray with terminals connected.

## Safety boundaries

- The assistant works only on the hosts chosen for that conversation, with the rights of the SSH account you picked. It runs commands on its own connection and never types into your terminal.
- Command output goes to the model service you configured; passwords, private keys and common tokens are hidden before sending (passwords shorter than 8 characters can't be hidden reliably, and you're told so).
- Dangerous steps always need a yes; mark production hosts "careful" or "strict" and add more steps that need one.
- Undo covers files the assistant edited; for installed software or started services, use "clean up" or check yourself.
- SSH passwords, key passphrases and model keys are encrypted by the operating system and stay on this machine. No account, no cloud.
- Connected agents never see a password; the first connection and fingerprint check are yours to make.

## Download

[Releases](https://github.com/areming/Opsyn/releases/latest): Windows (`Opsyn-Setup-*.exe`), Mac Apple Silicon (`*-arm64.dmg`), Mac Intel (`*-x64.dmg`).

<details>
<summary>Installers are not signed yet, so the system stops the first launch</summary>

- **Windows** says "Windows protected your PC": click "More info" → "Run anyway".
- **macOS 15 and later**: open it once, then go to System Settings → Privacy & Security and click "Open Anyway" near the bottom.
- **macOS 14 and earlier**: right-click Opsyn in Finder → Open.
- **"is damaged and can't be opened"**: after dragging it to Applications, run `xattr -cr /Applications/Opsyn.app` in Terminal, then open it.

</details>

## Build from source

Requires Node.js 24.13+.

```sh
npm ci
npm start          # run
npm run dist:win   # Windows installer (dist:mac on macOS)
```

Pushing a `v*` tag makes GitHub Actions build installers for all three platforms and publish them.

No open-source license has been chosen for this repository yet.
