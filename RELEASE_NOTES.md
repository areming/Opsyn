# Opsyn 3.6.2

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*macOS can now update in the app, as Windows does. Windows and the Linux terminal edition have no changes in this release.*

## macOS：应用内更新

- 有新版本时，在 设置 → 关于 点"更新到 …"，安装包在后台下载并核对校验值，下载期间可以照常使用。
- 下载完成后点"重启并更新"：Opsyn 先核对新版本并准备好，再关闭、替换、重新打开。准备过程中出现任何问题都会在 Opsyn 里说明原因，当前版本不受影响。
- 以下情况仍会打开下载页：当前账户不能修改 Opsyn 所在的文件夹，或 Opsyn 是直接从安装包里打开的（请先拖到"应用程序"）。
- 安装包没有苹果开发者签名，每次更新后系统可能会再次请求"本地网络"或钥匙串的访问权限，请选择允许。
- 从 3.6.1 及更早版本升级到本版仍需手动下载一次；之后的版本可以在应用内更新。

**第一次打开**：安装包没有苹果开发者签名，会被系统拦一下。

- macOS 15 及以后：先打开一次，再到"系统设置 → 隐私与安全性"，在页面下方点"仍要打开"。
- macOS 14 及更早：在"访达"里右键 Opsyn →"打开"。
- 仍提示"已损坏"：在终端执行 `xattr -cr /Applications/Opsyn.app` 后再打开。

## 下载

- Windows：`Opsyn-Setup-3.6.2-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-3.6.2-arm64.dmg`
- macOS（Intel）：`Opsyn-3.6.2-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```
