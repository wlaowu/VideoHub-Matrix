# VER-0045 原视频资料处理模式

## 2026-11-05 用户截图续修

沿PM-20261105-001与资源分页PM-20261101-001，用户明确完整沿用需要资源页确认后连续准备并上传，并反馈首次预填覆盖确认与实际卡片计数。续修基线908文件归artifacts/resource-flow-fixes-20261105/baseline.json，dev/HEAD沿本记录，原通过字节保留。当前范围在schema13增加原始发布确认，其他资料模式的手动流程保持原义。

新入口仅在original_publication_v1可用时启用。资源抽屉内确认目标频道、可见性、儿童受众、内容授权和完整沿用策略；请求身份及发布设置摘要持久化，复用ResourcePublish原队列完成读取、下载、原封面、原文案与上传。准备及原文案回填成功后兑现本次确认，修改发布设置或人工文案使旧确认失效。重复请求、已有来源任务、暂停/失败、原上传会话仍受原规则约束。成功提交后显示关联任务状态，不主动跳转详情。

共享前端判断区分首次来源预填与实际发布文案。资源及完整榜单页脚以itemCount表达本页实际卡片数，服务端总数、请求pageSize与页码保持。详情准备、已编辑保护和分页空态均有原行为回归。

| 检查         | 续修实际结果                                                          | 产物目录内证据                                |
| ------------ | --------------------------------------------------------------------- | --------------------------------------------- |
| 原问题复现   | 预填标题1个确认框；总数3829且页2实际1张仍标21–40，均先红后绿          | repro-red.log / pagination-red-3829-2.log     |
| 定向UI       | 5通过，含浅深、取消、授权与受众未确认不可提交、失败原地重试、不跳详情 | targeted-ui.log                               |
| 固定完整前端 | 91相关场景通过，满页/尾页、页面状态、缓存及焦点回归                   | fixed-ui-full.log / ui-fixed-manifest.json    |
| Rust核心     | 317通过；直接准备上传、重复防护、失败沿队列恢复及确认失效覆盖         | rust-full2.log / direct-core.log              |
| 原生适配     | 单独运行70通过、原有7项外部诊断ignored                                | native-isolated.log                           |
| Web/Node     | 类型构建通过、Node16通过                                              | build-final.log / node-tests.log              |
| Rust静态     | check、Clippy与rustfmt通过                                            | rust-check.log / clippy.log / rust-format.log |

首轮隔离副本漏复制Logo导致加载失败；补齐原资源后才取得有效分页复现。完整Rust并行轮次分别出现原测速/进程退出耗时边界失败，保留日志与原断言，测速定向复验及原生单独完整回归通过；没有用跳过或放宽门限取得通过。UI固定副本的其他会话测试差异单列，维护产品源码与通过副本逐文件核对。

15:44补验：“任务已创建但队列启动失败”先由partial-start-red.log复现确认表单被关联状态替换，再调整显示优先级。更新后的资源自动化完整25项通过（fixed-automation-final.log），含浅深两主题失败原地重试、保留勾选、同一请求不重复建任务；固定91项为此次两文件更新前的完整回归，两轮字节区别见ui-fixed-manifest.json及maintained-files.json。没有把更新前整套结果冒记到新字节。

当前共享源码Web类型/构建通过（build-current.log），原资料连续发布核心4项及Rust格式复验通过（direct-core-current.log、rust-format-current.log）。build-final2.log保留并行批次页面类型未衔接的中间失败，对方完成后重新构建通过；未代改其他会话文件。核心317/原生70的全量通过仍对应前述原轮次，后续共享Rust增量只继承本次明确复验的范围。最终源码与文档逐文件身份归final-source.json、maintained-files.json，大型产物保留在本机artifacts。

新缺陷归[BUG-0044](../bugs/BUG-0044-source-prefill-overwrite.md)和[BUG-0045](../bugs/BUG-0045-resource-page-count.md)。本轮未执行用户素材真实AI或Google发布，不控制正常App后台，最终加载与人工视觉继续由用户验收。最终身份及格式/文档检查在该产物目录交付清单中记录，后续共享文件变化须重新核对。

2026-11-05，PM-20261105-001 / FEAT-0012 / Codex，待验收。源码及自动流程验证交付，人工业务和视觉验收由用户负责。

## 范围与源码身份

