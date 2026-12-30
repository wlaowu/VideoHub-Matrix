#!/usr/bin/env bash
# bash run.sh <repo> <short-output-dir> [original|sync|control|margin|reader|inflight|open]...
set -euo pipefail
umask 077
src=$(cd "$(dirname "$0")" && pwd -P)
repo=$(cd "$1" && pwd -P)
out=$(cd "$2" && pwd -P)
shift 2
work=$(mktemp -d "$out/l-XXXX")
trap 'rmdir "$work"' EXIT
exe="$(cat "$out/built-at")/desktop/target/debug/videohub-matrix-daemon"
TMPDIR="$work" python3 -Bu "$src/q09.py" "$repo" "$exe" "$work" "$@"
