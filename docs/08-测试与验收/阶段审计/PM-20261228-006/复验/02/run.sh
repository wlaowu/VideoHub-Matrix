#!/bin/bash
set -euo pipefail
umask 077
# Only pinned local binaries and two ephemeral Docker images. No inherited app settings.
d="$(cd "$(dirname "$0")" && pwd -P)"
repo="$(cd "$d/../../.." && pwd -P)"
runtime="$repo/scripts/postiz-tools/node_modules/.bin/node"
test -x "$runtime"
test -e "$repo/server/apps/backend/dist/apps/backend/src/matrix/api.module.js"
test -f "$repo/server/node_modules/.prisma/client/schema.prisma"
lab="$(mktemp -d "$d/lab.XXXXXXXX")"
trap 'rm -rf -- "$lab"' EXIT
cd "$lab"
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$lab" TMPDIR="$lab" XDG_CACHE_HOME="$lab" \
  CHROME_EXE="${CHROME_EXE:-$HOME/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell}" TZ=UTC CHECKPOINT_DISABLE=1 DO_NOT_TRACK=1 \
  "$runtime" --disable-warning=ExperimentalWarning "$d/audit.mjs" | grep --line-buffered '^{'
