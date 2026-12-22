# Opsyn 4.1.0

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*The conversation list now says who started each conversation, how many rounds and tokens it has used, and when. Resize it, fold its groups or hide it with Ctrl B. The terminal edition's list shows the same.*

## 新功能

**助手页的对话列表重新设计**，一眼能看出每个对话是谁发起的、做到哪一步、用了多少：

- **发起方**：左侧图标和名字区分你、终端里的提问，以及 Claude Code 等其他智能体。
- **消耗**：直接显示轮次、tokens 和最近更新的时间；列表拉宽后还会显示所用的模型。
- **状态**：执行中、等你确认、方案待确认等写在标题旁。等其他智能体回应的对话会写明"等它回应"，不再像是在等你。
- **伸缩和收起**：拖动列表右边缘调整宽度；按 Ctrl B（macOS 为 ⌘B）或点列表右上角的按钮，收起或展开；每组主机可以单独折叠。这些设置会记住。

**Linux 终端版**的 `#/助手` 列表同样显示发起方、轮次和 tokens。

升级 Linux 终端版：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-4.1.0-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-4.1.0-arm64.dmg`
- macOS（Intel）：`Opsyn-4.1.0-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
