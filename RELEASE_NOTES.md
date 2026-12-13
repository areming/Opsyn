# Opsyn 3.7.1

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*The docked strip follows the work live and shows the card's own content on hover; pinned cards no longer stutter while the main window is closed or minimized.*

## 改进

- **贴边横条跟上实时进展**：终端里用 `#` 提问时，横条显示助手正在做的步骤和它正在写的最后一行；等你允许时横条变成琥珀色，并写明要做什么；跑完显示"已完成"或"失败"和结论。普通命令有输出时显示"运行中"，回到提示符后显示"已结束"。
- **鼠标停在横条上，预览就是卡片本身的内容**：真终端（带颜色和光标）或真对话，与卡片同样大小，实时更新；停一会儿后淡入，移开淡出。预览只用来看，允许、回复要双击横条打开卡片。
- **横条可以直接拖动**：按住拖到另一条屏幕边就贴过去，拖到不靠边的地方才展开成卡片。

## 修复

- 主窗口关到托盘或最小化后，钉出的小窗运行卡顿（定时器被系统降速），现在与主窗口打开时一样流畅。

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-3.7.1-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-3.7.1-arm64.dmg`
- macOS（Intel）：`Opsyn-3.7.1-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
