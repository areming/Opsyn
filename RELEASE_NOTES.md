# Opsyn 3.4.0

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Linux terminal edition: conversations on several hosts at once, several of them in parallel, and a plan-first mode. Desktop: in-app updates no longer stall after a cancelled download, and the install window finishes before Opsyn opens.*

## Linux 终端版

- **助手：一段对话管多台主机**。主页的「助手」里勾选主机，直接开始对话，不经过命令行。有密钥的主机直接就绪；没有的输入一次密码，密码只留在内存里，也可以顺手装好公钥。每一步和每次确认都标明是哪台主机。
- **中途加主机**：对话里输入 `/hosts`，查看这个对话的主机、改安全级别、加主机。
- **几个对话同时进行**：执行中按 `Ctrl+Z` 放到后台继续，列表里实时显示每个对话在做什么。
- **对话集中管理**：按主机分组，可以打开、归档、撤销改动、清理、删除。
- **先出方案**：`Shift+Tab` 切换，助手只查看并给出方案，你确认后才改动。
- 助手工作时和回复框下方多了一行状态：模式、安全级别、用量。
- 还没有模型时，开始对话会先带你添加一个。
- `opsyn -p` 在标准输入没有内容时不再一直等待。

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

已安装的用户执行同一条命令即可更新。

## 桌面版

- **更新下载**：取消后重新下载不再停在原处；30 秒没有数据会停止并提示重试。
- **安装窗口**：进度走完后才打开新版本，衔接更顺。这两处从 3.4.0 往后更新时生效。

## 下载

- Windows：`Opsyn-Setup-3.4.0-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- Linux 终端版：`opsyn-linux-x64.gz`（用上面的安装命令即可）
