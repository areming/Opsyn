# Opsyn 3.2.9

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*The assistant sends less to the model on each step: a repeat server overview carries only what changed, and the facts that stay the same for a conversation are cached.*

## 助手更省
- 批准一步之后，Opsyn 照常先完整检查一遍服务器现场；交给模型的只是和上次相比有变化的部分，不再整份重发。
- 主机、工作目录、安全级别等整段对话不变的信息改为随请求前缀缓存，每一步只发送会变化的状态。
- 安全检查和现场核实的规则不变。

## 下载

- Windows：`Opsyn-Setup-3.2.9-x64.exe`（3.2.x 可以在 设置 → 关于 里直接更新）
- macOS：即将提供

从 3.2.x 覆盖安装即可，主机、保存的密码、对话、设置原样保留。

安装包暂未签名，第一次打开时系统会拦一下：

- **Windows** 提示"已保护你的电脑"：点"更多信息" → "仍要运行"。
- **macOS 15 及以后**：先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 →"打开"；提示"已损坏"时在终端执行 `xattr -cr /Applications/Opsyn.app`。
