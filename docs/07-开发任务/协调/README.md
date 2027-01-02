# 多会话协调数据

本目录是多会话协作的机器可读控制面。它和 Markdown 任务书互相引用，不能替代任务书、交付报告或人工验收。

## 文件

- `task-manifests.json` 记录每个 PM 的角色、基线、分支、Worktree、允许路径、依赖和状态。
- `merge-queue.json` 记录总控准备合流的顺序、依赖和提交 SHA。
- `manifest.schema.json` 和 `merge-queue.schema.json` 是字段约束说明。

仓根命令：

```bash
npm run check:coordination
npm run check:coordination -- --git
npm run check:workspace
```

## 状态

```text
planned → ready → active → frozen → tested → accepted → queued → merged → retired
```

`active`、`ready`、`testing`、`acceptance` 和 `remediation` 任务参与路径冲突检查。`frozen` 表示旧 Worktree 被保留用于交接或证据，不代表当前最新基线。

## 规则

1. 只有会话 1 可以修改注册表和合流队列。会话 9 可以在会话 1 签发的验收任务包内生成验收证据和子任务提案，不能直接改主树控制面。
2. `baseSha` 是开发任务的父基线。`candidateSha` 是验收和整改使用的冻结版本。整改任务必须填写 `parentCandidateSha`。会话 9 的 `acceptance` 清单可以把 `branch` 写成 `null`，表示 detached 验收 Worktree，但必须填写 `candidateSha`。
3. `allowedPaths` 是任务允许读取和修改的范围，`exclusivePaths` 是同批次唯一写入范围。活动任务的 exclusive 路径重叠会阻断检查。
4. 分支必须包含 PM 编号。角色会话可以长期存在，任务分支不能跨 PM 复用。
5. 合流前先运行 `npm run check:coordination -- --git`，再运行端内和跨端测试。

## 当前登记

当前长期角色 Worktree 记录为 `frozen`，因为它们保留历史基线，尚未接收新的活动 PM。它们不应被自动快进到当前 `develop`。
