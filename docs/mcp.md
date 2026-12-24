# 接入 Claude Code、Codex 等智能体（MCP）

[← 返回 README](../README.md)

Opsyn 提供 Streamable HTTP 方式的 MCP 服务。设置 → MCP 里的**链接**（`http://127.0.0.1:47321/mcp/<令牌>`）自带令牌，任何能填 MCP 地址的智能体，填这一个链接就能用。Opsyn 需要开着（关闭窗口后留在托盘也可以）。点"更换令牌"后旧链接立即失效，各处都要换成新的。

Opsyn 不是命令转发器：服务器上的活由它自研的智能体内核来做（见 [README](../README.md#自研的智能体内核)）。哪一步有风险由程序判定，需要确认的步骤交给发起的智能体批准；改过的每台服务器改完要再看一次才能报告完成；进度清单和改动记录由程序保存，可以随时用 `conversation_status` 查看。

## 一条命令

设置 → MCP →"安装到…"可以直接复制，在终端里运行：

| 智能体 | 命令 |
| --- | --- |
| Claude Code | `claude mcp add --transport http opsyn <链接>` |
| Codex（CLI 和 IDE 插件） | `codex mcp add opsyn --url <链接>` |
| Gemini CLI | `gemini mcp add --transport http opsyn <链接>` |

Claude Code 里输入 `/mcp`，看到 `opsyn` 已连接就可以用了。

## 一键添加

"安装到…"里的"在 VS Code 里添加"（GitHub Copilot 智能体模式）、"在 Cursor 里添加"会打开对应的编辑器，确认一下即可。

**Claude 桌面版**："在 Claude 桌面版里添加"会生成一个扩展并交给 Claude，在它弹出的窗口里点"安装"就行，不用装 Node.js，也不用改配置文件。没有自动打开时，在 Claude 的 设置 → 扩展 → 高级设置 里点"安装扩展"，选择 Opsyn 生成的文件。使用时 Opsyn 需要开着；更换令牌后重新添加一次。扩展里含有令牌，不要发给别人。

## 手动配置

其他客户端把链接填进各自的 MCP 设置。

| 智能体 | 配置文件 | 写法 |
| --- | --- | --- |
| Cursor | `~/.cursor/mcp.json` | `{ "mcpServers": { "opsyn": { "url": "<链接>" } } }` |
| VS Code | `.vscode/mcp.json` | `{ "servers": { "opsyn": { "type": "http", "url": "<链接>" } } }` |
| Gemini CLI | `~/.gemini/settings.json` | `{ "mcpServers": { "opsyn": { "httpUrl": "<链接>" } } }` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | `{ "mcpServers": { "opsyn": { "serverUrl": "<链接>" } } }` |
| Codex | `~/.codex/config.toml` | `[mcp_servers.opsyn]` 下写 `url = "<链接>"` |

Cline、Roo Code、Kiro、OpenCode、Trae 等，同样填链接即可。各家的配置写法偶尔会变，以它们自己的文档为准。

## 只支持本地命令（stdio）的客户端

用 [mcp-remote](https://www.npmjs.com/package/mcp-remote) 转接（需要 Node.js），例如：

```json
{ "mcpServers": { "opsyn": { "command": "npx", "args": ["-y", "mcp-remote", "<链接>"] } } }
```

不想把令牌写进链接时，也可以用地址 `http://127.0.0.1:47321/mcp` 加请求头 `Authorization: Bearer <令牌>`，两种方式等效。

## 准备主机

主机可以你自己在 Opsyn 里加，也可以让智能体加（例如"把 10.0.1.11 加到 Opsyn，叫 web-01，分组线上"）。智能体加的主机，Opsyn 会提示"去连接"：填一次密码、确认服务器指纹，之后就能用。密码不经过智能体，用私钥登录时只需给它私钥文件的路径。

## 怎么说

直接用自然语言，智能体会自己决定调用哪些工具：

- "用 Opsyn 看一下 web-01 的负载和磁盘"
- "按 deploy.md 把这个项目部署到测试机，跑通后再上线 web-01、web-02"
- "web-02 上 nginx 报 502，交给 Opsyn 查，修之前告诉我要动什么"
- "把 dist 目录传到 web-01 的 /srv/app，再把 web-01 上今天的 nginx 日志拉回来"
- "刚才 web-01 那件事，让 Opsyn 接着把日志轮转也配上"（同一段对话里接着说）
- "Opsyn 那边有哪些对话还没完成？"

Opsyn 干活时智能体不用守着：对话和传输进行中的返回里带一条 `watch.command`（`curl` 一个本机地址），智能体把它放到后台运行（例如 Claude Code 的后台命令），先去做自己的事；需要它批准、回答或者做完时，这条命令结束并通知它。

改动类的工作，Opsyn 看过现场后会先说明要改动哪些路径、哪些已有的东西不碰（`pending.kind` 为 `scope`），智能体认可一次，它就在范围内自己做完；要改动范围外原本就有的东西、或者连续失败卡住时，才会再来找它。只看不改的工作不需要这一步。长任务整件交代就行：Opsyn 会自己分块读文件、修改、验证，不用替它拆成小步。模型的输出上限或上下文不够用而停下时，`notice` 和 `next` 会写明要在“设置 → 模型”里调整什么。

做完以后，如果服务器上留下了东西，Opsyn 会问发起这段对话的一方要不要清理（`pending.kind` 为 `cleanup`，`pending.left` 是每台主机上留下了什么）：`decide allow` 就由它按记录删掉为这次工作临时建的东西，保留结果和别人的改动；`decide deny` 就保留。人自己发起的对话，问的是人。

模型通道的地址以 `/messages` 或 `/responses` 结尾、而服务并不提供这种格式时，Opsyn 会用同一个密钥找到并测试这个服务的 OpenAI 兼容地址，然后停下来问（`pending.kind` 为 `format`，`pending.compatible_address` 是测通的地址）：`decide allow` 就改用它接着做，Opsyn 里这个模型通道的地址随之更改；`decide deny` 就保持停止。不会不经同意就换。

遇到重启服务、删除文件这类操作，Opsyn 会把命令、风险和能否撤销交给和它协作的智能体决定；局部修改文件时还会带上删去和新增的内容（`pending.changes`）。命令要运行服务器上的脚本时，会附上脚本当前的内容（`pending.scripts`），风险按脚本内容判断；批准之后脚本如果变了，会重新请求确认。它拿不准时会来问你；你也可以在 Opsyn 的助手页直接接管。

## 选择模型

在“设置 → 模型”里配置了多个通道时，智能体可以按任务强度为每段对话选择模型：步骤明确的工作用经济的，排查疑难、方案设计和高风险变更用推理能力强的；不指定就用正在使用的通道。它能看到通道名称、模型名称和你写的标签，列表里没有接口地址和密钥；它只能从你配置好的通道里选，不能添加通道或更改默认。对话内容和命令输出会发给所选的通道，不希望被选用的通道请不要保留在列表里。

模型名称看不出强弱时（自建模型、中转站的别名），可以给通道加标签，例如“便宜、适合日常巡检”。

每个通道可以设置思考强度（默认、低、中、高、很高、最高），智能体在 `list_hosts` 的 `models` 里能看到（`effort`）。同一个模型想分难度使用，就建两个强度不同的通道。模型不支持所选的强度时，按服务的默认强度运行并说明。

模型断连时 Opsyn 会自动重试，同时告诉智能体。智能体可以用 `check_models` 检查哪些模型能用，再用 `send_message` 的 `model` 换一个，对话内容和进度都保留，从停下的地方接着做。`conversation_report` 列出每个模型的调用次数和 tokens。在助手页也能看到并更换某段对话单独使用的模型。

## 它能用的工具

| 工具 | 作用 |
| --- | --- |
| `list_hosts`、`describe_environment` | 主机列表；环境全貌（分组、谁经过谁连接、每台最近做过什么、留下了什么） |
| `add_host`、`update_host`、`remove_host` | 管理主机（不收发密码） |
| `start_conversation`、`send_message` | 开始一段工作对话（可以带上本机文件 `files`）；在对话里追加、回答、讨论、回应不同意见、接着做后续的事；都可以用 `model` 指定模型 |
| `check_models` | 检查模型现在能不能用（能否连上、能否调用工具） |
| `conversation_status`、`conversation_report`、`list_conversations` | 进展（可等待；多步工作带进度清单 `progress`；`pending` 里是要你回应的批准、问题、方案、不同意见或做完后的清理）、最近一次报告（含值得取回的文件 `files`）、对话列表 |
| `decide` | 对一步操作、方案、做完后的清理或改用兼容的模型地址做决定：`allow` 或 `deny`，附理由 |
| `add_hosts_to_conversation`、`clean_up_leftovers`、`pause_conversation` | 做到一半把更多主机拉进来；让 Opsyn 清理留下的临时东西；暂停或取消 |
| `upload_files`、`download_files` | 直接传文件或目录（不经过助手；上传带 `conversation_id` 就算这段对话的，传完告诉 Opsyn）；覆盖文件、写敏感位置、取凭据类文件前先返回 `needs_approval` 由它决定；被覆盖的文件保留原来的权限和属主（登录用户无权保留时在 `owner_not_kept` 里列出），符号链接要改用它指向的实际路径 |
| `sync_files`、`copy_between_hosts` | 同步目录，只传有变化的（可选删掉多出的，先批准）；主机之间复制，经 Opsyn 中转 |
| `transfer_status`、`cancel_transfer`、`resume_transfer`、`undo_transfer` | 传输进度和校验（sha256）；取消；从断开处接着传；撤销写到服务器的传输（恢复被覆盖或删掉的原文件，删掉新放的；原件备份保留 30 天，每台服务器最多 1 GB） |

## 常见情况

- 提示主机"还没保存密码"或"还没确认过服务器指纹"：到 Opsyn 里在这台主机上连接一次。
- 同一台主机上可以同时有几个对话；Opsyn 会告诉每个对话别人在这台主机上改了什么，同一个文件被别人改过就不会按旧内容覆盖。同时执行的对话超过 16 个时，新的排队。
- 设置里显示端口被占用：说明 47321 端口已被别的程序使用，关掉那个程序后重新打开开关。

