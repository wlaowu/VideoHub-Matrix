# 步骤 4 批次隔离与恢复验收

2026-12-12。评审基线为 `ec713bf` 加工作区中的双剧场与步骤 1～3 改动。本轮用隔离的本地数据库、加密文件、回环 HTTP 和模拟 Google 网关记录副作用。

| 核查项               | 验收判据与用例                                                                                                                                                                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 规划                 | 新批次不包含手动断点。已占片源、上传账本与未知上传名额仍参与规划。[规划器](../../crates/app-core/src/publisher/automation/planning.rs)                                                                                                                                                   |
| 工作台只读           | 七种批次状态、旧任务缺归属字段、槽位替换、归档及证据删除分别验证。手动 IPC 拒绝时不修改任务，也不发起媒体操作。[持久归属回归](../../crates/app-core/src/publisher/desktop/tests/automation/manual_isolation.rs)                                                                          |
| 绑定已上传视频       | 核对私享视频或探测到已完成的会话，在原批次补封面、设置可见性与回读；核对之后新增上传会话数为 0。[Google 网关回归](../../crates/app-core/src/publisher/google/tests/upload_reconciliation.rs)                                                                                             |
| 空会话、远端视频缺失 | 解除后撤销审核，同时写入任务和批次。整批恢复保持待处理；原批次显式选择重试后重新批准。模拟中途失败、批次修订改变与陈旧票据。[存储恢复](../../crates/app-core/src/publisher/store/upload_recovery.rs) · [调度回归](../../crates/app-core/src/publisher/desktop/tests/automation/retry.rs) |
| 未知付费请求         | 模拟上游接收一次文案 POST 后中断。整批恢复、普通重试及失效请求号均不增加 POST，原批次对当前请求显式重试才发送第 2 次。放弃生成后保留凭据记录。[批次付费回归](../../crates/app-core/src/publisher/desktop/tests/automation/admission.rs)                                                  |
| 单频道故障           | 频道、配额或服务阻断暂停自动投递；后续未开始成员保持待执行。手动上传与历史资源发布一起暂停，保留独立下载。[流水线回归](../../crates/app-core/src/publisher/desktop/tests/automation/pipeline.rs) · [手动队列](../../crates/app-core/src/publisher/queue.rs)                              |

## 四步联合验证

步骤 1 覆盖唯一绑定和频道受众快照，步骤 2 覆盖工作台发布确认、证据删除及历史任务，步骤 3 覆盖付费生成裁决与封面恢复，步骤 4 覆盖上述隔离、暂停及原批次恢复路径。[步骤 1](VER-20261212-single-channel.md) · [步骤 2](VER-20261212-publish-confirmation.md) · [步骤 3](VER-20261212-paid-generation.md)

完整命令与计数见[四步联合验收](VER-20261212-workspace-integration.md)。[工作项](../project/PM-20261212-006-batch-recovery.md) · [实施记录](../worklog/WORK-20261212-batch-recovery.md)

### 工作台与原批次前端专项

使用独立的本地静态构建与模拟 IPC。步骤 4 直接交互 14/14 通过，覆盖六种批次状态下的只读入口、稳定态 Studio 核对、已结束成员归档、按原批次重新批准上传、按原 key 裁决付费请求和无成员标记的历史跳转。另有批次状态同步、分页、宽窄布局和原批次重试 16/16 通过。静态产物隔离了共享工作树热更新对测试中页面的影响。[工作台和原批次用例](../../tests/ui/resource-automation.spec.ts) · [编辑器用例](../../tests/ui/editor-publish-review.spec.ts) · [批次布局用例](../../tests/ui/batch-progress-layout.spec.ts)

Web TypeScript 检查与构建通过，桌面 Node 测试 59/59，共享夹具 7/7。缺少旧标记以及已被替换任务的原生归属查询均通过 Windows 回归。
