# BUG-0006 AI 总等待超时分类与原业务不一致

状态：closed；PM-20261030-001；2026-10-30。

核对来源 CASE-074 的 `material_process.generate` 发现，AI 600 秒总等待上限应返回 `ai_timeout`，并说明服务端可能仍在完成、继续沿用原请求编号。迁移使用共享截止时间辅助函数，误返回参考帧一类的 `step_timeout`。HTTP 自身超时原已正确区分，本缺陷仅是外层总等待。

截止时间辅助函数改为接收调用方的超时错误；AI 文案/封面使用原 `ai_timeout` 与文案，频道形象保留自己的原超时提示。暂停仍为 cancelled，原生参考帧仍为 step_timeout。补明确错误码和请求编号提示断言。

验证记录见 [WORK](../worklog/WORK-20261030-business-migration.md)；此前截止时间用例通过只证明取消时机，不能证明错误分类等价。

本批 `total_generation_deadline_and_waiting_are_cancellable` 明确断言 ai_timeout 和沿用请求编号提示，并纳入全量 76 核心 + 23 原生通过结果，见 [VER-0007](../verification/VER-0007-equivalence-audit.md)。
