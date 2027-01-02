#!/usr/bin/env bash
# 基线行为取证，仅在 Linux 的独立临时目录、回环服务器、调试副本中运行。
# 需要本机预装 Rust、Node、Python、Chromium、仓库两端依赖和 Cargo 离线缓存。
set -euo pipefail
umask 077
here="$(cd "$(dirname "$0")" && pwd -P)"
repo="$(cd "${1:-"$here/../../.."}" && pwd -P)"
baseline=635acacc77db3822f7b441eb33b15a326b452837
cd "$here"
if (( $(printf %s "$here" | wc -c) > 77 )); then
  echo "请将证据脚本放在更短的独占路径下，避免 AF_UNIX 套接字路径超长。" >&2
  exit 2
fi
mkdir -p sandbox tmp cargo/registry
export TMPDIR="$here/tmp"
if [[ ! -e sandbox/desktop ]]; then
  git -C "$repo" archive "$baseline" -- desktop | tar -xf - -C sandbox
fi
if [[ ! -d sandbox/desktop/node_modules ]]; then
  cp -a "$repo/desktop/node_modules" sandbox/desktop/
fi
if [[ -x "$HOME/.cache/vbyt-qa-rust/toolchains/toolchains/1.100.1-x86_64-unknown-linux-gnu/bin/cargo" ]]; then
  export PATH="$HOME/.cache/vbyt-qa-rust/toolchains/toolchains/1.100.1-x86_64-unknown-linux-gnu/bin:$PATH"
fi
cache="${AUDIT_CARGO_SOURCE:-$HOME/.cache/videohub-matrix/cargo}"
if [[ ! -d "$cache/registry" ]]; then cache="${CARGO_HOME:-$HOME/.cargo}"; fi
for item in index cache; do
  if [[ ! -d cargo/registry/"$item" ]]; then
    cp -a "$cache/registry/$item" cargo/registry/
  fi
done
export CARGO_HOME="$here/cargo" CARGO_NET_OFFLINE=true CARGO_BUILD_JOBS=3
(cd sandbox/desktop && node scripts/cargo.mjs build --locked --offline -p videohub-matrix-daemon)
daemon=sandbox/desktop/target/debug/videohub-matrix-daemon
python3 -Bu audit_daemon.py "$daemon"
python3 -Bu audit_edges.py "$daemon"
# 过滤故障注入触发的 React 堆栈，保留断言及退出码。若需诊断可直接运行 node audit_ui.mjs 。
if ! node audit_ui.mjs "$repo" 2>&1 | grep '^{'; then
  echo 'Chromium 复核未完成，请在本目录直接运行 node audit_ui.mjs 并传入仓根路径查看异常。' >&2
  exit 1
fi

