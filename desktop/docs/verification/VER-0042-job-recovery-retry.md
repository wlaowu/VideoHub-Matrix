# VER-0042 失败任务恢复与成员重试

2026-11-05，PM-20261104-008 / FEAT-0007/0008 / BUG-0041/0042，Codex，工程收尾完成、部分真实验收通过。正常后台、BUG-0042加载和原剧视频传输已核对，真实海报/发布由用户验收，最新结果见末节。

## 范围及身份

承接用户对恢复指引的落地授权，以及grill-me最终确认的单条、勾选批量和全部失败重试。原批次暂停时只执行选择项，原批次正在运行时所选项位于原待开始任务之后。复用原任务和检查点，保留原发布确认。schema10承接20表并保护新批次格式，旧记录通过缺省字段兼容。

证据根为artifacts/job-recovery-implementation-20261105，before.json与各轮*-source.json记录dirty逐文件SHA256，结束身份归final.json。dev/HEAD只作追溯，实际通过按具体输入记录。大型证据保留于本机artifacts，后续交接须另行保管该目录。

## 已执行

- 原始UI失败复现上传按钮仍可用，ui-red-fixed.log。首次5197冲突未执行用例。重试命令解析首次匹配执行失败，core-red-matched.log，前一次exact过滤得到零测试不计通过。
- 首轮核心285项通过，core-full.log，最终合并核心286项通过，core-accepted.log。包含选择范围/顺序、整组原子拒绝、重复/过期选择、旧会话与原任务、创建结果不明、暂停及重开、schema9备份和原批次JSON字节保留。真实隔离驱动验证仅重试原上传任务、其他待开始成员保持暂停，下载/封面下载/创建上传调用计数均为零。
- 首轮及最终Windows原生均为66通过、7项显式外部场景忽略，native-full.log及native-accepted.log。最终复验覆盖共享原生输入。使用既有native-verification特性隔离测试二进制，所有Cargo经项目包装器。真实用户任务没有由本轮测试执行。
- 初轮UI42通过/2项旧标签失败，ui-green.log。随后合并能力隔离后68通过/4失败，ui-final.log。保留新后台能力隔离，旧后台沿原标签和确认，新测试显式启用能力，并修正旧上传动作通用继续入口。原保护断言保留，最终固定869项输入的相关UI72项通过，ui-accepted.log。
- 最终Rust check、Clippy、Web构建和Node10通过，分别见check-final.log、clippy-accepted.log、web-accepted.log和node.log。Web构建保留既有大于500kB分块警告。新测试首次漏引入类型、测试时钟未初始化和Clippy切片建议均修正，原日志保留。全工程格式首轮发现4份文档格式问题，记录format-final.log，格式化维护文档后format-accepted.log、rustfmt-accepted.log及docs-accepted.log通过，文档本地链接2094项。
- 最后将缺视频辅助文案收敛为补齐完整视频后继续上传，避免在其他素材未知时推定可用。delivery-source固定870项输入及最新共享品牌后，完整相关UI72项再次通过ui-delivery.log。sealed-source保存随后格式化的相同逻辑，最终2项恢复针对性UI通过ui-sealed.log，Web构建通过web-sealed.log。最终文件与两组固定输入的差异逐项归final.json。

格式复验期间另一会话更新UI基准，format-sealed.log记录单个表格填充空格告警，仅格式化该表格。最终格式和文档门禁分别保存format-complete.log及docs-complete.log，Rust格式继续对应rustfmt-accepted.log。sealed-source与结束时本轮apps/contracts/crates/tests维护输入一致，其他会话后续差异及文档收口独立记录。

## 实现与案例映射

| 范围               | 实现                                                                             | 主要验证                                                                          |
| ------------------ | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 素材状态与阶段恢复 | JobReadiness、JobEditor、JobActivity、desktop.rs、rules.rs及publisher契约        | job-recovery.spec.ts的缺视频/有封面文案、继续上传确认、原生文件检查及旧后台回归   |
| 单条及批量操作     | AutomationBatchDialog、AutomationRetryDialog、ResourceAutomation及automation.css | resource-automation.spec.ts的单条、所选、全部失败、跨分页、失败留稿和焦点归还     |
| 原子校验及恢复格式 | automation、store/automation/retry.rs、schema10及类型化命令                      | automation/tests/retry.rs的5项针对性测试                                          |
| 原串行驱动         | execution/automation/retry.rs及execution/automation.rs                           | desktop/tests/automation/retry.rs验证选中项执行、其他成员暂停、原任务和原会话复用 |

