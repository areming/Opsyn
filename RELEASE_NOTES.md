# Opsyn 4.6.1

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Remote control through your own Telegram bot (new in 4.6.0) can now work on several hosts at once, checks its connections, and no longer gets mixed up when two computers use the same bot.*

## 本版改进

- **一次操作多台主机**：在聊天里可以勾选几台主机一起做；消息里写了两台以上的主机名会自动勾好；也可以交给助手判断涉及哪几台。进行中提到另一台已勾选的主机，会自动加入。
- **几台电脑填了同一个机器人时不再互相抢消息**：后连上的接管，先前那台停止接收并在聊天里说明，可以在设置里换回来。建议一台电脑用一个机器人。
- **链路检查**：在 设置 → 远程控制 点“检查”，或在聊天里发送 `/status`，可以看到 Telegram、模型和每台主机哪一段不通以及原因。

## 用 Telegram 远程控制（4.6.0 新增）

不在电脑前时，可以在手机上给助手布置任务、看进度和汇报、回答它的提问，也可以查看和暂停正在进行的任务。

- **接入**：在 Telegram 的 @BotFather 里新建一个机器人，把令牌填进 设置 → 远程控制，扫码绑定自己的账号，再勾选允许操作的主机。步骤见 [使用说明](https://github.com/areming/Opsyn/blob/main/docs/remote.md)。
- **默认关闭，只认一个人**：只有绑定的账号能操作，只能操作勾选的主机，其他主机在聊天里看不到。
- **有风险的步骤仍要回到电脑上批准**：聊天里只会收到通知，可以选择不执行。
- **过时的消息先问再做**：电脑离线超过 5 分钟才收到的消息，会先问还要不要执行；离线期间点的按钮不会执行。
- **不开放端口**：Opsyn 主动向 Telegram 取消息，跟随系统代理。

需要知道的两点：电脑要开着、Opsyn 要在运行；任务内容和汇报会经过 Telegram 的服务器，机器人聊天不是端到端加密，密码、私钥和常见令牌会在发送前隐藏。

这个功能用模拟的 Telegram 服务完整测试过，也确认过能连通真实的 Telegram，但还没有用真实机器人完整走过一遍，遇到问题请反馈。

升级 Linux 终端版：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-4.6.1-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-4.6.1-arm64.dmg`
- macOS（Intel）：`Opsyn-4.6.1-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
