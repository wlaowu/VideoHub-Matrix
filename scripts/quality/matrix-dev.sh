#!/usr/bin/env bash
# One private Linux/WSL development stack. The runtime owns its children.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
action="${1:-start}"
case "$action" in start|stop|status|restart) ;; *) echo "usage: $0 start|stop|status|restart" >&2; exit 2;; esac
unit=videohub-matrix-dev.service
local_env="${XDG_CONFIG_HOME:-$HOME/.config}/videohub-matrix/development.sh"
if [[ -f "$local_env" ]]; then source "$local_env"; fi
export MATRIX_PROFILE_DIR="${MATRIX_PROFILE_DIR:-$HOME/.local/state/vhm-ui6/demo}"
[[ "$MATRIX_PROFILE_DIR" = /* && "$MATRIX_PROFILE_DIR" != / && "$MATRIX_PROFILE_DIR" != "$HOME" ]] || exit 2

# Windows shortcuts launch a non-interactive WSL shell. Make the user bus
# explicit before any systemctl --user call instead of relying on shell setup.
user_runtime="/run/user/$(id -u)"
if [[ -d "$user_runtime" ]]; then
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-$user_runtime}"
  if [[ -S "$user_runtime/bus" ]]; then
    export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$user_runtime/bus}"
  fi
fi
owned() {
  [[ "$(systemctl --user show "$unit" --property=WorkingDirectory --value 2>/dev/null)" == "$PWD" ]]
}
active() {
  systemctl --user is-active --quiet "$unit" 2>/dev/null
}
ready() {
  local curl=(curl --noproxy '*' -fsS --max-time 4)
  [[ -s "$MATRIX_PROFILE_DIR/station.json" && -s "$MATRIX_PROFILE_DIR/workbench.json" ]] &&
    [[ "$("${curl[@]}" http://127.0.0.1:5418/)" == 'App is running!' ]] &&
    "${curl[@]}" http://127.0.0.1:5417/auth/login | grep -F 'VideoHub Matrix' >/dev/null &&
    "${curl[@]}" http://127.0.0.1:5297/ | grep -F '/src/main.tsx' >/dev/null
}
show() {
  printf 'Matrix · 本机隔离环境 · 模拟数据源\n管理台 http://127.0.0.1:5417/overview\nAPI http://127.0.0.1:5418\n桌面热加载 http://127.0.0.1:5297/\n'
}
if active && ! owned; then echo '另一工作区已启动，保留其进程。' >&2; exit 1; fi
if [[ "$action" = status ]]; then
  if active && ready 2>/dev/null; then show; exit; fi
  if active; then echo '启动中或部分组件不可用'; else echo 'Matrix 联调服务未启动'; fi
  exit 1
fi
mkdir -p artifacts/matrix
exec 9>artifacts/matrix/launch.lock
flock -w 300 9
if active && ! owned; then echo '另一工作区已启动，保留其进程。' >&2; exit 1; fi
# The local database runner requires the Linux socket. Check before stopping
# a live stack or spending time on a rebuild. Never change Docker permissions.
if [[ "$action" = restart ]] || { [[ "$action" = start ]] && ! active; }; then
  if ! timeout 8 env -i PATH="$PATH" HOME="$PWD/artifacts/matrix" \
    docker --host unix:///var/run/docker.sock version --format '{{.Server.Version}}' >/dev/null 2>&1; then
    echo '无法连接本机 Docker。请检查 Docker 服务与当前用户的访问权限，再启动 Matrix。' >&2
    exit 69
  fi
fi
if [[ "$action" = stop || "$action" = restart ]]; then
  if active; then systemctl --user stop "$unit"; fi
  if [[ "$action" = stop ]]; then echo '已停止本项目联调服务，保留本地数据。'; exit; fi
fi
if ! active; then
  if [[ -n "${MATRIX_COLLECTION_PROVIDER:-}" && "$MATRIX_COLLECTION_PROVIDER" != mock ]]; then
    echo '此命令只启动隔离环境。真实数据源请使用独立正式配置。' >&2; exit 1
  fi
  for port in 5417 5418 5297; do
    if [[ -n "$(ss -H -ltn "sport = :$port")" ]]; then
      echo "端口 $port 已占用；本次未替换已有服务。" >&2; exit 1
    fi
  done
  temporal="${MATRIX_TEST_TEMPORAL:-$PWD/artifacts/postiz-local/temporal}"
  if [[ ! -x "$temporal" ]]; then temporal="$(command -v temporal || :)"; fi
  [[ -x "$temporal" ]] || { echo '未找到本机 Temporal CLI，请设置 MATRIX_TEST_TEMPORAL。' >&2; exit 1; }
  tools="$PWD/scripts/postiz-tools/node_modules/.bin"
  [[ -x "$tools/node" && -x "$tools/pnpm" && -f desktop/node_modules/vite/bin/vite.js ]] ||
    { echo '请按仓根说明准备双端依赖。' >&2; exit 1; }
  for dir in server server/apps/backend server/apps/frontend desktop/apps/web; do
    for file in .env .env.local .env.development .env.development.local .env.production .env.production.local; do
      if [[ -e "$dir/$file" ]]; then echo '联调需独立工作区，不加载既有环境配置。' >&2; exit 1; fi
    done
  done
  mkdir -p "$MATRIX_PROFILE_DIR" artifacts/matrix/tmp
  [[ "$(realpath "$MATRIX_PROFILE_DIR")" = "$MATRIX_PROFILE_DIR" && -O "$MATRIX_PROFILE_DIR" ]] || exit 1
  envs=(/usr/bin/env -i "HOME=$PWD/artifacts/matrix" "PATH=$tools:/usr/local/bin:/usr/bin:/bin"
    "TMPDIR=$PWD/artifacts/matrix/tmp" NEXT_TELEMETRY_DISABLED=1 CHECKPOINT_DISABLE=1
    PRISMA_GENERATE_SKIP_AUTOINSTALL=true npm_config_offline=true PNPM_CONFIG_OFFLINE=true)
  (
    cd server
    "${envs[@]}" "$tools/pnpm" exec prisma generate --schema libraries/nestjs-libraries/src/database/prisma/schema.prisma
    "${envs[@]}" "$tools/pnpm" --filter ./apps/backend run build
    "${envs[@]}" NEXT_PUBLIC_BACKEND_URL=http://127.0.0.1:5418 FRONTEND_URL=http://127.0.0.1:5417 \
       NOT_SECURED=true BACKEND_INTERNAL_URL=http://127.0.0.1:5418 "$tools/pnpm" --filter ./apps/frontend run build
  )
  systemd-run --user --collect --unit="$unit" --working-directory="$PWD" \
    --property=UMask=0077 --property=TimeoutStopSec=30 --property=KillMode=mixed \
    "${envs[@]}" "MATRIX_PROFILE_DIR=$MATRIX_PROFILE_DIR" "MATRIX_TEST_TEMPORAL=$temporal" \
    "MATRIX_VITE_NODE=$(command -v node)" MATRIX_COLLECTION_PROVIDER=mock \
    "$tools/node" "$PWD/scripts/quality/matrix-runtime.mjs" 9>&-
fi
for ((i=0; i<80; i++)); do
  if active && owned && ready 2>/dev/null; then show; exit; fi
  if ! active && ((i>2)); then break; fi
  sleep 1
done
echo "服务未就绪。查看 journalctl --user -u $unit" >&2
exit 1
