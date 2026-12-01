# Opsyn 3.2.0

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*The ops collaborator for you and your agents: an SSH terminal and file manager with a server assistant that checks, acts and verifies, speaks up when it disagrees, asks before anything risky, and keeps your keys on your machine. The interface is in Chinese.*


- 接入过 MCP 的智能体需要重新接入一次（服务名改为 `opsyn`）。

## 和你的智能体一起干活（MCP）

- **一组工作一段对话**：Claude Code、Codex、Cursor 等通过 MCP 开始一段对话，之后的追加、讨论、后续都接着说，Opsyn 记得这段对话里的一切。
- **会提不同意见**：现场和说法对不上、要求有风险或有更好的做法时，Opsyn 先说明看到了什么、建议怎么做，等对方回应再动手。
- **谁发起，谁批准**：风险操作交给和它协作的智能体决定，命令、风险、能否撤销都写清楚；批准只对这一条有效，理由记在对话里，你随时可以接管。
- **智能体自己传文件**：本机和服务器之间上传、下载、目录同步（只传有变化的）、主机之间复制、断点续传，sha256 校验，覆盖前备份、可撤销。
- **同一台主机可以同时有几个对话**，像开了几个 SSH 窗口；同一个文件被别人改过就不会按旧内容覆盖。
- 设置 → MCP：一个自带令牌的链接，任何支持 MCP 的智能体都能用；Claude Code、Codex、Gemini CLI 有现成的安装命令，VS Code、Cursor 一键添加。
- 智能体发起的对话进行时，托盘星形闪动、任务栏显示忙碌，悬停可见是谁、在做什么。

## 其他

- 助手的每一步改为一行浅色文字，点开看命令和输出，对话更清爽。
- 托盘和窗口图标随配色变化。
- 修复：剪贴板被其他程序（剪贴板管理器、远程桌面）占用时，复制会静默失败；现在会重试，仍不成功就明确提示。

## 下载

- Windows：`Opsyn-Setup-3.2.0-x64.exe`
- Mac Apple Silicon：`Opsyn-3.2.0-arm64.dmg`；Mac Intel：`Opsyn-3.2.0-x64.dmg`（如果本页没有附上，会在之后的版本提供）

安装包暂未签名，第一次打开时系统会拦一下：

- **Windows** 提示"已保护你的电脑"：点"更多信息" → "仍要运行"。
- **macOS 15 及以后**：先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 →"打开"；提示"已损坏"时在终端执行 `xattr -cr /Applications/Opsyn.app`。
