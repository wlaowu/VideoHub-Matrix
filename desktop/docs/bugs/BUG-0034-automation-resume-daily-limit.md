# BUG-0034 旧上传会话绕过每日目标校验

## 信息与范围

2026-11-04，PM-20261104-001 / FEAT-0007，Codex，P1，fixed（本轮源码及固定副本通过，合并版本与真实运行待验）。影响已创建上传会话、尚未取得视频ID的成员恢复，涉及批准计划中的每日目标及跨日遗留任务。

## 复现、预期与实际

用例audit_old_resumable_session_cannot_transfer_when_today_target_is_full设置目标N=1、当日已确认上传1条，并保留一个早前创建、尚未取得视频ID的上传会话。使用真实Control Resume与10秒倒计时进入现有队列，合成Google适配器返回308表示仍需传输。

实际仍执行chunk、processing、thumbnail、publish与visibility，产生第二个视频ID。预期先核对旧会话，确认仍需上传且今日名额已满时保留等待。

## 根因与证据

[执行调度](../../crates/app-core/src/publisher/execution/automation.rs)第518至534行把已有上传会话和已知视频ID统一视为already_started，跳过每日数量校验。已有会话可能仅刚创建或尚未完成传输，仍会消费新的当日名额。

复现命令和完整操作序列保存在artifacts/resource-automation-audit-20261104/full-core-independent-target.log，测试只使用合成Google适配器。

## 状态与完成条件

缺陷待修复。区分已确认视频、结果待核对、尚需传输及后处理，在恢复旧会话时继续遵守当日名额，保留原会话与文件。覆盖跨日、N=3已上传2条、待核对会话和外部上传基线。见[VER-0033](../verification/VER-0033-resource-automation-audit.md)。

## 2026-11-04 18:22 修复与验证

保留旧会话状态查询，在新建上传及每次真正发送分块之前复核每日名额。当前会话自己的未知占位仅扣一次，其他已确认、未知及外部基线共同占额。名额已满时保留原会话并标记暂停/待有名额继续；200/201已完成回执可接续核验和后处理。原N=1已满用例与N=3已上传2条、旧会话完成回执用例均通过。

开工原5项均在正式工程再次失败，修复后原断言保持并全部通过。固定schema5副本完整221核心、57原生通过，6个既有外部用例默认忽略；完整UI253通过/4项修改前失败，额外28项针对性通过。证据归artifacts/resource-automation-fixes-20261104，详见[VER-0033修复追加](../verification/VER-0033-resource-automation-audit.md)。运行中后台仍是15:13启动版本，其他会话的schema6/发布文案增量需要按合并字节复验，当前状态保持fixed。

正常加载追加。用户要求立即生效后，新PID15412已于19:47:51从主工程编译启动，真实WebView2的Rust IPC及工作台DOM检查通过，工作区就绪且当前无后台任务。其他并行新增功能的完整回归及真实Google验收仍待完成，详见VER-0033末节。
