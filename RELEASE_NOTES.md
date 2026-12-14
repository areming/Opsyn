# Opsyn 3.7.4

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Self-hosted models at http://IP:port; model names from the API's list; a connection test that says what to fix; a host picker in the hosts page's style.*

## 改进

- **自部署模型**：模型接口地址可以填 `http://IP:端口/v1`；不是本机的 HTTP 地址会提示密钥和对话以明文传输。
- **模型名称可以从列表选**：填好接口地址后自动读取接口提供的模型，在模型名称框里输入几个词即可筛选（例如 `qwen free`）；只有一个模型时直接填上；不支持工具调用的模型排在最后并注明。读不到列表时照常手动填写。
- **测试连接说明原因**：先检查地址、密钥和模型，再检查助手实际使用的请求；失败时说明是连接被拒绝、地址或端口不对、密钥被拒、模型不存在、地址不接受 POST，还是接口不支持流式输出或工具调用。
- **终端、文件页的选主机**：改为和主机页一致的分组列表，显示系统版本，在线主机点亮；主机多时整页滚动，不再挤在小框里。

## 修复

- 部分自部署服务不接受 `stream_options` 参数导致请求失败，现在会自动去掉该参数重试。

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-3.7.4-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-3.7.4-arm64.dmg`
- macOS（Intel）：`Opsyn-3.7.4-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
