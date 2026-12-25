# PM-20261215-010 任务工作台、资源库与发布频道验收

2026-12-15。见[详细审计方案、处置表和后续验收](../worklog/WORK-20261215-pipeline-audit.md)。

## 范围与证据

开工分支 `feat/monorepo-release-2.0`，HEAD `84ffb3ca023c0331fa09741c9678739f8765bbb7`。开工时工作树已有 260 条状态记录。与开工副本对照，本项改动 17 个 Rust 文件，包含测试和原生媒体错误指引。未动 Cargo 清单、锁文件、共享契约、前端、既有 UI 测试或服务端。并行的 PM-20261215-009 负责设置、账号及服务连接界面。

证据在本机 `desktop/artifacts/PM-20261215-010/`，不入库。开工状态与哈希见 `opening.status`、`opening.sha256`。Rust 范围见 `changed.txt`。Windows 在独立 MSVC 验收工作树运行，最终 513 项输入与当前树、执行前后逐项一致，见 `recheck-inputs.sha256`、`windows-final-input.log`、`windows-final-output.log` 和 `linux-inputs-check.log`。

## 失败证据与复核方法

| 证据                                     | 复现与修正                                                                                                                                 | 最终断言                                                                                                                                                                                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `red-core.log`、`red-isolation.log`      | 先核对双任务模拟来源顺序，再复跑确认非模拟数据造成。跨名额拒绝未熔断，持续限流仍开下一单，远端单片失败误停整批                             | `audit_cross_slot_challenges_stop_before_fourth_even_without_replacements`、`audit_source_throttle_exhaustion_keeps_next_member_pending`、`audit_remote_pending_or_rejected_retains_video_and_releases_the_next_item`                                                  |
| `red-scope.log`                          | 原海报缺失误分类，用户级限流与频道缩略图权限未保护后续成员                                                                                 | 检查故障分类，频道及服务阻塞不派发第二条，独立准备仍保留                                                                                                                                                                                                               |
| `red-pause.log`、`red-manual.log`        | 暂停收尾仍入队，已就绪坏文件进入上传路径，等待项缺少共享条件隔离                                                                           | `paused_worker_rejects_guarded_confirmation_until_it_finishes`、`manual_queue_pausing_rejects_new_steps_until_active_worker_stops`、`manual_shared_outage_only_pauses_dependent_work`、`manual_bad_container_stops_before_upload_and_next_job_still_publishes`         |
| `pm151010-red.log`、`pm151010-probe.log` | 无首字节时心跳未触发，早期警告覆盖最终错误，FFmpeg 取消被改写为坏片                                                                        | 原生反馈验证 179/180 秒、重试、缺计数和混合错误。真实本机媒体探测验证成功、不可读、占用和取消                                                                                                                                                                          |
| `pm151010pipe.log`、`pm151010pipe2.log`  | 首次尝试关闭 PowerShell 输出句柄不能证明管道已断开。改为直接让存活的受控子进程进入输出结束后的等待分支，旧逻辑等待正常退出，未响应监测错误 | `watchdog_remains_active_when_tool_closes_both_pipes_before_exit` 在等待分支收到模拟停滞错误。执行真实子进程，未模拟真实 CDN 断流                                                                                                                                      |
| `linux.log`、`pm151010b.log`             | 回看授权拒绝、替补事务、付费未决、重开、分片恢复与回收不变量                                                                               | 含 `v3_resume_and_selected_retry_do_not_resend_a_paid_post_with_unknown_outcome`、`replacement_rechecks_claim_inside_transaction_and_keeps_the_slot_after_conflict`、`connection_recovery_continues_after_two_failures_without_creating_another_upload` 和七态手动隔离 |

## 交付门禁

- 仓根 `npm run check:contracts` 通过 7 组。用 PM-20261215-001 已归档的原件清单执行 `sha256sum --check`，34 项均一致。见 `contracts.log`、`frozen.log`。
- `npm --prefix desktop test` 66 通过，0 失败、0 跳过。`npm --prefix desktop run build` 两个应用成功，保留构建器指令和体积提示。见 `node.log`、`build.log`。
- Linux 按[桌面验证命令](../engineering/verification.md)经包装器执行 fmt、check、Clippy 和 test，后三项 `--locked --offline`，排除 Windows 壳。655 通过，0 失败、0 忽略。最后只变更 Windows 进程等待和测试，重新核对格式和核心输入。
- Windows 原生按同一文档依次运行 `format:rust:check`、`check:rust`、`lint:rust`、`test:rust`，检查、Clippy、测试均锁定依赖。首轮见 `pm151010.log`，补测进程心跳后四项完整复跑退出 0，核心 659 通过，原生壳 140 通过、20 项既有显式授权测试忽略，0 失败。见 `pm151010b.log`。
- Playwright 首轮无筛选运行见 `full.log`、`full.json`，815 通过、12 失败、0 跳过。其中 6 项集中超时，另 6 项涉及同步调整中的设置和账号界面。未删除、跳过或放宽测试。与并行项的合并输入相比，首轮副本差异见 `ui-changes.txt`。
- 合并版复用并行 PM-20261215-009 在独立前端副本执行的无筛选全量 `npm run test:ui -- --workers=6 --fully-parallel --reporter=list,json`。核对当前树和测试副本 573 项输入，执行前后均与清单一致。827 通过、0 失败、0 跳过、0 重试。两轮按文件和标题核对用例集合一致，首轮 12 项失败全部恢复。见 `merged-inputs.sha256`、`merged-ui.log`、`merged-ui.json`、`merged-check.log`、`ui-cases.tsv` 和 `ui-recovery.tsv`。
- `npm --prefix desktop run check:docs` 当前维护链接无错误，外部历史材料不计入本次证据。`npm --prefix desktop run format:check` 和本项 Rust 文件的 `git diff --check` 通过。见 `docs.log`、`format.log` 和相对于开工副本的 `delivery.diff`。

