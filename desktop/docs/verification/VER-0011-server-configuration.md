# VER-0011 服务端配置与真实客户端连接

## 普通素材正式队列、真实生成与暂停恢复补验

2026-10-30 14:19，显式手动用例 real_local_video_prepare_pause_reopen_resume_and_export 写出完成报告，16 组断言完成。与前一项直接 AiPacking 用例不同，本次使用 18 秒自制视频、实际画面剧情旁置文件 source.info.json、普通非 demo 任务和 PublisherDesktop 正式入队入口；没有借演示任务执行外部操作。

覆盖添加不执行、本地去重、演示任务外部操作拒绝、整批失败不入队、实际 FFmpeg 参考帧、四阶段准备、忙时拒绝退出、暂停/重开不自启、显式继续、参考帧复用、原图/1920×1080 成品及 UTF-8 文案导出。暂停点位于实际文字服务返回后，测试适配器受控延迟交付；上游服务、模型、请求及幂等编号均真实。此项验证迟到结果不提前提交，不能声称真实断网已完整复现。

暂停时 text 编号 5b84aaba8d324dedb27fdac4d4dd97f8、指纹 4be4ee18276718de4aac6a6c137c03c4eaadb50374d6d86e93ea7818068f0784 保持 pending；重开没有自动启动，继续后沿用同一编号/指纹并变为 complete。cover 编号 4a7cd010f05146a498ed22f53477393b 也完成。14:21 服务端只读核对每个已知编号各一条 succeeded、无错误，与本机检查点对应；不据此推断上游供应商计费明细。

原图 1672×941、2,611,702 字节，SHA256 5d91712d151570cecf3c98c5ac710bc2f9a5a4b82ca864488979cc317ea6481d；成品 1920×1080、542,063 字节，SHA256 4451c07e4829129c61027ec5bc08e8496f2a0a0599ac05e47cf0d3d3e1439127。已打开查看合成旧书归还画面；导出 541 字节可按 UTF-8 读取，参考帧字节与修改时间保持。证据位于 artifacts/server-connection/20261030/pipeline 的 result.json、paused.json、checked-evidence.json，同级 server-pipeline-generation-check.json。

首轮因日常用户已占设备被正常拒绝，未撤销用户会话。后台联验新增独立普通身份 publisher-pipeline-20261030@example.invalid，与原联验身份同一期限，共用同一 AI Key/每日 20 次和并发 1，没有扩大额度或管理员权限；见 R-007。接着真实任务在 Text 前健康检查超时，未创建生成请求；health-failure.json 保留错误、参考帧摘要及零生成事实。随后配置导入也出现一次 timeout；Windows/服务端只读 models 探针分别 200，本轮最终通过不证明超时根因解决，未改原生产超时。

初版手动测试观察器仅等成功回调，任务报错后仍等待；先用 30 毫秒确定性用例复现，再改为同时观察任务失败并通过回归。确认归属后只停止本轮悬挂测试 PID 41660，未停止用户应用。当前普通 Rust 自动测试 89 核心 + 29 原生通过、3 个外部用例默认忽略；Clippy 的两处本轮 err().expect 写法改为 expect_err 后通过。现场完整实时控制台回执在上下文截断后不可用，手动完成事实以全部断言后写出的报告及独立服务器记录佐证，不补造用时/退出码。最终检查/字节身份见 pipeline-evidence-index.json。

## Google 发行方配置与用户新增远端要求

14:35 最终工程检查：自动 Rust 90 核心 + 29 原生通过，3 个外部用例默认忽略；Rust 检查、Clippy -D warnings、Rust 格式、Prettier、Node 5 项通过。新增核心回归属于并行审计修复，计数与本项新增工作分开。文档检查及逐文件身份关联于 artifacts/server-connection/20261030/pipeline-evidence-index.json；后续字节变化不继承该结论。

用户提供发行方字段后，经现有 --configure-google 转换入口写入 ignored 的本机 publisher-config.json，结构检查通过；未核实 Google Cloud 客户端类型、未授权用户频道、未上传或发布。临时明文输入已限定删除，配置本身仍在；google-configuration-result.json 仅保存不含秘密的事实。格式化与源码身份脚本现排除本机私密配置及环境文件，不把它们作为交付源码。

用户随后要求不再本地保存、每次处理远端校验，新增 [FEAT-0003](../features/FEAT-0003-remote-google-authorization.md) / PM-20261030-004，当前仍为技术核对和方案登记。原本机流程没有静默改为远端，也没有把密钥上传到服务器；用户授权和 Google 上传继续待验。E-04 队列暂停恢复子范围新增本轮证据，频道形象、真实断网/未知、下载及其余 E/N 门槛保留。

