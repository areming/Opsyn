<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/opsyn-lockup-dark.svg">
    <img src="docs/images/opsyn-lockup-light.svg" alt="Opsyn" width="360" height="104">
  </picture>
</h1>

<p align="center"><b>你和你的智能体的运维协作伙伴。</b></p>

<p align="center">
  <b>中文</b> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://www.opsyn.online"><b>介绍与演示</b></a> ·
  <a href="https://github.com/areming/Opsyn/releases/latest">下载</a> ·
  <a href="#自研的智能体内核">智能体内核</a> ·
  <a href="docs/mcp.md">接入智能体</a> ·
  <a href="https://github.com/areming/Opsyn/releases">更新记录</a>
</p>

<p align="center"><img src="docs/images/assistant-approval.png" alt="助手查出网站 502 是旧进程占着端口，结束进程、重启服务之前给出确切命令，等你确认" width="880"></p>

Opsyn 是一个 SSH 终端和文件客户端，带一个守规矩的服务器助手。你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。

通过 MCP，Claude Code、Codex 这类智能体也能把服务器上的活交给它：智能体熟悉项目，Opsyn 熟悉服务器，风险操作由发起的一方批准，密码和第一次连接留给你。

完整介绍和产品演示见 **[www.opsyn.online](https://www.opsyn.online)**。

## 上手

1. **下载安装**：从 [Releases](https://github.com/areming/Opsyn/releases/latest) 下载。Windows 用 `Opsyn-Setup-*.exe`；macOS（预览版）用 `Opsyn-*-arm64.dmg`（M1 及以后）或 `Opsyn-*-x64.dmg`（Intel）；Linux 见 [终端版](#linux-终端版)。
2. **添加主机**：点主机页右上角的 **+**，或从 `~/.ssh/config` 导入。第一次连接时核对服务器指纹。
3. **配置模型**：设置 → 模型，填 DeepSeek、OpenRouter、OpenAI、Anthropic 或本机 Ollama 的接口地址和密钥。模型需支持工具调用；访问时跟随系统代理，代理不可用时直接连接。
4. **直接说要做什么**：在终端里输入 `# 磁盘快满了` 回车；或者到助手页选好主机，说出目标。

<details>
<summary>安装包暂未签名，第一次打开会被系统拦一下</summary>

- **Windows**：点"更多信息" → "仍要运行"。
- **macOS**：先打开一次，再到"系统设置 → 隐私与安全性"，在页面下方点"仍要打开"。

</details>

## 接入 Claude Code 等智能体

在 设置 → MCP 打开开关、复制链接，然后：

```sh
claude mcp add --transport http opsyn <链接>
```

之后直接对你的智能体说"把这个部署到 prod 那台"即可。Codex、Gemini CLI、Cursor、VS Code、Windsurf、Claude 桌面版的写法和可用工具见 [docs/mcp.md](docs/mcp.md)。

## 不在电脑前时

设置 → 远程控制 接上你自己的 Telegram 机器人，就能在手机上给助手布置任务、看进度和汇报。只认你绑定的账号和勾选的主机，有风险的步骤先发来完整内容，等你点了才做；电脑要开着。步骤见 [docs/remote.md](docs/remote.md)。

## 自研的智能体内核

模型负责思考和决定下一步，规矩由 Opsyn 自己的内核（harness）守住，换成哪个模型都一样。

- **风险由程序判定**：每条命令都先过风险规则；要运行的脚本先读出内容，按里面的操作判断，看不清内容的一律先确认。批准只对这一条命令、这一版脚本有效。
- **完成要有证据**：改过的每一台服务器，改完之后都要再看一次，才能报告完成。由程序拦，不靠模型自觉。
- **改动可以撤回**：写文件前先比对、备份，可以一键撤销；装的软件、起的服务列成清单，说一句"清理"就能收拾干净。

内部基准有 19 个真实服务器场景，成败由服务器上的检查命令判定，不看模型自己的报告。4.0.0 的成绩：

| 模型 | 通过 | 假完成 | 轮数 | tokens | 用时 |
| --- | --- | --- | --- | --- | --- |
| DeepSeek v4.1 Flash | 19 / 19 | 0 | 149 | 165 万 | 9 分钟 |
| Claude Opus 5.5 | 19 / 19 | 0 | 146 | 234 万 | 13 分钟 |

"假完成"指报告做完了、实际没做到。内核的其他设计见 [www.opsyn.online](https://www.opsyn.online/?lang=zh#harness)。

## Linux 终端版

在 Linux 服务器或桌面的终端里用 Opsyn：你自己的 bash 照常用，`#` 加一句话问助手。主机就是 `~/.ssh/config` 里的那些，指纹只认 `known_hosts`。

```sh
curl -fsSL https://opsyn.online/install.sh | sh
opsyn
```

只装一个文件 `opsyn`（Linux x86_64，不需要 Node），不改 shell 配置、不装系统服务；也可以从 [Releases](https://github.com/areming/Opsyn/releases/latest) 下载 `opsyn-linux-x64.gz` 和 `.sha256` 后执行 `sh install.sh`。

- 第一次运行先配置模型，之后主页选「开始」进入命令行，`# 磁盘快满了` 这样提问；单独输入 `#` 回到主页。
- 在 opsyn 里 `ssh web1` 之后，`#` 问的就是 web1。主机页可以连接、添加（写进 `~/.ssh/config`，可顺手配置密钥登录）、编辑、删除，并按主机设安全级别。
- `Shift+Tab` 切换“自动”和“先出方案”：先出方案时助手只查看，你确认方案后才改动。
- 主页的「助手」可以选一台或多台主机，直接开始对话，不经过命令行；对话里用 `/hosts` 查看和增加主机，`Ctrl+Z` 放到后台继续，几个对话可以同时进行。有密钥的主机直接就绪，没有的输入一次密码（只在内存中保留），也可以顺手装好公钥。以前的对话在这里打开、归档或删除。
- `#/undo` 撤销文件改动，`#/clean` 清理工作留下的临时文件，`#/mcp` 让 Claude Code 等智能体接入。
- 脚本里用：`journalctl -u nginx | opsyn -p "为什么启动失败"`，回答打印到标准输出；需要你确认的操作不会在这里代你决定。
- 访问模型服务时使用环境变量里的代理：`https_proxy`、`all_proxy`、`no_proxy`。

## 安全要点

- 助手只操作这次选中的主机，权限就是你所选 SSH 账户的权限，不会往你的终端里敲字。
- 命令输出会发给你配置的模型服务；密码、私钥和常见令牌发送前会被隐藏。
- 密码、私钥口令和模型密钥用系统加密保存在本机。没有账户，没有云端；接入的智能体拿不到任何密码。
- 服务器上不安装任何程序，撤销用的备份 30 天后自动清理；电脑上没有自启动和后台服务，卸载时可以连同数据一起删除。留下什么、怎么清掉，见 [docs/storage.md](docs/storage.md)。

更多说明在应用的 设置 → 安全说明，以及 [www.opsyn.online](https://www.opsyn.online)。

## 从源码构建

需要 Node.js 24.13+。

```sh
npm ci
npm start          # 启动
npm run dist:win   # 打包 Windows 安装包（macOS 用 dist:mac）
```

[MIT](LICENSE) 许可。
