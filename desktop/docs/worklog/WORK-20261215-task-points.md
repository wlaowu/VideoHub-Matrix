# PM-20261215-004 任务工作台移除人民币折算金额

2026-12-15，Codex，P2，已完成。仅移除 YouTube 任务工作台概览积分旁的人民币金额，保留积分值、不可用状态、积分中心和结算逻辑。

分支 `feat/monorepo-release-2.0`，HEAD `84ffb3ca023c0331fa09741c9678739f8765bbb7`。开工工作树 244 条状态，两个目标文件已有未提交改动。原件和摘要保存在 `desktop/artifacts/PM-20261215-004/`，仅增量修改。

## 调整和专项验证

在 MaterialWorkspace 移除人民币换算及其标签，余额未知仍显示待同步，其他工作区维持原逻辑。原页面用例模拟 995.80 积分和 99.58 元，修改前复现多余金额，修改后精确断言卡片只有标签和积分。初次窄窗检查未考虑高度不超过 575px 时概览整体隐藏，补验 760×560 隐藏和拉高至 650px 后正常显示。

Linux Chrome 模拟桥执行 task-workspace 和 youtube-workspace-pages 两份 Playwright 用例，35 通过，0 失败、跳过及重试。浅色柔和、深海蓝高对比、深色曜石均核对 2560×1392 @1x、1280×900 @2x 和上述窄窗 @2x。证据见 `green.json`、`green-results/`、`balances.png`。桌面 build:web、Node 66 项、文档链接和格式检查通过。仅工作台展示调整，未做 Windows 实机验证。

[台账](../project/tasks.md)
