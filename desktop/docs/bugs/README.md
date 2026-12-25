# 缺陷记录

2026-11-19 00:24，[BUG-0089](BUG-0089-license-reinstall-device.md) closed（工程回归与生产发布范围）；自助恢复已进入0.1.16稳定通道，个人恢复由用户完成。[证据](../verification/VER-0094-license-self-recovery.md)。

2026-11-18，[BUG-0089](BUG-0089-license-reinstall-device.md) fixed。真实原授权有效及设备不匹配已确认，双端专用自助恢复与精确状态实现，真实PG并发及原生/UI专项通过；完整门禁和正式更新交付进行中。[VER-0094](../verification/VER-0094-license-self-recovery.md)。

2026-11-18，[BUG-0089重装后设备授权](BUG-0089-license-reinstall-device.md) open。未来有效期与canStart=false被笼统显示为未开通／到期，另一份文件又被已有授权拒绝；两个隔离分支已复现，真实恢复待维护连接。

2026-11-13 15:06，PM-20261113-001工程与发布范围已完成，用户安装及真实业务待验。Publisher release-1.0源码d6a5581、平台最小生产修复d6dbe3b及0.1.15稳定更新已接收，包含此前本机删除／Google账号移除修复。[本轮验收](../verification/VER-0093-material-topic-budget.md)。

2026-11-11 21:13，BUG-0087本机删除退出路径源码与完整隔离验证完成，0.1.14本地包校验通过。508核心、102原生／19既有ignored、670完整UI、7本机AI UI及51Node通过；正式稳定通道保留0.1.13，待用户安装测试及本次正式发布授权。 [记录](../verification/VER-0092-retained-upload-removal.md)。

2026-11-11 19:43，BUG-0087单条待核对上传及断开Google账号相互阻挡已fixed，新增明确本机删除与加密证据保留，0.1.14完整回归和候选准备中；平台HTTP合同未改。用户安装及真实任务待验。 [记录](../verification/VER-0092-retained-upload-removal.md)。

2026-11-11，BUG-0088平台production资源预期不一致已closed（源码、工程和运行读取范围）。91项定向、完整工程、原会话／Key真实production及959秒观察通过，0.1.13稳定发布完成，用户安装及真实业务单列。0.1.12未放行候选保留，不放松环境校验。[BUG](BUG-0088-production-resource-profile.md)。

2026-11-11，BUG-0083本轮连续恢复及BUG-0085／0086／0087源码与隔离范围closed。498核心、101原生／19既有ignored、668完整UI与51Node通过，图片网关实际配置已接收；客户端新包加载及用户真实业务仍待验。[VER-0089](../verification/VER-0089-account-and-automation-recovery.md)。

2026-11-10 23:54，PM-20261110-002。[BUG-0085频道图片网关](BUG-0085-publisher-image-gateway.md)已运行接收，客户端错误分类待完整回归；[BUG-0086话题超限](BUG-0086-publication-topic-overflow.md)、[BUG-0087失效频道与混选删除](BUG-0087-unavailable-channel-and-deletion.md)及[BUG-0083连续恢复](BUG-0083-automation-health-continuation.md)本轮fixed，完整回归进行中，真实业务由用户验收。

2026-11-10 13:39，[BUG-0084价目旧IP](BUG-0084-production-billing-origin.md) fixed并定向验收closed。新域名同源检查退出2→0，日常0.1.11窗口显示正常价目和价格自动更新，原鉴权／余额不变；付费生成及整体部署身份不在本项通过范围。

2026-11-10，[BUG-0084 新域名价目仍返回旧IP](BUG-0084-production-billing-origin.md)，open，P1。实际安装0.1.11及新域名GET复现，价目200但managedAiBase不匹配，正式受管AI准入仍受阻；平台运行与仓库身份同时需接收，尚未修复。

2026-11-09，[BUG-0083 短暂AI检测断网中断批次](BUG-0083-automation-health-continuation.md) fixed后通过486核心、100原生和65相关UI，源码及隔离范围closed，实际安装与用户业务待验。

2026-11-09，BUG-0078／0079／0080／0081固定99f6f42／0.1.8完整门禁通过，工程状态closed。实际更新与用户安装边界见[VER-0076](../verification/VER-0076-retry-preflight.md)。

