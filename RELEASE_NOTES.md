# Opsyn 4.4.0

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Conversations can be exported as Markdown; the assistant now works properly on servers without systemd, such as Alpine; and replies that plan too many steps at once no longer end the conversation.*

## 助手

- **对话可以导出为 Markdown**：在对话的菜单里选“导出为 Markdown…”，包含你的要求、执行过的命令、确认记录、改动和结论，命令输出可选。密码、私钥和常见令牌会隐藏；主机名和路径会保留，分享前请先检查内容。
- **修复：在没有 systemd 的服务器上容易卡住**（Alpine、部分容器和精简系统）。“检查系统概况”因为缺少个别命令被判为失败，允许执行的步骤随后被拦下，对话停在“同一个操作已经失败 3 次”。现在缺少的部分直接略过，并补充了 OpenRC 服务、BusyBox 磁盘和端口信息。
- **修复：模型一次计划太多步骤时，对话直接失败**。现在先执行前 16 个，其余告知模型稍后再做。
- 多个对话同时停下时，提醒里先显示等你处理的那个。

## 其他

- 更新依赖 hono 到 4.13.28（低危安全公告，不影响 Opsyn 的现有用法）。

以上修复同样适用于 Linux 终端版；导出目前只在桌面版提供。

升级 Linux 终端版：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-4.4.0-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-4.4.0-arm64.dmg`
- macOS（Intel）：`Opsyn-4.4.0-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
