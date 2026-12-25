# VER-0050 统一 AI 文字清理

PM-20261105-001 / FEAT-0012，2026-11-06，Codex。源码完成、隔离验证通过、本地运行已更新，待用户真实业务及最终视觉验收。[实施计划](../project/PLAN-20261106-unified-source-cleanup.md) / [WORK](../worklog/WORK-20261105-source-metadata-modes.md) / [合同接收](../integration/publisher-source-cleanup-v2.md)。

## 身份与边界

桌面 dev / a4ad30ad4ec08769024e07596709bac16deb2cbc，开工 973 项 SHA。平台 dev / 1bb7649765adda6991ed545c6a4ac2307885fc39，开工 1614 项 SHA。两者均有既有 dirty 改动，完整清单保存于 artifacts/unified-source-cleanup-20261106。后续并行改动单独核对。

实际本机平台镜像基线为 sha256:5191c2e1092e789eee3d21665256d9b8ef9a39347f0f7a132c7cd9575fc6c42e，实际运行提供方文件与开工 SHA 相符。镜像包含较新的资源上游恢复，候选仅覆盖本次计费格式服务、生成合同及包版本。候选详情见同目录 platform-candidate.json，实际切换已完成。

## 已执行的检查

| 检查                | 本轮结果                                                | 证据                                                         |
| ------------------- | ------------------------------------------------------- | ------------------------------------------------------------ |
| Rust 核心全量       | 362 通过                                                | rust-tests-final-11.log                                      |
| 原生完整串行        | 70 通过，11 个原有外部诊断 ignored                      | native-tests-final-12.log                                    |
| 最新统一清理补验    | 16 通过，含八种增强组合、三历史配置迁移、主动转换及恢复 | core-supplement-final-13.log                                 |
| Node 契约及规则     | 21 通过                                                 | node-tests-final-2.log                                       |
| 桌面完整 UI         | 463 通过，对应固定输入7                                 | ui-full-final-8.log / ui-fixed-input-7.json                  |
| 最后受影响入口      | 80 通过，对应固定输入10                                 | ui-targeted-final-10.log / ui-final-input-10.json            |
| 最终弹框与清理 UI   | 7 通过，含独立焦点引用、920px弹框及窄窗布局             | ui-modal-final-12.log / ui-final-modal-input-12.json         |
| Web 类型及构建      | 通过，保留原有大 chunk 提示                             | build-web-final-8.log                                        |
| Rust check / Clippy | 通过                                                    | check-rust-final-2.log / clippy-final-4.log                  |
| 平台全量 Node       | 868 项中865通过，3项部署清单依赖失败                    | platform-fixed-all-tests-6.log                               |
| 平台失败项复验      | 补齐固定副本遗漏的3份原有忽略制品，6项通过，含上述3项   | platform-fixed-preview-7.log                                 |
| 实际候选隔离 HTTP   | 25通过，含新旧协商及18共同样例                          | candidate-tests-2.log                                        |
| 实际 PostgreSQL     | 1组通过，含迁移、受限角色、v2成果、Token及幂等账务      | candidate-pg-final-2.log                                     |
| 平台合同生成及边界  | 通过                                                    | platform-contracts-final.log / platform-boundaries-final.log |
| 最终格式及文档      | 见收口追加                                              | final-format.log / final-rustfmt.log / final-docs.log        |

测试存在包含关系，不相加为独立业务用例总数。完整 UI 后有局部更新，以80项及最终7项对应最后字节，不能把早期463项继承为后续全部重跑。最终338份前端、共享、合同及UI测试文件与ui-final-billing-input-16.json逐项相符。最后补齐PublisherBillingPrices的单处Prettier换行后，再跑清理与积分中心41项通过，见ui-billing-final-16.log；前述完整回归保持原字节归属。

## 业务对应关系

| 范围                         | 实现与验证入口                                                                                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 清理、空说明、最小改动和报告 | publication/cleanup.rs、共享18样例、shared_v2_cases_match_native_validation及平台同样例测试                                                                                             |
| 八种增强、一次组合和标签目标 | all_eight_enhancement_combinations_use_the_same_assembler、optional_template_renders_target_once_and_preserves_source、tag_supplementation_follows_rules_and_never_displaces_fixed_tags |
| 身份、疑似和确认失效         | residual_identity_requires_review_but_target_link_is_allowed、report_cannot_invent_source_spans_or_hide_review、upload_approval_is_bound_to_the_final_content_and_target                |
| 历史配置和主动转换           | schema14_profiles_migrate_only_their_effective_options、schema15_reopen_keeps_legacy_jobs_and_converts_only_on_explicit_action及真实数据库摘要                                          |
| 缓存、未知、取消和重新生成   | unified_ai测试组覆盖原请求重开恢复、固定说明复用、取消后的完成成果复用和无效结果显式再生成                                                                                              |
| 手动资源和连续发布           | new_manual_resource_task_uses_unified_policy_without_calling_ai、unified_resource_publication_uses_confirmed_text_and_preserves_download_checkpoints及resource-automation UI            |
| 自动批次和选中重试           | PublicationBatchCopy及既有automation队列回归，保留成员归属、未就绪状态和暂停规则                                                                                                        |
| 配置、资料及成品预览         | source-cleanup、publication-copy、publication-guide、manual-ai-preparation UI，含草稿、旧后台、忙态、焦点及窄窗                                                                         |
| 费用和用量                   | 真实PG场景输入11、输出7、总18 Token；原号重放只调用一次上游、结算一次30积分，实际价格仍来自配置                                                                                         |
| 预览、导出和上传             | 沿同一已保存Publication成品和确认指纹，保留媒体与上传检查点回归                                                                                                                         |