2026-11-08 22:48，[BUG-0082 标题组合超限与单条阻塞](BUG-0082-title-overflow-batch-blocking.md) fixed后针对性验证完成、closed。477核心、100原生及165相关UI通过，实际安装沿工作项接收。

2026-11-08 21:08，[BUG-0081 完成批次切页返回入口隐藏](BUG-0081-completed-batch-navigation.md) fixed。强制先读到完成快照的红例复现，修复后3次通过，完整门禁及更新接收中。

2026-11-08 19:30，[BUG-0080 括号格式开头识别](BUG-0080-title-prefix-brackets.md) fixed，完整标签语法覆盖双素材模式，保留作品名称。

2026-11-08 19:17，[BUG-0079 暂停批次下载任务无法从详情重试](BUG-0079-paused-download-retry.md)，fixed、定向回归通过。

2026-11-08，[BUG-0078](BUG-0078-retry-preflight-feedback.md) open。手动重试等待状态被原Job错误覆盖，上传已知缺项在确认框后才校验，按批准计划实施状态分层与Rust只读预检。[WORK](../worklog/WORK-20261108-retry-preflight.md)。

2026-11-08 18:28，[BUG-0077](BUG-0077-platform-system-proxy.md) closed。对方系统慢约8小时，证书尚未生效，同链时间回放红绿通过，用户校时后确认登录恢复。[VER](../verification/VER-0075-account-clock-skew.md)。

2026-11-08，[BUG-0076](BUG-0076-registration-input-alias.md) fixed、待新包提示验收。409／INPUT_INVALID按公共注册上下文兼容，已存在账号提示登录，正常注册路径由用户确认成功。457核心、99原生最终复跑及42Node通过，原生首轮超时单列。[VER](../verification/VER-0073-registration-feedback.md)。

2026-11-08，[BUG-0075](BUG-0075-packaged-frontend-url.md) fixed、待用户安装启动验收。首包因盘符路径被解析为Url撤回，相对目录、实际EXE内嵌检查及出包门禁通过。新包112项内嵌、169项外置资源和生产前端加载已验证。[VER](../verification/VER-0070-latest-release-sync.md)。

2026-11-07 22:43，[BUG-0074](BUG-0074-publisher-gateway-busy.md)等待源码子范围fixed、待运行接收。原号有界等待、关停、撤销和已受理结果保护通过7项专项，完整平台1063通过／1原条件跳过，桌面450核心／84原生及35Node通过。[VER](../verification/VER-0069-publisher-gateway-busy.md)。

2026-11-07，[BUG-0074](BUG-0074-publisher-gateway-busy.md) fixed。繁忙提示明确，0积分失败回执与同号意图原子对齐，未知及迟到保护通过。449核心／84原生与35Node通过，前端模块已提供，后台安全重开待验。[VER](../verification/VER-0069-publisher-gateway-busy.md)。

2026-11-07，[BUG-0073](BUG-0073-download-total-regression.md) fixed。浮点估算统一解析，同流漏报保留有效大小，切流清除。7新增回归、447核心及84原生通过，正常后台重开与运行验收待完成。[VER](../verification/VER-0068-download-size-feedback.md)。

2026-11-07，[BUG-0072](BUG-0072-window-operations.md)整体open。原生窗口投递目标缺失已定位，反馈及异步子范围fixed，三红例转绿、117项相关UI和4项窗口专项通过。授权重开后真实往返被用户Esc中断，辅助窗口消失来源待查。

2026-11-07，[BUG-0071](BUG-0071-automation-replacement-exhaustion.md) fixed。终止原因区分次数用尽与候选不足并同事务写入任务/成员，19:29最终后台已接收。后续地区与Cookie持续补选沿pipeline3新范围实现，439核心、76原生、72UI及31脚本通过，真实新批次待验。

2026-11-07，[BUG-0069](BUG-0069-automation-state-sync.md) fixed。摘要与弹窗不同口径的双入口红例复现后统一只读状态，73项既有UI及定位器修正后的两项完整同步回归通过，后续界面精修合验接续，实际窗口由用户复测。[VER-0059](../verification/VER-0059-automation-feedback.md)。