## 验证边界

本轮使用隔离工作区、模拟服务和浏览器测试桥。Windows 覆盖实际进程、工具与临时文件操作。未使用用户密钥，未进行真实 AI 扣费、外网受限视频抓取、真实 YouTube 上传发布、长时断网实测、安装包或 WebView2 现场验收。无服务端改动，未运行后端全套测试。审计矩阵中的后续场景不计入已通过数。

## 续接验收范围

2026-12-15，续接三项恢复风险。下文证据路径相对本机 `desktop/artifacts/PM-20261215-010/followup/`。首轮结论保留，续接涉及前端、桌面内部 IPC、Rust 核心和回归用例。开工现场见 `opening.status`、`opening.sha256`。按开工副本归集的差异见 `delivery.diff`。其中工作台文件仅列出本次新增的等待状态，保留并行工作项 PM-20261215-011 的任务状态入口和品牌调整。

### 专项证据

- `red-ui.log`、`red-rust.log` 记录旧保存、直发流程及命令缺口。首轮 Rust 编译发现工作区识别方法可见性不足，仅开放到发布模块。`pm151010probe.log` 中登录健康检查异步写入了模型状态，改为精确比较剧场、受众、账号绑定、自动配置与素材修订。测试桥对已有草稿的第一次提交也记录真实调用，验证重试次数及原任务 ID。
- `recovery_strategy_commit_rolls_back_every_setting_and_rejects_stale_replay` 在最后一张表写入时强制 SQLite 中断。核对无部分落盘、旧会话及旧版本被拒绝、成功后目标剧场的规则更新、单改每日目标不重写素材。`strategy_commit_keeps_legacy_unfinished_theater_guard` 验证旧工作区仍受未完成任务保护。
- `recovery_direct_publish_rollback_and_duplicate_cannot_leave_an_unqueued_claim` 在持久化排队步骤注入失败，任务、占位、草稿均为零。重试后有真实排队历史，再提交保持原入队标识及唯一占位。
- `continuous_dispatch_keeps_pending_member_when_google_check_temporarily_loses_network` 核对派发前受影响人数和暂停清除。`repeated_upload_recovery_can_be_paused_during_backoff_with_its_session_retained` 核对首次等待、原会话和实际分片数。既有持续故障、共享阻塞、付费回执及重开恢复用例一起执行。
- 合并工作树专项 `combined-target.log` 17 项，另在合并副本执行 `short.log` 2 项，全部通过。宽窄截图在 `combined-target-results/`，三主题各 1280×900、760×560，设备像素比 2。检查 `inspect.png` 中的断网提示、受影响条数和顶部暂停入口。批次尚未派发时，任务列表允许为空。

### 续接门禁

- 双端按[验证命令](../engineering/verification.md)执行 Rust 全套，均使用桌面包装器，未改清单和锁文件。检查、Clippy 与测试均为 `--locked`。并行品牌工作另有原生壳改动，本轮用隔离的 Linux 与原生 Windows MSVC 副本。513 项输入相同，复核 15 个本次变更的 Rust 文件与交付树逐字节一致。见 `qa-rust.sha256`、`windows-check.log`、`windows-post.log`、`linux-post.log`、`local-rust.sha256` 与 `windows-delivery.log`。
- 补齐旧工作区限制后重跑。Linux 核心 658 通过、0 失败、0 忽略，排除 Windows 壳。Windows 核心 662 通过，原生壳 140 通过，20 项现有授权或环境相关测试忽略，0 失败。见 `final-linux.log`、`pm151010e.log` 与对应退出码。未使用生产账号、未付费或上传真实视频，未执行真实半小时断网与断电测试。
- `contracts.log` 七组一致，`frozen.log` 对照首轮同一份独立基线 34 项一致。合并工作树 `node.log` 66 通过，`merged-build.log` 两个应用构建成功。
- 隔离前端首轮 `verified.json` 无筛选 827 通过、5 失败、0 跳过。批次挂载后切换身份、短租期断言受墙钟影响已修正，失焦详情连续截图超时保留原断言。专项通过情况见上文。
- 合并版一次并行运行在第 368 项中断，六个浏览器上下文关闭，未产生完整报告，见 `interrupted.log`。工作树随后核对至 `d5946a95`。重新校验本次 Rust 文件及合并版前端副本，复跑共享契约、冻结基线、Node 和构建，见 `checkpoint-*.log`。
- 在独立网络命名空间用合并版副本执行无筛选 `npm --prefix desktop run test:ui -- --workers=5 --fully-parallel --reporter=list,json`，结果目录单独指定。832 通过，0 失败、0 跳过、0 重试。首轮五项失败与中断的六项全部通过。两项标题因并行品牌和工作台状态入口调整而变化，测试文件路径不变。见 `final-ui.log`、`final-ui.json`、`cases.log`。执行前后 576 项输入与交付树一致，见 `final-ui.sha256`、`pre-checkpoint.log`、`final-ui-verified.log` 与 `final-ui-tree.log`。
- 交付时检查桌面维护链接、格式和变更差异，见 `docs.log`、`format.log`、`checkpoint-diff.log` 与 `delivery-check.log`。历史外部证据未重新验收。
