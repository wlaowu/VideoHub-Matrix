#!/usr/bin/env bash
# The Windows mirror is disposable. Only copy tracked native inputs from this checkout.
set -euo pipefail
cd "$(dirname "$0")/../.."
exec 8>artifacts/recovery/native.lock
flock -w 180 8
if [[ -z "${MATRIX_WINDOWS_BUILD_DIR:-}" ]]; then
  local_app=$(powershell.exe -NoProfile -NonInteractive -Command '[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath("LocalApplicationData")' | tr -d '\r')
  MATRIX_WINDOWS_BUILD_DIR="$(wslpath -u "$local_app")/VideoHub-Matrix-Dev"
fi
build=$MATRIX_WINDOWS_BUILD_DIR
[[ "$build" =~ ^/mnt/[a-z]/.+ && ! -L "$build" ]] || { echo '需要独立的 Windows 本地构建目录。'; exit 1; }
if [[ ! -e "$build" ]]; then
  mkdir "$build"
  printf '%s\n' "$PWD" > "$build/.matrix-source"
fi
[[ -f "$build/.matrix-source" && "$(cat "$build/.matrix-source")" == "$PWD" ]] || { echo '构建目录不属于当前项目。'; exit 1; }
git ls-files -z -- desktop/Cargo.toml desktop/Cargo.lock desktop/crates desktop/contracts desktop/package.json desktop/scripts |
  while IFS= read -r -d '' file; do
    [[ -f "$file" && ! -L "$file" && ! -L "$build/$file" ]] || exit 1
    if ! cmp -s "$file" "$build/$file"; then
      mkdir -p "$build/$(dirname "$file")"
      [[ "$(realpath "$build/$(dirname "$file")")" == "$build/$(dirname "$file")" ]] || exit 1
      cp --remove-destination "$file" "$build/$file"
    fi
  done
cd "$build/desktop"
node.exe scripts/recovery-window.mjs
