# 弹窗隐藏节点阻断键盘循环

PM-20261106-005 / FEAT-0002，2026-11-07，Codex，P1，closed。键盘循环缺陷针对性验证完成，实际WebView2视觉沿UI工作项待验。

公共ConfirmationDialog收集全部input、button及tabindex=0作为首尾候选，包含隐藏日期输入和隐藏辅助操作。日期分段控件为首个可编辑节点、末尾包含隐藏操作时，Shift+Tab尝试聚焦隐藏按钮并阻止默认行为，焦点留在原处。

使用真实DateField、TextArea及ConfirmationDialog的隔离夹具，浅深两项均在返回按钮焦点断言失败。证据归artifacts/ui-polish-20261107-0005/red.log及red-results。日期初始焦点在该夹具由浏览器正常选择，原风险与已复现的键盘循环缺陷分别记录。

统一筛选可见、可聚焦、启用且位于有效可访问子树的节点，初始化和Tab循环使用同一组候选。尊重内层控件已处理的键盘事件，保留Esc、忙态和归还焦点。

final-regression.log共11项通过，其中两主题日期夹具验证首个日期分段、正反Tab循环、内层日历Esc、保留输入和关闭归还焦点。完整首轮560项中的公共控件与弹框用例通过，其他五项失败分别补验闭合，原始555/560结果保留。冻结输入final-check-source.json包含本公共组件最终SHA，见VER-0055。

[WORK](../worklog/WORK-20261106-ui-system-refinement.md) / [验收](../verification/VER-0055-ui-system-refinement.md)
