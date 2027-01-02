#!/bin/bash
set -euo pipefail
umask 077
d="$(cd "$(dirname "$0")" && pwd -P)"
repo="$(cd "$d/../../.." && pwd -P)"
# Copy this directory to artifacts/<new-run>/catalog and start from the repository root.
# Both source runs matched except for isolated.time. run.jsonl.txt retains one original run.
if [[ "$(dirname "$(dirname "$d")")" != "$repo/artifacts" || "$(pwd -P)" != "$repo" ]]; then
  echo "Copy to artifacts/<new-run>/catalog first. Run the copy from the repository root." >&2
  exit 1
fi
node="$repo/scripts/postiz-tools/node_modules/.bin/node"
test -x "$node"
test -f "$repo/server/apps/backend/dist/apps/backend/src/matrix/api.module.js"
test -f "$repo/server/node_modules/.prisma/client/schema.prisma"
lab="$(mktemp -d "$d/lab.XXXXXXXX")"
trap 'rm -rf -- "$lab"' EXIT
cd "$lab"
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$lab" TMPDIR="$lab" XDG_CACHE_HOME="$lab" TZ=UTC CHECKPOINT_DISABLE=1 DO_NOT_TRACK=1 \
  "$node" --disable-warning=ExperimentalWarning "$d/replay.mjs" | grep --line-buffered '^{'