2026-11-07，[BUG-0068](BUG-0068-automatic-activity-layout.md) fixed，自动批次进度被Flex收缩并套用表格规格，浅深宽度红例复现后统一为整行任务概览。双入口、真实指标与原过程弹窗专项通过，相关UI及实际窗口复测分别记录。

2026-11-07，[BUG-0067](BUG-0067-automatic-source-preparation.md) fixed。真实3条自动批次资料失败复现来源地区限制，补精确分类与自动预检错误写回，原请求及已付费成果保留。运行加载和用户复测分别留证。[VER-0059](../verification/VER-0059-automation-feedback.md)。

2026-11-07，[BUG-0066](BUG-0066-batch-copy-layout.md) fixed，批次展开独占整行，编辑字段在前、资料记录折叠，浅深宽窄与短窗专项通过，实际窗口视觉待验。

2026-11-07，[BUG-0065](BUG-0065-dialog-hidden-focus.md) closed，公共弹框Shift+Tab将隐藏操作当作末项，浅深红例及最新键盘循环复验通过，实际窗口视觉沿UI工作项待验。

2026-11-07，[BUG-0063](BUG-0063-publication-preferences-alignment.md) fixed。高级设置统一内容包含块，浅深宽窄边线回归通过，实际窗口视觉待验。[VER-0058](../verification/VER-0058-publication-detail-polish.md)。

2026-11-06，[BUG-0052](BUG-0052-source-keyword-adjustment.md)新两模式准备范围fixed，预留来源标记预算并复用就绪成果；[BUG-0064](BUG-0064-material-progress-count.md)步骤编号与就绪描述fixed，均有红绿专项证据，普通用户视觉另验。[VER-0057](../verification/VER-0057-publication-material-modes.md)。

2026-11-06，BUG-0063，发布文案高级设置边线错位，open。[记录](BUG-0063-publication-preferences-alignment.md)。

2026-11-06 17:48，[BUG-0062](BUG-0062-cleanup-validation-and-token-retry.md)真实生成范围open。最新平台同输入仍因不存在及重叠报告片段失败，原fixed历史保留。无报告失败后的人工恢复说明同时待闭合。[证据](../verification/VER-0056-task-workflow-audit.md)。

2026-11-06，[BUG-0062](BUG-0062-cleanup-validation-and-token-retry.md) fixed。分别复现报告矛盾和真实增强导语为空，补确定性组装、结构化输出、原结果复用、失败预算和终态回执。本机已加载，新增真实效果待用户验收。

2026-11-06 16:33，BUG-0060，fixed。浅深主题复现并修正5px滚动条切换，相关与全量回归通过，实际绘制与Windows缩放待验。[记录](BUG-0060-hover-window-stability.md)。

2026-11-06 16:03，[BUG-0061](BUG-0061-readonly-cleanup-result-close.md) fixed，只读结果关闭与生成忙态分离，六项复现转绿、74项相关UI通过，普通窗口待用户复测。

2026-11-06 15:52，[BUG-0061](BUG-0061-readonly-cleanup-result-close.md) open，文字处理中只读结果弹窗无法关闭，PM-20261106-003接续复现与修复。

2026-11-06 15:45，[BUG-0056](BUG-0056-navigation-busy-notice.md)资源详情返回任务漏项已fixed，四例先复现后修复、144项相关UI通过。原侧栏范围通过记录保留，普通窗口点击待用户复测。

2026-11-06，BUG-0060，悬停整窗晃动调查中。[记录](BUG-0060-hover-window-stability.md)。

2026-11-06，[BUG-0056](BUG-0056-navigation-busy-notice.md)、[BUG-0057](BUG-0057-cleanup-failed-retry-feedback.md)、[BUG-0058](BUG-0058-source-homepage-alias.md)及[BUG-0059](BUG-0059-ai-preflight-and-task-isolation.md)按当前源码fixed，真实正式计费、自动价目和新任务作用域见[VER-0053](../verification/VER-0053-ai-live-recovery.md)，普通视觉单列。

2026-11-06 14:29，PM-20261106-003 / BUG-0056，Codex，P1，本轮导航子范围源码与隔离验证完成，待用户实机复测。左下账号/积分统一忙态，普通等待中性显示并随操作结束清理；98项相关UI及Web构建通过，保留真实错误和关闭保护。[记录](BUG-0056-navigation-busy-notice.md)。

