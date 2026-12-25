# VER-0067 Publisher 发布前全链路审查

2026-11-07，PM-20261106-002，Codex，P1，本轮审查报告已交付，发行验收待完成。

## 21:14 修复后的接收结论

用户授权修正首轮审查问题后，接续合同导出、格式门禁、短窗布局、固定源码回归、后台重开及运行服务核验。当前开发继续使用本地WSL。此前将远端统一运行扩大为本地开发也切远端的理解已纠正，实际账号／工作区迁移未执行。

最新固定副本为artifacts/pkg/6e8af5c6，1127份输入，HEAD82409bba40fa176b3a0caecf981f20ce94abf292。逐文件清单fixed-source-delivery.json的SHA256为b9cda02ed8a3bae7d08f40ef5f2b7c36dd1dbae4bd54ffff56f2a0eb1169cafc。回核固定输入零漂移。过程、原失败和修正见[修复WORK](../worklog/WORK-20261107-publisher-release-fixes.md)。

| 接收项           | 固定版本的实际结果                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 全量桌面UI       | 610／610通过，零跳过、零flaky，24.1分钟；原断言和超时保持                                                                       |
| 独立AI UI        | 7／7通过                                                                                                                        |
| 核心／原生隔离   | 447核心、77原生通过；18项真实外部条件测试默认ignored，另有本轮显式真实联验记录                                                  |
| Node及工程门禁   | 34通过，Web／AI类型和构建、rustfmt、Prettier、Rust check／Clippy及文档检查通过                                                  |
| 合同与远端       | 新OpenAPI独立接收且历史SHA保持；当前远端四模块SHA相符，实际dispatcher接受formats1至5、拒绝6                                     |
| 本地真实业务     | 文字、真实图片参考、新海报、混合／纯宣传／空简介、成果保存回读及完整应用下载通过                                                |
| 实际账务         | 九笔成功生成合计17积分，每笔live／valid／settled且一次settle，低于本轮20积分上限                                                |
| 日常后台         | 用户分别关闭隔离和日常窗口后，20:36:53原开发入口加载30416；schema21、quick_check为ok，平台及AI均为127.0.0.1                     |
| 本机内部测试候选 | schema21，显式custom-protocol构建，169项资源自检通过；候选SHA为2417969aadfb7490925ad5dea9d31bba109f3a86ae8e28b88bfc74906d170419 |

首轮610项为605通过、5失败，分别定位到脚本加载缓冲不足、冻结副本与fixture的cwd不一致，以及短窗摘要超出既定上限。中间调整仍超出0.09px，原失败保留。最终仅修正短窗间距并采用相同冻结cwd，五项各重复三次通过，再完成610项全量。不得以最终通过删除此前失败证据。

**整仓发行仍待验收。** 20:55下载反馈及21:08网关失败状态增量晚于本固定版本，沿[VER-0068](VER-0068-download-size-feedback.md)和[BUG-0074](../bugs/BUG-0074-publisher-gateway-busy.md)分别接收，新候选需对应最终合并字节。Computer Use已因用户物理Esc停止，真实WebView2视觉、最大化／还原、125%系统缩放和干净Windows安装保持未通过。真实Google发布及远端有效客户登录／付费执行亦未通过，上传本轮只计隔离链路。当前应用ID仍为开发占位身份，内部未签名测试候选与正式发行分开登记。

本节证据根目录为artifacts/release-fixes-20261107，包含delivery-tools-results.json、ui-delivery-results.json、ui-delivery-ai-results.json、real-ledger-readback-delivery.json、remote-formats-delivery.json、dev-runtime-readback.json和delivery-source-drift.json。下文“当前”及旧版本结论保留首轮采集时点，修复后结论以本节为准。

## 审查对象与结论口径

本轮接收用户批准的全系统审查计划，覆盖桌面、平台源码、本地与远端运行服务、已有安装候选。真实 AI 和下载使用隔离材料，累计授权上限20积分，上传采用隔离网关。

