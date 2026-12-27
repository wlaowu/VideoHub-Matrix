#!/usr/bin/env bash
# Windows shortcut entry. Keep the shell open while the WSL process owns the lab.
set -eu
cd "$(dirname "$0")/../.."
url=http://127.0.0.1:5398
ready() {
  curl --noproxy '*' --max-time 2 -fs "$url/__recovery/state" | grep -q '"lab":"matrix-recovery-v1"'
}
open_page() {
  powershell.exe -NoProfile -NonInteractive -Command "Start-Process '$url/#recovery'"
}
if ready; then open_page; exit; fi
mkdir -p artifacts/recovery
exec 9>artifacts/recovery/launch.lock
if ! flock -n 9; then
  echo 'Matrix 正在启动，等待工作站就绪…'
  for ((i=0;i<180;i++)); do
    if ready; then open_page; exit; fi
    sleep 1
  done
  exit 1
fi
if ready; then open_page; exit; fi
local_env="${XDG_CONFIG_HOME:-$HOME/.config}/videohub-matrix/development.sh"
if [[ -f "$local_env" ]]; then source "$local_env"; fi
echo 'Matrix 3.0 · 请保留此窗口，按 Ctrl+C 停止。'
(
  while ! ready; do sleep 1; done
  open_page
) 9>&- &
opener=$!
cleanup() {
  if jobs -pr | grep -qx "$opener"; then kill "$opener" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 0' INT TERM
if ! npm run dev:recovery 9>&-; then
  cleanup
  flock -u 9
  echo '服务已退出。请检查 Node、Rust、Docker 和本地依赖。按回车键关闭。'
  read -r || true
  exit 1
fi
