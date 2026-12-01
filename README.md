<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/opsyn-lockup-dark.svg">
    <img src="docs/images/opsyn-lockup-light.svg" alt="Opsyn" width="360" height="104">
  </picture>
</h1>

<p align="center">
  <b>你和你的智能体的运维协作者。</b><br>
  SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。
</p>

<p align="center">
  <a href="https://github.com/areming/Opsyn/releases">下载</a> ·
  <a href="#安全边界">安全边界</a> ·
  <a href="CHANGELOG.md">更新记录</a>
</p>

<p align="center"><img src="docs/images/hosts.png" alt="主机页：分组的主机卡片，在线主机显示实时 CPU、内存、磁盘和网速" width="880"></p>

---

## 主机

按分组整理，在线的主机直接显示 CPU、内存、磁盘和网速走势。支持密码、私钥和多级跳板机，可从 `~/.ssh/config` 导入；首次连接核对服务器指纹。生产机可以标成"谨慎"或"严格"，助手在上面要多问你一步。

## 终端

多标签，整屏、左右两屏或四屏；提示符、路径、IP、错误会被点亮，底部是这台主机的实时负载。

<p align="center"><img src="docs/images/terminal-split.png" alt="终端四屏：四台主机各占一格" width="880"></p>

## 在终端里直接问

命令行输入 `# 一句话` 回车，助手就在这个终端里查看、动手，答案也写在终端里；Esc 把命令行还给你。

<p align="center"><img src="docs/images/terminal-ask.png" alt="在终端里输入 # 磁盘快满了，助手查出是日志占的空间并给出清理办法" width="880"></p>

## 助手

说出要做的事，它自己查清楚、动手、验证，用检查项告诉你结果。删除数据、重启服务、改防火墙这类操作会停下来，给出确切的命令，你允许了才执行。

<table>
  <tr>
    <td width="50%"><img src="docs/images/assistant-approval.png" alt="助手找到占用端口的旧进程，结束进程并重启服务前请你确认"></td>
    <td width="50%"><img src="docs/images/assistant-result.png" alt="确认后助手完成修复，两项检查都通过"></td>
  </tr>
  <tr>
    <td align="center">要结束进程、重启服务：先问你</td>
    <td align="center">做完逐项验证，才算"已完成"</td>
  </tr>
</table>

- 改文件会自动备份，可以撤销；做完说一句"清理"，它会删掉过程中留下的临时文件、进程，保留你要的结果。
- 输入框下方的常用任务可以自己添加、修改、排序，比如选好一台 VPS 点一下"IP 纯净度"就开始查。
- 标题栏一眼看到这个对话用了多少次模型调用和多少 tokens。
- 支持任何兼容 OpenAI 的接口（DeepSeek、OpenRouter、OpenAI、本机 Ollama…），可以设一个备用通道，主模型限流时自动接力。

## 交给 Claude Code、Codex 等智能体（MCP）

把 Opsyn 接到 Claude Code、Codex、Cursor 这类支持 MCP 的智能体上，它就成了那个智能体的运维协作者：智能体熟悉项目，Opsyn 熟悉服务器。一组相关的工作就是一段对话，两边在里面来回商量——Opsyn 自己查看、执行、核实；现场和说法对不上、要求有风险或有更好的做法时，它会先提出来。

<p align="center"><img src="docs/images/assistant-delegated.png" alt="Claude Code 发起的升级对话：Opsyn 的助手切换到新版本，重启服务前等 Claude Code 决定" width="880"></p>

