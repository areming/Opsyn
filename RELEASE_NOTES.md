# Opsyn 3.7.2

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Scroll back in a pinned card's hover preview; a conversation scrolled back stays where you are reading.*

## 改进

- **小窗预览可以滚动**：鼠标停在贴边横条上出现预览后，移进预览可以用滚轮往回翻终端的滚动历史或对话；预览仍然只用来看，点击和按键不起作用。
- 往回翻看对话时，新的步骤不再把它拉回底部（小窗卡片和预览都是）。

## 修复

- 钉出终端的横条在命令输出结束后，有时一直显示"运行中"，不变成"已结束"。

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-3.7.2-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-3.7.2-arm64.dmg`
- macOS（Intel）：`Opsyn-3.7.2-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
