# PM-20261214-006 账号与授权及积分中心验收

2026-12-14，分支 `feat/monorepo-release-2.0`，HEAD `84ffb3ca023c0331fa09741c9678739f8765bbb7`。桌面工作树与固定测试副本使用相同的 984 项运行输入。日志、摘要及截图位于 `desktop/artifacts/PM-20261214-006/`。

## 工程门禁

| 命令或范围                                | 实测结果                      | 证据                 |
| ----------------------------------------- | ----------------------------- | -------------------- |
| `npm run check:contracts`                 | 7 组共享夹具逐字节一致        | `contracts.log`      |
| `npm --prefix desktop run format:check`   | 通过                          | `format-final.log`   |
| `npm --prefix desktop run check:docs`     | 维护链接 0 错误               | `docs-final.log`     |
| `npm --prefix desktop run build`          | Web 与本机 AI bundle 构建通过 | `build.log`          |
| `npm --prefix desktop test`               | 65 项通过，0 失败，0 跳过     | `node.log`           |
| Web TypeScript `--noEmit`                 | 通过                          | `types.log`          |
| Playwright 四个关联规格                   | 45 项通过，0 失败，0 跳过     | `ui-specialized.log` |
| 无筛选 `npm --prefix desktop run test:ui` | 709 项通过，0 失败，0 跳过    | `ui-full.log`        |

全量命令退出码为 0，测试序号完整覆盖 1 至 709，`ui-full-result.json` 中失败清单为空。`ui-full-summary.json` 记录全量中四个相关测试文件的计数，分别为通用账号 17 项、设置账号 2 项、YouTube 账号切换 9 项及两页工作区 17 项。

专项覆盖账号刷新、退出登录、修改密码验证和焦点归还、退出其他设备、余额查询失败时流水仍可用，以及游标翻页失败保留当前页、重试和向前翻页。流水直接展示完整单号、金额、当时汇率与有符号积分，错误提示屏蔽内部地址。通用账号、应用设置账号与 YouTube 导航切换规格也通过。

三主题的账号与账本正常流程未观察到页面异常、控制台错误或非预期的网络失败。诊断复跑见 `ui-browser-diagnostics.log`。

原账号样式前 12,376 字节通过 `cmp`。保护清单覆盖 267 项 Rust、锁文件和 Web 接口，34 项冻结文件再次验证通过。开工摘要见 `dirty-before.tsv`。查阅 `account-legacy-prefix.log`、`protected-final.log` 和 `frozen-final.log` 可复核原字节。

## 视觉与无障碍

柔和浅色、深海蓝高对比、深色曜石各覆盖 `2560×1392 @1x`、`1280×900 @2x` 与 `760×560 @2x`，每组归档账号、积分空态及有流水三张原始 PNG，共 27 张。物理像素与文件摘要见 `screenshots-dimensions.tsv`、`screenshots.sha256`。截图在 Linux Chrome 中使用模拟桌面 IPC 和合成账号、账务数据。

核验面包屑、页标题与卡片左缘对齐，常规视口两张账号卡等宽并排，窄窗单列。积分三格均为 74px，常规视口为一条横向指标舱。流水表头高 36px，五列标题与对应首行数据的文字左缘一致。空态直接呈现在单层圆角卡内，指标无静态折线。三个视口均无页面级横向溢出，流水自身的可滚动区域可用键盘聚焦。

另保留 9 张 `760×560 @2x` 滚动补图，核验设备列表、积分空态和完整流水从首屏下方可滚动进入视口。补图与空态、流水内容的视口内断言见 `screenshots/narrow-scrolled/` 和 `ui-narrow-scrolled.log`。

[台账](../project/tasks.md) · [WORK](../worklog/WORK-20261214-account-points-streamline.md) · [日报](../project/daily/2026-12/2026-12-14.md)
