#!/usr/bin/env bash
# WSL provides Vite. The Windows mirror only needs tracked native inputs.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
fail() { echo "$1" >&2; exit 1; }
profile=${MATRIX_PROFILE_DIR:-"$HOME/.local/state/vhm-ui6/demo"}
station="$profile/station.json"
[[ -f "$station" && ! -L "$station" && -s "$station" ]] || fail '本机工作站配置尚未就绪。'
[[ $(stat -c %s "$station") -le 4096 ]] || fail '本机工作站配置无效。'

mkdir -p artifacts/recovery
exec 8>artifacts/recovery/native.lock
flock -w 180 8 || fail '工作站仍在构建，请稍后重试。'
if [[ -z "${MATRIX_WINDOWS_BUILD_DIR:-}" ]]; then
  local_app=$(powershell.exe -NoProfile -NonInteractive -Command '[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath("LocalApplicationData")' | tr -d '\r')
  MATRIX_WINDOWS_BUILD_DIR="$(wslpath -u "$local_app")/VideoHub-Matrix-Dev"
fi
build=${MATRIX_WINDOWS_BUILD_DIR%/}
workspace=${MATRIX_WINDOWS_WORKSPACE:-"$build/workstation-v7"}
workspace=${workspace%/}
for dir in "$build" "$workspace"; do
  [[ "$dir" =~ ^/mnt/([a-z])/.+ && ! -L "$dir" && "$(realpath -m "$dir")" == "$dir" ]] || fail '需要独立的 Windows 本地目录。'
  drive=${BASH_REMATCH[1]}
  powershell.exe -NoProfile -NonInteractive -Command "if([IO.DriveInfo]::new('${drive}:').DriveFormat -ne 'NTFS'){exit 1}" || fail '工作站需要 NTFS 文件系统。'
done
[[ ! -e "$workspace" || -d "$workspace" ]] || fail '工作区路径无效。'
[[ "$workspace" != "$build" && "$workspace" != "$build/native" && "$workspace" != "$build/native/"* ]] || fail '工作区和编译文件必须分开保存。'
args=("$(wslpath -w "$workspace")")
if [[ -n "${MATRIX_WINDOWS_CARGO_HOME:-}" ]]; then
  cache=${MATRIX_WINDOWS_CARGO_HOME%/}
  [[ "$cache" =~ ^/mnt/[a-z]/.+ && -d "$cache" && ! -L "$cache" && "$(realpath "$cache")" == "$cache" ]] || fail '指定的 Windows 离线缓存目录无效。'
  args+=("$(wslpath -w "$cache")")
fi

# Never reuse the old standalone shell's target or place credentials in the build tree.
for dir in "$build" "$build/native"; do
  if [[ ! -e "$dir" && ! -L "$dir" ]]; then
    mkdir "$dir"
    printf '%s\n' "$PWD" > "$dir/.matrix-source"
  fi
  [[ -d "$dir" && ! -L "$dir" && ! -L "$dir/.matrix-source" && -f "$dir/.matrix-source" && "$(cat "$dir/.matrix-source")" == "$PWD" ]] || fail '构建目录不属于当前项目。'
done
mirror="$build/native"
git ls-files -z -- desktop/Cargo.toml desktop/Cargo.lock desktop/crates desktop/contracts desktop/package.json desktop/scripts |
  while IFS= read -r -d '' file; do
    dest="$mirror/$file"
    [[ -f "$file" && ! -L "$file" && ! -L "$dest" ]] || fail '原生输入缺失或包含链接。'
    parent=$(dirname "$dest")
    [[ "$(realpath -m "$parent")" == "$parent" ]] || fail '镜像目录禁止使用链接。'
    if ! cmp -s "$file" "$dest"; then
      mkdir -p "$parent"
      cp --remove-destination "$file" "$dest"
    fi
  done
cd "$mirror/desktop"
node.exe scripts/recovery-window.mjs "${args[@]}" < "$station"