18:35固定桌面1106份、平台1721份输入。桌面dev / 82409bba40fa176b3a0caecf981f20ce94abf292，平台dev / 09385d7025d16cba7999dad8c323291ef4a3323b。两仓dirty，逐文件身份归artifacts/release-audit-20261107/baseline.json。下文工程结论对应此固定输入，后续共享文件变化另核对。

**当前保留发行阻断。** 已确认旧远端不接受新版素材格式，旧安装候选落后于当前源码。平台全业务切换、最新共享增量、真实下载全流程及干净Windows／Google验收分别收口后，才能给出对应组合的发行结论。

四项交付分别为下方问题清单、[双端接口对照](../integration/publisher-release-api-audit-20261107.md)、流程验收矩阵及发布阻断／修复顺序。过程与原失败见[WORK](../worklog/WORK-20261107-publisher-release-audit.md)。

## 一、问题清单

### A01 P1 旧远端拒绝两种素材模式使用的格式版本

- 影响“沿用原素材”和“AI重新生成”的文字处理、相应手动与自动准备入口。
- 客户端billing.rs对source_description_v1／source_materials_v1请求formats?version=5。18:41检查远端运行镜像31f6cf67547a7c959c9546dc34a170916eccd8fac965f2c7c4a56940cfcb6057，其实际dispatcher接受版本1～4，版本5返回INPUT_INVALID／400，materials-v1.mjs文件缺失。
- 复现采用实际运行文件的dispatcher及合成内存principal，依次输入GET formats?version=1～5。该实验在鉴权边界后测试格式处理，未调用真实客户、数据库或模型。实际HTTPS匿名capabilities另行返回200。
- 本地同项接受5，声明materialModesVersion=1、textReferenceImages=true及两个新格式。三份共同样例逐字节一致，不能据此推定旧远端已经接收。
- 修复顺序为沿FEAT-0015完成平台切换，再核对实际HTTP、AI、materials模块与生成合同库的SHA、格式响应和绑定账号实测。18:59后旧远端容器停止，切换期间的停止状态另记，旧镜像结果保留为历史事实。
- 证据为runtime-files.json、runtime-format-compatibility.json、public-runtime.json及billing-route-inventory.json，均归本轮artifact根目录。

### A02 P1 已有安装候选与当前功能输入不一致

- 候选为artifacts/packages/2026-11-07T06-02-44Z-offline-lint-fixed/Video-Publisher_0.1.0_x64_offline_unsigned-test.exe，486956105字节，SHA256为6e90020d3941f6f9d1f6682c966d5bf917cb6a92192435436f19e8746d45bf40。
- source-inputs.json对应660份输入，其源码副本artifacts/pkg/27c99347使用工作区schema18；本轮源码使用schema20。对照本轮固定清单，有48份原候选输入已变动，包含自动流程、选片和执行模块。
- 复核候选收据、源码清单及store.rs的SCHEMA_VERSION即可重现。旧候选404核心通过与当前430核心属于不同输入组合。候选receipt的nativeInstallation仍为pending_user_test。
- 沿FEAT-0014在共享改动收口后重建对应新候选，复验安装、旧库升级、普通启动、业务和卸载。现有候选继续作为其原收据对应的测试制品保留。
- 证据为source-drift.json、候选source-inputs.json／receipt.json及[VER-0061](VER-0061-windows-packaging.md)。

### A03 P1 发布输入仍在变化，最新修复尚未全部完成运行接收

- 本轮首次回核发现桌面23份固定输入已变，其中5份Rust输入属于自动流程补选终止原因及测试，平台1721份输入无变化。
- BUG-0071已在另一维护范围修正并通过432核心，其提示前置末项仍等待正常安全重载。任务详情上半区也有并行UI调整。
- 该项是发布输入与验收身份缺口。本轮430核心、固定前端回归的结论保留在对应副本，新增共享输入按实际SHA补验。
- 发行冻结后重新执行受影响模块、完整门禁及正常后台版本核对，沿现有安全停止流程接收。[BUG-0071](../bugs/BUG-0071-automation-replacement-exhaustion.md) / [任务台账](../project/tasks.md)。