2026-11-06 02:52，[BUG-0054](BUG-0054-points-scroll-return.md)与[BUG-0055](BUG-0055-tooltip-blocks-navigation.md)已closed，保留原失败并经最终完整463项UI回归通过。

2026-11-06，全量回归发现[BUG-0054](BUG-0054-points-scroll-return.md)积分滚动保存时序和[BUG-0055](BUG-0055-tooltip-blocks-navigation.md)提示层拦截导航，针对性修复后继续完整验证。

- [BUG-0052 原关键词超限恢复](BUG-0052-source-keyword-adjustment.md)，closed，自动整理/红色预览/显式确认，原资料保留；344核心/70原生/29UI与正常后台加载通过，原实单由用户确认。

- [BUG-0053 原任务删除后误显示已分配](BUG-0053-deleted-resource-assignment.md)，closed，31项UI、344项核心及真实桌面通过；原任务已删除与真实预留分开，来源防重保留。

- [BUG-0051 旧上传关联导致恢复/删除死锁](BUG-0051-uploaded-video-reset-deadlock.md)，closed，338核心/70原生/22UI通过，实际新后台解除原记录、删除预览恢复；素材与7项任务保留。

- [BUG-0050 频道文字生成后的积分缓存](BUG-0050-channel-text-billing-cache.md)，closed，成功及未知结果刷新现有钱包/记录，固定回归和前端热加载通过。

- [BUG-0049 统计入口拒绝导致资源库整体撤显](BUG-0049-summary-admission-invalidates-catalog.md)，closed，精确兼容401/403旧入口，18权限/缓存及真实接口通过，正常新后台已恢复20资源/20封面。

- [BUG-0049 统计入口拒绝导致全资源撤显](BUG-0049-summary-admission-invalidates-catalog.md)，closed，精确旧入口兼容、拒绝统计清理及真实目录恢复完成；统计平台发布另验。

- [BUG-0048 资源封面失败后无法恢复](BUG-0048-resource-image-retry.md)，closed，区分空地址与加载失败，有界重试、刷新和手动恢复通过，57项相关UI及真实原生目录20/20成功。

- [BUG-0046 已结束批次隐藏原失败任务重试](BUG-0046-ended-batch-retry.md)，fixed，原任务真实状态、结束批次选中重试与原检查点恢复已补齐，后台加载和用户实际验收单列。

- [BUG-0044 原资料预填误触发覆盖确认](BUG-0044-source-prefill-overwrite.md)，closed，首次应用与已编辑内容分别保护，固定91项相关UI通过。
- [BUG-0045 资源分页实际条数](BUG-0045-resource-page-count.md)，closed，按实际卡片数显示，服务端总数与页码保留，固定91项相关UI通过。

2026-11-05 15:23，[BUG-0043](BUG-0043-upload-speed-empty-samples.md) fixed，上传提交速度被空采样覆盖，5秒窗口及界面解释已通过核心/原生/UI回归，正常后台加载待验。

- [BUG-0042 上传完成后的空视频资料误报频道归属](BUG-0042-uploaded-video-empty-metadata.md)，fixed，新增空资料/缺字段恢复回归及Google28项通过，真实Studio结果待核对。

- [BUG-0041 任务素材未就绪时的上传入口与恢复指引](BUG-0041-job-recovery-guidance.md)，fixed，源码与隔离验证通过，正常后台及真实恢复待验收。

- [BUG-0040 本地图片预览重复处理](BUG-0040-repeated-image-preview-processing.md)，fixed，限量缓存与专用缩图的原生回归通过，正常后台加载待验。

2026-11-04，[BUG-0039 文案反馈重复](BUG-0039-publication-feedback-duplicate.md)关闭源码及隔离UI范围，单一红色弹框和异步焦点归还完成，72项兼容及红色18项分别通过。

2026-11-04 18:22，资源自动化BUG-0033至BUG-0036已修复并通过固定字节回归，状态fixed，合并及真实运行待验。

2026-11-04，[BUG-0037上传进度](BUG-0037-upload-progress-feedback.md)关闭前端/隔离范围，22项UI与构建通过，真实海报终态继续按原任务核验。

