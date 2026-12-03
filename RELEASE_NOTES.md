# Opsyn 3.2.4

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*The clean-up question now only comes when the work left something temporary, and changes made by other programs in the meantime are listed apart instead of counted as the conversation's.*

## 清理只问真正临时的东西
- 做完之后，Opsyn 按这个对话自己执行过的命令、写过和上传的文件来认领服务器上的改动；同一时间别的程序或人做的改动（日志、别的服务、别的进程）单独列为“同期其他改动”，不算这次留下的，也不会被清理。
- 只有留下了临时的东西才会问：工作目录、/tmp 下建的东西、测试或调试用的文件、它自己起的后台进程，以及助手在报告里点名的临时物。部署的站点、约定要改的配置、有意保留的备份都算成果，不会因此来问。
- 清理卡片直接列出要清理的是哪几项；通过 MCP 发起的对话，`pending.left` 里同样只有这次对话的部分和临时物。
- 用 `sed -i` 或覆盖方式改过的已有文件（例如 nginx.conf）不再被记成“新建”。

## 下载

- Windows：`Opsyn-Setup-3.2.4-x64.exe`（3.2.3 可以在 设置 → 关于 里直接更新）
- macOS：即将提供

从旧版本覆盖安装即可，主机、保存的密码、对话、设置原样保留。

安装包暂未签名，第一次打开时系统会拦一下：

- **Windows** 提示"已保护你的电脑"：点"更多信息" → "仍要运行"。
- **macOS 15 及以后**：先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 →"打开"；提示"已损坏"时在终端执行 `xattr -cr /Applications/Opsyn.app`。