### A04 P2 UI全量首轮存在一次进入任务前超时

- 602项首轮中601通过。process-details.spec.ts:450等待“打开”按钮时达到30秒超时，尚未执行传输指标断言。
- 保持固定源码、测试和断言不变，该用例独立repeat-each=3全部通过。此结果记录为首轮失败、同字节补验3／3。
- 若发行冻结回归再现，应保留启动阶段控制台、桥接初始化与导航状态，定位页面未就绪原因。
- 证据为ui-all.log、ui-process-retry.log、ui-results及ui-retry-results。

### A05 P2 全量格式门禁仍有10份文档不通过

- 固定输入的format:check报告10份文档，含冻结历史OpenAPI、合同接收、台账、日报和既有验收／WORK。清单见format-check-final.log。
- 本轮辅助Playwright配置最初产生额外格式告警，格式化该辅助文件后已排除，最终10份为固定输入原文件。
- 冻结历史证据的处理需沿文档保留规则，维护文档由所属范围收口。此项作为工程门禁未通过单列。

## 二、双端身份与接口判定

| 对象           | 实际身份                                                         | 本轮结果                                            |
| -------------- | ---------------------------------------------------------------- | --------------------------------------------------- |
| 桌面固定输入   | schema20，前述HEAD＋逐文件SHA                                    | 工程、隔离和UI对应固定副本                          |
| 平台固定输入   | schema37，前述HEAD＋逐文件SHA                                    | Publisher单元／HTTP、PG集成和构建合同检查           |
| 本地初始运行   | e9de32bdcba0249674b3baa3df423af57b31ab9b076e9f49645094a08fbf44fe | 四类关键模块SHA与固定平台一致，formats5及真实AI通过 |
| 远端初始运行   | 31f6cf67547a7c959c9546dc34a170916eccd8fac965f2c7c4a56940cfcb6057 | formats5不兼容，后续切换待新身份核验                |
| 双边数据库只读 | schema37、storage1、staging、ready                               | 结构版本一致，不能替代业务代码能力核验              |
| 安装候选       | 6e90020d…bf40，schema18源码                                      | 与schema20新功能组合不对应                          |

当前平台类型源、生成lib和平台OpenAPI的生成检查通过。桌面保存的publisher-billing-v1-0.29.0-openapi.json属于前序快照，缺formats4／5和两种新textFormat，路径集合一致。两模式另有本地合同接收记录。后续应登记新版本导出与当前入口关系，历史冻结文件按原身份保留。[合同接收](../integration/publisher-material-modes-v1.md)。

## 三、流程验收矩阵

“源码／隔离”表示固定输入测试与调用链检查。“真实”表示实际服务、磁盘、模型或账本。“原生界面”单独记录。

| 链路               | 源码／隔离覆盖                                                                                                                        | 真实验证与剩余项                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 登录与授权         | 注册／验证码／重置／登录／恢复／停用／换号、session generation、workspace owner及迟到响应覆盖                                         | 复用已授权本地软件会话进行AI验收；远端迁移后账号及邮件全链路待接收                       |
| 服务与积分         | 专用Key绑定、普通／正式计费、自动价格更新、报价、预占／释放、余额不足、订单原号及局部分页覆盖                                         | 实际3笔生成请求与账本逐项相符，合计7积分；真实付款未执行                                 |
| 资源与选片         | 查询／榜单／缓存撤显／筛选、手动入口、全局去重、来源删除标记、频道与每日名额、候选不足覆盖                                            | 初始真实资源页面可见；远端最终合并数据及真实新批次属于FEAT-0015／BUG-0071接收范围        |
| 两种素材模式       | 简介无宣传逐字保留、混合清理、纯宣传／空值、片段ID、真实图像SHA、前缀／模板／标签预算、人工编辑／部分成功恢复覆盖                     | 两模式真实文字及新海报保存回读通过，1920×1080 JPEG可解码，成果复用不新增请求             |
| 自动执行           | 一次确认、后端倒计时、AI前下载、预留事务、有界补选／重试、暂停／结束、跨日、旧批次与重启覆盖                                          | 本轮合成隔离；既有真实受限来源、6次补选和新提示范围沿BUG-0071记录                        |
| 频道与上传         | 本机应用库／显式选择／JSON导入、PKCE／callback、固定应用和账号、token刷新、分块回执／原会话核对、频道归属、封面／可见性及重复保护覆盖 | 真实Google授权／发布保持待验，用户本轮授权范围为隔离上传                                 |
| 设置与数据         | 原子保存、失败留稿、放弃／取消、目录访问、迁移事务／备份、坏JSON／未来schema拒绝、退出二次操作覆盖                                    | 原生磁盘／DPAPI／进程测试与UI模拟分别留证；最新正常后台另按安全流程接收                  |
| 原生窗口与首次安装 | 浏览器宽窄／主题／键盘／关闭／焦点／缩放覆盖，空应用库配置入口存在                                                                    | 物理Esc停止本轮原生检查，真实WebView2按钮与125%系统缩放、干净Windows安装／升级／卸载待验 |

