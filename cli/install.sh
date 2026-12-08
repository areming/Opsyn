#!/bin/sh
# Installs the opsyn command from the single executable next to this script (or a path given):
# root → /usr/local/bin, otherwise ~/.local/bin. Data stays in ~/.config/opsyn; nothing else is touched.
set -eu
source_file="${1:-$(dirname "$0")/opsyn}"
[ -f "$source_file" ] || { echo "opsyn executable not found: $source_file" >&2; exit 1; }
[ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ] || { echo "This build is for Linux x86_64." >&2; exit 1; }
command -v script >/dev/null 2>&1 || { echo "Needs 'script' (util-linux)." >&2; exit 1; }
if [ "$(id -u)" = 0 ]; then target=/usr/local/bin; else target="$HOME/.local/bin"; fi
mkdir -p "$target"
install -m 0755 "$source_file" "$target/opsyn"
echo "opsyn $("$target/opsyn" --version) → $target/opsyn"
case ":$PATH:" in *":$target:"*) ;; *) echo "Add $target to PATH, e.g.: echo 'export PATH=\"$target:\$PATH\"' >> ~/.bashrc" ;; esac
echo "Run: opsyn"