- **一组工作一段对话**：智能体用 `start_conversation` 开始，之后的追加、回答、讨论、后续工作都用 `send_message` 接着说，Opsyn 记得这段对话里的一切。只有内容不同或要并行的工作才另开。
- **会质疑，不只是听命令**：Opsyn 不同意时会说明看到了什么、建议怎么做，等对方回应（说明理由坚持，或采纳建议）再动手。
- **谁发起，谁批准**：风险操作交给和它协作的智能体决定，它会看到要做什么、原始命令、风险类别、能否撤销；批准和理由记在对话里，只对这一条命令有效。这些对话标着来源（如"来自 Claude Code"），你随时可以接管。
- **按项目的叫法指挥**：它可以添加、修改、删除主机、看环境全貌（分组、谁经过谁连接、每台做过什么），用主机名开始工作，做到一半需要别的机器就直接拉进来。同一台主机上可以同时有几个对话各做各的，就像开了几个 SSH 窗口。
- **密码不经过它**：添加主机后，你在 Opsyn 里填一次密码、连一次确认服务器指纹，就可以在对话里用它了。
- 设置 → MCP：打开开关，点"复制链接"粘贴到你的智能体里，或从"安装到…"里选一个。只在本机监听，需要令牌，默认关闭。
- **看得见它在干活**：智能体发起的对话进行时，托盘图标里的星形会闪动，任务栏按钮显示忙碌进度，左侧"助手"上有一个呼吸的小点；悬停能看到是谁发起的、在做什么、在哪几台机器上。

<details>
<summary>接入和使用（Claude Code、Codex、Gemini CLI、Cursor、VS Code、Windsurf、Claude 桌面版…）</summary>

Opsyn 提供 Streamable HTTP 方式的 MCP 服务。设置 → MCP 里的**链接**（`http://127.0.0.1:47321/mcp/<令牌>`）自带令牌，任何能填 MCP 地址的智能体，填这一个链接就能用。Opsyn 需要开着（关闭窗口后留在托盘也可以）。点"更换令牌"后旧链接立即失效，各处都要换成新的。

**一条命令**（设置 → MCP →"安装到…"直接复制，在终端里运行）：

| 智能体 | 命令 |
| --- | --- |
| Claude Code | `claude mcp add --transport http opsyn <链接>` |
| Codex（CLI 和 IDE 插件） | `codex mcp add opsyn --url <链接>` |
| Gemini CLI | `gemini mcp add --transport http opsyn <链接>` |

Claude Code 里输入 `/mcp`，看到 `opsyn` 已连接就可以用了。

**一键添加**："安装到…"里的"在 VS Code 里添加"（GitHub Copilot 智能体模式）、"在 Cursor 里添加"会打开对应的编辑器，确认一下即可。

**手动配置**：其他客户端把链接填进各自的 MCP 设置。

| 智能体 | 配置文件 | 写法 |
| --- | --- | --- |
| Cursor | `~/.cursor/mcp.json` | `{ "mcpServers": { "opsyn": { "url": "<链接>" } } }` |
| VS Code | `.vscode/mcp.json` | `{ "servers": { "opsyn": { "type": "http", "url": "<链接>" } } }` |
| Gemini CLI | `~/.gemini/settings.json` | `{ "mcpServers": { "opsyn": { "httpUrl": "<链接>" } } }` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | `{ "mcpServers": { "opsyn": { "serverUrl": "<链接>" } } }` |
| Codex | `~/.codex/config.toml` | `[mcp_servers.opsyn]` 下写 `url = "<链接>"` |

Cline、Roo Code、Kiro、OpenCode、Trae 等，同样填链接即可。各家的配置写法偶尔会变，以它们自己的文档为准。