## 首次失败与修正

新增 UI 用例按 label 选择启用后的必填文本框失败，修正为稳定的 textbox 可访问名，业务规则保持。新增迁移用例错误地把保存前带井号标签当作存储值，已按实际保存归一化构造 schema14 样例，保留精确归档断言。最初使用错误 Cargo 包名未执行测试，改用实际 video-publisher-core。候选首轮读取镜像中不存在的 TS 源目录失败，改为仅覆盖运行提供方和编译合同，TS 源码在平台仓独立交付。

Windows 控件操作曾发生坐标越界与缓存元素失效。恢复后只读取当前窗口，确认任务列表已无运行任务。真实业务内容、令牌和密钥不保存到本轮证据。旧任务失败原因由原任务处理，本次不触发重试。

完整UI发现积分返回滚动位置丢失及文字提示挡住导航，分别按[BUG-0054](../bugs/BUG-0054-points-scroll-return.md)与[BUG-0055](../bugs/BUG-0055-tooltip-blocks-navigation.md)先复现后修复。仅pointerleave收起的尝试仍失败，已撤回。原断言保持，最终完整463项通过。其他旧用例仅修正精确选择作用域和生成前必要表单准备。深色启动一次5秒超时在独立原用例及完整运行通过。

最终Rust并发执行时原生进程管道计时断言一次失败，其余69项通过。未修改源码、超时或断言，完整串行70项通过。该现象与重负载同时发生，未据此宣称已定位计时环境根因。11项外部诊断保持未执行。

平台早期运行遇到未指定已安装Nginx路径、旧dist清单及固定副本遗漏3份清单制品。最后868项运行通过865项，余3项的原制品按字节补入后，原失败及相关测试共6项通过。未改断言或删覆盖，未声称一次868项完整全绿。

Windows curl遇本地证书撤销信息不可用，未关闭TLS验证或改系统策略，改用Node24系统CA验证链及主机名，并验证错误主机名被拒绝。

## 本地平台实际接收

合同包0.28.0，新OpenAPI SHA256为a2e7474d43210ecb7cbebf0bb0252ff877d313ccae9614621c1b05dfd18a3661，共同18样例SHA256为db8f5d8cb1edf8f2372442636a1f355555b52f0340804f1ffad9ab8d2d54f597。两仓一致，默认formats v1四项结构保持。

02:36本机已更新至sha256:e53dbbd813bbebc9a182c783ad8ccf80f31aca6332568671e8412649db299b44，payload SHA256为55eaed165c0411bf6a5877f04c270bf79f4782594912095a67a50ec0ad5a05c2。从实际父镜像仅覆盖本轮5份运行提供方/生成合同文件并重建清单，通过verifyRelease。platform-activation.json证明健康、原应用挂载保持，仅platform服务更新，实际字节与已测候选相符。

Nginx和PostgreSQL保持原运行，实际schema33、123张表和79个不可变触发器保持，本轮平台无需数据库迁移。切换前后pg_dump均实际恢复至独立scratch库并核对结构、受限权限及DML，既有业务总行数47691保持。备份摘要和恢复结果见backup-before-2.log、backup-after.log，私有数据库备份不进入交付包。旧镜像及受限状态目录中的原配置保留，回退通过activate-platform.py恢复该镜像与配置。

https-runtime.json证明Windows系统CA下https://127.0.0.1公开能力200、staging、协议5及最低0.1.0，未带会话的新格式入口401，错误主机名被拒绝。已认证协商在同镜像隔离HTTP通过，实际用户付费生成及发布未代行。

## 桌面实际加载

无活动任务及未保存表单后正常退出，再从npm.cmd run dev启动，Rust保持--no-watch。新进程22976，02:38:29启动，EXE SHA256为56a6f393450105fc47642a446ac0ad5a25e76845497414660ef14f77a202df23。正常WebView2中已看到统一清理说明、默认关闭的固定说明及三个增强，新配置没有三选一。

desktop-before-reload.json、desktop-after-reload.json及desktop-migration-result.json仅保存计数与哈希。当前工作区schema14→15，6条任务正文逐字节相同，5完成、1原失败。未认领历史工作区schema4及3条任务保持原字节。没有自动启动旧队列，当前配置未由验收修改。界面留在发布文案页，旧失败任务继续沿原恢复入口。

## 用户验收与边界

T01–T08工程实施已完成。用户通过含宣传、无宣传和空说明的资源，显式点击准备后核对原资料、报告与最终预览，再检查增强、固定说明、疑似确认、积分和Token。旧任务转换先看影响预览，已有上传绑定者沿原任务恢复。

真实AI质量、真实收费账号账务及Google上传发布由用户验收。浏览器宽窄/浅深/焦点和真实WebView2配置已验证，本轮未调整Windows系统缩放，11项外部诊断未执行。保留已有大chunk提示。交付继续为npm.cmd run dev启动的Windows源码工程。