所有Cargo命令使用node scripts/cargo.mjs。核心采用test --locked -p video-publisher-core，原生采用既有native-verification特性，UI运行固定accepted-source和独立Vite缓存。共享界面后续Logo/本机AI变化与本轮重试输入分开，gate-input.json和final.json记录差异。

## 界面及原生边界

重试复用原ConfirmationDialog，单条和批量确认展示账号、频道、可见性和受众。拒绝时保留选择及错误，取消和成功归还焦点，分页外失败项仍纳入全部失败。浅深/宽窄截图归ui-accepted-results，已人工检查light-760及dark-1280确认图，25条清单内部滚动，头部与底部确认可达。760/1280两主题交互断言均通过。正常Windows窗口和系统缩放单独验收。

界面控制工具仍报failed to write kernel assets / os error3。当前开发后台关闭了Rust自动重启，需先暂停并等待现有任务安全停止、正常退出，再用npm.cmd run dev重开核对task_recovery_v1、automation_retry_v1及schema10。然后验证真实下载、授权/限额条件和原会话续传。最后观察正常实例的时间早于本轮重试实现，后台加载留待验收。已完成发布、真实封面及24小时清理仍按原验收记录核对。

PM-009独立计费副本已将版本预留改为schema11，接回时继续根据当前主工作区迁移。主工作区schema10对应20表及本轮批次格式。此项为并行范围合并约束，计费结果独立验收。

[WORK](../worklog/WORK-20261104-job-recovery-guidance.md) / [BUG](../bugs/BUG-0041-job-recovery-guidance.md)

## 2026-11-05 12:24 本轮真实运行追加

本地平台已按原入口恢复，正常实例PID39444及新能力/实际工作区已核对，含并行schema11合并。原任务f5e581b122通过原上传确认继续，786008568字节全部得到Google确认，视频ID已保存，其他任务状态保持。此项关闭正常加载和单条视频传输的待验范围。

Google资料仍HTTP200空列表，授权频道匹配，海报及最终可见性待核对。BUG-0042区分资料待核对和明确错误频道，新增回归红绿及Google28、核心292、原生68/外部7 ignored、check/Clippy通过。真实后处理、暂停批次的真实多选场景、24小时用户文件清理和系统缩放仍分别保留，源码修复的新提示尚待安全重载。

浏览器控制自动安全检查无法确认当前URL，已中止该操作，用户Studio截图请求待回复。日志及脱敏清单归artifacts/job-recovery-runtime-20261105，源码身份归其final.json。源代码和外部Google结果分别验收。 [新缺陷](../bugs/BUG-0042-uploaded-video-empty-metadata.md)。

## 2026-11-05 12:39 验收归属更新

按用户最新决定，实际业务和人工验收由用户自行执行，Studio截图请求结束。本轮功能源码及自动化结果已交付，后台最后修复仍需正常安全重开加载。真实海报/发布、批次多选、24小时清理和系统缩放结果由用户验收后补记，本会话状态为待验收。

2026-11-05 12:41，经已授权跨会话协调确认，本次Google验收限定unlisted。原任务本地冻结仍为public，此设置衔接与最后后台重载为工程尾项，真实结果由用户本人验收后补记。当前视频ID及封面未上传状态保留。

## 2026-11-05 12:48 正式发布选择更新

已核对用户后续明确决定，正式发布选择公开，授权来源见[WORK](../worklog/WORK-20261104-job-recovery-guidance.md)。12:41的unlisted衔接待办被本决定取代，原任务冻结public继续沿既有确认与恢复流程。工程收尾为合并会话统一安全重载，实际加载结果归[VER-0043](VER-0043-final-integration.md)。用户负责真实业务验收，海报/最终可见性/清理结果仍按实际证据分别记录。

