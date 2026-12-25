# BUG-0016 切页丢失任务选择与筛选

状态：closed（先修复、定向及原生复验后关闭）；优先级 P2；PM-20261030-001；发现日期 2026-10-30；执行人 Codex。

## 2026-10-30 修复与复验

新增 useWorkspaceView 状态协调，在页面上层按不透明 profile_key 保存当前任务、批量选择、搜索和筛选。切页保留，退出/换号即时清空；任务不再存在时剔除对应选择，迟到页面回调不得恢复另一个账号的状态。表单草稿与弹层仍按原生命周期处理，不保存到磁盘。

新增交互回归先重现跨页搜索为空，再验证四项保留、移除任务剔除、换号清空及同一账号退出重登也清空。全量 UI 38 项通过；真实 WebView2 隔离旧工作区认领后，跨页选择/编辑器/搜索/筛选保留及失效重登清空通过。证据 `artifacts/native-desktop/86ca10f7d47f455ebfe1a8925baac4a2/fix-result.json`、`artifacts/migration/fixes-20261030-1413/ui-green.json`；详见 [VER-0013](../verification/VER-0013-audit-fixes.md)。

## 复现与两版差异

选择一条待检查任务、勾选批量框、输入搜索词、筛选待检查，进入“我的账号”再返回“素材与任务”。原版保留当前任务、1 条批量选择、搜索词和 ready 筛选；新版当前任务变 null、批量选择清零、搜索为空、筛选回到 all。去频道页检查目标后返回同样会丢失选择，用户需要重新定位并勾选批量任务。任务磁盘数据没有丢失。

原版 account.js 的 showPage 只切换隐藏状态，app.js/workflow.js 的 selected、selectedBatch 和 DOM 输入仍存活。新版 PublisherApp.tsx 条件挂载各页，MaterialWorkspace.tsx:40 起将这些状态保存在组件内部，离页卸载即丢失。

## 证据与完成条件

原版 JSDOM 和新版 Edge/React 使用相同合成选择/筛选场景。`artifacts/migration/audit-20261030-1316/probe-summary.json` 的 origin-ui 结果保留全部四项，`ui-result.json` 的导航实验确认新版全部重置；现有 33 项 UI 测试仍通过，没有跨页状态保持断言。

原审计完成标准为同账号跨页保留、退出/换号清空、剔除无效选择；本次修复与复验见上节，原发现依据保留于 [VER-0012](../verification/VER-0012-independent-business-audit.md) / [A-02](../verification/migration-remaining-gates.md)。
