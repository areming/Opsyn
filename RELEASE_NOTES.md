# Opsyn 4.2.0

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Port forwarding, ssh-agent sign-in, automatic reconnect and tab shortcuts for everyday SSH; a thinking effort per model; and more kinds of dangerous commands now ask first.*

## 新功能

- **端口转发**：把服务器上的数据库、管理后台接到这台电脑上用。在主机卡片或右键菜单里添加，点一下开关；只有本机能访问，也只有你能开启，助手和接入的智能体都不能。
- **ssh-agent 登录**：主机的登录方式增加第三项，使用已经用 `ssh-add` 添加的密钥，Opsyn 不读取也不保存私钥。
- **断线自动重连**：网络意外断开时，终端会在大约一分半内重试 6 次。按 Enter 立即重连，按 Ctrl+C 停止。主动退出、登录被拒或服务器指纹变化时不会重连，之前输入的内容也不会重发。
- **终端标签快捷键**：Ctrl+Shift+T 新建、Ctrl+Shift+W 关闭、Ctrl+Tab 切换（macOS 为 ⌘T、⌘⇧W、Ctrl+Tab）。
- **思考强度**：每个模型可以单独选择低到最高，不选则和以前一样，由模型服务决定。

## 助手更稳

- **危险操作认得更全**：换用 pm2、supervisorctl、zfs、terraform、云厂商命令行等工具做同样的删除、停止、改网络，也会先问你。
- 后台的安装、迁移还没结束时，助手不会提前收尾，避免停在半途。
- 两个步骤同时需要确认时，请求不再互相覆盖。

以上三项同样适用于 Linux 终端版。

升级 Linux 终端版：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-4.2.0-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-4.2.0-arm64.dmg`
- macOS（Intel）：`Opsyn-4.2.0-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
