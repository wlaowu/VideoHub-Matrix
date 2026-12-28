# A 批次第 02 轮开发前审计 · Postiz 复用与 TikHub 采集

2026-12-26 · PM-20261226-021 · Matrix `develop` [a874de0](https://github.com/wlaowu/VideoHub-Matrix/tree/a874de02d70c4cf72a477036336342fcf18f8b5a) · [Postiz 来源清单](../../server/postiz.upstream.json) `326cae9e` · [第一阶段原稿](../01-六阶段方案/依据/VideoHub-Phase1.md) · [验收对照](../01-六阶段方案/VideoHub-阶段与源码验收对照.xlsx)

> 后续进展见[2026-12-28 复验](VER-20261228-postiz-boundaries.md)。下文保留开发前基线，工作站和采集入口现已挂载，正式设备证明待接。

**可以准备 A 批次第 02 轮隔离开发。** 沿用 Postiz 的组织、数据库事务、管理会话、站内通知和现有 Matrix 工作站服务。首个演示只跑两台工作站对同一指定博主、同一目录页的一次模拟查询。开发前先约定原单与回执。真实设备证明、付费账本、桌面采集和正式供应商对账均未接通。

**本轮没有派工或改变需求。** 首版保持[一把共享采集 Key、服务端批准、桌面直连](../05-技术架构/04-数据与通信/数据模型与跨端协议.md#tikhub-工作站直连方案-b)。以下实现取舍是审计建议。隔离实验只说明当前可复现的行为，业务用例仍保留待执行状态。

## 先处理的风险

| 优先级       | 复核结果                                                                                                 | 对开发的约束                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 阻断直接复用 | Postiz 的 `useCredit` 将回调抛错按退额处理。模拟上游已受理、回包超时，预留被删除，下一次同类调用又能通过 | 只有确认未发出或未计费才释放。结果不明保留预算和原单，不重发、不切 Web                         |
| 阻断直接复用 | `chargeCredits` 能保证唯一行。同编号并发首次写入出现 Prisma `P2002`，串行更改金额又未报冲突              | 唯一约束之外，冲突后查原单、比对主体与输入。相同回执返回既有结果，金额或业务归属不一致进入核对 |
| 阻断直接复用 | TikHub Python SDK 2.2.0 的同步主页方法遇到超时、429 或 500，默认一次调用实际发送三次                     | 工作站传输层每次许可只发送一次。业务模块决定等待、核对或另行获得重试许可。测试统计实际出站次数 |
| 接口设计缺口 | 上游公共 API Key 表示组织权限。已接入的 `withAssignment` 依赖当前分配，发现前可能还没有 UID              | 分开发现许可与已归属采集许可。请求体不得自行指定可信矩阵、身份或角色。禁用工作站不注销共享 Key |
| 运行边界     | API 入口按客户端 IP 等信息限流。当前 Worker 只承载就绪检查。T05 回执使用隔离库中的探针表                 | 另按供应商账号及具体接口共享流量配额，正式原单持久化后再做 A4。现有测试无法证明真实扣费或恢复  |

## 一、第三方服务和共享密钥

- [第三方入口](../../server/apps/backend/src/api/routes/third-party.controller.ts)的 `addApiKey` 经 [ThirdPartyManager](../../server/libraries/nestjs-libraries/src/3rdparties/thirdparty.manager.ts) 查提供方，执行 `checkConnection` 后保存。[注册表](../../server/libraries/nestjs-libraries/src/3rdparties/thirdparty.module.ts)列出 Heygen、ReelFarm、Hubspot。[扩展接口](../../server/libraries/nestjs-libraries/src/3rdparties/thirdparty.interface.ts)面向编辑器媒体和 Webhook。当前 `server/` 跟踪源码没有 TikHub 适配器。[TikTok 发布适配器](../../server/libraries/nestjs-libraries/src/integrations/social/tiktok.provider.ts)使用 TikTok 官方 OAuth 和发布 API，不能承担抖音目录读取。
- [凭据仓储](../../server/libraries/nestjs-libraries/src/database/prisma/third-party/third-party.repository.ts)按组织过滤，列表只选 ID、名称和提供方，删除用软删除。[ThirdParty 表](../../server/libraries/nestjs-libraries/src/database/prisma/schema.prisma)唯一键为 `organizationId + internalId`，未包含提供方。同一组织允许多个内部 ID，无法直接保证只选中一把采集 Key。组织下的第三方账号也不等于工作站身份。
- **复用建议。** 保留现有组织、管理员写权限、来源与 CSRF 校验，借用连接检测和脱敏列表的做法。首版只需一个共享配置入口，显式区分管理写入和工作站取用。无需恢复全局插件注册、通用动态函数或服务端媒体导入。从桌面后台同步 Key，首次配置和版本变化时获取。日常许可返回原单和执行资格即可。
- **凭据落库前检查。** 上游第三方仓储调用 [AuthService.fixedEncryption](../../server/libraries/helpers/src/auth/auth.service.ts)，与[频道凭据服务](../../server/libraries/nestjs-libraries/src/services/encryption.service.ts)是两条路径。后者未启用写入加密时 `encrypt` 可原样返回。不能把引入服务视为已经保护配置。测试缺少有效配置时拒绝保存，普通读取、错误、日志与工作流历史不含 Key。停发许可仅限制遵循 Matrix 协议的客户端。

## 二、API、MCP 和 Webhook

| 路径                                                                                                                                                                                                                                                                 | 现有行为与可达性                                                                                                                                                                                                 | A 批次第 02 轮处理                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [后端启动](../../server/apps/backend/src/main.ts) → [AppModule](../../server/apps/backend/src/app.module.ts) → [MatrixApiModule](../../server/apps/backend/src/matrix/api.module.ts)                                                                                 | 现役入口加载成员、频道、设备、会话、日历、通知。设备服务已注册，但控制器列表没有工作站采集接口                                                                                                                   | 直接复用 [HTTP 校验](../../server/apps/backend/src/matrix/http.ts)、[管理入口](../../server/apps/backend/src/matrix/access.controller.ts)和模块边界。单独增加设备 Bearer 入口，先验证会话与设备证明 |
| [PublicApiModule](../../server/apps/backend/src/public-api/public.api.module.ts) → [公共接口](../../server/apps/backend/src/public-api/routes/v1/public.integrations.controller.ts)                                                                                  | 保留源码，当前未挂载。`/public/v1` 面向组织、频道、帖子和媒体。[公共鉴权](../../server/apps/backend/src/services/auth/public.auth.middleware.ts)中普通组织 Key 路径默认角色为 `SUPERADMIN`，OAuth 路径取授权角色 | 参考版本路由和 DTO。禁止把 TikHub Key、组织 Key 或管理登录当作工作站凭证                                                                                                                            |
| [Postiz MCP](../../server/libraries/nestjs-libraries/src/chat/start.mcp.ts)                                                                                                                                                                                          | 启动函数从 Postiz Agent 与工具加载器收集工具，当前 Matrix 启动未调用。它向 AI 客户端提供 Postiz 操作，不会主动注册 TikHub 工具                                                                                   | 暂缓。未来 Pi 通过同一受控业务入口申请调用，不能借 MCP 直接绕过预算、素材许可和分配检查                                                                                                             |
| [Webhook 配置](../../server/apps/backend/src/api/routes/webhooks.controller.ts) → [发布工作流](../../server/apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.3.ts) → [sendWebhooks](../../server/apps/orchestrator/src/activities/post.activity.ts) | 上游在帖子发布后尽力发出 HTTP 通知，活动会捕获发送异常。测试发送接口即使捕获异常也返回 `send: true`。当前未装配                                                                                                  | 不作采集回执、支付凭据或实际公开证明。没有找到本批 17 个读取接口的计费回调契约。保留客户端先落盘再补报                                                                                              |

官方说明见 [Public API](https://docs.postiz.com/public-api/introduction)、[MCP 工具](https://docs.postiz.com/mcp/tools)、[Webhook](https://docs.postiz.com/general/automations/webhooks) 与[第三方整合](https://docs.postiz.com/general/automations/third-party)。可达性按本仓启动链和测试判断。

## 三、额度预留、统计和原单

[SubscriptionRepository](../../server/libraries/nestjs-libraries/src/database/prisma/subscriptions/subscription.repository.ts) 的 `reserveCredit` 在传入上限时更新组织行、聚合指定类型和时间范围内的使用量、判断上限并写入一条额度。无上限时直接新增。可借鉴短事务串行化，不能照搬固定一单位、单时间窗口、自动生成行 ID 的规则。[Credits](../../server/libraries/nestjs-libraries/src/database/prisma/schema.prisma) 记录整数积分，缺少供应商请求号、页游标、执行者和未知结果状态。

[SubscriptionService.useCredit](../../server/libraries/nestjs-libraries/src/database/prisma/subscriptions/subscription.service.ts) 先预留，调用失败后执行 `refundCredits` 删除记录。另一条 `chargeCredits` 路径按调用方提供的 ID 做 `upsert`，更新内容为空。两条路径没有自动合并成一条业务原单。

**建议的最小处理顺序**

1. **先合并。** 相同矩阵、供应商账号、接口、规范化参数和分页位置的在途请求只放行一次。工作站、会话、Key 版本或重启次数不能拆出第二笔。账号额度与速率按实际供应商账号共享，原单查询与结果复用始终按矩阵隔离。未决原单跨轮次继续核对。已有明确结果按原稿复用，允许的重新扫描单独登记。
2. **再预留。** 在同一短事务中校验执行资格、输入摘要和范围，检查已用及未决金额与本次预计金额，日、月上限同时生效。金额使用精确十进制或整数最小单位，避免浮点累加。复用 Matrix 的事务上下文，避免在 `withAssignment` 内再启动锁定同一组织的独立事务。提交后才准许外部请求。
3. **再发送。** 工作站先保存原单与发送进度，再直连一次。发送前已确认失败可按规则释放。进程在发送前后崩溃且无法证明未发出时，保留预留待核对。成功先保存响应、官方请求号、结果摘要和游标，再补报。服务端确认后推进已读位置。
4. **最后核销。** 同一结果重复上报只结一次。唯一冲突要辨别具体约束，回滚后重读已提交原单，不能吞掉所有 `P2002`。迟到证据只关联原单，禁止旧机推进转派后的任务。官方缓存能复用结果时先读缓存，不能把结果可读直接当成金额已核实。

**仍须核实。** [价格计算](https://docs.tikhub.io/186826052e0)用于估算，[用户每日用量](https://docs.tikhub.io/186826051e0)为账号汇总。两者不能证明某个原单的实际扣款。真实逐笔证据、折扣与赠额的结算口径未验证，不用估值冒充实付。没有可靠证据时遵循原稿的待核对和人工处理规则。

## 四、Redis 限流和 Temporal

- **入口保护已启用。** [AppModule](../../server/apps/backend/src/app.module.ts)使用 NestJS Throttler 6.5.0、Redis 存储 1.2.0，前缀 `matrix:api:`，配置为 60 秒 90 次。默认追踪客户端 IP 并结合处理器等生成计数键。[上游特定守卫](../../server/libraries/nestjs-libraries/src/throttler/throttler.provider.ts)另有组织和帖子规则，当前根模块没有切换到它。两者都无法单独约束多台工作站共用的 TikHub 账号。
- **复用 Redis 服务，分开计算配额。** 管理入口保护继续生效。业务调用需同时满足共享账号与接口速率，原子判定，避免一边扣减后另一边拒绝。以[接口清单](../01-六阶段方案/依据/VideoHub-TikHub-Douyin-APIs.md)及运行时限制为准。测同 IP 多台设备和跨 IP 共用账号，防止入口误限或绕过共享限速。429 等待截止点需要能跨进程重启恢复，Redis 丢失时不能丢原单或开放无限额度。限流不可判定时暂停受影响的新请求，已有结果允许本地保存。
- **调度边界。** [Temporal 装配](../../server/libraries/nestjs-libraries/src/temporal/matrix.module.ts)要求显式列出活动，[Worker](../../server/apps/orchestrator/src/app.module.ts)只装配[就绪工作流](../../server/apps/orchestrator/src/matrix/readiness.workflow.ts)。上游发布工作流有多套重试策略，不能直接承接付费读取。A 批次第 02 轮不把每次许可封装成工作流，后续周期检查或长等待可复用连接和编排。不让云端代工作站发现。
- **账号管理。** 复用[站内通知的读权限过滤](../../server/libraries/nestjs-libraries/src/matrix/notifications/index.ts)，另补同账号同原因同范围告警合并。按原稿每 10 分钟查余额，低于 10 美元预警、低于 3 美元严重，只显示最高级别。余额未知保留最后成功时间。402 只暂停受影响的余额调用，充值后分批恢复并再查预算与人工暂停。上述业务均未实现。

## 五、TikHub REST、SDK 和 MCP

对照[17 个抖音接口](../01-六阶段方案/依据/VideoHub-TikHub-Douyin-APIs.md)逐一读取公开 OpenAPI，按 HTTP 方法及路径与 [PyPI tikhub 2.2.0](https://pypi.org/project/tikhub/2.2.0/) 的 `resources` 比对，10 个核心、6 个按需、1 个备用全部相符。只验证声明，未验证供应商实际返回、账号权限、价格或限速。

| 入口                                 | 源码或文档证据                                                                                                                                                                                                                                         | 复用判断                                                                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| REST                                 | [视频搜索 V5](https://docs.tikhub.io/501036597e0)的 `data.pagination` 需原样回传 offset、search_id、backtrace 并将 page 加一。[主页 App V3](https://docs.tikhub.io/186826223e0)使用 max_cursor。[普通合集](https://docs.tikhub.io/186826228e0)独立读取 | 桌面 Rust 后台直连，按接口保存游标。第一页之外不能混用 Web。有效 cache_url 在文档约定的 24 小时内可用于原结果追查。没收到链接时不假设可恢复    |
| Python SDK                           | MIT，Python ≥ 3.9。核对发行包 `resources/douyin_app_v3.py` 的 `fetch_user_post_videos`、`_base_client.py` 的同步和异步循环及 `_retries.py` 的判断                                                                                                      | 参考参数、异常和限流解析。默认重发与付费规则冲突，首版不新增 Python 常驻进程。将 Rust 所用 HTTP 客户端及中间件的实际重发次数纳入验收           |
| [TikHub MCP](https://mcp.tikhub.io/) | 审计当日页面列出 329 个抖音工具，使用 TikHub Key。工具存在不说明支持 Matrix 的预算、原单和回执                                                                                                                                                         | Pi 后续使用 Matrix 受控工具。暂不让智能体持共享 Key 直接调用。也不把 [Postiz MCP](https://docs.postiz.com/mcp/introduction) 当作 TikHub 客户端 |

**异常边界。** 401 暂停共享 Key，403 按实际影响范围暂停，404 记录单项并判断是否出现同路径连续异常。429 等待，402 查余额。500、超时或断线只要无法确定受理或计费情况就查原单。仅首屏服务故障且确认未发出或未计费、预算允许时才可单独登记 Web 回退。

## 六、Matrix 现状与复用范围

| 对象       | 源码和证据                                                                                                                                                                                                                                            | 仍需补齐                                                                                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工作站     | [MatrixDevices](../../server/libraries/nestjs-libraries/src/matrix/devices/index.ts) 在矩阵事务内登记、禁用、分配、转派、核验当前会话。[Prisma](../../server/libraries/nestjs-libraries/src/database/prisma/schema.prisma)约束平台和 UID 在矩阵内唯一 | 真实设备证明与 HTTP 入口。首次添加要在同一事务核对会话与设备，`assign` 单独接受工作站 ID，不能当作会话认证。浏览不建归属。并发冲突按权限返回已有归属，不能让普通添加操作取得管理员转派权 |
| 发现与采集 | `withAssignment` 适用于已有归属的受保护写入。短事务只包数据库操作。现有 [Prisma 模块](../../server/libraries/nestjs-libraries/src/matrix/storage/index.ts)可直接复用                                                                                  | 发现前按矩阵、工作站会话、策略、批次与查询范围批准。不虚构 assignmentId。共用结果不重复计费。补原单、执行记录、预算、回执、目录及授权状态，不把工作站 ID 作为供应商配额键                |
| 桌面       | [重连判断](../../desktop/crates/app-core/src/reconnect.rs)能拒绝旧会话和过时回复。[后台入口](../../desktop/crates/desktop-daemon/src/lib.rs)运行模拟任务，[依赖](../../desktop/crates/desktop-daemon/Cargo.toml)未直接声明采集 HTTP 客户端            | 复用后台进程、工作区和重连判断。隔离模拟与正式数据。后台负责 HTTP，核心保存原单、游标和可恢复结果，窗口不接触采集密钥。数字型长 ID 在原始解析阶段转文本                                  |
| 费用与恢复 | [跨端示范](../../scripts/quality/scenarios.mjs)用 `probe_request` 和计数器验证旧分配、回执和重复调用边界                                                                                                                                              | 正式付费原单没有入库。不能用探针表或演示队列作为真实账本。断网继续可信的本地制作，暂停需联网的操作，重连先同步                                                                           |

### 四个开源项目的取舍

| 固定来源                                                                                                                                                                                  | 最相关实现                                                                                                                                                                                                              | 本批决定                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Postiz 326cae9e](../../server/LICENSE)                                                                                                                                                   | 已引入的 NestJS、Prisma、Redis、Temporal、上游组织和集成仓储                                                                                                                                                            | 在自托管底座扩展。遵守 AGPLv3，修改版网络服务提供前复核对应源码提供义务。维持 Matrix 仅开放 YouTube 发布渠道的[白名单](../../server/libraries/helpers/src/matrix/runtime.ts) |
| [Spacedrive 3a26b221](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/infra/job/manager.rs#L1444-L1484)                                | 持久化任务与启动后 `resume_interrupted_jobs` 扫描。根许可 Apache-2.0，另查 NOTICE                                                                                                                                       | 借鉴恢复前重新核实，沿用已有 Tokio 与本地存储，不移入整套任务系统                                                                                                            |
| [Cap 41e0cdc8](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload/queue.rs#L978-L1034)                                         | 已有上传验证结果时继续确认。[重启测试](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload/queue.rs#L2288-L2318)沿用原标识。该队列适用 AGPLv3                 | 借鉴原结果补报，不能把上传失败重传规则用于扣费未知的采集，不引入 GPUI                                                                                                        |
| [Trigger.dev 33ff8505](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/app/runEngine/concerns/idempotencyKeys.server.ts#L514-L543) | 过期键可能被释放，[手动回放](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/app/v3/services/replayTaskRun.server.ts#L196-L216)从覆盖选项取键。根许可 Apache-2.0 | 参考去重与并发分离。队列键过期不代表允许扣费，未决原单继续保留。无需部署第二个调度平台                                                                                       |

本轮重新读取以上固定版本的对应文件与根许可，仅复核实现思路。第三方托管服务的使用条件另行适用，SDK 代码许可不授予采集或发布素材的权利。

## 复核方法与实际结果

**环境。** Linux x64。用仓内固定工具链构建后端与编排端，Prisma Client 6.5.0。沿用[隔离 PostgreSQL 启动方式](../../server/scripts/matrix-access.postgres.mjs)，只在本机回环地址运行临时 PostgreSQL 16，独立口令、空库、合成组织，不使用既有连接。以下为总控独立复查上游和已集成代码的结果，未运行生产环境或真实付费测试。

### 可重复的异常实验

| 实验           | 复现输入                                                                                                                                                                                                                  | 观察结果                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 额度竞争       | 组织和类型相同，窗口上限 1，同时执行 4 次 `reserveCredit`                                                                                                                                                                 | 每轮 1 次成功、3 次返回空值                                                                                                                 |
| 并发同单       | 空库中顺序生成 20 个不同 ID，每个 ID 首次同时执行 8 次 `chargeCredits`，金额为 3，用 `Promise.allSettled` 收集结果                                                                                                        | 连续 3 个独立库每轮均为 160 次调用、20 行记录、136 次 `P2002`。次数受时序影响，只能断言业务最终一行且调用方应能核对结果。没有模拟出重复扣款 |
| 同键异参       | 对另一新 ID 先写 3，再写 99                                                                                                                                                                                               | 第二次返回已有 ID，行值仍为 3，没有金额冲突提示                                                                                             |
| 回包丢失       | 模拟额度上限 1，在 `useCredit` 的回调将受理计数加一再抛超时。检查额度行，然后再请求一次                                                                                                                                   | 第一次抛错后该类型行数为 0，第二次回调仍可执行，模拟受理共 2 次。未发生真实扣费                                                             |
| 设备竞争与重连 | 同矩阵两台模拟工作站竞争含前导零的长 UID，同机重复申请，再凭旧分配号转移                                                                                                                                                  | 一台成功、一台 409。同机返回原分配。转移后旧机被拒，受保护写入回调执行 0 次。空分配不能走该路径                                             |
| SDK 自动重试   | `TikHub(api_key="mock-only", base_url="https://sim.invalid", transport=httpx.MockTransport(handler))`，调用同步 `douyin_app_v3.fetch_user_post_videos`。禁用网络，替换等待函数，分别抛出 ReadTimeout 或返回固定 HTTP 状态 | 默认超时、429、500 各发送 3 次，401、402、403 各 1 次。传 `max_retries=0` 后六种输入各 1 次。异步路径只审源码，未实测                       |

**实验范围。** 额度实验用 TypeScript 转译仓内两个订阅类，未装配上游完整订阅模块。以真实 Prisma Client 注入 `_transaction.model` 与 `_credits.model`，对超时场景只替代 `creditsLimit` 返回值和外部回调。工作站直接执行构建后的 MatrixDevices。SDK 取自 PyPI 的 `tikhub-2.2.0-py3-none-any.whl`，按发行清单核对 SHA-256（5f61293494e0b3713ee4eddcdfa89ad5e19fe2b839cc0d2852925ac8030e4f67）。上述探针是本轮独立实验，未作为仓内常驻测试。A 批次第 02 轮须对实际入口重写断言，不能把上游冲突次数作为预期业务行为。

### 仓内回归

| 检查                                                                                                                      | 结果与边界                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 构建 backend、orchestrator 后，仓内工具链执行 `node --test server/scripts/matrix-{api,runtime,temporal,devices}.test.mjs` | 18 项通过，包括 Matrix 装配隔离、工作站存储异常和编排入口。没有连接正式 Temporal 或 Redis                                                                                      |
| 在 `desktop/` 运行 `cargo test --locked -p videohub-matrix-core --test reconnect`                                         | 9 项通过，覆盖重连、会话、转移及过时响应                                                                                                                                       |
| `npm run test:scenarios`                                                                                                  | 首次跨端子进程缺少 Cargo。加载本机离线 Rust 工具链后整套重跑通过，覆盖隔离库设备行为、T04 的 26 个作品 ID 与 3 个对照值、T05 的旧机隔离及探针回执                              |
| 17 个 OpenAPI 定义与 SDK                                                                                                  | 对照每条 `paths` 的方法和路径与 SDK 同步方法内的 `_request`，17/17 相符，未发现这些操作声明 Webhook 或 Callback。未把价格、真实响应、真实计费、MCP 执行或 Webhook 投递计入验证 |

## A 批次第 02 轮建议与退出条件

1. **总控先定共享样例。** 统一发现前无 UID、已有分配、申请、复用、等待、原单查询和结果补报。约定同键同参、同键异参、执行者变更、金额精度和分页字段。明确预算周期时区与未决占用跨日如何核对。双端使用同版合成样例，不传正式凭据。
2. **并行候选。** Server 负责 Matrix 受控入口、身份适配、事务、原单与预算、账号和接口限流。Desktop 负责后台持久化、模拟直连、长 ID、游标和重连补报。服务端不实现发现。先以已经核验的测试身份联调，正式设备证明另验。两端不能分别改写共享契约。
3. **总控再跑 A4。** 两机同页只能发一次。模拟余额只够一笔时，不同页竞争也不能超支。第 30 页已落盘后丢上报，只补报。若上游结果不明，重启、换机、换 Key 后实际新增请求均为 0。迟到结果只关联原单。同一核销凭据反复提交一次生效，异参不得误报成功。另验禁用单机、共享 Key 失效、限流等待及无关本地任务持续运行。
4. **交付边界。** 先验证 T01、T02、T04、T05、T09–T11 的相关分项，完整业务验收另行进行。指定博主的真实目录接通留在 C，完整四入口发现留在 D。未派工，未删除旧任务分支或工作树。

后续从[A 批次第 02 轮依赖](../07-开发任务/01-并行任务状态与依赖清单.md#a-批次第-02-轮)和[付费原单清单](../07-开发任务/01-片源发现与采集/02-作品标识与付费原单清单.md)继续。
