# Opsyn 3.7.5

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Paste the API address as the provider gives it; the model list says why when it can't load, with the key filled in first; dialog buttons stay on one row.*

## 改进

- **接口地址照抄即可**：填 `…/v1`、`…/v1/chat/completions`、`…/v1/messages`、`…/v1/models` 都行，Opsyn 先取出根地址，再分别请求对话和模型列表。此前填完整的接口地址时，测试连接和模型列表会拼出错误的路径而失败。
- **模型列表**：API 密钥框移到模型名称之前，需要密钥才给列表的服务填好密钥即可拉取；点进模型名称即列出全部模型，当前使用的排在最前并打勾，输入后再筛选；模型名称下面说明拉取结果（共几个模型，或拿不到的原因：缺密钥、服务没有模型列表、连接被拒绝、超时等）。
- **测试连接**：成功时写明检查了什么（地址、密钥、模型、流式输出和工具调用）；地址不存在时写出实际请求的完整地址；填的是 Anthropic 格式（/messages）而服务不提供 OpenAI 兼容格式时，直接说明。

## 修复

- 删除对话时，英文界面下弹框底部三个按钮放不下，最左边的按钮被切掉一截。现在按钮多的弹框会自动加宽，按钮保持一行。

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-3.7.5-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-3.7.5-arm64.dmg`
- macOS（Intel）：`Opsyn-3.7.5-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
