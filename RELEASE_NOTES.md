# Opsyn 3.5.1

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Fixes in the terminal: several questions from the assistant no longer freeze it and now share one panel; pasting into a `#` conversation works again; highlighting no longer flickers or slows typing.*

## 终端

- **修复：助手一次问多个问题时卡住**。现在所有问题在一个面板里：← → 切换，答案可以修改，最后确认后一起提交。
- **修复：在 `#` 对话里粘贴无效**。
- **高亮不再闪烁**：文字出现时就带着颜色，来回滚动也不变；满屏输出时打字不再停顿。
- **高亮更克制**：标出提示符、IP 和网址，以及错误、警告、成功状态；其余保持普通文字，服务器自带的颜色不变。颜色随软件的配色和亮暗切换。
- 助手有不同意见时，终端里也会显示它的依据和建议。

## Linux 终端版

多问题面板同样适用。安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

## 下载

- Windows：`Opsyn-Setup-3.5.1-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- Linux 终端版：`opsyn-linux-x64.gz`（用上面的安装命令即可）
