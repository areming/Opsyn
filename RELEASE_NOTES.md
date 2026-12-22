# Opsyn 4.0.2

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*A maintenance release: safer undo and backups, stricter risk checks, wider redaction, and no more endless waiting when a model's error answer is cut off.*

## 修复

- **撤销传输**：只删除确实由这次传输放上去的文件。此前传输因目标位置出现了别人的文件而停止时，撤销可能把那个文件一起删掉。
- **文件备份**：备份按原始字节保存，GBK 等非 UTF-8 文件也能原样恢复；助手读到这类文件时会得到提醒，不会用无法还原的内容覆盖它。
- **修改文件**：替换后保留原来的属主和权限，登录账号无权保留时会说明；替换过程中连接断开，记为"结果未知"，先核实再继续。
- **批准后的写入**：批准助手修改已有文件后，这一步现在会真正执行；文件在等待期间有变化时不会写入，并如实告诉助手。
- **模型请求**：服务返回错误且连接中途断开时，对话不再一直等待；连接测试和读取模型列表同样修复。
- **本机设置和记录**：设置、传输记录等文件暂时读不出来时，不再被空内容覆盖；损坏的文件会另存一份。从 1.x 版本升级时遇到这种情况，会推迟到下次启动再迁移，不会丢失主机。
- **下载校验**：一次下载大量文件时，不再因同时打开的文件过多而失败。

## 安全

- **风险判定**：选项换了位置或写在其他命令里的危险操作，现在同样需要确认，例如 `docker compose -f … down`、`rm 目录 -rf`、`git -C … reset --hard`，以及 `xargs`、`find -exec`、`docker exec` 里的删除。在同一条命令里先写入脚本再运行，一律需要确认。
- **只读判定**：`sed`、`ip`、`curl`、`tar` 等命令带有写入或执行参数时，按改动处理。
- **隐藏凭据**：发给模型和写入记录之前，新增隐藏 JSON 里的密码、数据库连接串、`DB_PASS` / `JWT_SECRET` 等环境变量、Basic 认证、Redis 和 PHP 配置里的密码。
- 更新了一个有安全公告的依赖（cross-spawn）。

## 改进

- 助手用 `python3 - <<'EOF'` 这类写法做只读查询时，不再被误认为在运行脚本而要求确认。

Linux 终端版包含同样的修复。升级终端版：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

macOS 3.6.2 及以上可以在 设置 → 关于 里直接更新到本版；3.6.1 及更早版本需手动下载一次。

## 下载

- Windows：`Opsyn-Setup-4.0.2-x64.exe`（3.2.x 及以上可以在 设置 → 关于 里直接更新）
- macOS（Apple 芯片）：`Opsyn-4.0.2-arm64.dmg`
- macOS（Intel）：`Opsyn-4.0.2-x64.dmg`
- Linux 终端版：`opsyn-linux-x64.gz`，安装或更新：

```sh
curl -fsSL https://opsyn.online/install.sh | sh
```

**macOS 第一次打开**：安装包没有苹果开发者签名，macOS 15 及以后先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 Opsyn →"打开"。