工程F:\video-publisher-desktop，dev，HEAD a4ad30ad4ec08769024e07596709bac16deb2cbc，dirty工作区。实施前896项SHA归artifacts/source-metadata-modes-20261105/implementation-baseline.json。最终全源码和本轮文件清单归同目录final-source.json及implementation-files.json，不能仅凭HEAD继承通过结论。并行积分中心改动保持独立归属。

已接入三种资源处理模式、通用/频道默认、手动覆盖、原资料读取和下载结果核对、混合模式AI清理、原图与关键词、自动确认和任务恢复。历史无模式字段的任务按原规则处理，schema11升级到12保留账务和原任务字节并产生验证备份。

## 自动验证

日志位于artifacts/source-metadata-modes-20261105。失败中间轮次保留，最终记录如下。

| 检查           | 实际结果                                    | 证据文件                                                           |
| -------------- | ------------------------------------------- | ------------------------------------------------------------------ |
| Rust workspace | 核心311、原生70通过，原有7项外部诊断ignored | t06-rust-tests-final5.log                                          |
| 相关浏览器     | 40通过；新模式、旧后台、批次及焦点均覆盖    | t06-ui-final3.log                                                  |
| Node           | 16通过                                      | t06-node-final.log                                                 |
| Web            | 类型与构建通过；保留既有大chunk提示         | t06-build-web-final.log                                            |
| Rust静态       | check、Clippy -D warnings、rustfmt通过      | t06-check-rust2.log / t06-clippy-final2.log / t06-format-rust2.log |
| 本轮格式       | 本轮清单中TS/TSX/CSS/MJS/Markdown通过       | t06-format-scoped.log                                              |
| 全库格式       | 未通过：其他范围两份文档格式问题，未改写    | t06-format-web2.log                                                |
| 文档和diff     | 本地链接2264通过，CRLF适配diff检查通过      | t06-docs-final.log / t06-diff-final.log                            |

全库格式问题为docs/ui-guide/README.md及docs/verification/VER-0044-points-center.md，后者属于并行积分中心；本轮通过结论限定上述源码及自动验证。8张新模式浅深/宽窄截图保存在screenshots，已查看其1280/2560浅色、608/760深色布局；尺寸断言覆盖全部8组。

针对性覆盖完整原文/宣传/链接/话题保留、短简介/空简介/仅宣传、未知请求原编号恢复、配置变更、取消读取、资料及下载结果变化、文件保留、关键词与来源标记、旧任务与本地手动模式。浏览器覆盖频道配置保存失败、任务关键词、手动继承/覆盖、旧后台兼容、批次编辑和确认、红色反馈与键盘焦点，2560/1280/760/608及浅深主题。

上传关键词长度计入逗号、含空格关键词的引号和本软件来源标记，依据[YouTube视频资源官方说明](https://developers.google.com/youtube/data/reference/rest/v3/videos)。超限保留原始资料，要求编辑后再确认。

## 人工与加载边界

按用户决定，本会话不更改Windows缩放、不要求操作原生选择器，不执行真实AI收费或Google发布。外部环境诊断的既有ignored项不代表本轮已验证；浏览器截图仅证明合成UI。

正常后台未由本会话重启。用户暂停活动任务并正常退出后，用npm.cmd run dev加载新Rust，再检查真实资源读取、原封面、AI清理质量及上传。不得把Vite热更新或cargo test称为后台已加载。没有执行Git提交、推送或发布。

[需求](../features/FEAT-0012-source-metadata-modes.md) / [计划](../project/PLAN-20261105-source-metadata-modes.md) / [WORK](../worklog/WORK-20261105-source-metadata-modes.md)

## 2026-11-06 00:08 关键词整理修复交付

关键词超限恢复针对性验收通过：344核心、70原生完整串行、Node18、最终固定29UI、Web及Clippy通过，正常新后台capability/安全IPC通过。既有进程测试首次tool_timeout、单项及串行复查通过分别保留。原实单未自动应用，用户确认/审美另验。源码输入、审批/取消/失败/迟到和兼容边界见[WORK](../worklog/WORK-20261105-source-metadata-modes.md)，证据根artifacts/source-keyword-adjustment-20261105。

2026-11-06 00:20 最后共享字节补验：并行任务引导又增加读取/生成状态参数及自身费用布局；关键词业务分支保留。以最新v5固定输入补验关键词8项和旧后台1项，9项均通过，当前维护UI源码与v5 SHA逐项相同。此前v4的29项完整发布/详情UI继续归原字节，不继承给后续引导变更；最新源码及验证层级已更新source-identity.json。原生Rust代码未随这些前端更新改变，正常47256后台及关键词能力保持。
