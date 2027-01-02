#!/bin/bash
# 基线隔离复核。只能使用本机已有依赖与容器镜像。
set -euo pipefail
umask 077
here="$(cd "$(dirname "$0")" && pwd -P)"
root="$(cd "$here/../../.." && pwd -P)"
base="${REVIEW_BASE:-$here/../04-control/source}"
runtime="$root/scripts/postiz-tools/node_modules/.bin/node"
test -x "$runtime"
test -x "$base/desktop/target/debug/videohub-matrix-daemon"
test -f "$base/server/apps/backend/dist/apps/backend/src/matrix/api.module.js"
tmp="$(mktemp -d "$here/t.XXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/scripts/quality" "$tmp/desktop/target/debug" "$tmp/server/scripts" "$tmp/server/contracts/fixtures" "$tmp/server/libraries/nestjs-libraries/src/database/prisma" "$tmp/server/apps/backend"
for f in server/package.json scripts/quality/collection-lab.mjs server/scripts/matrix-collection.fixture.mjs server/contracts/fixtures/{workstation,collection}-v1.json server/libraries/nestjs-libraries/src/database/prisma/schema.prisma; do
  cmp "$base/$f" "$root/$f"
  cp "$base/$f" "$tmp/$f"
done
cp -r "$base/server/apps/backend/dist" "$tmp/server/apps/backend/"
cp "$base/desktop/target/debug/videohub-matrix-daemon" "$tmp/desktop/target/debug/"
ln -s "$root/server/node_modules" "$tmp/server/node_modules"
cp "$here/window.mjs" "$tmp/"
cd "$tmp"
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$tmp" TMPDIR="$tmp" TZ=UTC XDG_CACHE_HOME="$tmp" CHECKPOINT_DISABLE=1 DO_NOT_TRACK=1 DISABLE_V8_COMPILE_CACHE=1 "$runtime" --disable-warning=ExperimentalWarning window.mjs | grep --line-buffered '^{"review"'
