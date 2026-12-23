# Opsyn 4.3.0

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Rounder, calmer looks; a more colorful terminal that is also smoother under heavy output; sorting and permissions in the files page; line numbers and search in the editor; and a reminder when a conversation of yours is waiting.*

## 界面

- **更圆润**：按钮、卡片、弹窗的圆角整体加大，大面板使用接近 macOS 的连续曲线。
- **等你确认的卡片换了配色**：不再有土黄色的边框和底色，桌面小窗同步调整。
- **终端颜色更丰富**：命令、参数、路径、数值、状态都有颜色，红色和黄色仍只表示错误和警告。多个分屏同时大量输出时明显更流畅。
- **设置有了分区导航**，也可以用 Ctrl+K 直接跳到某个分区。
- 提示条移到标题栏，不再挡住内容；添加主机的常用项一屏填完，其余收在“更多”；使用说明精简为一张快捷键表。
- 支持 Windows 高对比度主题。

## 文件

- 按名称、大小、修改时间排序；显示权限，右键可以修改。
- 路径太长时收起前面的文件夹，点 … 可以展开选择。
- 编辑文件时有行号，Ctrl+F 查找，Ctrl+G 跳到行。

## 助手

- **你的对话停下时会提醒**：窗口不在眼前时，等确认、已回复或失败的对话会在托盘图标上显示圆点，任务栏按钮提示一次。不弹系统通知。

Linux 终端版本次没有功能变化。

升级 Linux 终端版：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-4.2.0-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-4.2.0-arm64.dmg`
- macOS（Intel）：`Opsyn-4.2.0-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
