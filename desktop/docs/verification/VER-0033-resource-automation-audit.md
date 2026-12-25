# VER-0033 资源自动化按批准计划再次复核

2026-11-04 19:59，PM-20261104-001 / FEAT-0007，已按用户要求重新编译并启动主工程桌面端，正常后台修复已加载。新PID15412，19:47:51启动，真实WebView2本地IPC确认工作区就绪、6条原任务可读、当前无执行队列。主工作台实际显示，测试桥不存在。旧工作区相关7项回归通过；其他并行功能完整合并回归及真实Google仍待验。

2026-11-04 18:22 修复追加。BUG-0033至BUG-0036已实施并通过固定schema5副本回归，当前为fixed，合并及真实运行待验。下文保留原审计失败事实，最新结果见末节。

2026-11-04，PM-20261104-001 / FEAT-0007，Codex，P1，审计完成，实施范围重开为进行中。用户要求核查此前任务是否真实按照计划落地。结论为主体链路已有实现，异常恢复、每日计数及失效补选存在已复现缺口，完整计划尚未满足。

## 复核基准

按用户批准的实施计划核对，涉及手动/自动模式、参与频道、60%/40%选片、固定资料与身份、全局去重、每日账本、10秒倒计时、原队列串行下载发布、取消与重启恢复、失效补选及真实环境验收。

开工dev / a4ad30ad4ec08769024e07596709bac16deb2cbc。与上轮source-identity-final.json核对，复核开始时无字节漂移。在artifacts/resource-automation-audit-20261104/source中追加用例，Rust业务源码保持审计身份。收尾时另有PM-20261104-002修改JobActivity.tsx、execution-feedback.spec.ts及resource-automation.spec.ts，保留该范围，不将本次核心通过转给后续前端字节。正常用户的任务、会话和Google均未用于传输测试。

## 对照结果

| 批准计划项                                      | 复核结论                   | 实际依据                                                        |
| ----------------------------------------------- | -------------------------- | --------------------------------------------------------------- |
| 手动/自动模式、首次保存频道、每日N为1至50       | 已实现，原验证范围保留     | ResourceAutomation、AutomationConfiguration、Rust配置校验及保存 |
| 热度60%/新片40%、原始发布时间、带种子无放回分配 | 已实现，原验证范围保留     | selection规则、频道游标、保存种子和成员，原100条/10频道测试     |
| 来源ID统一去重、预览预留、批次快照              | 已实现，原验证范围保留     | resource_claims和批次事务、手动入口、历史来源回填               |
| 固定授权记录、频道和应用引用                    | 已实现，原验证范围保留     | 配置规范化、上传前身份检查和资源任务目标锁定                    |
| 10秒倒计时、正常取消、暂停、显式继续            | 正常路径已实现             | 原10秒和暂停恢复用例通过；崩溃窗口存在BUG-0033                  |
| 复用任务工作台下载和Google上传                  | 已实现，合成适配器联验通过 | 原Execution/TaskQueue、ResourcePublish、原上传器及海报适配      |
| 每日名额和跨日旧会话                            | 部分实现                   | BUG-0034确认旧会话绕过每日上限，BUG-0035确认重启丢失未知状态    |
| 崩溃后原任务恢复、已完成结果对账                | 未满足关键边界             | BUG-0033的海报检查点和完成断点两个用例失败                      |
| 失效资源及替补重新进入确认                      | 部分实现                   | 下载前重验存在，BUG-0036确认旧失效任务仍占据下一批名额          |
| schema4至5、备份恢复、旧程序拒绝新schema        | 已实现，原验证范围保留     | Workspace校验、SQLite备份及事务迁移测试                         |
| 完整异常矩阵、真实WebView2与Google              | 验收未完成                 | 新增5项均失败，正常窗口及真实Google尚无通过证据                 |

## 可复验结果

本次在隔离副本执行原205项及新增5项，得到205通过、5失败。原断言保持，新增断言检查批准计划的行为。单独运行audit_的5项同样全部失败。两个恢复用例通过实际10秒倒计时和原执行器，Google使用合成适配器，SQLite、磁盘、工作区重开及任务调度使用真实代码。

```powershell
node artifacts/resource-automation-audit-20261104/source/scripts/cargo.mjs test --locked -p video-publisher-core
```

最终独立target结果见full-core-independent-target.log及full-core-independent-exit.json，退出码101，205通过、5失败。正常工程重新构建并复验的original-core-independent-recheck.log及original-core-exit.json为205通过、0失败、退出码0。较早的audit-boundaries-2.log、audit-boundaries-3.log及full-core-audit-final.log保留复现过程。第一次缺少测试fixture的编译失败保留，补齐后执行到全部用例，没有将零用例或编译通过计作功能通过。

