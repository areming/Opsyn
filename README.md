<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/opsyn-lockup-dark.svg">
    <img src="docs/images/opsyn-lockup-light.svg" alt="Opsyn" width="360" height="104">
  </picture>
</h1>

<p align="center"><b>你和你的智能体的运维协作者。</b></p>

<p align="center">
  SSH 终端、文件，加一个守规矩的服务器助手。<br>
  你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。
</p>

<p align="center">
  <a href="https://github.com/areming/Opsyn/releases/latest"><b>下载</b></a> ·
  <a href="docs/mcp.md">接入智能体</a> ·
  <a href="#安全边界">安全边界</a> ·
  <a href="CHANGELOG.md">更新记录</a> ·
  <a href="README.en.md">English</a>
</p>

<p align="center"><img src="docs/images/hosts.png" alt="主机页：分组的主机卡片，在线主机显示实时 CPU、内存、磁盘和网速" width="880"></p>

## 在终端里直接问

命令行输入 `# 一句话` 回车，助手就在这个终端里查看、动手，答案也写在终端里；Esc 把命令行还给你。终端支持多标签和两屏、四屏，提示符、路径、IP、错误会被点亮，底部是这台主机的实时负载。

<p align="center"><img src="docs/images/terminal-ask.png" alt="在终端里输入 # 磁盘快满了，助手查出是日志占的空间并给出清理办法" width="880"></p>

## 查清楚、动手、验证

说出要做的事，它自己检查服务器、动手，最后逐项验证给你看。删数据、重启服务、改防火墙这类操作会停下来，给出确切的命令，你允许了才执行。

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

- 改过的文件自动备份，可以撤销；说一句"清理"，删掉过程中留下的临时文件和进程。
- 常用任务可以自己添加、排序，比如选好一台 VPS，点一下"IP 纯净度"就开始查。
- 接任何兼容 OpenAI 的接口（DeepSeek、OpenRouter、OpenAI、本机 Ollama…）；可以保存多个通道一键切换，主模型限流时自动换备用通道。

## 交给 Claude Code、Codex 等智能体

你的智能体熟悉项目，Opsyn 熟悉服务器。通过 MCP 接上之后，一组相关的工作就是一段对话：Opsyn 自己查看、执行、核实；现场和说法对不上、要求有风险或有更好的做法时，它会先提出来，等对方回应再动手。

```sh
claude mcp add --transport http opsyn <链接>     # 链接在 设置 → MCP 里复制
```

- **谁发起，谁批准**：风险操作交给和它协作的智能体决定，要做什么、原始命令、风险类别、能否撤销都写清楚；批准只对这一条命令有效，理由记在对话里，你随时可以接管。
- **按项目的叫法指挥**：智能体可以添加主机、看环境全貌、做到一半把别的机器拉进来、在本机和服务器之间传文件。
- **密码不经过它**：填密码、第一次确认服务器指纹，只能由你在 Opsyn 里做。

Codex、Gemini CLI、Cursor、VS Code、Windsurf、Claude 桌面版的接入写法、可用工具和常见问题见 **[docs/mcp.md](docs/mcp.md)**。

<p align="center"><img src="docs/images/assistant-delegated.png" alt="Claude Code 发起的升级对话：重启服务前等 Claude Code 决定" width="880"></p>

## 也很顺手

- **主机**：按分组整理，在线主机显示 CPU、内存、磁盘、网速走势；密码、私钥、多级跳板机，可从 `~/.ssh/config` 导入。
- **文件**：本机和服务器两栏，互相拖拽就是上传、下载；冲突时选覆盖、跳过或保留两者。
- **换电脑**：主机、模型通道、常用任务、安全规则、软件设置，选好要带的导出成一个文件；密码和 API 密钥只在设了导出密码时才带上。
- **外观与桌面**：四套配色，每套都有暗色和亮色；Ctrl K 搜索主机和操作；关闭窗口后留在托盘，终端不断。

## 安全边界

- 助手只能操作这次对话选中的主机，用的是你所选 SSH 账户的权限；它用自己的连接执行命令，不会往你的终端里敲字。
- 命令输出会发给你配置的模型服务；密码、私钥和常见令牌在发送前会被隐藏（少于 8 位的密码无法可靠隐藏，会提示你）。
- 危险操作在任何模式下都要确认；生产机可以标成"谨慎"或"严格"，在设置里加更多需要确认的操作。
- 撤销只覆盖助手修改文件的改动；装软件、启动服务这类用"清理"或自己检查。
- SSH 密码、私钥口令和模型密钥用系统加密保存在本机，不上传。没有账户，没有云端。
- 接入的智能体拿不到任何密码；第一次连接、确认服务器指纹只能由你来做。

## 下载

[Releases](https://github.com/areming/Opsyn/releases/latest)：Windows（`Opsyn-Setup-*.exe`）、Mac Apple Silicon（`*-arm64.dmg`）、Mac Intel（`*-x64.dmg`）。界面为中文。

<details>
<summary>安装包暂未签名，第一次打开会被系统拦一下</summary>

- **Windows** 提示"已保护你的电脑"：点"更多信息" → "仍要运行"。
- **macOS 15 及以后**：先打开一次，再到"系统设置 → 隐私与安全性"，在页面下方点"仍要打开"。
- **macOS 14 及更早**：在"访达"里右键 Opsyn →"打开"。
- **提示"已损坏，无法打开"**：把 Opsyn 拖进"应用程序"后，在终端执行 `xattr -cr /Applications/Opsyn.app`，再打开。

</details>

## 从源码构建

需要 Node.js 24.13+。

```sh
npm ci
npm start          # 启动
npm run dist:win   # 打包 Windows 安装包（macOS 用 dist:mac）
```

推送 `v*` 标签后，GitHub Actions 构建三个平台的安装包并发布。

[MIT](LICENSE) 许可。
