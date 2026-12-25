# VER-0036 发布文案配置与统一发布链路

PM-20261104-004 / FEAT-0009，2026-11-04，待验收。源码及隔离验证完成，正常后台已加载，真实外部场景与WebView2人工视觉单列。

## 字节与证据

工程为 F:\video-publisher-desktop。开工454项dirty摘要、补丁、分支和HEAD归 `artifacts/publication-copy-20261104/baseline`。本轮维护文件清单、最终身份及UI固定副本清单归同一证据根，artifacts由本机外部保管。

UI固定副本通过独立回环5287和独立Vite缓存运行，开工对照通过5288运行，最新增量通过5290运行。副本仅调整Vite缓存路径及测试入口端口，应用代码按SHA256核对。采用命令行和合成数据验证，平台Key、许可、真实上传与用户数据各自按实际范围记录。

分支dev，HEAD为a4ad30ad4ec08769024e07596709bac16deb2cbc。交付dirty身份及补丁归delivery-manifest.json、delivery-identity.json、delivery-tracked.patch。维护归属见delivery-ownership.json。

## 覆盖

| 要求                          | 代码及验证入口                                     | 当前证据                                          |
| ----------------------------- | -------------------------------------------------- | ------------------------------------------------- |
| 通用/频道整份继承及恢复       | publication store，PublicationPanel                | storage profiles测试，UI overrides用例            |
| 首次配置及版本冲突            | profile validation/CAS，配置对照保留草稿           | storage failed_write，UI failure/conflicts        |
| 默认规则及繁简情节词          | publication rules                                  | template/topics/shared_v1测试                     |
| 自己的说明与单次变量替换      | rules build/render                                 | source_promotion/single_pass测试                  |
| 标签去重、手工话题及UTF-8边界 | normalize_tags/validate_content                    | manual_hashtags/utf8测试                          |
| 三入口和原来源独立            | MaterialCatalog、手动资源、planning/automation_job | 工作台和resource-automation UI，原生自动链路      |
| 单条人工编辑保留              | JobEdit事务及人工绑定                              | new_task_manual_copy测试                          |
| Key、License、真实依据        | AiPacking现有授权链                                | missing_key/evidence/owned_workspaces测试         |
| 未决请求与重开                | 独立publication_requests及输入指纹                 | unknown_reopens/cancelled_response测试            |
| 格式错误与来源推广检查        | AI输出校验及保存结果复验                           | malformed/forbidden_result测试                    |
| 封面准备独立                  | 独立cover_prompt操作                               | cover_preparation保留发布字段测试                 |
| 部分失败与再次确认            | publication_confirmed、batch_review/edit/evidence  | batch reconfirm/expiry测试，批次UI编辑用例        |
| 已确认与上传锁                | job guard及fingerprint兼容                         | apply_checks/legacy_fingerprint，旧上传检查点回归 |
| 实际说明一致                  | 单一render与Google snippet/export                  | 共同样例、真实Rust批次模拟上传的最终snippet断言   |
| 界面与可访问性                | 统一控件、草稿导航、关闭式预览                     | 浅深主题、宽窄、焦点归还，完整289及最新58＋10项UI |

## 门禁记录

- 发布文案核心专项24项通过。完整核心260、原生61通过，6项原有外部集成场景按默认条件忽略。日志为publication-tests-final.log、workspace-tests-delivery.log。
- 发布文案、资源自动化与工作台早期37项定向UI通过。首轮完整回归在99项通过后遇到3项布局失败停止，开工基线同样复现。并行UI工作项随后按其指定标准视口完善了布局用例，保留宽窄窗口覆盖。
- 第一轮完整289项为288通过、1项服务模型菜单失败。事件探针确认排队滚动立即关闭弹层，首轮仅阻止转焦滚动未解决。BUG-0038修复后保留原断言，连续5次通过，再运行固定副本完整289项全部通过，日志ui-all-repaired.log。
- 完整副本之后合并的JobEditor、PublicationTaskTools、automation/publication/tasks样式及相应用例，另在ui-latest逐文件固定。58项主流程和控件回归通过，追加detail-content-polish及最新unified-polish共10项通过，日志ui-latest-final.log、ui-latest-supplement.log。新样式与新用例的通过范围以这两批结果为准，完整副本与最新字节差异单列ui-full-to-latest-differences.json。
- 22:35再次合并任务详情命令区最新精修后，最终ui-final-merge-2的58项文案、自动批次、过程详情、工作台及布局回归通过，日志ui-final-merge-2.log。311项输入清单为ui-final-merge-2-manifest.json，与当前源码比较无差异，见ui-final-merge-2-root-comparison.json。前一份最终补验副本遗漏品牌图标，已停止其运行，保留ui-final-merge.log作为无效测试环境证据，补齐图标后从新副本完整重跑。
- Web及独立AI构建、Node8、工作区Rust check、Clippy、Rust格式已通过。新增UI用例严格TypeScript检查通过。Web包体积保留Vite现有提示。
- 最终全仓Prettier通过，日志format-delivery-final.log。Web最新合并构建通过，日志build-web-final-merge.log。最终文档链接检查通过，精确数量见docs-delivery-final.log。两份其他会话记录的格式整理经非空行比较保持原文字，依据为formatting-only-comparison.json。
- 启动器首轮遇到旧Vite退出时的短暂端口占用，遵守端口保护退出。确认端口释放后通过正式源码入口重试，具体进程和字节依据见runtime证据。

