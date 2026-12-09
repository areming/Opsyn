# Opsyn 3.3.1

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*Hosts page: click a host to connect it in place, double-click to open its terminal; the Terminal icon counts connected terminals.*

## 桌面版

- **主机页单击就连接**：单击主机（名称、卡片空白处，或列表里的整行）在主机页就地连接，可以一口气连好几台；连接中卡片的状态灯转圈，连上后显示实时状态。已连着的主机再单击不会重复打开。
- **双击进入终端**：双击主机进入终端页，切到它的标签。卡片底部的终端按钮仍是"打开并跳转"。
- **连接失败不留痕迹**：卡片回到原样，只弹一条会自动消失的提示，带"重试"。
- **侧栏"终端"显示连接数**，有主机正在连接时会呼吸。
- 终端底部状态条的数值宽度固定，刷新时不再左右跳动。

## Linux 终端版

- 与桌面版同步为 3.3.1，功能不变。

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

## 下载

- Windows：`Opsyn-Setup-3.3.1-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- Linux 终端版：`opsyn-linux-x64.gz`（用上面的安装命令即可）
