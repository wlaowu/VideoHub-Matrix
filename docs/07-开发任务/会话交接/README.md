# Codex 供应商切换与会话续接

## 目标

OpenAI 和 DoumVips 的 Codex 线程按供应商固定。切换供应商时保留原线程，并使用 Codex 原生 `fork` 创建目标供应商续接线程。项目状态通过 Git、任务书和交接快照连续传递。

## 命令

普通切换新会话默认供应商。

```bash
codex-switch doumvips
codex-switch openai
```

从一个已有线程创建另一供应商的续接线程。

```bash
codex-switch openai --fork <SESSION_ID> --project /opt/VideoHub-Matrix
codex-switch doumvips --fork <SESSION_ID> --project /opt/VideoHub-Matrix
```

`--fork` 会执行以下操作。

1. 保留原线程和原供应商。
2. 读取当前项目 Git 分支、HEAD 和工作树状态。
3. 在 `~/.codex/session-handoffs/` 生成本地交接快照。
4. 使用 Codex 原生 `fork` 继承原线程完整上下文。
5. 使用目标供应商 profile 启动续接线程。
6. 要求新线程先读取交接快照、AGENTS.md、项目交接和任务书。

## 工作树规则

- 同一个逻辑会话同一时间只能有一个写入线程。
- 切换供应商前先暂停原线程写入。
- 原线程保留为历史，不删除、不覆盖。
- 续接线程复用原任务范围和工作树，先核对分支、HEAD 和未提交改动。
- 供应商切换不会自动提交、推送、合并或清理工作树。
- 真实供应商以 Codex 界面底部显示为准，标题只用于识别。

## 交接快照

交接快照不进入 Git，也不保存 Token。它只记录项目路径、逻辑会话 ID、分支、HEAD、工作树状态、差异摘要和续接规则。

项目长期信息仍然写入以下文件。

- `docs/项目交接.md`
- `docs/07-开发任务/tasks.md`
- `docs/07-开发任务/01-并行任务状态与依赖清单.md`
- 对应任务书和交付报告

## 当前逻辑会话

| 逻辑会话 | 角色 | 当前用途 |
| --- | --- | --- |
| 会话-4 | Server | 服务端开发和服务端任务交付 |
| 会话-5 | Desktop | 桌面端开发和桌面任务交付 |
| 会话-9 | 审计 | 已完成与待验收功能认证，默认只读 |

会话 4、5 的供应商续接必须遵守原任务分支和工作树边界。会话 9 发现缺陷时，按验收规范短期调度原开发会话整改。
