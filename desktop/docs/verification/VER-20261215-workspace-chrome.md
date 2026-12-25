# PM-20261215-002 顶栏快捷工具和侧栏账号验收

2026-12-15，Linux / Chrome，Playwright 模拟桥。依据[工作记录](../worklog/WORK-20261215-workspace-chrome.md)和[桌面基准](../ui-guide/plan-b.md)检查。证据仅保留在本机 `desktop/artifacts/PM-20261215-002/`。

## 输入与结果

- 开工摘要 `opening.sha256`，本项六个文件相对开工原件的增量 `scope.patch`。保留原有 83 个测试文件路径。并行登录页也修改了 PublisherApp，复核本项积分同步、顶栏装配和跳转逻辑均保留。
- 取包含并行登录改动的合并副本，按 `merged.sha256` 核对 569 项输入。使用独立网络命名空间运行 `npm --prefix desktop run test:ui`，仅指定输出目录和报告器。无筛选 **801 通过，0 失败，0 跳过，0 重试后通过**。见 `merged.json`、`merged.log`。
- 随后并行工作更新登录样式和两份登录测试。现场按 `live.sha256` 及 `live-after.sha256` 复核，补跑 auth-polish、youtube-card-switch 和 youtube-workspace-pages 三份完整用例，53 通过，0 失败、跳过和重试后通过。见 `live.json`。801 是合并快照的全量数。
- 现场 `npm --prefix desktop run build` 双前端构建成功，既有依赖指令警告未阻断构建。`npm --prefix desktop test` 66 通过，0 失败、0 跳过。桌面 `format:check`、`check:docs`、仓根 `npm run check:contracts` 七组和历史 34 项 SHA-256 核对均通过。日志见 `live-build.log`、`live-node.log`、`final-format.log`、`final-docs.log`、`contracts.log`、`frozen.log`。
- 现场早期并行文档格式未就绪，隔离副本曾缺少跨端链接目标，补全输入后复核。首次现场回归遇并行输入变化停止，另一次独立副本进程中断，均未作为通过依据。

## 交互与视觉

1. 鼠标或 Ctrl+K 打开跳转，搜索“代理”回到设置。上下键、回车、空结果、取消未保存提示后保留草稿均通过。头像菜单分组、收起侧栏直达积分、刷新同步、真实零值和读取失败分别覆盖。
2. 超长邮箱和超过安全整数的积分保持完整可查。608×560 展开侧栏，通知面板入窗比例从 0.854 修到 1，Esc 返回铃铛。初次失败留存 `edge.log`，修正后见 `narrow.json` 和全量报告。
3. 浅色柔和、深海蓝高对比、深色曜石均查看 2560×1392 @1x、1280×900 @2x、760×560 @2x。另以 1420×810 @2x 同数据对比 `before/` 与 `after/`，三按钮中心线一致。详见 `visual-review.md`、`merged-sheet.png`。

本次仅前端，未验证 Windows 原生 WebView2、系统缩放或真实账号网络。未变更代理逻辑、授权规则、Rust 或依赖。
