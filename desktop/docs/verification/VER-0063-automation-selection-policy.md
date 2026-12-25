# 自动选片配比、时长与历史剧验收

2026-11-07，PM-20261104-001 / FEAT-0007，Codex。源码及工程验证完成，正常开发入口已接收新版，待真实新批次与用户视觉验收。[计划](../project/PLAN-20261107-automation-selection-policy.md) / [WORK](../worklog/WORK-20261107-automation-selection-policy-plan.md) / [契约](../integration/automation-selection-v1.md)。

## 字节与范围

dev、HEAD 82409bba40fa176b3a0caecf981f20ce94abf292。开工1091份SHA、dirty清单及39份维护前原件归artifacts/automation-selection-implementation-20261107-1433。浏览器用独立快照和回环端口，Rust均走项目包装器。

本轮实现全局/频道规则、百分比及分钟时长、候选前过滤、累计相位、schema20迁移、批次冻结与补选，并同步工作面字号、摘要和单条流程说明。用户追加近7天上架历史剧后，时间口径、证据及回归按新字节补验。

## 已取得证据

| 项目       | 实际结果和证据                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 契约红绿   | contract-red.log拒收新增字段，contract-green.log通过；contract-matrix.log为3项边界及样例通过                                   |
| 时长红绿   | selection-red.log复现区间外/未知资源入选，selection-green-2.log通过                                                            |
| 配比与恢复 | automation-fourth.log为89项通过，包含周期、纯策略、配置冻结和重开；后续加入单条跨批及实际命令入口                              |
| 正常入口   | normal-entry-test-3.log通过，40%规则和1200秒证据冻结，预览媒体/AI调用为0                                                       |
| 配置界面   | current-ui.log四项通过，浅深1920/1280/760/608短窗、失败留稿、继承/覆盖及空批次冻结                                             |
| 原值恢复   | dirty-red.log复现恢复原值仍可保存，语义草稿比较已修正，最新补验接续                                                            |
| 历史剧     | history-red.log先复现两条近期上架旧剧被排除，history-green-3.log通过；history-automation-2.log为93项通过                       |
| 构建与Node | integration副本两端类型/构建四项通过，node-tests.log为30项通过，最终增量分别核对                                               |
| Rust首轮   | rust-workspace-tests-7.log核心428通过，原生74通过/1项5秒时序失败/18条件忽略；同字节native-serial-retest.log串行为75通过/18忽略 |
| Clippy     | rust-clippy-3.log通过；旧游标只读辅助限定测试，旧算法写入路径保留                                                              |

迁移夹具按历史版本重建两列游标，业务原字节、备份和坏数据保护断言继续保留。新增用例的数据库类型、调用参数、素材模式前置、安全暂停和标签精确定位均有首次失败及修正日志。并行替补证据和schema夹具按最新字节接收，重复字段及私有测试调用的编译交叉单列，最终结论绑定最终SHA。

## 视觉与运行

已核看current-ui-results中1280浅色工作面、608深色弹窗。user-panel-before.png保存用户参考图，修复图为隔离合成数据。最终labels-ui-results核对四档窗口、短标签及主题。原生观察与隔离截图分别记录。

## 最终合验与源码身份

| 固定输入与日志                                                            | 结果与适用范围                                                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| integration-source.json / full-ui.log                                     | 完整UI首轮587通过、6项同期批次进度精修失败。副本含新测试但尚未接收当时的进度组件，保留失败记录                                 |
| closure-source.json / closure-ui.log                                      | 接收进度精修及历史剧后101项全部通过，覆盖完整资源自动化、发布文案、批次进度及公共控件。前后11项增量见closure-shared-delta.json |
| labels-source.json / labels-ui.log                                        | 原生发现频道名称重复导致每日目标换行，labels-red.log两项复现。改为短可见标签、完整可访问名，13项原断言及相关控件补验通过       |
| closure-node.log                                                          | 30项Node契约及脚本通过，含共同选片样例                                                                                         |
| closure-web-types/build、closure-ai-types/build                           | 两端类型及构建通过；标签末增量labels-web-types/build再次通过。Vite既有大产物提示保留                                           |
| closure-ai-ui.log                                                         | 独立AI完整7项通过                                                                                                              |
| closure-rust-tests.log                                                    | 工作区串行430核心、75原生通过，18项真实服务条件忽略                                                                            |
| receive-manifest.json / receive-core-tests.log / receive-native-tests.log | 接收12份并行Rust变化后430核心、75原生通过，18项原条件忽略。receive-rust-freshness.json确认354项Rust及构建输入未再变化          |
| receive-rust-format/check/clippy.log                                      | 工作区格式、全目标检查及Clippy通过                                                                                             |

最终前端以labels-source.json为准，Rust及构建输入以receive-manifest.json和freshness记录为准。完整UI、后续增量与原生观察分别绑定其字节，未合并声称一次完整最新源码全绿。SHA、dirty和交付记录继续保存在同一证据根，Git排除的artifacts需外部保管。

## 正常运行接收与剩余项

最终文档链接3448项及git diff --check通过。全仓Prettier检查发现7份范围外文档格式问题，归final-format.log，未改写其他会话的正文；本轮维护文件另以final-maintained-format.log核对。工程验收区分本轮维护范围与全仓遗留门禁。

旧PID37408确属本工程14:28实例。按钮关闭报“窗口操作未完成”，Alt+F4后仍存在。只读核对当前身份13条任务全done、11个批次全ended，另一旧身份无running记录后，单独终止该旧主进程。原开发服务随其退出，确认5197释放后通过scripts/start-desktop.js启动新实例PID23240，原入口保持--no-watch。过程归native-before-state、native-old-process-stop和native-launch-request记录。

实际工作区schema20，自动生成before-schema20备份，13条任务body的SHA与schema19备份完全一致。native-migration-check.json记录核对。原生1280×900已观察热度/新片摘要、近期上架含历史剧、全局比例与分钟时长、频道继承及修正后的四个短标签。Esc关闭已观察，原生可访问焦点仅报告文档根，焦点归还依浏览器用例通过，原生结论不扩大。

实际配置写入与新批次真实AI/发布仍待用户业务验收，隔离Rust正常命令入口及浏览器保存/重开/失败留稿/冻结已覆盖。真实Windows125%/150%系统缩放仍待验。native-receive.json记录实际观察范围，未改写用户发布配置或启动真实发布。