**Claude 桌面版和只支持本地命令（stdio）的客户端**：用 [mcp-remote](https://www.npmjs.com/package/mcp-remote) 转接（需要 Node.js），例如写进 `claude_desktop_config.json`：

```json
{ "mcpServers": { "opsyn": { "command": "npx", "args": ["-y", "mcp-remote", "<链接>"] } } }
```

不想把令牌写进链接时，也可以用地址 `http://127.0.0.1:47321/mcp` 加请求头 `Authorization: Bearer <令牌>`，两种方式等效。

**准备主机**

主机可以你自己在 Opsyn 里加，也可以让智能体加（例如"把 10.0.1.11 加到 Opsyn，叫 web-01，分组线上"）。智能体加的主机，Opsyn 会提示"去连接"：填一次密码、确认服务器指纹，之后就能用。密码不经过智能体，用私钥登录时只需给它私钥文件的路径。

**怎么说**

直接用自然语言，智能体会自己决定调用哪些工具：

- "用 Opsyn 看一下 web-01 的负载和磁盘"
- "按 deploy.md 把这个项目部署到测试机，跑通后再上线 web-01、web-02"
- "web-02 上 nginx 报 502，交给 Opsyn 查，修之前告诉我要动什么"
- "把 dist 目录传到 web-01 的 /srv/app，再把 web-01 上今天的 nginx 日志拉回来"
- "刚才 web-01 那件事，让 Opsyn 接着把日志轮转也配上"（同一段对话里接着说）
- "Opsyn 那边有哪些对话还没完成？"

遇到重启服务、删除文件这类操作，Opsyn 会把命令、风险和能否撤销交给和它协作的智能体决定。它拿不准时会来问你；你也可以在 Opsyn 的助手页直接接管。

**它能用的工具**

| 工具 | 作用 |
| --- | --- |
| `list_hosts`、`describe_environment` | 主机列表；环境全貌（分组、谁经过谁连接、每台最近做过什么、留下了什么） |
| `add_host`、`update_host`、`remove_host` | 管理主机（不收发密码） |
| `start_conversation`、`send_message` | 开始一段工作对话（可以带上本机文件 `files`）；在对话里追加、回答、讨论、回应不同意见、接着做后续的事 |
| `conversation_status`、`conversation_report`、`list_conversations` | 进展（可等待；`pending` 里是要你回应的批准、问题、方案或不同意见）、最近一次报告（含值得取回的文件 `files`）、对话列表 |
| `decide` | 对一步操作或方案做决定：`allow` 或 `deny`，附理由 |
| `add_hosts_to_conversation`、`clean_up_leftovers`、`pause_conversation` | 做到一半把更多主机拉进来；让 Opsyn 清理留下的临时东西；暂停或取消 |
| `upload_files`、`download_files` | 直接传文件或目录（不经过助手；上传带 `conversation_id` 就算这段对话的，传完告诉 Opsyn）；覆盖文件、写敏感位置、取凭据类文件前先返回 `needs_approval` 由它决定 |
| `sync_files`、`copy_between_hosts` | 同步目录，只传有变化的（可选删掉多出的，先批准）；主机之间复制，经 Opsyn 中转 |
| `transfer_status`、`cancel_transfer`、`resume_transfer`、`undo_transfer` | 传输进度和校验（sha256）；取消；从断开处接着传；撤销写到服务器的传输（恢复被覆盖或删掉的原文件，删掉新放的） |

**常见情况**

- 提示主机"还没保存密码"或"还没确认过服务器指纹"：到 Opsyn 里在这台主机上连接一次。
- 同一台主机上可以同时有几个对话；Opsyn 会告诉每个对话别人在这台主机上改了什么，同一个文件被别人改过就不会按旧内容覆盖。同时执行的对话超过 16 个时，新的排队。
- 设置里显示端口被占用：说明 47321 端口已被别的程序使用，关掉那个程序后重新打开开关。

</details>

## 也很顺手

- **文件**：本机和服务器两栏，互相拖拽就是上传、下载，冲突时选覆盖、跳过或保留两者。
- **迁移到其他电脑**：主机、模型通道、常用任务、安全级别规则、软件设置，选好要带的导出成一个文件，在另一台电脑的 Opsyn 里导入。文件只有 Opsyn 能打开，改过就拒绝导入；密码和 API 密钥只在你设了导出密码时才带上。
- **外观**：四套配色（墨蓝、陶土、石墨、苔原），每套都有暗色和亮色。
- **桌面**：Ctrl K 搜索主机和操作；关闭窗口后留在托盘，终端不断。

<p align="center"><img src="docs/images/hosts-clay-light.png" alt="同一个主机页，换成陶土配色的亮色" width="880"></p>

## 安全边界

- 助手只能操作这次对话选中的主机，用的是你所选 SSH 账户的权限；它用自己的连接执行命令，不会往你的终端里敲字。
- 命令输出会发给你配置的模型服务；密码、私钥和常见令牌在发送前会被隐藏（少于 8 位的密码无法可靠隐藏，会提示你）。
- 危险操作在任何模式下都要你确认；"谨慎""严格"主机上还可以在设置里加更多需要确认的操作。
- 撤销只覆盖助手"修改文件"做的改动；装软件、启动服务等用"清理"或自己检查。
- SSH 密码、私钥口令和模型密钥用系统加密保存在本机，不上传。
- 接入的智能体（MCP）拿不到任何密码；第一次连接、确认服务器指纹只能由你在 Opsyn 里做。它批准的操作和理由都记在对话里。
- 导出的配置文件不含主机指纹；密码和 API 密钥只在设了导出密码时导出，并用它再加密一层。

## 下载

从 [Releases](https://github.com/areming/Opsyn/releases) 下载：Windows（`Opsyn-Setup-*.exe`）、Mac Apple Silicon（`*-arm64.dmg`，M1 及以后）、Mac Intel（`*-x64.dmg`）。安装包暂未签名，第一次打开时系统会拦一下：

- **Windows** 提示"已保护你的电脑"：点"更多信息" → "仍要运行"。
- **macOS 15 及以后**：先打开一次（会提示无法验证开发者），再到"系统设置 → 隐私与安全性"，在页面下方点"仍要打开"。
- **macOS 14 及更早**：在"访达"里右键 Opsyn →"打开"。
- **提示"已损坏，无法打开"**：把 Opsyn 拖进"应用程序"后，在终端里执行一次 `xattr -cr /Applications/Opsyn.app`，再打开。

## 开发

需要 Node.js 24.13+。

```sh
npm ci
npm start         # 启动
npm test          # 单元测试
npm run test:ui   # 端到端冒烟测试（本地 SSH 测试服务器 + 脚本化模型）
npm run dist:win  # 打包（macOS 用 dist:mac）
```

<details>
<summary>更多脚本</summary>

- `node scripts/bench.cjs`：用真实模型在一台可丢弃的服务器上跑部署、修复、清理等任务，结果由服务器上的检查命令判定。配置写在 `~/.config/opsyn/bench.env`，不要用生产服务器。
- `node scripts/readme-shots.cjs`：重新生成本页截图（本地测试服务器 + 示例数据，不连任何真实服务器）。
- `node scripts/delegate-smoke.cjs`：Claude Code 通过 MCP 建主机、开始对话、中途加机器、批准、回应不同意见并在同一对话里接着做，端到端（`--packaged` 测安装包）。
- `node scripts/config-transfer-smoke.cjs`：导出配置到一个数据目录、导入到全新的一个。
- `node scripts/terminal-perf.cjs` / `terminal-split-perf.cjs`：终端打字、刷屏和四屏同时对话时的卡顿测量。
- `node scripts/design-gallery-smoke.cjs`：组件对比度、焦点、溢出检查。
- `node scripts/sftp-integration.cjs` / `footprint-integration.cjs`：在真实服务器上测文件传输、统计任务留下的改动。
- `node scripts/release-integrity.cjs`：核对安装包内容与源码一致。
- 改 `assets/opsyn.svg` 后运行 `npx electron scripts/generate-icons.cjs` 重新生成应用图标。
- 推送 `v*` 标签后，GitHub Actions 构建三个平台的安装包，以 `RELEASE_NOTES.md` 作为 Release 说明发布。

</details>

本仓库尚未选择开源许可证。
