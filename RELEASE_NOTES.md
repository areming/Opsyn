# Opsyn 3.6.3

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Host cards now show the system and its version for macOS and FreeBSD hosts, and for Linux boards without hardware vendor information.*

## 修复

- 连接 macOS、FreeBSD 主机，以及部分 ARM 设备（如树莓派）时，主机卡片和终端状态栏此前不显示系统名称，现已修正。
- macOS 主机显示具体版本，例如"macOS 15.2"。

macOS 3.6.2 可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-3.6.3-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-3.6.3-arm64.dmg`
- macOS（Intel）：`Opsyn-3.6.3-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
