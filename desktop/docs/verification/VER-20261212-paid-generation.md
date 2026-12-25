# 步骤 3 付费生成与封面验收

2026-12-12，北京时间。工作区基线为 `feat/monorepo-release-2.0` 的 `ec713bf` 加开工时已有改动。所有模拟上游使用合成凭据和隔离数据。原生 HTTP 测试通过 Windows 本地 TCP 监听器计数，请求进入监听器才计为一次。

| 场景                                                           | 验证方式与结果                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 任务文案、任务封面、新素材文案、新素材海报、历史清理、频道文案 | 上游返回带 `X-Request-ID` 的 200 响应头并截断正文。客户端重开和普通重试后仍只收到 1 个 POST。按原请求号重试后收到第 2 个、使用新 key 的 POST。再次提交旧裁决不会增加次数。放弃新请求后未决项清空。[Windows 真实 HTTP 用例](../../crates/desktop-shell/src/native/publisher/v060_tests/paid_outcomes.rs) |
| 连续批次                                                       | 批次确认、恢复和选中失败项重试后，模拟服务收到的付费 POST 总数保持 1，条目停在需处理。[批次准入回归](../../crates/app-core/src/publisher/desktop/tests/automation/admission.rs)                                                                                                                         |
| 手工接管与发布                                                 | 未决时预览阻塞。按原请求号选择手工处理、编辑确认文字并导入封面后，旧守卫失效，新预览可确认并完成一次模拟上传。[发布确认回归](../../crates/app-core/src/publisher/desktop/tests/youtube_workspace/publish_confirmation.rs)                                                                               |
| 原海报与最终封面                                               | 验证旧图恢复、重绘失败保留旧图、主动取帧、保留文字批准及撤销成片审核。取帧前后的原始海报分别核对路径与文件字节。[素材海报测试](../../crates/app-core/src/publisher/publication/tests/material_modes.rs) · [任务取帧测试](../../crates/app-core/src/publisher/desktop/tests/automation/source_modes.rs)  |
| 异常操作界面                                                   | 任务和频道异常区展示本地与上游请求号。验证按原请求裁决、沿用模式隐藏付费封面、缺参考图时补图，以及已有封面时主动取帧替换。[任务媒体回归](../../tests/ui/task-paid-requests.spec.ts) · [频道文案回归](../../tests/ui/channel-profile.spec.ts)                                                            |

另以仍在等待正文的客户端为写入方，同时打开第二个工作区读者。读者在 HTTP 结束前即可读取经过清洗的上游号；响应头回显 API Key 时丢弃，回显本地请求号时保留。辅助回执损坏时，原有待决记录仍可人工处理。[阻塞响应体测试](../../crates/desktop-shell/src/native/ai/header_receipt_tests.rs)

## 最终门禁

| 门禁                                                                | 结果                                                                         |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 仓根 `check:contracts`                                              | 7 组共享夹具逐字节一致                                                       |
| 桌面 `format:check`、`check:docs`、`build:web`                      | 全部通过                                                                     |
| 桌面 `npm test`                                                     | 59 通过                                                                      |
| 相关 Playwright                                                     | 208 通过，覆盖任务编辑与确认、异常裁决、频道形象、积分刷新、自动批次与工作台 |
| Windows `format:rust:check`、`check:rust`、`lint:rust`、`test:rust` | 全部通过。核心 587 通过，桌面壳 127 通过，20 项按既有标记忽略                |

本机完整门禁日志保存在 `/tmp/vbyt-s3-final-windows.log`、`/tmp/vbyt-s3-verified-ui.log`、`/tmp/vbyt-s3-web.log` 和 `/tmp/vbyt-s3-desktop.log`。Windows 门禁使用 `F:\VideoBuddy-YouTube-dev\desktop`。另做过 Linux Rust 定向复测，表中 Rust 数字仅统计 Windows 本机执行结果。

[工作项](../project/PM-20261212-004-paid-generation.md) · [实施记录](../worklog/WORK-20261212-paid-generation.md)
