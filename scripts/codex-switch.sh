#!/bin/sh
set -eu

usage() {
  cat >&2 <<'EOF'
用法:
  codex-switch doumvips|openai [--no-windows]
  codex-switch doumvips|openai --continue <SESSION_ID> [--project <DIR>] [--dry-run] [--no-windows]
  兼容写法: --fork <SESSION_ID>

说明:
  普通模式切换新会话默认供应商。
  --continue 模式会保留原线程，并用目标供应商创建原生续接线程。
EOF
  exit 2
}

provider=""
sync_windows=1
fork_session=""
project_dir="${CODEX_PROJECT_ROOT:-}"
dry_run=0

[ "$#" -gt 0 ] || usage
case "$1" in
  doumvips|relay|custom) provider="doumvips"; provider_id="custom"; profile="relay"; shift ;;
  openai|official) provider="openai"; provider_id="openai"; profile="official"; shift ;;
  *) usage ;;
esac

while [ "$#" -gt 0 ]; do
  case "$1" in
    --no-windows)
      sync_windows=0
      shift
      ;;
    --fork|--continue)
      [ "$#" -ge 2 ] || usage
      fork_session="$2"
      shift 2
      ;;
    --project)
      [ "$#" -ge 2 ] || usage
      project_dir="$2"
      shift 2
      ;;
    --dry-run)
      dry_run=1
      shift
      ;;
    --help|-h)
      usage
      ;;
    *)
      echo "未知参数: $1" >&2
      usage
      ;;
  esac
done

ROOT="${CODEX_HOME:-$HOME/.codex}"
CFG="$ROOT/config.toml"
STAMP=$(date +%Y%m%d-%H%M%S)
if [ -f "$CFG" ]; then
  cp -p "$CFG" "$CFG.before-unified-switch-$STAMP.bak"
fi

python3 - "$CFG" "$provider_id" <<'PY'
from pathlib import Path
import re
import sys

path = Path(sys.argv[1])
provider = sys.argv[2]
text = path.read_text(encoding="utf-8") if path.exists() else ""
newline = "\r\n" if "\r\n" in text else "\n"
replacement = f'model_provider = "{provider}"' + newline
new, count = re.subn(
    r"(?m)^[ \t]*model_provider[ \t]*=[^\r\n]*(?:\r?\n|$)",
    replacement,
    text,
    count=1,
)
if count == 0:
    new = replacement + text
if newline == "\r\n":
    new = new.replace("\r\n", "\n").replace("\n", "\r\n")
tmp = path.with_name(path.name + ".tmp-unified")
tmp.write_text(new, encoding="utf-8", newline="")
tmp.replace(path)
PY
printf '%s\n' "$provider" > "$ROOT/active-provider"

if [ "$sync_windows" = 1 ] && [ -f /mnt/c/Users/yangsuo/.codex/config.toml ]; then
  python3 - "/mnt/c/Users/yangsuo/.codex/config.toml" "$provider_id" <<'PY'
from pathlib import Path
import re
import sys

path = Path(sys.argv[1])
provider = sys.argv[2]
text = path.read_text(encoding="utf-8-sig")
newline = "\r\n" if "\r\n" in text else "\n"
replacement = f'model_provider = "{provider}"' + newline
new, count = re.subn(
    r"(?m)^[ \t]*model_provider[ \t]*=[^\r\n]*(?:\r?\n|$)",
    replacement,
    text,
    count=1,
)
if count == 0:
    new = replacement + text
if newline == "\r\n":
    new = new.replace("\r\n", "\n").replace("\n", "\r\n")
tmp = path.with_name(path.name + ".tmp-unified")
tmp.write_text(new, encoding="utf-8", newline="")
tmp.replace(path)
Path("/mnt/c/Users/yangsuo/.codex/active-provider").write_text(provider + "\n", encoding="utf-8")
PY
fi

if [ -z "$fork_session" ]; then
  echo "active provider: $provider"
  echo "WSL config: $CFG"
  [ "$sync_windows" = 1 ] && echo "Windows config synchronized"
  echo "Existing threads keep their saved provider. Use --fork SESSION_ID for a provider continuation."
  exit 0
fi

if [ -z "$project_dir" ]; then
  project_dir=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
fi
project_dir=$(cd "$project_dir" && pwd)

if ! git -C "$project_dir" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "project directory is not a Git worktree: $project_dir" >&2
  exit 1
fi

handoff_root="$ROOT/session-handoffs"
mkdir -p "$handoff_root"
handoff="$handoff_root/${fork_session}.md"
branch=$(git -C "$project_dir" branch --show-current)
head=$(git -C "$project_dir" rev-parse HEAD)
status=$(git -C "$project_dir" status --short)
changed=$(git -C "$project_dir" diff --stat)

cat > "$handoff" <<EOF
# Codex provider continuation handoff

- logical session: $fork_session
- source provider: saved in the original Codex thread
- target provider: $provider
- generated at: $(date --iso-8601=seconds)
- project: $project_dir
- branch: $branch
- HEAD: $head

## Worktree status

\`\`\`text
${status:-clean}
\`\`\`

## Diff summary

\`\`\`text
${changed:-no unstaged diff}
\`\`\`

## Continuity rules

- Preserve the original thread as history.
- Continue this logical session in the new provider thread.
- Read AGENTS.md and project handoff documents before writing.
- Recheck branch, worktree and uncommitted changes before any edit.
- Do not replay completed tasks or overwrite parallel work.
- Keep the same logical session number and task scope.
EOF

prompt="$(cat <<EOF
这是逻辑会话 ${fork_session} 的供应商续接线程。

目标供应商：${provider}
项目目录：${project_dir}
交接快照：${handoff}
当前分支：${branch}
当前 HEAD：${head}

请保留原线程的全部上下文，并先读取交接快照、AGENTS.md、docs/项目交接.md 和当前任务书。
开始任何写入前，核对工作树状态、分支、并行会话和未提交改动。
继续同一个逻辑会话，不重复已完成任务，不覆盖并行改动。
请在首条回复中确认实际供应商、模型、工作目录、分支和交接快照路径。
EOF
)"

echo "active provider: $provider"
echo "continuation handoff: $handoff"
echo "forking session: $fork_session"
if [ "$dry_run" = 1 ]; then
  echo "dry-run: codex fork -p $profile $fork_session <continuation-prompt>"
  exit 0
fi
exec codex fork -p "$profile" "$fork_session" "$prompt"
