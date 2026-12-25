# BUG-0032 普通勾选框选中样式被覆盖

2026-11-04，PM-20261104-001 / FEAT-0007，Codex，P2，closed（源码与浏览器范围）。自动频道配置截图中复选框实际已选中，背景仍为白色，白色勾号不可见。

公共choice-controls.css的基础选择器含两个not，优先级高于checked背景选择器。修复将checked选择器与基础排除规则对齐，继续排除使用隐藏语义input的原switch。

新增UI用例核对checked语义与真实品牌蓝背景，浅深及全系统公共控件回归见[VER-0032](../verification/VER-0032-resource-automation.md)。截图在artifacts/resource-automation-20261104/ui-results。ui-automation-6.log的9项与ui-full-3.log的完整回归通过本分支，关闭源码与浏览器范围。真实Windows视觉仍单列。
