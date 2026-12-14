# Opsyn 3.7.3

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Fewer marks in the conversation list: only what is running, and what failed; fixes a page stretched below the window and a busy bar that ran on after the work ended.*

## 改进

- **对话列表更好找进行中的对话**：只有执行中的对话前有呼吸的亮点，失败的是灰点，其余不再标记。

## 修复

- 对话很多、列表超过窗口高度时，助手页下方被撑出一大截空白，整页可以往下滚。
- 钉出终端里的助手任务结束后，小窗底部表示"正在干活"的灯条有时一直在跑；等你确认时也会继续跑。

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-3.7.3-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-3.7.3-arm64.dmg`
- macOS（Intel）：`Opsyn-3.7.3-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
