# Opsyn 3.6.1

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Live host status now covers FreeBSD and macOS servers; the terminal reads better, with heavier text and colors that mark what matters.*

## 主机实时状态支持 FreeBSD 和 macOS

- 连接到 FreeBSD 或 macOS 主机时，主机卡片和终端状态栏同样显示 CPU、内存、磁盘、网络和负载，此前只支持 Linux。
- 与 Linux 相同，只在已打开的连接上每 5 秒读取一次，使用系统自带的命令，不额外建立连接，也不在服务器上写入任何文件。
- 主机信息里的内存总量在这两种系统上也能显示了。
- 磁盘设备名中带空格时，磁盘占用此前可能读不出来，现已修正。

## 终端

- 文字略加粗，暗色下不再显得单薄，亮色下不再发灰。
- 日志更易读：时间戳调暗，让后面的内容先被看到；INFO 显示为青色，DEBUG 调暗；访问日志的状态码按 2xx / 3xx / 4xx / 5xx 着色；`df` 中使用率达到 75% 显示黄色，达到 90% 显示红色；以 root 登录时提示符显示为红色。
- 颜色仍只用于有含义的信息，路径、命令和参数不着色；服务器自己输出的颜色不受影响。

## macOS 预览版

- 安装包打开后，桌面上的磁盘名称为"Opsyn"，不再带版本号。

**第一次打开**：安装包没有苹果开发者签名，会被系统拦一下。

- macOS 15 及以后：先打开一次，再到"系统设置 → 隐私与安全性"，在页面下方点"仍要打开"。
- macOS 14 及更早：在"访达"里右键 Opsyn →"打开"。
- 仍提示"已损坏"：在终端执行 `xattr -cr /Applications/Opsyn.app` 后再打开。

## 下载

- Windows：`Opsyn-Setup-3.6.1-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-3.6.1-arm64.dmg`
- macOS（Intel）：`Opsyn-3.6.1-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```