首次审计调用根包装器并传入副本manifest，误共用根target，随后original-core-after-audit.log命中了审计测试二进制。该日志排除为正常工程通过证据。已复制原样cargo.mjs和environment.mjs到固定副本，以其自身包装器建立独立target并重新执行全部210项。核对根target绝对路径和非链接后，仅清理本项目core包开发缓存，重新build原core及执行原205项，确认测试清单分离。未改权限标记或生产业务源码，运行中的原生进程保持。

- [BUG-0033](../bugs/BUG-0033-automation-crash-checkpoints.md)包含海报写入后崩溃阻断恢复，以及Job完成后崩溃使批次转为待处理两个窗口。
- [BUG-0034](../bugs/BUG-0034-automation-resume-daily-limit.md)在N=1且当天已有1条时，仍观察到旧会话chunk和publish。
- [BUG-0035](../bugs/BUG-0035-automation-unverified-ledger-recovery.md)在没有频道回读时，重启将已上传0/待核对1变为已上传1/待核对0。
- [BUG-0036](../bugs/BUG-0036-automation-withdrawn-reselection.md)在A失效、B可用后重新准备，仍选择A。

上轮205核心、57原生、9新增UI及完整245通过/4项修改前失败的记录保留为对应字节的历史通过。新增边界表明其覆盖不足以证明完整计划完成。[VER-0032](VER-0032-resource-automation.md)追加本次范围重开依据。

## 运行状态与原生边界

使用新版computer-use 26.1027.51404，首次、重试及重置后仍返回failed to write kernel assets，os error 3，无法读取窗口。初查没有发现video-publisher-desktop.exe，开发EXE当时最后写入时间为北京时间2026-11-04 01:18:45。复核期间运行状态发生变化，末次只读证据runtime-evidence.json记录本项目EXE于15:13:50更新、PID8200于15:13:51启动。该启动来自其他操作，本次未停止或重启进程。新进程存在已确认，窗口交互、加载能力、真实WebView2视觉仍待验。

真实Google的资源、频道和发布设置继续通过客户端批次确认提供，实际发布、断网及额度矩阵待联验。本次审计使用合成资料与受控存储，没有真实Google发布结果。

## 检查门禁与范围

原工程和审计固定副本的rustfmt检查通过，Git按cr-at-eol进行diff检查通过。最终文档本地链接检查通过1801项。全工程Prettier检查当时发现并行PM-20261104-002的WORK格式警告，日志保留于format-check.log；该快照不计为全工程格式通过。本轮维护文档另行执行显式格式检查，结果及文件身份保存在审计证据目录。未重跑未修改的Web/AI构建或把历史UI通过转给后续前端字节。

## 本轮交付与下一步范围

交付为复核报告、4份open缺陷记录及5个隔离复现用例。最终副本源码身份、测试差异和结果由audit-final-source-sha256.json、audit-tests.patch及audit-summary.json记录，后续前端漂移单列production-drift-at-close.json。修复完成条件是新增用例通过，并保留原205项、元数据修改保护和原生/Google验收边界。过程归[WORK](../worklog/WORK-20261104-resource-automation.md)，完整证据需外部保管。当前实施状态为进行中，5个失败用例对应缺口待修复。

## 修复实施与本轮验收

用户明确授权修复上述缺口。继续PM-20261104-001 / FEAT-0007，维护前773文件SHA与原副本归artifacts/resource-automation-fixes-20261104/before-sha256.json。5个审计用例正式纳入源码，先运行得到0通过/5失败，再实施修复，原断言保持，增加待名额状态与来源保留断言。

### 已实施规则

- 海报路径和成员审批指纹事务提交，元数据及用户导入保护继续生效，写入失败全部回滚。
- Complete检查点在入队前核对目标及结果并对账，避免已完成任务重新入队。结果不符继续显示待处理。
- 新建上传及每次发送分块前检查每日数量，排除当前会话自己的未知占位，其他占用仍计入。308未完成会话待名额继续，200/201完成回执继续后处理。
- 当前工作区重开保留未知上传，旧schema历史ID进入待确认基线，实际频道核验后只记一次。
- 资源不存在/过期且无现成视频或上传检查点时，可用替补进入新确认清单；原任务及去重保留。暂时故障和已有下载继续沿原任务。
- 手动入口改为添加到任务工作台，字段说明下载与确认上传的步骤。自动模式明确按确认清单连续下载、上传和核验。手动创建及重复添加不启动后台任务。

### 固定字节与结果

固定776文件及运行工具的独立副本归source，test-source-2-sha256.json为实际UI与Rust共同输入。第一身份之后仅增加4项手动入口UI用例，Rust输入未变。使用副本原包装器及其独立target，Vite使用独立cache与回环5326，修改前对照使用5327。没有复用正常工程测试二进制。

