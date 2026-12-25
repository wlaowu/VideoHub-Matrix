# BUG-0035 重启把未核验上传回填为已确认

## 信息与范围

2026-11-04，PM-20261104-001 / FEAT-0007，Codex，P2，fixed（本轮源码及固定副本通过，合并版本与真实运行待验）。影响取得视频ID后、频道归属回读前崩溃的上传记录。

## 复现、预期与实际

用例audit_restart_preserves_unverified_upload_as_unknown_until_channel_readback按上传器实际顺序写入youtube_id和Uploaded阶段，尚未执行频道回读及record_uploaded。重启前账本显示已上传0、待核对1。重开工作区后变为已上传1、待核对0，期间没有任何Google查询。

预期保留待核对状态，核验完成后再转换已确认上传，避免用本机历史时间替代新的受信上传记录。

## 根因与证据

[上传器](../../crates/app-core/src/publisher/google/upload.rs)先保存视频ID，随后查询频道归属，再写确认账本。[恢复逻辑](../../crates/app-core/src/publisher/store/automation.rs)第544至553行仅检查youtube_id非空，并从Uploaded历史阶段取本机时间插入账本，丢失确认边界。

失败证据为artifacts/resource-automation-audit-20261104/full-core-independent-target.log，对应重开用例。原205项测试中的未核验计数只覆盖重启前状态。

## 状态与完成条件

缺陷待修复。新任务的未确认上传与历史日期缺失记录分别恢复，核验前保持占位，取得确认后只计一次，跨日保持一致。见[VER-0033](../verification/VER-0033-resource-automation-audit.md)。

## 2026-11-04 18:22 修复与验证

当前schema5工作区重开时停止根据视频ID及本机Uploaded历史推定已确认上传。旧schema迁移的历史ID作为日期未知基线导入，当前上传只有在Google频道回读通过后写入确认账本。重开前后未知占位、已确认记录、两次回读幂等及旧schema本机历史均有回归。旧版本已写入账本的记录缺少验证来源，仍需实际频道核对。

开工原5项均在正式工程再次失败，修复后原断言保持并全部通过。固定schema5副本完整221核心、57原生通过，6个既有外部用例默认忽略；完整UI253通过/4项修改前失败，额外28项针对性通过。证据归artifacts/resource-automation-fixes-20261104，详见[VER-0033修复追加](../verification/VER-0033-resource-automation-audit.md)。运行中后台仍是15:13启动版本，其他会话的schema6/发布文案增量需要按合并字节复验，当前状态保持fixed。

正常加载追加。用户要求立即生效后，新PID15412已于19:47:51从主工程编译启动，真实WebView2的Rust IPC及工作台DOM检查通过，工作区就绪且当前无后台任务。其他并行新增功能的完整回归及真实Google验收仍待完成，详见VER-0033末节。
