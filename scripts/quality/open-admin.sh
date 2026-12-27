#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/../.."
url=http://127.0.0.1:5397
ready() {
  curl --noproxy '*' --max-time 8 -fs "$url/" | grep -q 'VideoHub Matrix · 采集管理'
}
open_console() {
  powershell.exe -NoProfile -NonInteractive -Command "Start-Process '$url/'"
}
if ready; then open_console; exit; fi
exec 8>artifacts/recovery/admin.lock
if ! flock -n 8; then
  for ((i=0;i<60;i++)); do
    if ready; then open_console; exit; fi
    sleep 1
  done
  exit 1
fi
echo 'Matrix 3.0 · 管理台热加载，按 Ctrl+C 停止。'
(
  while ! ready; do sleep 1; done
  open_console
) 8>&- &
opener=$!
cleanup() {
  if jobs -pr | grep -qx "$opener"; then kill "$opener" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 0' INT TERM
npm run dev:admin 8>&-