2026-11-04，资源自动化复核登记open的[BUG-0033崩溃断点](BUG-0033-automation-crash-checkpoints.md)、[BUG-0034每日名额](BUG-0034-automation-resume-daily-limit.md)、[BUG-0035未知上传](BUG-0035-automation-unverified-ledger-recovery.md)及[BUG-0036失效补选](BUG-0036-automation-withdrawn-reselection.md)，共5个隔离复现失败。

2026-11-04，[BUG-0032 勾选框选中外观](BUG-0032-checkbox-selected-style.md)修正公共选择器优先级，closed（源码与浏览器），针对性及完整回归见VER-0032。

2026-11-04，[BUG-0031](BUG-0031-resource-card-alignment.md)追加全卡片时间精修，修复等宽/分行及未知高度，最终58项通过，保持fixed待用户视觉验收。

2026-11-04，[BUG-0031](BUG-0031-resource-card-alignment.md)按用户视觉反馈重开，平台排名图标及留白续修已通过58项，保持fixed待用户视觉验收。原56项通过与原范围关闭记录保留。

2026-11-04，[BUG-0031](BUG-0031-resource-card-alignment.md)关闭源码/隔离范围。左右卡片与工作面共享基线，最终56项资源/公共组件通过，人工视觉待验。

2026-11-03，[BUG-0030](BUG-0030-google-second-application.md)为closed（源码/隔离及原生存储范围）。两应用授权/重开/续期/上传恢复、完整核心178、最新Google44及原生最终55通过，真实Google双账号上传单列待验。

2026-11-03：[BUG-0029](BUG-0029-resource-opaque-denial.md)closed（桌面源码/隔离/Windows10范围）；无有效信封401/403立即撤显，保留软件登录和安全诊断。

2026-11-03：[BUG-0027](BUG-0027-resource-initial-page.md)高级频道子范围closed；固定时钟先失败，修正后针对性及完整204项通过，见[VER-0029](../verification/VER-0029-ui-layout-polish.md)。

2026-11-03：[BUG-0028](BUG-0028-resource-expiry-revalidation.md)：closed（桌面源码/隔离期限重验），原失败保留；服务器时间导出的展示截止与安全重验分开，迟到补读有上限，Windows9项通过，日常服务切换另验。

2026-11-03：[BUG-0028](BUG-0028-resource-expiry-revalidation.md)：open / P1；到期重验迟到后未继续取得服务端总数，原生失败证据保留，沿FEAT-0006补修。

2026-11-03：[BUG-0027](BUG-0027-resource-initial-page.md)：closed（初始分页 UI 范围），可控时钟及原组合筛选通过；修正后41项针对性检查通过。

2026-11-03 00:35：[BUG-0026](BUG-0026-resource-visibility-invalidation.md)：closed（桌面源码/隔离撤显）；原失败保留，完整180UI和Windows8项通过，平台规则/真实入口待验。

2026-11-03：[BUG-0026](BUG-0026-resource-visibility-invalidation.md)：open / P1；已确认不可见资源的列表/详情/来源撤显及迟到保护，待复现修复。

- [BUG-0025 Vite缓存隔离](BUG-0025-vite-cache-isolation.md)：closed（浏览器范围），原完整164项与并发AI6复验通过。

- [BUG-0024 开发页面图片 CSP 未实际拦截](BUG-0024-development-csp.md)：closed / P1；Vite 返回共享 CSP，Windows 原失败样例及 7 项隔离链复验通过。

- [BUG-0022 API 未知结果在输入变化后换号重发](BUG-0022-api-unknown-input-retry.md)：closed（本轮隔离验证） / P1；4组不相容输入及无回执旧任务均保持编号/不重发，恢复原输入可继续，定向复验通过；整体装载另验。
- [BUG-0023 AI 记录页缺少统计范围说明](BUG-0023-ai-record-scope-copy.md)：closed（本轮隔离验证） / P2；已补平台与外部API统计边界，最新真实React定向1/1通过，原生显示随整批核对。

- [BUG-0021 新来源历史工作区字段与状态无法认领](BUG-0021-v060-legacy-schema.md)：closed（本轮隔离验证）；已补齐已知字段/四态/回执/缓存恢复；真实认领正反例通过，最终原生/字节复验见VER-0022。

