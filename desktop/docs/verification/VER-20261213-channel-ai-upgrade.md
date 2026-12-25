# 发布频道与 AI 两阶段引擎验收

2026-12-13，PM-20261213-001。验证使用合成频道、任务、海报、隔离工作区和回环服务。[工作记录](../worklog/WORK-20261213-channel-ai-upgrade.md)

| 范围              | 结果                                                                                                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 开工字节与依赖    | 454 条已有增量逐文件登记。七组共享夹具通过仓根逐字节检查，34 项冻结输入摘要复核一致。Cargo 清单和锁文件保持原字节。                                                                                                                               |
| Linux 工程        | Prettier、文档链接、Web 构建、本机 AI 构建和 Node 60 项通过。Web 和 AI 构建保留第三方 Radix 模块指令提示。                                                                                                                                        |
| Windows 原生 Rust | 在独立 MSVC 工作树通过 `format:rust:check`、`check:rust`、`lint:rust`、`test:rust`，构建相关 Cargo 调用带 `--locked`。615 项核心、128 项原生壳通过，20 项沿原配置忽略。PNG/JPEG 原夹具与 Windows DPAPI、FFmpeg 和回环 HTTP 原生路径均有测试接收。 |
| 两阶段生成        | Rust 断言涵盖多模态请求结构、来源声明剥离、繁体归一、英文封面短词、四层简介字段落位、渲染预算、关键词防重预算和原付费请求恢复。满幅海报测试检查四款角标、1920×1080 成品、边缘像素和 2 MB 体积上限。                                               |
| 频道与资源专项    | Linux Chromium 34 项、Windows Edge 33 项通过。覆盖绑定和重授权、折叠历史、前缀归一化回读、范围校验、热度与新片联动、可见性保存、剧场确认、离开拦截、批次冻结规则和简介字节预算。                                                                  |
| Plan B 截图       | 两个平台各 16 张 @2x，覆盖浅色柔和、深海蓝高对比、深色曜石及 1280×900、1024×720、760×560 视口。核对同排双卡、窄窗堆叠、托盘边线、对齐、键盘焦点和窗口横向溢出。                                                                                   |
| 首轮 Playwright   | 隔离首轮执行 728 项，529 项通过、199 项失败，使用 5 个工作进程和 12 秒诊断超时。其后针对变更入口修订并复验上述专项。工作台品牌像素在专项重跑中通过，旧频道形象面板在当时仍指向已退役入口。                                                        |

项目源工作树中的四处并行 Rust 文件只在验证副本中经 rustfmt 调整行形。副本和工作树的差异核对为换行和缩排，工作树保留开工或并行编辑的原字节。`resource_library.rs` 在工作树延续 CRLF，已逐行与副本核对。Chrome 与 Edge 截图覆盖浏览器视口，线上 Relay 计费生成和日常账户真实发布未执行。

证据保存在工作树的 `desktop/artifacts/PM-20261213-001/`。其中 `dirty-before.tsv`、`frozen-before.sha256` 和 `source-final.tsv` 记录源码与夹具身份，`screenshots.tsv` 记录 PNG 尺寸与摘要。命令日志见 `windows-gates-final.log`、`ui-release-targeted.log`、`ui-edge-final.log`、`ui-isolated-first.log` 和 `ui-current-blockers.log`。

## 节奏 B 最终门禁

| 门禁               | 结果                                                                                                     | 证据                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 仓根契约           | 7 组双端共享夹具逐字节一致                                                                               | `rhythm-b-contracts.log`                                                             |
| 桌面格式与文档     | Prettier 全部匹配，当前维护链接 0 错误                                                                   | `rhythm-b-format-check.log`、`rhythm-b-docs.log`                                     |
| Web 与本机 AI 构建 | 两个生产构建通过                                                                                         | `rhythm-b-build-web.log`、`rhythm-b-build-ai.log`                                    |
| Node 单测          | 60 项通过，0 失败                                                                                        | `rhythm-b-node.log`                                                                  |
| 完整 Playwright    | `npm --prefix desktop run test:ui` 无筛选执行，652 项通过，0 失败，耗时 10.1m                            | `rhythm-b-ui-full.log`                                                               |
| Windows Edge       | 三主题、密码显隐与实绘字体 43 项通过。焦点恢复与手工导入封面补验 4 项，最后一轮截图与字体补验 7 项均通过 | `rhythm-b-edge.log`、`rhythm-b-edge-recovery.log`、`rhythm-b-edge-final-screens.log` |
| 原件及冻结输入     | 80 份开工规格、34 项锁文件及冻结输入摘要复核一致                                                         | `retired-tests.sha256`、`rhythm-b-sha256.log`                                        |
| 双平台 Plan B 截图 | Chromium 和 Edge 各 16 张 @2x，核对宽窗双卡、窄窗滚动与叠放、前缀与资源规则回读、详情及焦点              | `rhythm-b-screenshots.tsv`、`rhythm-b-screenshots/`                                  |

本轮全量首次收集后，工作树并行新增了资源目录定时复核用例。重新收集并在独立副本中执行的无筛选运行作为结项依据。测试输入摘要见 `rhythm-b-final-inputs.sha256`，宿主网络切换的失败 trace 见 `rhythm-b-network-change-trace.zip`。第一次运行日志保存在 `rhythm-b-ui-before-parallel-spec.log`。证据目录为 `desktop/artifacts/PM-20261213-001/`。
