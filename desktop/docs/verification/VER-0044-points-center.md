# VER-0044 独立积分中心与趋势

2026-11-06 17:10收尾22项Node、维护文件Prettier及2927项文档链接检查通过，日志在artifacts/generation-failure-20261106。当前前端模块HTTP200且含新状态，普通窗口实际视觉仍由用户验收。

## 2026-11-06 17:04 钱包、倒序及分页补验

PM-20261104-009，fixed，普通窗口待用户验收。当前13份维护UI/测试SHA与ui-source-v10相符，92项相关UI通过，Web类型/构建通过。证据根artifacts/points-reconciliation-pagination-20261106，red-v1.log、shell-wallet-red-v9.log保留修复前失败，ui-related-final-v10.log为最新回归。[WORK](../worklog/WORK-20261104-publisher-billing.md)记录范围更正和调用次数约定。

覆盖999→994权威钱包同步、进入缓存页最新余额与精确调用次数、90日每日倒序分页；明细/AI/订单真实游标、短批次补满、前后页缓存、失败目标重试、重复游标阻断及筛选/账号迟到保护。套餐14项按10/4分页，原购买流程继续。标签/关键词已全部包含时明确禁用，编辑当前字段或选择新组后按去重规则追加。

共享Pagination未知总量使用已读项数及真实hasNextPage，不伪造末页；已知总量原调用方回归保留。深色1280、浅色608及共享分页截图已读取，浏览器结果与用户Windows视觉分开。本轮未真实付款或改写余额，平台Token及请求恢复见[VER-0053](VER-0053-ai-live-recovery.md)。

PM-20261104-009 / FEAT-0011，2026-11-05，积分中心源码、针对性工程及正常后台加载已验，工程与实际加载验收完成，用户视觉留验。需求权威见[开发计划](../project/PLAN-20261105-points-center.md)，过程见[WORK](../worklog/WORK-20261104-publisher-billing.md)。

## 输入与范围

F:\video-publisher-desktop，dev，HEAD a4ad30ad4ec08769024e07596709bac16deb2cbc。开工892份维护输入归artifacts/points-center-20261105/before及before-sha256.json。固定验证副本为其source子目录；final-validation-input-v3.json逐文件记录apps/contracts/crates/tests/scripts/tools输入。副本只接回本轮后续维护字节，PM-20261105-001正在修改的原资料业务及迁移不被覆盖，也不继承本轮旧输入通过。

本轮独立积分范围基于schema11验证，未新增迁移；普通工程已承接PM-20261105-001的schema12。新增账号级只读动作与ledger日期/limit可选参数。普通流水默认20，图表100；v1 HTTP及旧view/tariff兼容。没有改变平台价格、付款能力或执行真实生成/支付。

## 当前证据

| 范围                  | 实际结果                                                      | 证据                                                                                        |
| --------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 会话、缺工作区与日期  | Rust 8项publisher_billing专项通过，含同账号会话更换及IO后校验 | rust-billing-2.log及source/artifacts/rust-order-final.log                                   |
| 完整核心/原生         | 296 / 68通过，7项已有外部检查单列                             | source/artifacts/rust-order-final.log                                                       |
| Rust格式/check/Clippy | 均通过                                                        | source/artifacts/rust-clippy-order-final.log、rust-format-charts.log、rust-check-charts.log |
| Node                  | 15项通过，新增趋势统计5项                                     | source/artifacts/node-order-final.log                                                       |
| Web/独立AI构建        | 均通过，保留既有大包提示                                      | source/artifacts/build-web-order-final.log、build-ai-order-final.log                        |
| 格式                  | 固定输入通过                                                  | source/artifacts/format-order-final.log                                                     |
| 计费与历史UI          | 首轮修复后31项通过，图表/导航后37项通过                       | source/artifacts/focused-ui-3.log、chart-ui.log                                             |
| 独立AI UI             | 7项通过                                                       | source/artifacts/ai-ui-final.log                                                            |
| 平台内存合成          | 23项通过，涵盖四成果、原号、预占/结算/释放、赠送优先及HTTP    | platform-isolated-2.log                                                                     |
| 完整最新桌面UI        | 最终354项全部通过                                             | source/artifacts/ui-final.log、ui-final-v3.log                                              |
| 原生WebView2          | 独立数据目录、真实Rust/HTTP/DPAPI及图表通过；已检查截图       | source/artifacts/native-desktop/1860657e350048d28c62612f14766dc9/result.json                |

