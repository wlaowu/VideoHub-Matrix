#!/usr/bin/env bash
# Existing Windows shortcuts retain this filename. Both use one Matrix stack.
set -euo pipefail
cd "$(dirname "$0")/../.."
mode=${1:-client}
case "$mode" in client|admin) ;; *) exit 2;; esac
local_env="${XDG_CONFIG_HOME:-$HOME/.config}/videohub-matrix/development.sh"
if [[ -f "$local_env" ]]; then source "$local_env"; fi
export MATRIX_PROFILE_DIR="${MATRIX_PROFILE_DIR:-$HOME/.local/state/vhm-ui6/demo}"
export MATRIX_WINDOWS_BUILD_DIR MATRIX_WINDOWS_WORKSPACE MATRIX_WINDOWS_CARGO_HOME
bash scripts/quality/matrix-dev.sh start
exec bash "scripts/quality/open-$mode.sh"