## 2026-11-05 12:50 最后修复实际加载

合并会话通过正常关闭保护退出旧实例，再从原开发入口编译重开。本会话只读复核新PID34924、12:47:37及EXE SHA256 F18401576481BFB41D7E41498352C486C3E6DCEAD4BC204994D127BE61F0B06F，与normal-runtime-final.json一致。运行标记回执包含youtube_video_pending，前端200及正常CSP分别有证据。完整加载回执见[VER-0043](VER-0043-final-integration.md)，本次复核归artifacts/job-recovery-runtime-20261105/reload-receipt.json。

源码、自动化及安全加载工程范围完成。真实海报/发布、批次重试、24小时清理与人工视觉仍由用户本人验收。

## 2026-11-05 批次进度精修与结束批次重试

PM-20261104-008 / FEAT-0007 / BUG-0046续接。此前单条、所选和全部失败已实现，但结束批次被排除，原任务的后续状态也未体现在成员清单。本轮只读样本确认该缺口，源码已补齐；不继承前述历史通过作为本轮证据。

进度界面使用紧凑摘要、真实状态计数、合并频道资料及集中筛选/批量操作，任务行显示原任务步骤和错误，长标题两行、资料按需展开。正文独立滚动，头尾可达，小缩略图缺图占位完整显示。恢复复用原任务和上传会话，结束批次只调度选中的原失败任务；完成或重开中断后仍结束。原已完成、释放、等待处理和其他活动任务不因重试重复执行。新能力automation_ended_retry_v1按实际后台声明启用，旧后台显示安全重开原因。

证据归artifacts/batch-progress-refinement-20261105：before.json记录914项开工文件身份，original保留13份原文件，scope-current.json/patch记录14份维护源码及共享文件归属，ui-final-input.json固定356项前端输入。前端维护字节与固定副本一致，副本仅使用5259隔离测试端口。

| 验证             | 本轮结果与证据                                                                                                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原缺口及核心恢复 | core-red.log先复现状态拒绝；补齐持久化校验和Ended收尾后，core-green-2.log的7项针对性通过。当前schema14合并环境的ended原子/重开及原串行驱动2项再通过core-ended-current.log、core-driver-current.log。              |
| 相关界面         | 初轮发现测试夹具忙态覆写和控件调用错误，修正后ui-target-3.log的4项通过。ui-full.log为50通过/2失败，分别为并行过程弹窗中间态和旧能力选择框误显。接入成对过程弹窗源码并修复兼容显示后，ui-final.log的55项全部通过。 |
| 视觉与交互       | 760/1280浅深、125% CSS缩放、长中文、缺图、状态筛选、跨分页全部失败、失败留稿、Tab/Shift+Tab、Esc及焦点归还由对应UI断言覆盖。已人工读取代表截图，记录属于浏览器层。                                                |
| 工程检查         | web-final.log构建通过，保留现有大分块警告；check.log与clippy.log通过。共享全量及格式检查按下述边界单列，不由这些结果推定全部通过。                                                                                |

全量core-full.log遇共享schema14中间态，280通过/42失败；其中多项重开校验和旧提示词断言已交对应会话处理。native-full.log为69通过/1失败/7个既有外部场景ignored，失败为并行prompt_version新增对原SQLite未决请求字节的兼容案例。rustfmt.log仅列并行branding/text、desktop新频道方法及publisher_commands新增段，未格式化对方在途文件。全量收口须由相同合并字节复验，当前本轮恢复针对性通过与共享工程全量分别记录。

本会话没有暂停、重新上传、改变发布设置或重启日常实例。只读观察正常进程已由其他操作变为15:56:47启动的PID17264，未将该观察当作本轮后台能力已加载或实际重试成功证据。用户仍负责真实业务及人工验收；若入口提示能力未加载，按原安全停止、正常退出、npm.cmd run dev后核对能力。当前源码范围为待验收。

最新core-merged.log为309通过/13失败，结束批次新用例及原驱动恢复均通过；剩余包含schema14历史迁移样例、并行手动草稿行为与生成前权限复核，继续由对应工作项修正后按同一合并字节复验。该结果不标记完整核心通过。

