# 任务详情红框专项验收

2026-12-13，分支 `feat/monorepo-release-2.0`，基线 `ec713bf2cf56ed8ce1da24c9ddb432b4617450ce`。施工前逐文件摘要及验收输入位于 `desktop/artifacts/PM-20261213-006/`。[台账](../project/tasks.md) · [实施记录](../worklog/WORK-20261213-detail-redbox.md)

## 门禁结果

| 命令                                                       | 结果                                                        |
| ---------------------------------------------------------- | ----------------------------------------------------------- |
| `npm run check:contracts`                                  | 7 组逐字节一致                                              |
| 桌面 `format:check`、`check:docs`、`build:web`、`build:ai` | 通过                                                        |
| `npm --prefix desktop run test`                            | 红框验收快照 62 通过，当前工作树补验 64 通过，均为 0 失败   |
| 无筛选 `npm --prefix desktop run test:ui`                  | 675 通过，0 失败，0 跳过                                    |
| Windows `format:rust:check`、`check:rust`、`lint:rust`     | 通过                                                        |
| Windows `test:rust`                                        | 核心 622 通过，原生 130 通过，0 失败。20 项沿用原有忽略标记 |

Windows 检查、Clippy 和测试均经项目 Cargo 包装器执行 `--locked`，Rustfmt 使用项目的格式门禁入口。Windows 证据为 `windows-native-gates.log` 与 `windows-rust-inputs.sha256`。

全量回归使用冻结的红框验收快照，见 `linux-playwright-gates.log` 与 `linux-playwright-inputs.sha256`。外层工具会话回收后，Playwright 进程独立跑完并写出 `linux-playwright-result.json`，状态为 `passed`，失败用例列表为空。并行样式更新后的共享前端补跑详情、过程列和三主题视觉用例，8 通过，0 失败，见 `linux-integration-final.log`。34 份冻结输入复核见 `frozen-final.log`。

## 专项检查

- 存量暂停任务保留原片侧标题和剧照，成品栏标题留空及显示 `0 / 100`，关闭详情零写入。列表回到 `1/6 片源准备`。自动批次旧成员在只读成品栏显示待生成。
- 未生成封面不出现重绘、导入或补图入口。已有封面维持重绘与导入，上传锁定继续拦截改动。未决付费恢复路径另有回归。
- 签名 WebP/JPG 降级只处理 404，核对 `maxresdefault` 到 `sddefault.jpg`、`hqdefault.jpg` 的完整请求顺序以及较小 WebP 直接换标准 JPG。Windows 本地套接字覆盖代理端口拒绝连接和 HTTP 407。
- 线上原海报、四层繁體文案、16:9 成品与发布终态使用模拟媒体、AI 和上传适配器验证。Windows 原生图片测试用有效图像核对实际 1920×1080 满幅与四种角标像素。

## 视觉核验

浅色柔和、深海蓝高对比和曜石深色各检查待生成和已生成。三套主题共 30 张截图，包含 `2560×1392`、`1280×900` 原像素和 `1280×900`、`760×560` 的 @2x。两张海报槽同宽且保持 16:9，宽屏槽为 `439×246.94` CSS 像素，基准窗为 `437×245.81`。宽屏左栏为 264px，导航为 13px、行高 36px。普通窗的两栏分割线均落在第 70 像素行，包含 1px 窗框时 DOM 底边坐标为 71px。截图、像素尺寸清单和计算几何位于证据目录。
