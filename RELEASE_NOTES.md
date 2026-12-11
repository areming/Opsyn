# Opsyn 3.6.0

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Opsyn is now on macOS, as a preview, for Apple silicon and Intel. The Windows and Linux editions have no new features in this release.*

## macOS 预览版

- 支持 Apple 芯片（M1 及以后）和 Intel，功能与 Windows 版相同。
- 快捷键用 ⌘：⌘C / ⌘V 复制粘贴，⌘F 在终端里查找，⌘K 搜索；Ctrl 组合键全部留给 shell。
- 关闭窗口后终端保持连接，点 Dock 图标恢复，⌘Q 退出。
- 连接局域网里的服务器时，系统会请求"本地网络"权限，请选择允许。

**为什么是预览版**：安装包在真实的 Mac 上自动完成了安装、启动和界面检查，但还没有经过日常使用的检验。遇到问题请到 [Issues](https://github.com/areming/Opsyn/issues) 反馈。

**第一次打开**：安装包没有苹果开发者签名，会被系统拦一下。

- macOS 15 及以后：先打开一次，再到"系统设置 → 隐私与安全性"，在页面下方点"仍要打开"。
- macOS 14 及更早：在"访达"里右键 Opsyn →"打开"。
- 仍提示"已损坏"：在终端执行 `xattr -cr /Applications/Opsyn.app` 后再打开。

macOS 版暂不支持应用内更新，有新版本时会提醒并打开下载页。

## Windows 和 Linux

没有新功能，只有与 macOS 版共用代码的小调整。

## 下载

- Windows：`Opsyn-Setup-3.6.0-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-3.6.0-arm64.dmg`
- macOS（Intel）：`Opsyn-3.6.0-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```