2026-11-05 16:05，并行会话补齐schema14历史夹具后，core-retry-final.log的10项重试相关测试全部通过，含本轮Ended原子/重开、暂停选择隔离、原驱动、原会话复用和schema9升级。对应automation/tests/retry.rs的模拟旧库增加移除新频道表，并更新实际schema14及备份版本断言，记录为并行迁移对齐。全量合并仍在开发，新资源汇总的未使用导入警告保留，不扩张此前Clippy通过到后续字节。

## 2026-11-05 22:57 BUG-0051 已删除远端视频的关联恢复

PM-20261104-008关联007，Codex，P1，源码/隔离验证通过，正常后台及实单待验。用户确认目标视频已在Studio删除；真实只读单条预览复现delete_locked和已上传ID的youtube_video_pending。原reset_upload只允许没有ID的会话，构成安全保护没有解除出口的死锁。

扩展原命令和唯一上传/恢复控制器，在人工确认及完整标题确认后校验授权频道，并只在最新视频查询为空时解除本机关联。保留原上传账本（未知日期不猜今天）、来源、文件及历史，恢复待审核草稿并清除旧活动计时；不自动重传或远端删除。保存失败回滚、仍存在/权限/网络/响应无效/活动任务或批次拒绝均有保护。前端能力missing_uploaded_reset_v1防止旧后台被误认为支持；删除弹框显示完整选择范围，并可直接进入单条恢复。

证据根`artifacts/blocked-upload-delete-20261105-221642`：core-red.log保留原拒绝；core-final2.log为338核心通过；native-all.log为70通过/11条件忽略（其后仅完善重置运行字段，最终核心/check/Clippy再验）；source/artifacts/ui-final-confirmed.log为22通过；另3项恢复专项含1280/760截图，已目视短窗说明、字段和关闭按钮。Web构建与两端targeted格式、check/Clippy通过。本轮维护10份代码/测试与固定源码字节相同，Rust相关349份输入在最终核心/门禁期间前后一致，见delivery.json及rust-final-input/output.json。

隔离样例验证解除后普通删除预览/删除可执行且不删除原文件；原ID账本保留，仅发生授权频道/视频读取，无创建/分块/封面/发布请求。真实目标只读身份哈希归target-identity.json。当前系统关闭/重开操作被自动审批拒绝（blocked by policy，无进一步理由），已要求用户手动关闭；收到并核实关闭后再使用正常入口加载与核对。未实际解除、删除、重传用户任务，不据此宣布生产恢复已完成。

[BUG-0051](../bugs/BUG-0051-uploaded-video-reset-deadlock.md) / [WORK](../worklog/WORK-20261104-job-recovery-guidance.md)

## 2026-11-05 23:24 BUG-0051 原生与实单验收补齐

用户确认已关闭窗口，实际旧进程仍在；首次关闭保护读到新任务，随后用应用内pause安全停止后点击自定义关闭按钮，graceful-close.json证明正常退出。通过原npm.cmd run dev入口重开，PID3356、运行文件SHA256 `7C24C34496BDCF927E318406D1AFD77990B03E3D6A3D1B252C5CB88CE23EF394`，实际missing_uploaded_reset_v1存在，自动Rust重启仍禁用。

native-restored.json：原任务/旧视频/频道哈希全部匹配；原授权频道复查为空后，实际reset_upload成功，state=draft、upload_locked=false、reviewed=false、stage_started_at=0、action=null，旧视频ID留历史。任务数量7→7，三个材料路径及现存文件大小/mtime一致，未删除或重传。deletion_preview对该单条真实通过。native-ui-restored.json：真实Tauri、无测试桥，恢复后的任务可见；打开实际删除确认按钮已可用，随后取消，标题输入已启用，没有留下弹框。

最终10份维护源码与delivery.json身份仍一致，338核心/70原生/22UI工程结果与实际加载各自留证。BUG-0051现为closed；不以本次解除成功代表用户之后的真实上传成功，不自动触发上传或删除。先前自动审批拒绝关闭系统操作保留为历史，本次经用户确认和应用自身退出流程完成安全替代。
