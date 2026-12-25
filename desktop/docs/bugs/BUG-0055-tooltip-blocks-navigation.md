# BUG-0055 文本提示遮挡相邻导航

PM-20261105-001 / FEAT-0012 全量回归关联 FEAT-0002，2026-11-06，Codex，closed，针对性及最终完整463项UI回归通过。

## 复现与原因

资源精选页经过浅深主题及 1920/1280/760 宽度切换后，资源库提示层仍可能位于任务工作台按钮上方，Playwright 正常点击持续被 tooltip 拦截。完整及单独执行 resource-discovery.spec.ts 的精选双栏用例均复现。

提示内容是字符串且没有交互操作，覆盖层却参与命中测试。为共用 ui-tooltip 设置 pointer-events 为 none，按钮、键盘描述与 Escape 原行为保留。首次尝试仅在 pointerleave 收起仍复现，已撤回该尝试。

## 验证

ui-full-3.log、ui-failure-isolation-4.log、ui-failure-fixes-6.log 保留失败。ui-tooltip-fix-7.log 同一宽度/主题和导航断言通过。证据目录为 artifacts/unified-source-cleanup-20261106。最终完整回归归[VER-0050](../verification/VER-0050-unified-source-cleanup.md)。文本补充层不承担操作，也不能阻挡被覆盖的业务控件。

2026-11-06 02:52收口，ui-full-final-8.log保留完整463项通过，固定输入为ui-fixed-input-7.json；最后局部补验及源码身份见VER-0050。
