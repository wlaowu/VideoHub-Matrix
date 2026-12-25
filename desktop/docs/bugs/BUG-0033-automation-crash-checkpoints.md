# BUG-0033 自动批次崩溃后的断点状态不一致

## 信息与范围

2026-11-04，PM-20261104-001 / FEAT-0007，Codex，P1，fixed（本轮源码及固定副本通过，合并版本与真实运行待验）。复核发现两个崩溃窗口，影响批准计划中的原批次恢复。既有正常暂停测试通过，崩溃断点补测失败。

## 复现、预期与实际

用例audit_poster_checkpoint_survives_crash_before_worker_finish先创建已确认成员，按prepare_resource_assets实际方式写入cover_path，模拟工作线程结束前崩溃。工作区重开后尝试原任务，实际返回原任务资料已修改，要求结束批次。预期内部写入的海报检查点能够恢复，用户后续修改仍须保护。

用例audit_crash_after_job_complete_reconciles_batch_without_republishing在Job已持久化Done/Complete而批次成员仍Running时恢复，实际再次尝试入队，原队列以already_published拒绝，批次变为Attention。预期已核验完成的原任务被对账为完成，避免再次上传。

## 根因与证据

[资源执行](../../crates/app-core/src/publisher/execution/automation.rs)第646至655行先保存海报路径，成员指纹在第577至601行的工作结束时才更新。[恢复校验](../../crates/app-core/src/publisher/store/automation.rs)第295行比较旧指纹，将内部检查点误判为用户修改。

[执行调度](../../crates/app-core/src/publisher/execution/automation.rs)第513至543行没有先对账已完成Job，恢复逻辑将成员改为待继续后仍调用原入队流程。Job与批次完成状态分开持久化产生窗口。

artifacts/resource-automation-audit-20261104/full-core-independent-target.log包含两个明确失败。隔离副本、输入SHA、追加用例差异及源码身份由同目录保存。

## 状态与完成条件

缺陷待修复。修复后须通过海报、下载、取得视频ID及最终发布后的崩溃窗口，并继续通过用户资料修改保护、正常暂停和单次上传回归。复核总记录见[VER-0033](../verification/VER-0033-resource-automation-audit.md)。

## 2026-11-04 18:22 修复与验证

任务写入海报路径时，在同一SQLite事务更新对应运行成员的审批指纹。仅海报路径变化且其他审批资料完全一致时推进；用户导入和修改标题仍要求重新确认。已持久化Complete且视频ID、可见性及儿童设置符合本批确认的任务，在入队前对账完成，不再次调用Google。事务回滚、用户资料保护、Done之前崩溃及不一致结果留待核验均有额外回归。

开工原5项均在正式工程再次失败，修复后原断言保持并全部通过。固定schema5副本完整221核心、57原生通过，6个既有外部用例默认忽略；完整UI253通过/4项修改前失败，额外28项针对性通过。证据归artifacts/resource-automation-fixes-20261104，详见[VER-0033修复追加](../verification/VER-0033-resource-automation-audit.md)。运行中后台仍是15:13启动版本，其他会话的schema6/发布文案增量需要按合并字节复验，当前状态保持fixed。

正常加载追加。用户要求立即生效后，新PID15412已于19:47:51从主工程编译启动，真实WebView2的Rust IPC及工作台DOM检查通过，工作区就绪且当前无后台任务。其他并行新增功能的完整回归及真实Google验收仍待完成，详见VER-0033末节。
