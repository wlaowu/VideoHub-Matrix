# BUG-0002 关闭同步时误报忙碌

状态：closed；PM-20261030-001；2026-10-30。仅属于本次迁移实现，不沿用来源缺陷编号。

复现：进入新账号的默认关闭同步工作区，后台监测与手动同步查询同时发生。组合测试实际返回“正在同步，请稍候。”，预期“状态同步未开启。”。

根因：新 Monitors 无条件进入 StatusReporter.sync，虽然该方法随后检查开关并且不发送网络请求，仍短暂取得互斥锁。原 status_reporter._run 在开关关闭时直接跳过 sync。

修复：后台读取开关后仅在开启时进入同步器。未改变手动 sync 的原并发锁语义，未放宽断言。

04:13 标记 fixed 后全量回归，70 核心 + 21 原生通过，其中 `publisher::desktop::tests::desktop_activation_background_shutdown_and_identity_reopen_remain_isolated` 通过；据针对性证据改为 closed。详见 [VER-0006](../verification/VER-0006-local-ai.md)。