PM-20261030-001；2026-10-30，北京时间。用户明确授权使用其提供的本机 PEM 登录 43.128.202.6 并配置服务。关联 [WORK](../worklog/WORK-20261030-business-migration.md)、[联验门槛](migration-remaining-gates.md) 和 [复核清单](../project/migration-review-queue.md)。本记录是本工程实测，不代写平台方签收。

## 服务与变更身份

SSH root 登录成功；系统 Debian 13.2。初次核对运行平台容器为 videobuddy-platform-1，镜像 videobuddy/platform:ui-20261030-059594fb，部署 revision 72dc82b2b5afc47dae54c7b048515646dfbc6c61；另有 nginx、PostgreSQL 和其他会话的 UI 验收容器。没有停止或重启这些服务，也没有变更部署代码、已有管理员或其他项目窗口。

平台为 staging、PostgreSQL schema 26。只读取得部署源码中的配置/账号/密钥管理规则；操作前核对六个关键文件 SHA256 与已读取字节一致。避免实例化会把在途请求标为 unknown 的第二个 AiGateway；配置使用现有密码/邮箱/Key 字段校验、密码哈希、AiVault 和同一 PostgreSQL 事务适配，作为经 SSH 授权的一次运维操作，不增加桌面业务后台。

新增专用普通账号 publisher-integration-20261030@example.invalid，accountId 为 6d0c9ece-c2d2-47b4-8de1-497b6d3689be。发布业务 active 到 2026-11-06 12:45（北京时间），无管理员角色和 operatorExempt。该账号是运维配置的测试身份，没有执行真实邮箱注册/验证码流程，example.invalid 不接收邮件。

新增独立网关 Key，keyId 为 e6b990ba-1267-447b-a27d-4c5a12c32a28，限 codex:gpt-6-luna 和 codex-image，每天最多 20 次请求、并发 1。账号七天权限和 Key 限额属于测试环境参数，未加入或修改客户端业务规则。原网关 Key 没有可恢复的 secret_json，未轮换或修改；新 Key 按平台现有 AiVault 加密存储。Key 本身沿用原平台撤销机制，不会随账号权限到期自动撤销；后续可按 keyId 在管理台撤销。

运维 operationId 为 8a7c656a-4dde-435b-9147-7db986b3b893，服务端同一数据根的 publisher-operator-receipts 下保存不含秘密的操作回执。创建事务新增普通账号、publisher membership 和 Key 三类记录，未覆盖既有记录；支持核对本次身份后的幂等重试，遇到归属/版本/内容不符拒绝覆盖。后置核对为普通账号 1→2、已有超级管理员仍 1、原 registered membership 保留并新增 active、Key 2→3。

## 真实结果

| 验证层         | 实际执行                                                                                                                     | 结果与证据                                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 公网 API       | 使用系统 TLS 校验，无代理、无跳转，登录、权限 me、退出、AI models/capabilities                                               | 5 项均 HTTP 200；v5/productsVersion 1、canStart=true，文字/图片模型与网关版本 1 可见；artifacts/server-connection/20261030/public-api-probe.json |
| 新 Rust 客户端 | PublisherDesktop + PlatformHttp/AiHttp + SQLite/Windows DPAPI，真实账号登录、权限、配置导入、健康、关闭/重开、会话恢复、退出 | 手动定向 1 项内部 10 组检查通过；artifacts/server-connection/20261030/native-1793336437733/result.json                                           |
| 服务器后置状态 | 只读检查账号、权限和 Key 元数据                                                                                              | artifacts/server-connection/20261030/server-inventory-after.json；前置为同目录 server-inventory.json，均不含密码/令牌/Key 值                     |

手动命令：设置 VIDEO_PUBLISHER_LIVE_SERVER_TEST=1 后，通过项目包装器执行 `node scripts/cargo.mjs test --locked -p video-publisher-desktop configured_server_login_models_and_encrypted_reopen -- --ignored --nocapture`。普通自动测试不触网，该外部用例默认 ignored，手动本轮实际执行时为 1 passed、0 ignored；不以默认忽略状态算作实测。

手动用例使用 artifacts 内隔离数据，未向日常应用数据目录写测试产物。最终版本使用与日常应用不同的安装身份；若用户已占用设备额度，遵循服务器正常拒绝，不撤销用户会话。退出/断言失败后的清理仅针对本用例自身保存的会话。较早第一次也通过（native-1793335940240），随后补充独立安装身份和失败清理并再次通过，以后者为本批依据。

