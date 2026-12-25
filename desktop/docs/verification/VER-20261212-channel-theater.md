# 发布频道剧场与英文发布验收

2026-12-12，在隔离的桌面工作区、合成媒体、SQLite 和回环网关中验证。Windows 原生测试使用 MSVC、DPAPI 和项目固定的媒体工具。

| 范围               | 检查与证据                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 频道与目录         | 同一会员在未绑定时可以读取英文，绑定未选时仅能读取中文，选定英文后视频、增长榜与单条核验均携带 en；创建草稿后禁止改场。快速切换中文、英文、中文时，后到的旧统计不能覆盖最新结果。[原生目录测试](../../crates/app-core/src/publisher/desktop/tests/youtube_workspace.rs) · [Web 切场测试](../../tests/ui/resource-summary.spec.ts)                                                                                            |
| 本地认领与恢复     | SQLite 22 的旧任务认领和空 job_id 的批次预留均迁入 zh，同一来源在 en 可独立认领。核对复合主键、数据库重开与历史防重。[SQLite 迁移回归](../../crates/app-core/src/publisher/store/tests.rs)                                                                                                                                                                                                                                   |
| 发布确认           | 变更绑定后，旧预览守卫失效。已批准且已有远端视频 ID 的任务仍可恢复；历史空受众继续走原确认流程。[发布确认回归](../../crates/app-core/src/publisher/desktop/tests/youtube_workspace/publish_confirmation.rs)                                                                                                                                                                                                                  |
| 配置与英文文案     | 英文默认、频道覆盖与中文通用设置独立，模板支持两组变量。英文分段保留 CRLF 和原文空白。校验原创英文与原文署名，校验封面短词；无效英文输出重复操作的模拟 POST 总数为 1。[配置继承](../../crates/app-core/src/publisher/publication/tests/title_prefix.rs) · [分段与短词](../../crates/app-core/src/publisher/publication/english.rs) · [素材请求次数](../../crates/app-core/src/publisher/publication/tests/material_modes.rs) |
| 频道形象与付费恢复 | 新英文频道的空白草稿使用 English；已保存草稿按原语言回读，保留原频道名。绑定变动后仍可采用已收到的原请求，模拟 POST 总数为 1。原有六条付费路径继续通过 Windows 回环 HTTP 请求计数。[形象文案](../../crates/app-core/src/publisher/branding/tests/text.rs) · [付费恢复](../../crates/desktop-shell/src/native/publisher/v060_tests/paid_outcomes.rs)                                                                          |

Linux 核心测试 609 项通过。Windows 核心测试 613 项通过，原生壳测试 127 项通过，另 20 项由仓内原配置忽略。两平台 Rust 格式及 Clippy 通过，Windows 对整个 workspace 的全部 targets 执行 Clippy。Web 类型与生产构建通过，Node 60 项通过。七组跨端夹具逐字节相同，并分别对照了 Git 基线。

Playwright 共覆盖 727 项。Linux Chrome 执行 725 项，全量轮次 720 项直接通过，另外 5 项在独立 Vite 缓存中按失败清单复跑，5 项全部通过。Windows Edge 执行系统字体和密码输入控件 2 项，2 项通过。另以新页面复查剧场、频道资料和显式保存等相关用例 98 项，以及原简介清洗用例 17 项。

桌面 Prettier、文档链接检查和仓根共享契约检查通过。Windows 原生验证副本中 449 个 Rust、契约及 Cargo 输入文件与 Linux 工作树逐字节一致。本机验收源码清单包含并行 UI 工作，SHA-256 为 `306802380bae9d4b086cb8b90d3a18acc6b6d0d98b2d2880cfa24540f6dcbf8f`。

真实模型的画面排字由图像模型完成，本次使用合成回包和参考图核验请求、校验与恢复逻辑。未向真实频道上传。

[工作项](../project/PM-20261212-005-channel-theater.md) · [实施记录](../worklog/WORK-20261212-channel-theater.md)