### 已撤回的预检疑点

完整追踪GooglePanel、GoogleConnectWizard、useGoogleConnect、应用库和authorization后，确认普通用户可从“添加 Google 账号”选择应用、配置、导入JSON或手填。FEAT-0004已取代仅依赖发行配置文件的旧路径，因此“首次Google配置没有入口”不列为已确认缺陷。全新Windows与本人Google／Cloud授权仍按原M08单列待验。[FEAT-0004](../features/FEAT-0004-google-onboarding.md)。

### 上传完成条件复核

当前规则在完整传输并取得视频ID后检查频道归属、封面、上传拒绝状态，提交冻结发布设置并回读最终可见性。平台后台转码仍在进行时可完成本地上传任务，该行为遵循已接受的上传性能决定。未知视频、归属不明及可见性不符保留检查点；相应隔离测试覆盖原会话续查与重复上传保护。[既定规则](../worklog/WORK-20261104-upload-performance.md)。

## 四、工程与真实业务证据

| 检查           | 结果与证据                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Node           | 30通过，test.log                                                                                                                |
| Web／独立AI    | TypeScript与Vite构建通过，build-web.log／build-ai.log；保留大chunk告警                                                          |
| 独立AI UI      | 7通过，ai-ui.log                                                                                                                |
| 桌面完整UI     | 602首轮601通过、1超时，同字节失败项3／3补验通过                                                                                 |
| Rust原工作区   | format／check／Clippy通过，430核心＋75原生通过，18真实服务条件ignored，rust-results.json／test-rust.log                         |
| 固定Rust副本   | check／Clippy通过，430核心通过；补齐固定工具与自有测试目录后75原生通过、18 ignored。fixed-rust-test.log／fixed-native-final.log |
| 平台Publisher  | 106项中104首次通过，2 HTTP用例因测试Go缓存挂载缺失失败；补入只读缓存后同字节HTTP2／2通过                                        |
| 平台PG         | 独立PG17.11实际30／30，platform-postgresql-v5.log；隔离容器及socket卷已按唯一标签清理                                           |
| 平台构建与合同 | 合同编译、admin类型／Vite构建、全套OpenAPI生成一致性及边界检查通过，platform-build-contracts.log                                |
| 格式           | Rust格式通过；完整JS／TS／CSS／文档检查有10份文档告警                                                                           |
| 文档           | 本轮维护的3份文档格式通过，check:docs本地链接3531项通过，audit-format.log／docs-check.log                                       |

数据库首轮误配PG16，备份客户端输出transaction_timeout导致8项恢复失败。PG18补验又因catalog结构签名与基准不符产生11项失败，改用项目目标PG17.11后30项全通过。原失败日志保留，结论只对应PG17.11。测试专用临时容器无网络、使用独立数据和peer socket，未在生产数据库执行测试写入。