## 22:42 标签数量最终补验

收尾对照确认缺少实际标签数量提示后，补齐配置预览、任务编辑、任务完整预览及批次编辑/预览。标题、正文中的人工话题一起计数，追加标签先按规范化去重，展示计算与Rust权威限制校验分别维护。

Node增至9项通过，覆盖混合繁简/全角标记、重复追加标签、人工话题及61个边界。ui-final-merge-3的58项全部通过，含生成5个、人工追加后6个和批次实际5个的数量断言。312项输入逐文件清单为ui-final-merge-3-manifest.json，后续共享文件变化以最终比较清单为准。本阶段对应前端字节结论与历史289、阶段58＋10及第二阶段58分别保留。

补齐后Web构建、严格TypeScript及全仓Prettier通过，日志build-web-topics.log、test-types-topics.log、format-topics.log。最终文档链接检查见docs-topics.log。此前Rust输入保持原样，核心260、原生61、check/Clippy及Rust格式结果仍对应相同维护字节。

## 正常运行加载

只读核实自有进程与当前工作区，原任务为ready/error/paused/draft，无运行队列、活动批次、品牌生成和文案生成。对核实归属的PID15412调用正常关闭，保留关闭保护。首轮启动器端口占用提示也仅正常关闭本次已确认归属的WScript窗口，未强制终止其他进程。

重试成功后，PID38084于2026-11-04 21:49:04创建，窗口标题Video Publisher、正常源码入口Vite5197及后台均就绪。二进制SHA256为B8338EA7187A6C8ADDFCB5313A11C797A1DEE75CD7DEEBE47A624AB0D4417A44，依据为runtime-loaded.json和startup-1793800131496-20763.log。工作区schema7及新表结构核对通过，原有任务保留，其他闲置工作区未迁移。窗口存在与构建加载证据分别保留，人工视觉由独立验收确认。

## 最终合并、版本更正与加载回执

并行BUG-0039将发布文案失败反馈归到单一弹框。第四份固定输入出现58通过、1项关闭后焦点失败，之后接收请求前保存触发按钮及公共returnFocus修复。第五份合并72项全部通过，第六份文案13项通过，第七份红色提示及重复关闭/重试14项通过，日志ui-final-merge-5.log至ui-final-merge-7.log。它们与历史完整289项各自绑定固定输入，结果不累加。最新312项输入归ui-final-merge-7-manifest.json，交付比较中登录组件及其样式/用例的后续增量归其登录工作项，发布文案、批次及公共弹框字节已接收。

最新Rust全量为核心260、原生65通过，6项外部测试保持忽略，日志workspace-tests-current-final.log。此前新增预览性能红测及进程5秒断言曾在并发全量失败，接收预览实现后原断言串行64及最终默认并发65通过，失败日志workspace-tests-schema8.log保留。进程时限首次失败的原因未确定，本轮没有放宽断言。最终check/Clippy/Rust格式见current-final日志，Web及严格TypeScript见delivery-current日志，Node最终为9项。

最终全仓Prettier通过，依据format-final-accepted.log。其他会话新工作记录的重复空行仅按既定格式收敛，格式前副本及非空行比较归format-before和formatting-only-comparison.json。交付清单记录当前dirty字节，Rust门禁启动后变化检查归rust-later-changes.json；登录界面后续增量继续归其自身验收。

交付比较发现门禁后新增的Rust字节仅为cfg(test)的live_upload_inspection只读外部探针，沿原显式外部场景留验。WORK-upload-feedback在格式整理后由原会话追加合并收口，因此最终非空行对照包含该后续正文差异；其追加内容保留，格式前与各阶段结果分别追溯。

历史加载记录中的schema7是启动前检查值。只读核对确认工作区实际为schema8，schema8备份于21:49:06建立，原21:49二进制同时包含文案v1和过程v2标记。依据runtime-schema8-confirmation.json更正，原启动前证据保留。

最终重载核对时原PID38084已退出，按归属检查停止后续关闭动作。另一已授权会话已于23:08:11重载本工程，接收实际PID39036及SHA256 F9704178BC6F1FA626CA44DD956E745AFAD88939EC4BB49F19493A10C684E655。当前窗口句柄存在，两个能力标记为true，工作区schema8，正常5197模块200且包含实际标签数量及反馈弹框。依据runtime-final-loaded.json及runtime-final-workspace.json。首个模块探针受本机代理返回502，使用本次请求的NoProxy后200，没有改系统代理。

## 待验与独立范围

真实WebView2人工视觉、Windows实际系统缩放、真实付费AI生成及Google发布端到端仍待验。本轮没有发起真实付费生成或新上传。可从发布频道的发布文案配置、任务详情文案预览、资源自动清单确认三个入口人工复核。

默认忽略的6项原生场景包括已有上传会话只读检查、本地WSL旧资源路由、本地WSL HTTPS、真实本地视频准备/暂停/恢复/导出、已配置服务真实文案/封面生成、真实服务登录/模型/加密重开。它们需要显式环境与输入，本轮未运行，不计入通过项。自动流程与上传恢复在当前Rust合成网关和真实本地磁盘测试中已合并复验，实际外部结果另行签收。

[需求](../features/FEAT-0009-publication-copy.md) / [合同](../integration/publication-copy.md) / [WORK](../worklog/WORK-20261104-publication-copy.md)
