#!/usr/bin/env bash
# Copy to artifacts/<new-run>/notifications and run the copy from the repo root.
set -euo pipefail
umask 077
src="$(cd "$(dirname "$0")" && pwd -P)"
repo="$(pwd -P)"
if [[ "$(dirname "$(dirname "$src")")" != "$repo/artifacts" ]]; then
  echo "Copy to artifacts/<new-run>/notifications and run from the repo root." >&2
  exit 1
fi
node="$repo/scripts/postiz-tools/node_modules/.bin/node"
browser="${CHROME_EXE:-/usr/bin/chromium}"
test -x "$node"
test -x "$browser"
if (( $(printf %s "$src" | wc -c) > 61 )); then
  echo "Choose a shorter output path for Chromium Unix sockets." >&2
  exit 1
fi
lab="$(mktemp -d "$src/lab.XXXXXXXX")"
trap 'rm -rf -- "$lab"' EXIT
cd "$lab"
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$lab" TMPDIR="$src" XDG_CACHE_HOME="$lab" TZ=UTC CHROME_EXE="$browser" \
  "$node" "$src/replay.mjs" "$repo"