原生隔离先读取真实IPC六个分区并检查25积分曲线；关闭后保留DPAPI会话，把该测试工作区替换为损坏样本，并使合成授权到期。重开仍登录有效、workspace_ready=false，钱包与曲线可查，consent.available=false，损坏样本原字节未被重置。合成账号不含用户业务。Windows实际innerWidth=1280/innerHeight=900/devicePixelRatio=1.25已记录，浅深截图1600×1125；原生价格弹框Esc与焦点归还通过。此结果不等于日常窗口已加载新Rust。

## 首次失败与修正

- 初次针对性UI误把已迁出的账号标题当成历史入口身份；改为核对积分中心标题，并保留侧栏换号与旧记录清除断言。
- 日期/存储本地错误曾被publisherError归为通用提示，改为业务错误结构。新会话页面查询早于hook代次初始化导致不再读取钱包，改为初始化后进入。原单刷新失败保留编号/结果与重试。
- 隔离源码缺固定工具导致12项原生测试失败；核对并复制manifest指定50份字节后完整复验通过，保留rust-tests.log首次失败。
- 完整350项旧图表前输入为347通过/3失败，均是独立导航插入后旧图标数及相邻间距取样未更新。更新为11个图标和实际相邻积分中心，尺寸/间距/键盘断言保留，相关37项通过；新完整回归继续。
- 第一次原生调试端口先于页面导航就绪，隔离验证启动失败。确认只属于source副本的无后台任务窗口后正常关闭，补页面就绪等待后通过；日常实例未控制。
- WSL首次PATH没有node；使用既有/home/lipengfei/.nvm/versions/node/v24.21.0/bin/node后23项通过。未安装运行时或切换生产服务。

## 留验与恢复

日常窗口PID30492、12:53:13启动，无调试端口。Windows两套工具都返回failed to write kernel assets / 系统找不到指定的路径；重置重试仍失败。首次已请求用户安全关闭。用户随后明确已暂停关闭，14:20从npm.cmd run dev（--no-watch）重新编译启动，14:22真实读取通过；先前工具失败作为历史记录保留。真实付款、付费模型及用户视觉按实际结果继续记录。

大型证据在本机artifacts/points-center-20261105，Git外保管；截图与日志只用于各自范围，不自动转移给后续变化的共享字节。

## 14:22 普通后台与共享输入补验

用户明确安全关闭后重新启动，正常PID38780、14:20:47，EXE SHA256 cbef8d02f791c5d06d99edfd7b2a680b961de354d396f6827b34ebe11f6adae6。普通WebView2连接5197，六类config/wallet/packages/consent/history/orders均经真实Rust和本地WSL平台、严格合同及账号归属验证。30天图表与完整ledger同值，控制台无异常，主工作面无横向溢出。读取前后身份及8条任务ID保持一致，后台tasks/branding均停止。normal-live-result.json留证，不保存客户账务正文或令牌。

普通工程schema12来自同时进行的PM-20261105-001，不把本轮schema11隔离通过转为其迁移结论。最新主工程Rust307核心/70原生通过，7项外部场景单列；其首次旧版本断言11/12差异由该维护范围更新后复验。当前混合源码Clippy在publication::PublicationCommand新增大变体报large_enum_variant，本轮独立积分固定输入Clippy通过，混合新模块尚未通过，不用allow掩盖，也不覆盖另一会话维护。

主工程新合同带.ts导入导致TS5097，补noEmit/Bundler允许显式TS扩展名，保持strict，本机AI继承该配置；root-build-web-final.log及root-build-ai-final.log通过。原资料新合同/迁移等并发字节与本轮冻结不同，逐项列入fixed-source-post-check.json；20项积分维护输入与主工程逐字节一致，owned-delivery-sha256.json留证。

最后边界检查发现已受理订单清理本机意图失败时会打开订单层并保留套餐层，修正为清理成功后才打开原单层；保留原编号和单一弹框，存储恢复后按原编号查询。补充平台实际PRODUCT_NOT_FOUND/OPERATOR_PAYMENT_FORBIDDEN确定拒绝码，未知仍保留原号。新增UI后30项积分专项通过，最终完整354项复验收尾。

## 最终原单校验、重载与复核

原单查询、刷新和付款在Rust再次核对返回订单ID与请求ID一致，拒绝格式合法但属于另一原单的响应；新增第8项针对性回归，固定296核心/68原生、Clippy及两端构建通过。经只读核实新普通窗口仍无后台工作，正常关闭后重开此最终保护，正常PID36156，14:29:17创建，EXE SHA256 2240881796995bd027bcfa60907c719218680418d8fb568b0f41b05f023c63f2。14:31六类真实接口、完整30天图表、8条原任务ID与停止状态再次通过，normal-live-result.json为最终回执；第一次cbef8d02结果留在normal-live-before-order.json。

