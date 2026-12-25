# PM-20261214-005 一页式应用设置验收

2026-12-14，分支 `feat/monorepo-release-2.0`，HEAD `ec713bf2cf56ed8ce1da24c9ddb432b4617450ce`。输入摘要、开工 UI 原件、日志与图像保存在 `desktop/artifacts/PM-20261214-005/`。

## 工程门禁

| 命令                                      | 实测结果                   | 证据                     |
| ----------------------------------------- | -------------------------- | ------------------------ |
| `npm run check:contracts`                 | 7 组共享夹具逐字节一致     | `contracts.log`          |
| 桌面 `format:check`、`check:docs`         | 通过                       | `format.log`、`docs.log` |
| 桌面 `npm --prefix desktop run build`     | Web 与本机 AI bundle 通过  | `build.log`              |
| 桌面 `npm --prefix desktop test`          | 65 项通过，0 失败，0 跳过  | `node.log`               |
| Web TypeScript `--noEmit`                 | 通过                       | `ts-typecheck.log`       |
| 无筛选 `npm --prefix desktop run test:ui` | 709 项通过，0 失败，0 跳过 | `ui-full.log`            |

全量运行的退出码为 0，`ui-full-result.json` 的失败清单为空。固定副本与工作树的 984 项运行输入逐字节一致，见 `full-ui-snapshot.log` 与 `full-ui-current.log`。

回归覆盖主题即时保存、保存失败保留原主题、代理校验及草稿、存储复制和长路径、底卡版本重试、下载进度与安装前的草稿保护、诊断范围及导出失败重试。快捷跳转可按保存位置或代理搜索。760×560、608×620 窄窗及 125% 缩放在专项中验证了画布边界。设置持久化契约、Rust、锁文件、7 组冻结共享夹具与强制更新准入的保护记录见 `protected-final.log`、`frozen-final.log` 和 `mandatory-unchanged.log`。

## 视觉与无障碍

三主题覆盖 `2560×1392 @1x`、`1280×900 @2x`、`760×560 @2x`。每组保留正常态、代理草稿和诊断弹窗，共 27 张原始 PNG。核验顶栏分割线 `y = 70px`，面包屑、18.5px 标题与左卡左缘对齐，1px 单层边界、12px 圆角和 32px 核心控件。窄窗通过画布纵向滚动访问下方卡片。回归使用 Linux Chrome 模拟桌面 IPC，图像尺寸及摘要见 `visual-dimensions.log` 和 `visual-artifacts.sha256`。

[台账](../project/tasks.md) · [WORK](../worklog/WORK-20261214-application-settings-streamline.md) · [日报](../project/daily/2026-12/2026-12-14.md)
