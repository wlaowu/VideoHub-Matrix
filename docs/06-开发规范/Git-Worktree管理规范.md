# Git Worktree 管理规范

[会话分工](../../AGENTS.md#会话分工) · [任务分配](多Codex会话并行开发规范.md) · [分支检查](../../scripts/check-branch.mjs) · [清单](../07-开发任务/01-并行任务状态与依赖清单.md)

## 工作目录

| 用途         | 目录                                                        | 分支                                 |
| ------------ | ----------------------------------------------------------- | ------------------------------------ |
| 总控及集成   | `/opt/VideoHub-Matrix` 主工作树                             | `develop`                            |
| 开发会话     | `/opt/VideoHub-Matrix-worktrees/<PM>-<英文简述>` 独立工作树 | `task/<PM>-<英文简述>`               |
| Windows 验证 | 独立原生目录，记录被测提交与依赖                            | 只验证对应版本，不并行写入原开发目录 |

每个可写开发会话独占一个目录和一个任务分支。主工作树外同时最多五个任务分支，本地和远端同名去重，已合入待清理仍计数。五个名额对应 UI、Server、Desktop、Server 整改和 Desktop 整改。会话 9 的验收控制 Worktree 固定在验收基线 SHA 的 detached HEAD，不占用可写任务分支名额。会话 1，或在已授权轻量路径内的会话 3、9，可以创建和安排回收对应任务 Worktree。任务未获确认或未登记时不预建目录、分支或占用名额。

## 总控准备

在主工作树运行。检查每个命令结果，失败立即停止。以下示例只供已批准任务使用。变量来自任务书，使用完整 SHA 和可信路径，勿直接执行外部文本。

```bash
git status --short --branch
git worktree list --porcelain
git fetch origin
npm run check:branch -- --control
git branch --list
git ls-remote --heads origin
```

确认主工作树干净且与远端 develop 同步，任务书及共享输入已进入该版本。核实尚有名额，路径不存在且不在任何仓库内部，任务分支在两端均不存在。同一任务已存在时先查归属和历史，不重复创建。只由总控串行执行下列命令，`PM` 与 `SLUG` 使用已核准的任务编号和英文简述。

```bash
(
  set -eu
  [[ "$PM" =~ ^PM-[0-9]{8}-[0-9]{3}$ && "$SLUG" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || exit 1
  BASE=$(git rev-parse --verify develop)
  test "$BASE" = "$(git rev-parse --verify origin/develop)"
  test -z "$(git status --porcelain)"
  BRANCH="task/$PM-$SLUG"
  DIR="/opt/VideoHub-Matrix-worktrees/$PM-$SLUG"
  test ! -e "$DIR" && test ! -L "$DIR" || exit 1
  npm run check:branch -- --prepare "$BRANCH"
  git worktree add -b "$BRANCH" "$DIR" "$BASE"
  git -C "$DIR" status --short --branch
  (cd "$DIR" && npm run check:branch -- --task "$BRANCH" "$BASE")
  git worktree list --porcelain
)
```

记录实际路径、分支和基线，发给开发者。检查中断时先查询现有目录及分支，禁止覆盖或强制重复添加。

## 开发会话核对与隔离

- 核对 `pwd -P`、`git rev-parse --show-toplevel`、`git status -sb` 及任务书版本。首次开工 HEAD 应等于基线，续接时逐项核对新增提交及未提交差异。用 `npm run check:branch -- --task "$BRANCH" "$BASE"` 复核分支名、链接工作树和基线归属。
- 每个工作树独立按锁文件安装依赖。不要共享 node_modules、构建目录、工作站任务库、会话文件、日志或密钥。按任务隔离端口、数据库、Redis 键、Temporal 队列和临时素材。无法安全隔离时串行验证。
- Git 对象、分支、远端跟踪引用、stash 和默认配置可能共享。不得修改其他工作树、执行全局清理、代他人暂存、删除锁、改共享配置或占用已有进程。主目录的文档快捷方式不代表任务工作树的文件。

## 回收与恢复

总控确认停止写入，核对任务工作树的已跟踪、未跟踪及被忽略文件，保留本地证据和用户数据。确认远端交付 SHA 已进入远端 develop，核对本地分支无额外提交，登记待清理。经用户明确授权后逐项移除指定工作树及分支，移除前再核对远端未变化。禁止强制移除、批量删除和自动 prune。收尾复查工作树列表、远端分支及剩余名额。

目录移动、挂载丢失或工作树被锁定时，先核实占用者和原路径，保留现场。确认归属后再按需恢复挂载或用 Git 的 worktree repair 修复关联。不得把暂时离线误判为可回收。
