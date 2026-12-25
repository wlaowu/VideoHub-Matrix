# PM-20261214-004 服务连接入口验收

2026-12-14，分支 `feat/monorepo-release-2.0`，HEAD `ec713bf2cf56ed8ce1da24c9ddb432b4617450ce`。运行输入、原规格、日志和截图归档于 `desktop/artifacts/PM-20261214-004/`。

## 门禁

| 门禁                                      | 实测结果                   | 日志                     |
| ----------------------------------------- | -------------------------- | ------------------------ |
| 仓根 `npm run check:contracts`            | 7 组共享夹具逐字节一致     | `contracts.log`          |
| 桌面 `format:check`、`check:docs`         | 通过                       | `format.log`、`docs.log` |
| 桌面 `npm --prefix desktop run build`     | Web 与本机 AI 构建通过     | `build.log`              |
| 桌面 `npm --prefix desktop test`          | 65 项通过，0 失败，0 跳过  | `node.log`               |
| 发布工作区和应用设置专项 UI               | 25 项通过，0 失败，0 跳过  | `ui-specialized.log`     |
| 无筛选 `npm --prefix desktop run test:ui` | 699 项通过，0 失败，0 跳过 | `ui-full.log`            |

全量进程退出码为 0，`ui-full-result.json` 记录通过且失败清单为空。986 个固定输入与验收时工作树逐字节一致，见 `full-ui-inputs-current.log`。

专项分别验证左侧服务入口与双通道，应用设置四项，Ctrl+K 唯一服务结果、焦点和跳转，以及后台错误横幅的引导文案、通知跳转、面包屑和侧栏当前标记。离开时可取消保留草稿、可放弃返回设置页，后台任务运行时保存不可用。以开工源码运行唯一入口用例，准确命中第五个设置按钮的回归断言。

## 视觉与保护

- 柔和浅色、深海蓝高对比、深色曜石各覆盖 `2560×1392 @1x`、`1280×900 @2x`、`760×560 @2x`。应用设置与服务连接各九张原始 PNG。逐项检查标题和面包屑对齐，32px 设置页签与字段，单层卡片和窄窗布局。图片保存到 `screenshots/`，校验记录见 `visual-dimensions.log` 与 `visual-artifacts.sha256`。
- 验证采用 Linux Chrome 隔离模拟桌面 IPC。开工冻结夹具、资源库与历史交接文件的字节核对记录分别位于 `frozen-final.log` 与 `protected.log`。前端可访问性核对见 `web-design-audit.txt`。

[台账](../project/tasks.md) · [WORK](../worklog/WORK-20261214-decouple-service-connections.md) · [日报](../project/daily/2026-12/2026-12-14.md)
