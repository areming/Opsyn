# Opsyn 4.0.1

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*A model address that doesn't offer its native format now finds the same service's OpenAI-compatible address, tests it, and asks before switching; the Linux terminal edition catches up with 4.0.0's wording.*

## 新增

- **地址的格式不受支持时，问你要不要改用兼容地址**：模型通道的地址以 `/messages` 或 `/responses` 结尾、而服务其实不提供这种格式时（例如中转站没有开放，或地址填错了一段），Opsyn 会用同一个密钥找到这个服务的 OpenAI 兼容地址，按助手的用法实际测一遍（普通请求和工具调用），测通了才给你选择：
  - 在设置 → 模型里测试通道时，弹框说明原因和测通的地址，选"改用这个地址"后通道地址随之更改，密钥不变。
  - 对话进行中遇到时，思考里会显示正在检查兼容格式，然后对话停下，出一张卡片："改用兼容地址继续"或"先停在这里"。由 Claude Code 等智能体通过 MCP 发起的对话，发起的智能体也可以用 `decide` 决定。
  - 不会不经同意就换；密钥只会发给同一服务的地址。国内几家把 Anthropic 格式放在单独路径上的服务（DeepSeek、月之暗面、MiniMax、智谱、阿里云百炼）按各自的兼容地址查找，其余按同一个根查找。找不到可用的兼容地址时如实说明。

## Linux 终端版

- 上面的选择在终端里同样出现：对话停下时给出选择菜单，`#/model` 测试通道时也会问。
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