本节连接用例只验证登录/权限与 AI 配置元数据及持久化；后续真实文案/封面生成见下节。E-01 邮件注册/验证码/找回、频道草稿、同步、Google/上传及其他 E/N 项继续保留；当前普通应用窗口的交互不由隔离测试自动验收。

## 13:12 真实文案与参考图封面生成

新增独立的显式手动用例 configured_server_generates_text_and_cover_with_saved_checkpoints，通过项目 Cargo 包装器以 `--ignored --nocapture` 执行，1 passed、0 ignored，耗时 78.88 秒。使用合成“雨后归还旧书”剧情和本机生成的参考图，经原 AiPacking 提示词、AI HTTP、原生图片适配和 SQLite/DPAPI 执行；没有真实客户素材或上传。

实际返回标题、简介和封面创意，文字模型 codex:gpt-6-luna。图片模型 codex-image 完成一次参考图编辑，原始 PNG 为 1672×941、2,644,522 字节，实际保存并适配为 1920×1080 JPEG、549,394 字节。没有把请求尺寸 2048×1152 声称为上游实际返回尺寸。已打开查看成品，画面为雨后归还旧书及短标题；合成参考图不用于验证真实人物一致性或频道头像质量。

原图 SHA256 ef750701b573d921df583ae957b64c995c9ac995ea1f448e7146d728b4d98459；成品 SHA256 87d6d044109f944a580ebf7b0f4191b9b9733677cdc424faddd5f60fac9ffa96。重开工作区后，标题、封面路径、text/cover 请求编号及指纹全部保持，两个请求状态 complete。该合成任务保留 demo 标志，未审阅、不发布。

服务器只读核对同一专用 Key 的两条请求：responses 与 edit 均 succeeded、error_code=null，编号逐项对应本机检查点。证据在 artifacts/server-connection/20261030/real-generation/result.json、image-evidence.json 及同级 server-generation-check.json。手动重试使用同一隔离目录和来源标识，保留待定编号；已有 complete 结果复用，不通过更换编号发起重复生成。

这补齐 E-04 文案/单张视频封面成功与保存重开子范围，不能扩为频道头像/横幅、真实人物质量、网络失败/未知恢复或全业务验收。自动测试中两个真实外部用例均默认 ignored；本轮分别手动执行通过，默认忽略不算通过证据。

## 本机交付和恢复入口

密码和完整 Key 只保存在 artifacts/server-connection/20261030/operator-credentials.dpapi，使用当前 Windows 用户 DPAPI；副本 native-input/credentials.dpapi 仅供上述显式手动验证。不含这些值的回执/元数据可记录；运维脚本不向聊天、源码或日志输出 PEM 正文、密码、Key 和令牌。

用户询问凭据位置后，提供同目录“查看账号和Key.cmd”及 view-credentials.pyw 本机查看/复制入口。窗口默认遮蔽敏感字段，只在用户主动显示/复制时读取到内存；没有明文凭据文件。它是 artifacts 下的开发辅助工具，不属于正式产品 UI。用户后续截图和提问已说明其测试用途与临时限额，未将截图中的秘密转写到记录。

日常应用仍通过 npm.cmd run dev 或已有快捷方式打开，按登录和“服务设置”原流程使用该联验账号及 AI 地址 https://43.128.202.6/ai/v1。正式使用需真实邮箱注册；本次测试账号不能完成收信和找回密码验收。Google 仍需发行方桌面 OAuth 配置与用户官方授权，未从服务器订阅授权或原产品中复制 Google 凭据。

本轮新增维护源码仅为 native/publisher 下的显式真实连接测试及模块声明；账号、权限、队列、提示词和生成规则未改。工程检查及当前字节索引持续追加到 artifacts/server-connection/20261030/evidence-index.json；该目录不入 Git，需要单独保管，后续共享文件变化不继承本轮结果。

首次全目录源码归档下载超时，改为明确的 26 个源码文件压缩获取。第一次运维只读配置解析未投影 IP customer 环境而拒绝，按现有部署入口同样的投影处理后通过。两者均发生在配置写入前；不修改服务校验或放宽断言。

13:07 工程结果：自动 88 核心 + 28 原生通过，外部用例按上述显式命令另行 1 passed；Clippy `-D warnings`、Rust 格式、全局 Prettier、5 Node（含矩阵/权限检查）和 262 文档链接通过。未为本轮仅新增的后端手动测试重复运行前端 UI，不将其他会话 30 项 UI 当作本轮验收；全业务迁移状态继续为进行中。
