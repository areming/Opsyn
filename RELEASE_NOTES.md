# Opsyn 3.3.0

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*New: the Linux terminal edition. Your own bash, with `#` to ask the assistant; hosts from `~/.ssh/config`, host keys from `known_hosts`, the same safeguards as the desktop app.*

## Linux 终端版

在 Linux 的终端里用 Opsyn：你自己的 bash 照常用，`#` 加一句话问助手，比如 `# 磁盘快满了`。

```sh
curl -fsSL https://opsyn.online/install.sh | sh
opsyn
```

- **只装一个文件**：`opsyn`（Linux x86_64，自带运行环境，不需要 Node），不改 shell 配置、不装系统服务；安装前校验 sha256。
- **主机就是 `~/.ssh/config`**：在 opsyn 里 `ssh web1` 之后，`#` 问的就是 web1；主机页两次回车即可连接，也可以添加（顺手配置密钥登录）、编辑、删除。指纹只认 `known_hosts`。
- **和桌面版同一套规则**：危险操作先给出确切命令、你同意才执行；每台主机可以设标准 / 谨慎 / 严格。
- **撤销与清理**：`#/undo` 撤销文件改动，`#/clean` 清理工作留下的临时文件，`#/resume` 接着以前的对话。
- **接入智能体**：`#/mcp` 打开后，Claude Code、Codex、Gemini CLI 可以把服务器上的活交给它；`opsyn mcp serve` 只提供 MCP。
- **脚本里用**：`journalctl -u nginx | opsyn -p "为什么启动失败"`，回答打印到标准输出；需要你确认的操作不会在这里代你决定。

## 桌面版

- 本机的模型服务按常见端口命名为 Ollama、LM Studio，其余显示为 `localhost:端口`。

## 下载

- Windows：`Opsyn-Setup-3.3.0-x64.exe`（3.2.x 可以在 设置 → 关于 里直接更新）
- Linux 终端版：`opsyn-linux-x64.gz`（用上面的安装命令即可，也可以下载后执行 `sh install.sh`）
- macOS：即将提供

从 3.2.x 覆盖安装即可，主机、保存的密码、对话、设置原样保留。

安装包暂未签名，第一次打开时系统会拦一下：

- **Windows** 提示"已保护你的电脑"：点"更多信息" → "仍要运行"。
- **macOS 15 及以后**：先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 →"打开"；提示"已损坏"时在终端执行 `xattr -cr /Applications/Opsyn.app`。
