#!/bin/sh
# Opsyn 终端版安装脚本 / installer for the Opsyn terminal edition (Linux x86_64).
#
#   curl -fsSL https://opsyn.online/install.sh | sh                     最新版
#   curl -fsSL https://opsyn.online/install.sh | sh -s -- --version 3.3.0
#   sh install.sh --file ./opsyn-linux-x64.gz                           离线安装本地文件（.gz 或已解压）
#   sh install.sh --uninstall                                           卸载（保留 ~/.config/opsyn）
#
# 环境变量：OPSYN_INSTALL_DIR 安装目录（默认 root 为 /usr/local/bin，其他用户为 ~/.local/bin）；
#           OPSYN_DOWNLOAD_BASE 下载地址（默认 GitHub Releases，可换成镜像）。
# 只安装一个文件 opsyn；不改 shell 配置、不装系统服务、不需要 Node。下载内容先校验 sha256 再安装。
#
# Everything runs inside main(), so a download cut short never runs half a script.

main() {
  set -eu
  REPO_RELEASES="https://github.com/areming/Opsyn/releases"
  ASSET="opsyn-linux-x64.gz"
  base="${OPSYN_DOWNLOAD_BASE:-$REPO_RELEASES}"
  version="" file="" uninstall=""

  case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in zh*|"") zh=1 ;; *) zh="" ;; esac
  say() { if [ -n "$zh" ]; then printf '%s\n' "$1"; else printf '%s\n' "$2"; fi; }
  fail() { if [ -n "$zh" ]; then printf '错误：%s\n' "$1" >&2; else printf 'Error: %s\n' "$2" >&2; fi; exit 1; }

  while [ $# -gt 0 ]; do
    case "$1" in
      --version) [ $# -ge 2 ] || fail "--version 需要版本号" "--version needs a version"; version="${2#v}"; shift 2 ;;
      --file) [ $# -ge 2 ] || fail "--file 需要文件路径" "--file needs a path"; file="$2"; shift 2 ;;
      --uninstall) uninstall=1; shift ;;
      -h|--help) sed -n '2,10p' "$0" 2>/dev/null || true; exit 0 ;;
      *) fail "不认识的参数：$1" "unknown option: $1" ;;
    esac
  done

  if [ -n "${OPSYN_INSTALL_DIR:-}" ]; then target="$OPSYN_INSTALL_DIR"
  elif [ "$(id -u)" = 0 ]; then target=/usr/local/bin
  else target="$HOME/.local/bin"; fi

  if [ -n "$uninstall" ]; then
    removed=""
    for dir in "$target" /usr/local/bin "$HOME/.local/bin"; do
      if [ -f "$dir/opsyn" ]; then rm -f "$dir/opsyn" && removed="${removed:+$removed }$dir/opsyn"; fi
    done
    if [ -n "$removed" ]; then say "已卸载：$removed" "Removed: $removed"; else say "没有找到已安装的 opsyn。" "No installed opsyn found."; fi
    say "数据目录 ~/.config/opsyn（设置、对话、模型密钥）已保留；不再需要时可执行：rm -rf ~/.config/opsyn" \
        "Your data in ~/.config/opsyn (settings, conversations, model key) is kept; remove it with: rm -rf ~/.config/opsyn"
    exit 0
  fi

  # ---- environment ----
  [ "$(uname -s)" = Linux ] || fail "Opsyn 终端版目前只支持 Linux。" "The Opsyn terminal edition runs on Linux only for now."
  case "$(uname -m)" in
    x86_64|amd64) ;;
    *) fail "目前只提供 x86_64 版本，本机是 $(uname -m)。" "Only x86_64 is available for now; this machine is $(uname -m)." ;;
  esac
  command -v bash >/dev/null 2>&1 || fail "需要 bash。" "bash is required."
  command -v script >/dev/null 2>&1 || fail "需要 script 命令（util-linux 软件包，例如 apt install util-linux / dnf install util-linux）。" \
                                            "The 'script' command is required (package util-linux)."
  command -v gzip >/dev/null 2>&1 || fail "需要 gzip。" "gzip is required."

  work="$(mktemp -d 2>/dev/null || mktemp -d -t opsyn)"
  trap 'rm -rf "$work"' EXIT INT TERM

  # ---- get the executable ----
  if [ -n "$file" ]; then
    [ -f "$file" ] || fail "找不到文件：$file" "file not found: $file"
    case "$file" in *.gz) gzip -dc "$file" > "$work/opsyn" ;; *) cp "$file" "$work/opsyn" ;; esac
  else
    if [ -n "$version" ]; then url="$base/download/v$version"; else url="$base/latest/download"; fi
    # fetch FILE SHOW_PROGRESS URL: a progress bar only for the big file and only on a terminal.
    if [ -t 2 ]; then bar=1; else bar=""; fi
    if command -v curl >/dev/null 2>&1; then
      fetch() { if [ -n "$2" ] && [ -n "$bar" ]; then curl -fL --retry 3 --connect-timeout 15 --progress-bar -o "$1" "$3"; else curl -fsSL --retry 3 --connect-timeout 15 -o "$1" "$3"; fi; }
    elif command -v wget >/dev/null 2>&1; then
      fetch() { if [ -n "$2" ] && [ -n "$bar" ]; then wget -q --show-progress -O "$1" "$3"; else wget -q -O "$1" "$3"; fi; }
    else
      fail "需要 curl 或 wget 来下载。" "curl or wget is required to download."
    fi
    say "正在下载 opsyn${version:+ $version}…" "Downloading opsyn${version:+ $version}…"
    fetch "$work/$ASSET.sha256" "" "$url/$ASSET.sha256" || fail "下载校验文件失败：$url/$ASSET.sha256" "could not download $url/$ASSET.sha256"
    fetch "$work/$ASSET" 1 "$url/$ASSET" || fail "下载失败：$url/$ASSET" "could not download $url/$ASSET"

    expected="$(awk '{print $1; exit}' "$work/$ASSET.sha256")"
    if command -v sha256sum >/dev/null 2>&1; then actual="$(sha256sum "$work/$ASSET" | awk '{print $1}')"
    elif command -v shasum >/dev/null 2>&1; then actual="$(shasum -a 256 "$work/$ASSET" | awk '{print $1}')"
    else fail "需要 sha256sum 来校验下载内容。" "sha256sum is required to verify the download."; fi
    [ -n "$expected" ] && [ "$expected" = "$actual" ] || fail "校验失败，下载的文件不完整或被改动，已停止安装。" "checksum mismatch: the download is incomplete or altered; nothing was installed."
    gzip -dc "$work/$ASSET" > "$work/opsyn" || fail "解压失败。" "could not decompress the download."
  fi
  chmod 0755 "$work/opsyn"

  # It must run here before it replaces anything (wrong architecture, too old a C library…).
  new_version="$("$work/opsyn" --version 2>/dev/null)" || fail "下载的 opsyn 无法在本机运行（需要 glibc 2.28 及以上，例如 Ubuntu 20.04、Debian 10、RHEL 8 或更新）。" \
                                                              "the downloaded opsyn does not run here (needs glibc 2.28 or later: Ubuntu 20.04, Debian 10, RHEL 8 or newer)."

  # ---- install (replace in one step) ----
  mkdir -p "$target" 2>/dev/null || fail "无法创建目录 $target（可用 sudo 运行，或设置 OPSYN_INSTALL_DIR）。" "cannot create $target (run with sudo, or set OPSYN_INSTALL_DIR)."
  old_version=""
  [ -x "$target/opsyn" ] && old_version="$("$target/opsyn" --version 2>/dev/null || true)"
  cp "$work/opsyn" "$target/.opsyn.new" 2>/dev/null || fail "无法写入 $target（可用 sudo 运行，或设置 OPSYN_INSTALL_DIR）。" "cannot write to $target (run with sudo, or set OPSYN_INSTALL_DIR)."
  mv -f "$target/.opsyn.new" "$target/opsyn"

  if [ -n "$old_version" ] && [ "$old_version" != "$new_version" ]; then
    say "已将 opsyn 从 $old_version 更新到 $new_version：$target/opsyn" "Updated opsyn $old_version → $new_version: $target/opsyn"
  else
    say "已安装 opsyn $new_version：$target/opsyn" "Installed opsyn $new_version: $target/opsyn"
  fi
  case ":$PATH:" in
    *":$target:"*) say "运行 opsyn 开始使用。" "Run opsyn to start." ;;
    *) say "$target 不在 PATH 中，请执行以下命令后再运行 opsyn：" "$target is not on your PATH. Run this, then opsyn:"
       printf "  echo 'export PATH=\"%s:\$PATH\"' >> ~/.bashrc && . ~/.bashrc\n" "$target" ;;
  esac
}

main "$@"
