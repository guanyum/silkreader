#!/bin/sh
set -eu
umask 077
if ! command -v node >/dev/null 2>&1; then
  echo '未找到 Node.js，请安装 Node.js 24.x（推荐 24.20.0）并将 node 加入 PATH。' >&2
  exit 1
fi
version=$(node -p 'process.versions.node')
case "$version" in
  24.*) ;;
  *) echo "检测到 Node.js $version，请使用 Node.js 24.x（推荐 24.20.0）。" >&2; exit 1 ;;
esac
exec node "$(dirname "$0")/start.mjs"
