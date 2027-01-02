#!/bin/bash
# Copy both scripts together under artifacts/<new-batch>/calendar before running.
set -euo pipefail
umask 077
dir="$(cd "$(dirname "$0")" && pwd -P)"
repo="$(cd "$dir/../../.." && pwd -P)"
test "$(dirname "$(dirname "$dir")")" = "$repo/artifacts" || { echo 'Copy to artifacts/<batch>/calendar first.' >&2; exit 1; }
node="$repo/scripts/postiz-tools/node_modules/.bin/node"
test -x "$node"
test -x /usr/bin/chromium
test -f "$repo/server/apps/frontend/.next/BUILD_ID"
test -f "$repo/server/apps/backend/dist/libraries/helpers/src/utils/posts.list.minify.js"
lab="$(mktemp -d "$dir/lab.XXXXXXXX")"
baseline=""
trap 'rm -rf -- "$lab"; if [[ -n "$baseline" ]]; then rm -f -- "$baseline"; fi' EXIT
cd "$lab"
function isolated_calendar_node() {
  env -i HOME="$lab" TMPDIR="$lab" XDG_CACHE_HOME="$lab" CHECKPOINT_DISABLE=1 \
    PATH=/usr/local/bin:/usr/bin:/bin TZ=UTC NEXT_TELEMETRY_DISABLED=1 "$node" "$@"
}
# Reuse the two original UI scenarios without replaying the list repository experiment.
baseline="$(mktemp --suffix=.mjs "$dir/calendar-q10.XXXXXXXX")"
cp "$repo/docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-audit.mjs" "$baseline"
(cd "$repo" && isolated_calendar_node --test --test-reporter=tap --test-name-pattern='Read-only Matrix weekly|Desktop first visit' "$baseline") > baseline.tap
grep -qx '# pass 2' baseline.tap
echo '{"case":"archived-calendar-only","passed":2}'
isolated_calendar_node "$dir/calendar.mjs" | grep --line-buffered '^{'
