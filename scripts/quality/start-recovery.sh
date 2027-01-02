#!/usr/bin/env bash
# Existing Windows shortcuts retain this filename. Both use one Matrix stack.
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
mode=${1:-client}
case "$mode" in client|admin) ;; *) exit 2;; esac

# A shortcut starts WSL without an interactive shell. Restore the per-user
# runtime bus when systemd has already created it, otherwise systemctl --user
# exits before the Matrix runtime can start and the shortcut appears to flash.
user_runtime="/run/user/$(id -u)"
if [[ -d "$user_runtime" ]]; then
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-$user_runtime}"
  if [[ -S "$user_runtime/bus" ]]; then
    export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$user_runtime/bus}"
  fi
fi

mkdir -p artifacts/recovery
exec > >(tee -a "artifacts/recovery/start-$mode.log") 2>&1
stage=service
report_launch_failure() {
  local status=$1
  if ((status == 0)); then return; fi
  printf '\nMatrix %s launcher stopped with exit code %s\n' "$mode" "$status" >&2
  local hint='本机联调服务未能启动，请检查服务状态和端口占用。'
  if [[ "$stage" = service && "$status" = 69 ]]; then
    hint='无法连接本机 Docker。请确认 Debian 中的 Docker 服务已启动且当前用户可访问，再打开快捷方式。无需重启 WSL。'
  elif [[ "$stage" = client && "$status" = 73 ]]; then
    hint='当前工作区仍由旧版后台使用。请在已打开的窗口继续工作，任务结束并退出旧后台后再启动新版。无需重启 WSL。'
  elif [[ "$stage" = client ]]; then
    hint='客户端未能启动。请核对本机工作站配置和 Windows 构建环境。'
  elif [[ "$stage" = admin ]]; then
    hint='浏览器未能打开。可直接访问 http://127.0.0.1:5417/overview'
  fi
  printf '%s\n' "$hint" >&2
  # Only fixed launcher messages go to the shortcut dialog. Build output can
  # contain local paths and is never evaluated or passed to PowerShell.
  if [[ -n "${WSL_DISTRO_NAME:-}" ]] && command -v powershell.exe >/dev/null; then
    powershell.exe -NoProfile -NonInteractive -Command \
      "\$shell = New-Object -ComObject WScript.Shell; [void]\$shell.Popup('$hint' + [Environment]::NewLine + '启动日志见 artifacts/recovery/start-$mode.log', 45, 'VideoHub Matrix · 启动提示', 48)" || :
  fi
}
trap 'report_launch_failure "$?"' EXIT

local_env="${XDG_CONFIG_HOME:-$HOME/.config}/videohub-matrix/development.sh"
if [[ -f "$local_env" ]]; then source "$local_env"; fi
export MATRIX_PROFILE_DIR="${MATRIX_PROFILE_DIR:-$HOME/.local/state/vhm-ui6/demo}"
export MATRIX_WINDOWS_BUILD_DIR MATRIX_WINDOWS_WORKSPACE MATRIX_WINDOWS_CARGO_HOME
bash scripts/quality/matrix-dev.sh start
stage=$mode
bash "scripts/quality/open-$mode.sh"