| 检查          | 结果与证据                                                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 原5项失败     | red-five.log，0通过/5失败，退出101                                                                                                        |
| 修复后的原5项 | green-five-1.log，5通过                                                                                                                   |
| 完整核心      | rust-workspace-2.log，221通过                                                                                                             |
| Windows原生   | rust-workspace-2.log，57通过/6个既有外部条件忽略                                                                                          |
| 针对性UI      | ui-targeted-1.log，28通过，含浅深主题及760/1280入口截图                                                                                   |
| 完整桌面UI    | ui-full-1.log，253通过/4失败，退出1                                                                                                       |
| 修改前对照    | ui-before-comparison.log，同样4失败，原断言保留                                                                                           |
| 构建和门禁    | build-web.log、build-ai.log、node-tests.log、rust-check.log、clippy.log通过，Node7通过                                                    |
| 最新共享工程  | root-merge-check.log未通过，进行中的publication模块存在可见性、SQLite整数类型及测试模块缺失错误；不计作本轮固定副本失败，也不计为合并通过 |

4项既有UI失败仍为diagnostics的synthetic-text建议，以及layout-polish的浅深详情首屏和频道行高，已在本轮维护前副本再次复现。不能计作本轮通过。UI用例保存的760/1280浅深手动入口截图已静态查看，公共单层焦点和原布局保留。

首次完整Rust运行的原生控制页用例因缺少build:ai产物失败。按原用例要求在固定副本构建AI后重新运行，57项真实执行通过，未修改断言或忽略状态。一次UI验证准备命令误从固定副本cwd执行，第二段复制路径不存在，随后核对原前缀后将固定副本追加用例同步回根源码，保留命令失败与修正。UI运行输入及最终根测试逐字节核对。

可复验命令从正常工程根运行。

```powershell
node artifacts/resource-automation-fixes-20261104/source/scripts/cargo.mjs test --locked --workspace
```

### 当前共享工程与运行边界

固定副本验证后，PM-20261104-003 / FEAT-0008新增schema6过程模型，PM-20261104-004 / FEAT-0009新增发布文案。store、execution、automation测试等实际字节已继续变化，均保留。上述通过只归冻结的schema5字节，后续合并需重跑核心、原生及相关UI，不能继承通过。漂移清单及过程由本轮WORK记录。

computer-use 26.1027.51404本轮首次、重试及重置后均failed to write kernel assets，os error 3。只读进程核对PID8200仍在运行，创建于15:13:51，当前后台尚未加载本轮Rust修复。原生窗口交互与真实Google完整批次待安全加载后联验，已有运行任务由原操作入口控制。当前缺陷为fixed，本轮实施待合并及真实验收。

合并验收解除条件为PM-20261104-003/004的共享实现稳定后，按最新逐文件身份重跑Rust check、核心/原生及受影响UI。当前本轮11个维护源码文件的冻结差异归fixes-vs-before.patch，后续26个共享源码变化与10个新增文件已经单列，后续变化继续重新记录。

本轮收尾格式检查通过维护的17份文档，固定副本Rustfmt及3份变更前端源码Prettier通过。正常根工程Git按cr-at-eol检查通过，当前文档本地链接1862项通过，日志分别归docs-format-check.log、rust-format.log、source-format.log、git-diff-check.log及docs-check.log。

## 正常开发后台实际重载

用户要求立即生效，并确认暂停和关闭。旧PID8200经本项目正常关闭请求退出。当前源码check与Web/AI构建通过，正常工程从npm.cmd run dev重新编译，19:47:51启动PID15412，EXE路径F盘工程根target/debug。二进制SHA256为8995f30aa8d1f6eebdba91b962118a5affb63d40ba9e47229232cd8779be1bc1，实际身份以reload-binary-identity.json为准。

真实WebView2检查经本开发实例的回环9453端口进行，端口进程归属于新native PID。无隔离账号目录、无测试桥，publisher_snapshot真实调用成功。logged_in和workspace_ready均true，原6条任务可读，background_work.tasks/branding均false，active_job为false。实际DOM存在正常工作区外壳，主标题为任务工作台。当前加载的功能声明含resource_automation_v1、process_details_v1及publication_copy_v1，确认新后台实际响应。来源为正常主工程，维护中的其他会话源码增量保留。

重载前的全量合并核心为214通过/19失败，reload-tests-1.log保留，不能计作全量通过。后续清理单项复跑通过，旧版本结构夹具修正并追加schema5重开/会话/文件保留回归，7项schema_用例全部通过，reload-migration-tests-4.log。并行新增功能的完整回归仍待收口，当前实际加载验证不能替代其完整验收。

此处已经完成本地启动和原工作区回读验收。真实Google完整发布仍由用户确认批次及发布选项后核验，当前队列没有自动启动。窗口工具的os error 3与项目原生CDP检查路径分别记录。启动、退出、迁移、IPC和DOM证据均归artifacts/resource-automation-fixes-20261104/reload-*。