固定Rust副本的第一轮原生测试缺少被Git忽略的工具依赖，且测试进程位于原工程target而非副本自身目录，61通过、14失败。随后按固定工具manifest补入51份文件，记录SHA，将同副本重新编译出的自有测试程序复制到副本正常target/debug/deps并核对前后SHA，75项原生全部通过。原断言、路径归属保护和测试覆盖保持原样，原失败保留。frozen-native-dependencies.json、fixed-native-runner.json及fixed-native-final.log记录该测试环境修正。

### 真实AI与账务

18:47两模式串行完成。沿用模式文字结算1，重新生成模式文字结算1、海报结算5，三笔均live／valid／每请求一次settle，实际总计7积分，低于20上限。证据为live-two-modes.log、two-mode-results.json和real-ai-ledger-readback.json。

海报JPEG1920×1080、521997字节，SHA256为f29643fe271a144b8ca9bbc5344325dd1b82cabf20d0cfb4c0110bc9f94fc1c9。合成资料保存回读并应用原成果后，海报请求编号保持不变。该样例验证功能、图像输入和计费闭环，具体题材的生成质量继续由实际素材验收。

应用内真实下载尝试在本地平台停止后返回account_network，尚未进入下载步骤，live-download.log保留。另用相同固定下载器、FFmpeg和Node，独立下载公开短视频并合并为475973字节MP4，退出0、用时17.39秒，证据为direct-downloader/result.json及内部诊断。此项只证明下载器及当前网络可用，目标环境恢复后的完整应用下载流程仍待验。本轮没有真实Google上传。

原生首次读取到本产品窗口，之后点击受到窗口遮挡／元素变化影响；恢复激活后重新读取到资源库。随后物理Esc终止工具，本轮停止原生操作。此阶段只计读取与有限导航观察，完整WebView2功能、干净用户和系统缩放验收保留待验。

## 五、发布阻断与修复顺序

| 顺序 | 必须接续的事项              | 解除条件                                                                                   |
| ---- | --------------------------- | ------------------------------------------------------------------------------------------ |
| R1   | FEAT-0015远端合并与格式接收 | 最终远端镜像、关键文件SHA、DB身份、HTTPS、formats5及绑定账号业务回执对应一致               |
| R2   | 共享输入最终冻结            | BUG-0071及UI增量按实际SHA补验，正常后台实际加载核对完成                                    |
| R3   | 新候选重建与安装验收        | 候选与冻结源码一致，空用户首次启动／登录／服务／应用库／频道／任务可达，升级及数据保留通过 |
| R4   | 真实业务补验                | 可运行目标环境的文字／图片／下载、原号恢复、取消和重开；真实Google按独立授权补验           |
| R5   | 原生与工程收口              | WebView2按钮／焦点／弹框／宽窄及系统缩放通过，格式／文档门禁收口，UI首轮超时保持追踪       |

审查报告交付、源码工程通过、正常运行接收和正式发行分别登记。以上未通过范围不得由本地构建、合成上传或旧候选收据替代。

大型证据保管根目录为artifacts/release-audit-20261107，Git忽略目录需要独立保管。真实验收工作区含本机加密资料，仅本机受控保留；交付引用脱敏收据和SHA清单。

## 最终收口

固定副本再核对1106桌面／1721平台输入均为零变动、零缺失。baseline.json的SHA256为25633fd83b01c821c1a4f35c88573c0b56dbb0378f671ef8a4f5f4f293e6b13b，完整结果与日志身份归verification-summary.json及evidence-index.json。

19:08最终HTTPS复核中，127.0.0.1与43.128.202.6的443均拒绝连接，远端docker ps仅列数据库容器，runtime-final-https.json／remote-final-containers.txt留证。此时没有可接收的新远端应用镜像，发行阻断保留。独立下载MP4随后经固定FFmpeg完整解码退出0；应用下载联验仍待业务服务恢复。

本轮完成审查与文档交付，未修正生产行为。FEAT-0015平台切换、共享增量接收和发行后续步骤继续沿原工作项推进。
