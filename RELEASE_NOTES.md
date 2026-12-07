# Opsyn 3.2.8

**你和你的智能体的运维协作者。** SSH 终端、文件，加一个守规矩的服务器助手：你说要做什么，它在服务器上查清楚、动手、验证；有不同意见会先说，危险操作先问你，密钥只留在本机。介绍页：https://opsyn.online

*A smaller install: Chromium language packs for Chinese and English only (about 47 MB less on disk).*

## 更小的安装体积
- 安装包只保留简体中文、繁体中文和英文的 Chromium 语言包，安装后占用减少约 47 MB。界面语言仍跟随系统设置，不受影响。

## 下载

- Windows：`Opsyn-Setup-3.2.8-x64.exe`（3.2.x 可以在 设置 → 关于 里直接更新）
- macOS：即将提供

从 3.2.x 覆盖安装即可，主机、保存的密码、对话、设置原样保留。

安装包暂未签名，第一次打开时系统会拦一下：

- **Windows** 提示"已保护你的电脑"：点"更多信息" → "仍要运行"。
- **macOS 15 及以后**：先打开一次，再到"系统设置 → 隐私与安全性"点"仍要打开"；macOS 14 及更早在"访达"里右键 →"打开"；提示"已损坏"时在终端执行 `xattr -cr /Applications/Opsyn.app`。
