# PM-20261214-002 封面角标与素材去标识验收

2026-12-14，分支 `feat/monorepo-release-2.0`，HEAD `ec713bf2cf56ed8ce1da24c9ddb432b4617450ce`。门禁日志、运行输入摘要、开工脏文件清单及截图归档于 `desktop/artifacts/PM-20261214-002/`。Linux UI 使用隔离的合成 IPC 会话，Windows 原生门禁使用独立 MSVC 工作副本。

## 工程门禁

| 门禁                                                   | 实测结果                                                            | 归档日志                             |
| ------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------ |
| 仓根 `npm run check:contracts`                         | 7 组共享夹具逐字节一致                                              | `linux-contracts.log`                |
| 桌面 `format:check`、`check:docs`                      | 通过                                                                | `linux-format.log`、`linux-docs.log` |
| 桌面 `npm run build`                                   | Web 与本机 AI 两个 bundle 通过                                      | `linux-build.log`                    |
| 桌面 `npm test`                                        | 65 项通过，0 失败，0 跳过                                           | `linux-node.log`                     |
| Linux 核心 Rust `--locked`                             | 628 项通过，0 失败                                                  | `linux-rust.log`                     |
| Windows `format:rust:check`、`check:rust`、`lint:rust` | 通过，编译与静态检查带 `--locked`                                   | `windows-gates.log`                  |
| Windows `test:rust`                                    | `--locked`，核心 632 项及原生 133 项通过，0 失败，20 项既有原生忽略 | `windows-gates.log`                  |
| Linux 桌面全量 `npm --prefix desktop run test:ui`      | 691 项通过，0 失败，0 跳过                                          | `linux-playwright-final.log`         |

Rust 回归覆盖中英剧场交叉选择拒绝、频道设置持久化、手动任务与自动批次继承冻结、旧策略默认值、两阶段提示词、厂商词与短链过滤、推荐话题补足、原剧名拦截，以及中英文欢迎语首句。原生冻结 `cover_jpeg` 像素和 JPEG 摘要测试通过。`frozen-final.log` 记录 34 个文件的保全校验。

最终 Playwright 快照的 566 项输入逐字节复核通过，进程退出码为 0，`linux-playwright-final-result.json` 记录通过且失败清单为空。全量结果归档为 `linux-playwright-final-snapshot-check.log` 与 `linux-playwright-final.log`。

PM-20261214-003 在快照后更新了 `desktop/tests/ui/resource-summary.spec.ts`。将新版用例单独放入本项隔离副本运行得到 24 项通过、2 项失败。失败点是可见失焦时加载提示消失，以及后台过期后资源概览计数节点缺失。该复现记录位于 `parallel-resource-summary.log`，并行用例留在原工作树，由 PM-20261214-003 继续验收。

## 视觉验收

- 柔和浅色、深海蓝高对比、深色曜石各验证 `2560×1392 @1x`、`1280×900 @2x`、`760×560 @2x`。每组记录下拉展开、保存后选中态、资源库只读摘要，共 27 张 PNG。核验频道控件 32px 等高、单层卡片边线、键盘焦点归还、菜单边界和窄窗无横向溢出。
- `screenshots/posters/` 中 10 张 `1920×1080` JPEG 来自 Windows 原生合成测试。样张采用合成测图，覆盖九款角标和无角标。检查满幅边缘、左上角标位置和四字繁體的有效宽度、清晰度及抗锯齿边缘。`windows-samples.log` 记录专项执行结果。
- `visual-dimensions.log` 与 `visual-artifacts.sha256` 记录原始制品的分辨率和摘要，`web-design-audit.txt` 记录前端检查点。提示词以合成 AI 响应和原生回执进行核对，生成和发布验收范围为隔离环境。

[台账](../project/tasks.md) · [WORK](../worklog/WORK-20261214-cover-badge-anti-brand.md) · [日报](../project/daily/2026-12/2026-12-14.md)
