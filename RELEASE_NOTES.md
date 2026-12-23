# Opsyn 4.5.0

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Servers that ask for a verification code when signing in now work, and so do servers that ask for the password as a question. Opsyn can be added to Claude Desktop with one click.*

## 登录

- **支持登录时要求验证码的服务器**：密码或私钥通过后，服务器再要求输入动态验证码时，会弹出窗口让你输入；输错可以重试，最多 3 次。终端、文件、端口转发、跳板机和助手的连接都适用。验证码只发给这台服务器，不会保存。
- **修复：有些服务器密码正确却登录失败**。这类服务器不直接接收密码，而是以提问的方式索取，现在会自动用你填写的密码回答。
- 需要验证码的服务器断线后不会自动重连，按 Enter 重新连接并输入新的验证码。其他智能体通过 MCP 派来的任务不会弹出验证码窗口，会直接说明原因。
- Linux 终端版暂不支持输入验证码，会明确提示；以前会显示成密码错误。

## 接入 Claude 桌面版

- **设置 → MCP → 安装到… 新增“Claude 桌面版”**：在本机生成扩展并交给 Claude 安装，不用手动改配置文件。Claude 先启动、Opsyn 后启动也能使用。
- 扩展已通过官方工具的格式校验，但还没有在真实的 Claude 桌面版里安装验证过，遇到问题请反馈。

## 修复

- “在文件夹中显示”会直接打开文件，现在改为在文件夹中选中它。

升级 Linux 终端版：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-4.5.0-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-4.5.0-arm64.dmg`
- macOS（Intel）：`Opsyn-4.5.0-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
