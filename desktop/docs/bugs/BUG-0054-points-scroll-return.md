# BUG-0054 积分中心返回丢失滚动位置

PM-20261105-001 / FEAT-0012 全量回归关联 FEAT-0011，2026-11-06，Codex，closed，针对性及最终完整463项UI回归通过。

## 复现与原因

积分明细滚动至 150px，转到任务工作台后返回，记录与页签保留但 scrollTop 变为 0。既有 publisher-billing.spec.ts 的 tabs load on demand 用例在完整和单独执行均失败。

PointsCenter 的被动 effect 在页面 DOM 卸载后保存位置，主内容高度已变化，读取到已被钳回 0 的位置。采用 layout effect 在 DOM 拆除前保存，原会话代次和下一帧恢复机制保留。

## 验证

artifacts/unified-source-cleanup-20261106/ui-full-3.log 与 ui-failure-isolation-4.log 为失败，ui-failure-fixes-6.log 同一断言通过。最终完整回归归[VER-0050](../verification/VER-0050-unified-source-cleanup.md)。后续页面自持滚动状态须在布局拆除前取值，不能依赖拆除后的容器高度。

2026-11-06 02:52收口，ui-full-final-8.log保留完整463项通过，固定输入为ui-fixed-input-7.json；最后局部补验及源码身份见VER-0050。
