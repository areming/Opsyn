# Opsyn 3.2.7

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*MCP connections now survive an Opsyn restart or update: agents keep their session, and the endpoint comes back as soon as the port is free.*

## MCP 连接更稳定
- Opsyn 更新或重启后，已接入的智能体（如 Claude Code）可以继续使用原有会话，无需重新连接；操作记录中的发起方名称保持不变。访问令牌照常校验。
- 启动时 MCP 端口仍被刚退出的进程占用时，将自动重试最长 30 秒，不再需要在设置中关闭后重新开启。

## 下载

- Windows：`Opsyn-Setup-3.2.7-x64.exe`（3.2.x 可以在 设置 → 关于 里直接更新）
- macOS：即将提供

从 3.2.x 覆盖安装即可，主机、保存的密码、对话、设置原样保留。

安装包暂未签名，第一次打开时系统会拦一下：

- **Windows** 提示"已保护你的电脑"：点"更多信息" → "仍要运行"。
- **macOS 15 及以后**：先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 →"打开"；提示"已损坏"时在终端执行 `xattr -cr /Applications/Opsyn.app`。