最终UI第二轮354项为353通过/1失败，未按通过记录。失败源于合成图表在请求快照截止后才生成createdAt，正确被统计器排除；修正夹具为该请求已冻结的to时刻，保留25积分与最新范围断言以及Node未来记录排除覆盖，完整复验继续，不修改生产汇总算法。

主工程新publication::Preview大变体后已采用Box，root-clippy-final.log通过。共享新字节核心311通过；同轮原生69/70，既有launcher_exit_closes_owned_descendant_pipes_before_waiting_for_eof在并发负载下触发5秒断言，与VER-0043同项历史失败一致。保留原断言，执行专项复验及原生串行全量，结果单列；不把该计时问题说成本轮已修复。

## 最终门禁结论

最终固定659份apps/contracts/crates/scripts/tests/tools维护输入，20份积分维护文件与主工程完整字节一致，共享desktop.rs中的积分/付款接口块一致，完整354项UI通过（ui-final-v3.log，2 workers），296核心/68原生、Node15、AI UI7、两端构建、格式与Clippy通过。fixed-source-post-check.json确认验证后维护输入零变化；新版schema12/资源卡片等其他会话字节保留，不据此继承旧UI通过。

主工程补验核心311、Node16、Clippy、rustfmt与两端构建通过。默认并行原生的既有5秒计时用例一次失败，专项两次通过，原生串行70通过/7原有外部检查单列（root-native-sequential.log），保留首次失败与调度差异，未修改原断言。正常最终PID36156/22408817实际接口与图表通过，后台保持停止，客户8条任务读取前后身份不变。文档本地链接2281项通过、整仓格式通过，最终文档增量另行检查。

PM-009/FEAT-0011本轮源码及工程加载转待验收，真实付款/付费模型未执行，视觉由用户评价；未提交、推送、部署或制作安装包。

14:40最终只读观察：新版能力仍在普通窗口中，后台tasks/branding均为false，当前任务数10。14:31的8条身份保留结论仅对应当次读取前后；本会话没有调用普通实例的新增/执行任务接口。新观察归normal-final-observation.json，不把后续任务数量变化归因于本轮迁移。最终文档本地链接2286项及整仓格式通过。

## 2026-11-05 15:26 旧版独立面板取消

用户在只读核对当前账号旧AI/流水/订单均为0、无后续分页后批准取消整块独立旧版界面。沿PM-009/FEAT-0011，只改3份页面/样式及对应测试、文档；没有Rust、平台、数据或任务操作。新版四分区继续使用，生成空态与旧后台提示不再指向已移除入口，旧区专属CSS清理。

基线及新证据归artifacts/points-legacy-cleanup-20261105-151108。7份页面与测试交付输入和固定副本逐文件一致，delivery-sha256.json留证。api/publisher.ts、contracts/account-records.ts、platform_account/records.rs、desktop.rs与本轮开工字节相同，确认接口/校验保留。

| 范围                       | 结果                                                        | 证据                                        |
| -------------------------- | ----------------------------------------------------------- | ------------------------------------------- |
| 新积分、旧合同、导航保护   | 44项通过                                                    | source/artifacts/ui-focused.log             |
| 保留兼容界面的浅深主题补验 | 5项通过                                                     | source/artifacts/ui-compatibility-final.log |
| 去旧面板及760/1280浅深截图 | 5项通过                                                     | source/artifacts/ui-visible-final.log       |
| 底部截图补验               | 1项通过                                                     | source/artifacts/ui-removal-final.log       |
| Web类型/构建               | 通过                                                        | build-web.log                               |
| 正常WebView2               | 新模块已加载，无旧独立面板、保留四分区，无横向溢出，DPR1.25 | native-result.json、native-orders.png       |

旧兼容视图用例迁至专用HTML/React测试夹具，仍覆盖外部API未知用量、账号归属、游标、退款详情、Esc归焦、关闭与换号迟到响应。正常产品测试另断言四分区切换/刷新都不渲染旧面板、不调用旧API。保留覆盖不等于保留产品入口。夹具主题使用现有useTheme，只有测试用途；不新增生产路由。首次44项证据目录在后续5项运行时被Playwright清理，日志保留，补验截图改用独立输出目录以避免再覆盖。

真实桌面在现有Vite热更新后完成核对，不重启Rust，不暂停或启动任务；只截取不含客户记录的空订单工作面。源码验证与实际加载通过，用户视觉待验。此前354项完整回归保留原输入，本次不把旧全量结果继承给新字节。