- [BUG-0020 下载默认代理与执行反馈迁移缺口](BUG-0020-execution-feedback-migration.md)：fixed，默认继承本机网络及过程/失败反馈已补齐，核心/原生单元/相关UI通过；实际WebView2重载待验，见[VER-0019](../verification/VER-0019-execution-feedback.md)。

- [BUG-0019 交接误改已购布局](BUG-0019-purchased-ui-layout-regression.md)：closed，恢复原侧栏/登录布局，针对性13项及向导8项分别通过；真实原生待核对。

- [BUG-0018 应用标志不一致](BUG-0018-brand-icon-consistency.md)：fixed，品牌5项、相关8项及原生资源对应通过，真实原生屏幕待验。

从 BUG-0001 编号；先阅读 [通用防回归](prevention.md)。

[总入口](../README.md) / [模板](TEMPLATE.md)

本项目缺陷按实际复现与源码对照登记，不继承来源项目的关闭结论。

- [BUG-0001 模板工具修复](BUG-0001-template-tooling.md)：编码与缓存标记，已修复并针对性验证。
- [BUG-0002 关闭同步时误报忙碌](BUG-0002-disabled-status-monitor.md)：closed，已按原后台开关判断修复并回归。
- [BUG-0003 本机控制页单次启动超时](BUG-0003-local-control-intermittent.md)：open，尚未复现根因，已加入受限诊断。
- [BUG-0004 参考帧超时分类](BUG-0004-reference-timeout-code.md)：closed，恢复原步骤错误码和可继续语义。
- [BUG-0005 配置导入弹框与密钥清除](BUG-0005-import-dialog.md)：closed，原弹框、清除、失败重试与成功选择模型已回归。
- [BUG-0006 AI 总等待超时分类](BUG-0006-ai-deadline.md)：closed，总等待错误码与请求恢复提示已回归。
- [BUG-0007 原生命令权限缺失](BUG-0007-native-command-permissions.md)：closed，声明/授权一致性与真实 WebView2 业务链通过。
- [BUG-0008 历史订阅方式隐式改变](BUG-0008-historical-provider-selection.md)：fixed，安全转换入口、失败/重开/归属验证通过；不恢复共享个人授权，R-008 取舍待复核。
- [BUG-0009 Windows HTTP socket 生命周期](BUG-0009-windows-http-socket-lifecycle.md)：closed，分段请求与严格 EOF 全量回归通过。
- [BUG-0010 参考提取失败指引](BUG-0010-reference-failure-guidance.md)：closed，真实短视频错误转换、图片保留与暂停回归通过。
- [BUG-0011 平台时间格式](BUG-0011-platform-expiry-format.md)：closed，恢复原 ISO 时间语义，1,228 值对照及全量通过。
- [BUG-0012 Python 兼容基线版本](BUG-0012-python-runtime-baseline.md)：closed，按来源 3.12 修正日期及 Unicode，86 核心、28 原生与工程检查通过；原清理限制另保留。
- [BUG-0013 账号表单原生校验与旧反馈残留](BUG-0013-auth-feedback.md)：closed，字段校验、零无效 IPC、切页/编辑清理、计时器与焦点回归通过。
- [BUG-0014 密码显隐重复](BUG-0014-password-reveal.md)：closed，真实键盘＋原生节点绘制复现先失败后通过，浅深/缩放与最终 33 项回归通过。
- [BUG-0017 返回登录窗口不缩小](BUG-0017-auth-window-sizing.md)：closed，已去除仅增大策略，真实原生尺寸往返、最大化后恢复和轮询保持通过。
- [BUG-0015 登录失效后任务控制](BUG-0015-expired-session-task-controls.md)：closed，独立后台忙态、失效登录取消/重试与真实原生关闭保护通过。
- [BUG-0016 切页丢失任务选择与筛选](BUG-0016-workspace-navigation-state.md)：closed，同账号保持、移除剔除、退出换号清空及真实原生复验通过。

2026-11-04，BUG-0038 模型建议被排队滚动立即关闭，closed（源码及隔离UI范围），原断言连续5次及完整289项回归通过。 [记录](BUG-0038-model-suggestions-scroll.md)。

2026-11-05，[BUG-0047上传大小显示](BUG-0047-upload-size-display.md)关闭源码与针对性范围，摘要和明细统一整数十分之一MiB，正常后台已加载。
