# PM-20261214-007 资源库一体化与高密度片源卡验收

2026-12-14，分支 `feat/monorepo-release-2.0`，HEAD `84ffb3ca023c0331fa09741c9678739f8765bbb7`。开工摘要、静态门禁、985 项 Playwright 运行输入与原始截图见 `desktop/artifacts/PM-20261214-007/`。

## 工程门禁

| 命令或范围                                | 结果                       | 证据               |
| ----------------------------------------- | -------------------------- | ------------------ |
| `npm run check:contracts`                 | 7 组共享夹具逐字节一致     | `contracts.log`    |
| `npm --prefix desktop run format:check`   | 通过                       | `format-final.log` |
| `npm --prefix desktop run check:docs`     | 维护链接 0 错误            | `docs-final.log`   |
| `npm --prefix desktop run build`          | Web 与本机 AI bundle 通过  | `build-final.log`  |
| `npm --prefix desktop test`               | 65 项通过，0 失败，0 跳过  | `node.log`         |
| Web TypeScript `--noEmit`                 | 通过                       | `types-final.log`  |
| 无筛选 `npm --prefix desktop run test:ui` | 723 项通过，0 失败，0 跳过 | `ui-full.log`      |

全量退出码为 0，执行序号完整覆盖 1 至 723，`ui-full-result.json` 的失败清单为空。六个相关规格在全量中共通过 189 项，包含目录 41 项、缓存 7 项、视图 22 项、概览 26 项、自动批次及直发 83 项、角标策略 10 项。逐文件计数见 `ui-full-summary.json`。

## 行为与保护

- 首屏仅请求目录数据，三张榜单按需各读一页。20 项分页、真实尾页、目录回切保留查询、增长观察不足一分钟、榜单失败保留原有效数据与后续到期撤显均有浏览器断言。
- 卡片点击直接建立手动任务并入队，随后可原位进入关联任务。缺少绑定或剧场时提供对应设置入口，入队失败后从详情复用已建立的任务。自动批次保留原准备、确认、暂停、继续、结束和恢复用例。
- 503 项保护清单覆盖资源契约、租期钩子、两端契约、Rust 与锁文件。开工后的 83 个测试文件路径与原清单一致。资源详情继续同时核验可见状态及真实内容，隐藏来源链接、频道与原视频 ID，并保留焦点回到触发按钮。

## 视觉与无障碍

柔和浅色、深海蓝高对比、深色曜石分别覆盖 `2560×1392 @1x`、`1280×900 @2x`、`760×560 @2x`。每个组合校验全部片源首屏、总播放榜、近 7 天飙升与精简资源详情。门禁用 Linux Chrome、模拟桌面 IPC 及合成账号和封面占位。

几何断言覆盖面包屑、标题与三层内容的左缘，74px 指标舱、42px 手动策略条、44px 目录顶栏、2px 标签底线、31px 筛选和 28px 发布按钮。榜单角标位于 16:9 暗房封面上，卡片日期按本地日期一行显示，窄窗及桌面缩放无页面级横向溢出。

共留存全量运行产出的 36 张原始 PNG，包含 1280×900 首屏的完整首排卡片，以及 760×560 首屏的海报。三主题另保留 6 张窄窗滚动补图，显示完整卡片操作和飙升指标。补图复跑检查了浏览器控制台、页面异常和网络请求失败，见 `ui-narrow-scrolled.log`。物理像素与文件摘要见 `screenshots-dimensions.tsv` 和 `screenshots.sha256`。

[台账](../project/tasks.md) · [WORK](../worklog/WORK-20261214-resource-library-streamline.md) · [日报](../project/daily/2026-12/2026-12-14.md)
