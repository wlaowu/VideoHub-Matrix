# 发布确认与工作台入口精简实施记录

2026-12-12，仓库 `/opt/VideoBuddy-YouTube`，分支 `feat/monorepo-release-2.0`，HEAD `ec713bf2cf56ed8ce1da24c9ddb432b4617450ce`。本轮授权为步骤 2，文档分工包括基线登记、只读源码审查和验收回填。付费请求重发、封面生成和自动批次恢复归后续步骤。[工作项](../project/PM-20261212-003-publish-confirmation.md)

## 接手基线

接手时对 133 个已修改或未跟踪的文件逐一计算 SHA-256，涉及双剧场、步骤 1 和服务端。清单位于本机 `/tmp/vb-step2-fca6carv/baseline.sha256`，清单 SHA-256 为 `619c931cc0d0fd7a211902a72283557f9bb037e18cf204c822b27cfa38fbc454`。后续验收另记运行时的工作树身份。

## 发布入口审查

- 工作台单条与批量、详情页共用的 `prepareTaskForUpload` 可能保存编辑、解归档、执行 `review_cleanup / use_original` 或补写授权与受众。取消验收应比较数据库字段，归档旧任务还应比对归档标记。
- `desktop.rs::run_job_scoped` 允许省略 scope；`run_batch` 没有 scope 入参。`queue.rs::batch` 的 Resume 会从任务读取上次动作。新手动上传需统一确认；真正已冻结上传会话的恢复仍需独立验证。
- 资源详情曾直接发 `PublishCleaned`，Rust 分支自行提交 `ResourcePublish`。`PublishOriginal` 仅恢复匹配已有请求的历史任务，但仍能自行入队。UI 隐藏后，还要检查两个 IPC 的可达行为。普通 `save_job` 对受众、rights、reviewed 的写入也应覆盖。
- 新确认要在一次事务中提交批准与队列记录。测试应模拟同路径换图、第二项失败、会话切换和确认重放，并读取队列与数据库。批次自己的已确认执行及上传恢复逻辑属于既有路径。
- `choose_local_video_directory` 仍能先写入目录再扫描。2.0 的旧导入控制应在打开系统选择器前生效，并保留找回旧文件的入口。

## 测试交接

优先更新 `publish-preflight.spec.ts` 旧代签调用序列、`task-workspace.spec.ts / workflow.spec.ts` 中上传走旧队列的断言、`resource-automation.spec.ts` 中资源抽屉的两种直接发布。按工作区类型区分旧 UI 用例，保留共享词库、模板页和历史任务恢复测试。[验收矩阵](../verification/VER-20261212-publish-confirmation.md)

## 实施与验收

单条和批量发布共用 `preview_task_publish` 与 `confirm_task_publish`。预览读取当前成品，详情有未保存编辑时先提示保存。最终确认在持有会话和队列锁期间，在一个 SQLite 事务中重新校验所选任务、批准并登记入队。每次成功入队更新持久标识，暂停后重放旧确认也会失败。

2.0 资源抽屉保留入库与查看任务，工作台保留文件定位与删除失败重试。任务详情按草稿状态提供文字核对、历史空受众采用和关键词超限裁剪；上传断点沿用原目标与冻结设置。文字核对也在同一事务中写入任务与草稿，覆盖旧版手改后缺少清理报告和素材模式标记的记录。修复了文案预览失败时的反馈与键盘重试问题。详细门禁结果见[验收记录](../verification/VER-20261212-publish-confirmation.md)。
