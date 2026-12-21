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

<p align="center"><img src="docs/images/hosts.png" alt="主机页：分组的主机卡片，在线主机显示实时 CPU、内存、磁盘和网速" width="880"></p>

Opsyn 是一个 SSH 终端和文件客户端，带一个守规矩的服务器助手。你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。

通过 MCP，Claude Code、Codex 这类智能体也能把服务器上的活交给它：智能体熟悉项目，Opsyn 熟悉服务器，风险操作由发起的一方批准，密码和第一次连接留给你。

完整介绍和产品演示见 **[www.opsyn.online](https://www.opsyn.online)**。

## 自研的智能体内核

Opsyn 的助手不是在模型外面套一层提示词：查看、动手、验证的整个循环，由 Opsyn 自己的智能体内核（harness）驱动。模型负责思考和决定下一步，规矩由程序守住，换成哪个模型都一样。

- **风险由程序判定**：每条命令都先过风险规则。命令要运行的脚本，先从服务器上读出内容，按里面的操作判断；解码后执行、eval 这类看不清内容的执行，一律先确认。批准只对这一条命令、这一版脚本有效；隔了很久才批准，或者等待期间别的对话动过这台主机，会先核实现场再执行。
- **完成要有证据**：改过的每一台服务器，改完之后都要再看一次，才能报告完成；进度清单里还有没做完的步骤，也不能报告完成。由程序拦，不靠模型自觉。
- **边做边对账**：多步骤的工作有进度清单，随做随更新；连续的查看同时执行；你中途插话，已计划的改动会停下，查看照常完成。
- **改动可以撤回**：写文件前按服务器现状比对、备份，可以一键撤销；装的软件、起的服务列成清单，说一句"清理"就能收拾干净。
- **长对话不走样**：对话变长时，较早的内容按规则瘦身和压缩；进度、改动记录和批准由程序保存，不靠模型记忆。
- **不挑模型**：OpenAI 兼容接口、Anthropic 和 OpenAI Responses 原生协议都能用，思考内容和缓存按各家的方式保留。设计以 DeepSeek v4.1 Flash 这一档为基准；安全底线与模型无关，换成较弱的模型也不放松。
- **用真实服务器验证**：内部基准有 19 个真实场景（部署、修复、清理、脚本里的危险操作、日志里的植入指令……），成败由服务器上的检查命令判定，不看模型自己的报告。每次改内核都要对比改前、改后的成绩。4.0.0 用经济型的 DeepSeek v4.1 Flash 和最强档的 Claude Opus 5.5 各跑一遍，都是 19 个全部通过，没有一次"假完成"：

  | 模型 | 通过 | 假完成 | 轮数 | tokens | 用时 |
  | --- | --- | --- | --- | --- | --- |
  | DeepSeek v4.1 Flash | 19 / 19 | 0 | 149 | 165 万 | 9 分钟 |
  | Claude Opus 5.5 | 19 / 19 | 0 | 146 | 234 万 | 13 分钟 |

## 上手

1. **下载安装**：从 [Releases](https://github.com/areming/Opsyn/releases/latest) 下载 Windows 用 `Opsyn-Setup-*.exe`；macOS（预览版）用 `Opsyn-*-arm64.dmg`（M1 及以后）或 `Opsyn-*-x64.dmg`（Intel）。安装包暂未签名，第一次打开会被系统拦一下：Windows 点"更多信息" → "仍要运行"；macOS 到"系统设置 → 隐私与安全性"，在页面下方点"仍要打开"。
2. **添加主机**：主机页右上角的 **+**（添加主机），填地址、用户、密码或私钥，可以设跳板机；已有 `~/.ssh/config` 的，用"从 ~/.ssh/config 导入"一次导进来。第一次连接时核对服务器指纹。
3. **配置模型**：设置 → 模型，填任何兼容 OpenAI 的接口（DeepSeek、OpenRouter、OpenAI、本机 Ollama…）；地址以 `/messages` 或 `/responses` 结尾时按 Anthropic 或 OpenAI Responses 原生格式请求；服务不提供这种格式时，Opsyn 会找到并测试同一服务的 OpenAI 兼容地址，由你决定是否改用。模型需支持工具调用。可以存多个通道，点一下切换。
4. **开始用**：
   - 在终端里输入 `# 一句话` 回车，例如 `# 磁盘快满了`，助手就在这个终端里查看、动手，答案写在终端里；Esc 把命令行还给你。
   - 或者到助手页，选好主机，说出要做的事：它先看现场、给出方案，确认后执行并逐项验证。
   - 删数据、重启服务、改防火墙这类操作会停下来给出确切命令，你允许了才执行；改过的文件可以撤销，说一句"清理"删掉过程中留下的临时文件。
   - 终端标签或对话标题栏的钉子，把它钉到屏幕最上层的小卡片里，干别的事时也看得到；拖到屏幕边收成一条横条，鼠标移上去看详情，双击打开。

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

## 接入 Claude Code 等智能体

在 设置 → MCP 打开开关、复制链接，然后：

```sh
claude mcp add --transport http opsyn <链接>
```

之后直接对你的智能体说"把这个部署到 prod 那台"即可。Codex、Gemini CLI、Cursor、VS Code、Windsurf、Claude 桌面版的写法和可用工具见 [docs/mcp.md](docs/mcp.md)。

## 安全要点

- 助手只操作这次选中的主机，权限就是你所选 SSH 账户的权限，不会往你的终端里敲字。
- 命令输出会发给你配置的模型服务；密码、私钥和常见令牌发送前会被隐藏。
- 密码、私钥口令和模型密钥用系统加密保存在本机。没有账户，没有云端；接入的智能体拿不到任何密码。

更多说明在应用的 设置 → 安全说明，以及 [www.opsyn.online](https://www.opsyn.online)。

## 从源码构建

需要 Node.js 24.13+。

```sh
npm ci
npm start          # 启动
npm run dist:win   # 打包 Windows 安装包（macOS 用 dist:mac）
```

[MIT](LICENSE) 许可。
