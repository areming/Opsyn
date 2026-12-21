# Opsyn 4.0.1

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*The Linux terminal edition catches up with 4.0.0's wording: model setup names the Anthropic and Responses formats, and help says what the program holds.*

4.0.0 的内核改动（进度清单、完成前要看结果、脚本按内容判断、原生协议等）在 Linux 终端版里已经生效；这一版补上终端版自己的界面文字。桌面版（Windows、macOS）与 4.0.0 相同。

## Linux 终端版

- **配置模型**：第一次设置和 `#/model` 里说明可以用 OpenAI 兼容、Anthropic 或 OpenAI Responses 格式的接口；接口地址以 `/messages` 或 `/responses` 结尾时按原生格式请求。
- **帮助**：`#/help` 新增"规矩由程序守住"：风险由程序判定，脚本按内容判断；改过的主机改完要再看一次，进度清单没做完不能报告完成。

升级终端版：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-4.0.1-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-4.0.1-arm64.dmg`
- macOS（Intel）：`Opsyn-4.0.1-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
