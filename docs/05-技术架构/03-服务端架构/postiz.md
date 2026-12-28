# VideoHub Matrix 接入 Postiz

本次将自托管 Postiz 源码直接放进单仓的 `server/`。桌面端沿用原目录。旧的 HTTP 骨架与静态管理台已归档，原先的 8230 管理入口不再由本仓启动。

## 服务端和 Web 管理端的实际组成

[技术全景](../README.md) · [技术版本](../01-总体架构/组件与版本清单.md) · [部署与端口](../06-部署与运维/部署拓扑与网络.md) · [数据库与索引](../04-数据与通信/数据模型与跨端协议.md) · [工作流恢复](../05-媒体与智能体/入库排期与发布恢复.md)

[图 10　Postiz 应用与领域模块 ↗](../index.html#map-postiz)

[图 07　设备、人员与频道授权链 ↗](../index.html#map-auth)

## 运行入口与持续隔离

2026-12-28 · PM-20261228-002 · [隔离、回滚与剩余风险](../../08-测试与验收/VER-20261228-postiz-boundaries.md) · [31 项复用决定](../01-总体架构/项目目录与模块边界.md#模块复用与写入权)

沿 [API 启动](../../../server/apps/backend/src/main.ts) → [根模块](../../../server/apps/backend/src/app.module.ts) → MatrixApiModule 核对。7 个控制器显式注册 25 个 HTTP 操作。同一路径的不同方法分开计数。生产开放范围由身份、请求策略和业务用例共同决定。

| 入口           | 本次实际核对                                                                                                                                                                                                                         | 保持隔离的能力                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| W02 运营管理台 | 前端代理放行登录与改密流程、`/launches` 日历和其中的成员与频道管理。API 有健康检查 1 项、认证与会话 5 项、成员与交接 4 项、频道与日历查询 4 项、通知查询 2 项                                                                        | can-register 返回关闭。不得由浏览器调用上游发帖或以组织 Key 代替工作站证明                                         |
| 工作站 API     | `/api/account/v1/` 下登记、同步、退出、查博主、认领、授权、查请求、提交与查回执共 9 项。默认[身份适配器](../../../server/apps/backend/src/matrix/workstation.adapter.ts)拒绝，管理员 Cookie 也无效                                   | 正式设备证明待接。测试夹具才可注入已核验身份。设备禁用、转派和真实账单没有正式管理写入口                           |
| W01 采集管理台 | [Next.js 调试代理](../../../server/scripts/recovery-console/app/api/workstation/route.ts)经本机套接字调用[隔离进程](../../../scripts/quality/recovery-dev.mjs)，调试策略直接更新预算与速率，模拟核账调用业务服务，初筛结果由夹具写入 | 未并入 W02。正式接入时按管理角色调用 NestJS 用例，不能发布调试代理                                                 |
| 编排与外部服务 | matrix-main 仅就绪探针。根应用默认配置与打开上游开关时均拒绝 27 个请求，含实际 `POST /stripe`                                                                                                                                        | 上游发帖、平台绑定、公共 API、MCP、Webhook、第三方服务、AI、营销与付费均不挂载。变更入口必须复测白名单及失败无写入 |

[上游帖子服务](../../../server/libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts)存在保存后异步启动、忽略部分异常和替换同名工作流的路径。该服务未装入 Matrix。保留只读查询，未来排期和发布按 Matrix 原单、待投递记录、确认和查单机制另行实现。[YouTube 适配器](../../../server/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts)的会话查询可参考，其 ready 分支也可能结束于超时或处理失败，不能作为已公开证据。

运行使用仓根声明的构建与启动入口。上游通用 dev 会带入其他应用，PM2 脚本有清理进程、同步数据库等行为，原 Compose 拉取原版镜像。上线前须核对镜像来源、实际启动命令、服务及队列，不能直接套用这些默认值。

## S1–S3 当前运行范围

[PM-20261225-020 工作记录](../../07-开发任务/worklog/WORK-20261225-server-foundation.md) · [工程验证](../../08-测试与验收/VER-20261225-server-foundation.md)

[S3 工作记录](../../07-开发任务/worklog/WORK-20261226-server-access.md) · [身份与权限验证](../../08-测试与验收/VER-20261226-server-access.md)

**本期可用范围**　已有本地管理员从日历的“成员与频道管理”创建或停用运营账号、分配和交接已有频道。运营人员完成首次改密并重新登录后，只读取本人负责频道的日历、列表、标签和通知。公开注册、组织邀请、第三方登录、真实 Google 授权、排期写入与发布均未开放。

| 入口                                                                                                                  | 运行职责                                                                                                                                                                                        | 扩展约束                                                                                            |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [共享策略](../../../server/libraries/helpers/src/matrix/runtime.ts)                                                   | 只允许 YouTube，使用独立队列 `matrix-main`                                                                                                                                                      | 浏览器、API 和编排均可导入，不可读取环境变量或依赖 Node、ORM 和界面框架                             |
| [Web 代理](../../../server/apps/frontend/src/proxy.ts) 与 [请求范围](../../../server/apps/frontend/src/matrix/web.ts) | 登录、改密、退出、成员与频道管理和只读日历。未开放的业务页面由代理拒绝，注册页跳回登录                                                                                                          | 旧页面仍在 Next 构建目录中。新入口同时核对直接访问、请求和服务端授权                                |
| [API 装配](../../../server/apps/backend/src/matrix/api.module.ts)                                                     | 注册会话、成员、交接、频道日历、通知、工作站、采集和存活检查。根模块提供 Redis 限流和 Temporal 客户端                                                                                           | 控制器只接收输入、核对身份、调用共享服务。禁止挂回上游整套 API、支付、营销、AI 或定时任务           |
| [共享服务](../../../server/libraries/nestjs-libraries/src/matrix/)                                                    | 存储、会话、成员、频道、设备、采集、补发、日历、通知按职责组织。沿用 Prisma 和 [Postiz 只读查询](../../../server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts) | 通过各模块的 `index.ts` 访问。业务代码不得反向依赖应用或上游全局 DatabaseModule。只为当前需求建模块 |
| [编排装配](../../../server/apps/orchestrator/src/app.module.ts)                                                       | 只注册就绪探针工作流与活动。启动不投递任务，不消费上游 main、邮件或平台队列                                                                                                                     | 新工作流显式登记入口和活动。先补授权、执行权与恢复测试，再允许产生业务任务                          |

**会话边界**　[会话服务](../../../server/libraries/nestjs-libraries/src/matrix/session/index.ts)只接受已激活、未删除的本地账号和有效的组织成员。管理员为 ADMIN 或 SUPERADMIN。运营账号必须是管理员明确创建并标记为 `matrixOperator` 的 USER。旧 USER 默认没有权限。首次改密前只允许改密和退出。密码用 bcrypt 保存，初始和新密码均至少 8 个字符且最多 72 字节。

当前采用每个成员关系一个有效 Web 会话，同矩阵同时只允许一个 SUPERADMIN 会话。多组织取最早加入的有效组织，时间相同按成员 ID 排序。新登录替换旧会话，24 小时后失效。每次请求核对 HttpOnly Cookie、会话编号、组织和资格。管理写入检查 Origin、JSON、CSRF，并在事务中再次核权。退出撤销服务端会话。旧 Cookie 需重新登录。

**交接与缓存**　[权限接口](../../../server/apps/backend/src/matrix/access.controller.ts)从当前身份取得矩阵和操作人。交接提交频道记录 ID、接任成员 ID 和确认时的版本。事务锁定组织，复核版本和接任资格，更新负责人，登记交接双方与当时操作人，同时递增相关成员的权限版本。旧请求返回冲突。日历、列表、标签和通知在数据库查询时使用[同一频道范围](../../../server/libraries/nestjs-libraries/src/matrix/channels/index.ts)。后台权限立即变更，前台活跃窗口约每 15 秒、恢复焦点或网络时复查，版本变化重建数据缓存。频道通知没有逐条已读回执时保守显示未读，原 Postiz 阅读时间仅适用于无频道的旧通知。

**授权边界**　频道归矩阵所有。交接保留频道 ID、平台凭据、原排期和暂停标志。当前 Web 交接没有 Google 核验结果，原授权已失效则保持失效，其余标为待核验。服务内部按发起会话、请求、频道 ID、权限范围及版本核验，回调有效期暂定 10 分钟。Google 授予与复核尚未开放 HTTP 入口。设备接口的实际范围见[入口清单](#运行入口与持续隔离)。真实 Google OAuth、凭据加密与刷新适配、上传执行前的原单复核另行接入。

**采集工作站**　[工作站服务](../../../server/libraries/nestjs-libraries/src/matrix/devices/index.ts)要求上游先核验矩阵权限和设备证明。按矩阵分别核对工作站身份、会话与分配。退出仅清除匹配会话，解绑释放目标设备的分配，禁用还须持续拒绝重新登记。转派保持博主记录，替换分配编号。受保护写入与核权在同一事务中执行。桌面凭据、设备证明和真实任务尚未接通。

**历史日历兼容**　[只读查询](../../../server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts)把空、零或负间隔视为单次记录。日历按查询起止时刻筛选，包含两端。列表沿用状态、时间与频道过滤，分页与总数共用条件。两者均向前端返回空的重复间隔，数据库保留原值。正间隔只在日历内展开。此处理不创建新排期，也不授予重复发布资格。

**任务隔离**　[服务端配置](../../../server/libraries/nestjs-libraries/src/matrix/config.ts)要求显式填写 Temporal 地址和独立命名空间。历史工作流继续保留在原环境，本次启动不会迁移、终止或补投这些任务。未来切换已有环境前，须单独清点未结单、处理旧执行者并验证交接。旧的 `RUN_CRON`、`MCP_ONLY` 和平台隐藏选项不能开启未装配的入口。

**开发顺序**　新增模块先明确可读数据、允许的写操作和失败恢复依据。先补行为测试，再按最少依赖装配。调用外部服务的任务先做原单与回执核对。格式、边界和行为检查见[服务端验证](../../06-开发规范/服务端/verification.md)。

## 上游能力对照

以下为原版 Postiz 的源码与复用建议。表中入口不一定在 Matrix 运行时启用。

| 上游入口                                                                                                                                                                                                         | 能复用什么                                                                | Matrix 需补齐什么                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [Web 日历](../../../server/apps/frontend/src/components/launches/calendar.tsx)、[上传 UI](../../../server/apps/frontend/src/components/media/new.uploader.tsx)                                                   | 发布编辑、日历、筛选与 Uppy。上游界面视频上限为 1000 MiB                  | 管理员与运营共用一个管理台。频道、组、交接、当地日额度、任务异常、素材版本单独呈现。长成片从桌面直传私有桶      |
| [NestJS 入口](../../../server/apps/backend/src/main.ts)、[认证服务](../../../server/apps/backend/src/services/auth/auth.service.ts)、[中间件](../../../server/apps/backend/src/services/auth/auth.middleware.ts) | Cookie、会话、组织与权限入口、请求校验                                    | 收紧注册和组织创建分支。仅管理员建号，运营首次改密。管理写请求核实会话、Origin、CSRF 和当前权限，拒绝旧交接请求 |
| [平台绑定](../../../server/apps/backend/src/api/routes/integrations.controller.ts)、[Redis 适配](../../../server/libraries/nestjs-libraries/src/redis/redis.service.ts)                                          | OAuth 状态与校验码临时绑定组织。未配置 REDIS_URL 时适配器可使用进程内模拟 | 绑定实际 YouTube 频道 ID，区分运营权限、Google 授权与工作站身份。多实例必须使用真实共享状态，授权不明暂停新上传 |
| [排期仓储](../../../server/libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts)、[业务服务](../../../server/libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts)          | 组织帖子、草稿、发布与工作流启动                                          | 上游候选状态包含草稿。Matrix 以频道当地日期计额，草稿不占位。持久化和启动失败分别恢复，手动与批量走相同排期事务 |
| [通知仓储](../../../server/libraries/nestjs-libraries/src/database/prisma/notifications/notifications.repository.ts)                                                                                             | 组织通知与用户上次阅读时间                                                | 先按当前可见频道过滤再分页和计数。事件去重、每人逐条已读、交接后重算权限。通知失败只补通知                      |
| [队列注册](../../../server/libraries/nestjs-libraries/src/temporal/temporal.module.ts)、[发布工作流](../../../server/apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.3.ts)                     | main 队列处理流程，各平台队列处理活动。工作流含定时等待                   | 改成提前入队、私密上传、定时回读、实际公开核验与延迟清理。自动化、邮件和其他提供方入口先清点再限定              |
| [YouTube 适配器](../../../server/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts)、[R2 适配器](../../../server/libraries/nestjs-libraries/src/upload/r2.uploader.ts)                      | 原会话探测、分段传输、对象归属和文件头检查                                | 上游 youtubeProcessingStatus 的 ready 可能包含失败或超时。独立判断处理成功和实际公开。文件头不能证明四项完整性  |

**采集与费用管理。** [A 批次第 02 轮底座专项审计](../../08-测试与验收/VER-20261226-collection-reuse.md)逐项追踪公共 API、MCP、Webhook、第三方服务、额度、限流和工作流。工作站接入沿用 Matrix 组织、设备与存储模块。普通 Postiz 组织 Key 无法证明设备身份。上游按调用异常退额会提前释放待核对预算。两者不能直接用于采集授权和扣费。

## 采集模块接入方案

PM-20261226-022 · A 批次第 02 轮建议。基于 [PM-021 的固定版本与实测反例](../../08-测试与验收/VER-20261226-collection-reuse.md)。PM-20261226-028 已在 Matrix API 模块注册[只读补发服务](../../../server/libraries/nestjs-libraries/src/matrix/recovery/index.ts)，复用工作站事务和归属校验。补发记录和账号日额度已用临时 PostgreSQL 验证。PM-023 已接入[工作站和采集控制器](../../../server/apps/backend/src/matrix/api.module.ts)与[原单服务](../../../server/libraries/nestjs-libraries/src/matrix/collection/index.ts)。[隔离验收](../../08-测试与验收/VER-20261226-collection-a4.md)使用可信测试连接，正式设备证明和外部供应商尚未接入。

| 入口与调用方向                                                                                                      | 可以保留的能力                                                                          | 要补的逻辑与限制                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [MatrixApiModule](../../../server/apps/backend/src/matrix/api.module.ts) → 工作站和采集控制器                       | 沿用 NestJS 模块白名单、错误处理与组织边界                                              | 已单独挂载设备入口。管理写操作仍经成员角色、Cookie、Origin、JSON 和 Matrix CSRF 校验。设备调用单独验会话，不能使用组织 SUPERADMIN Key                                                                                              |
| [MatrixDevices](../../../server/libraries/nestjs-libraries/src/matrix/devices/index.ts) → 采集服务                  | 提供 readAssignment、withAssignment。采集通过 withDevice 进入事务，领取调用 claimLocked | 发现前只验当前设备和策略。lookup 仅返回标识、状态和可选工作站 ID。矩阵内可见摘要属于展示目标。重复添加是正常去重。添加时在同一事务检查当前会话和归属，不能先读后仅凭 workstationId 调 assign。复用事务上下文，避免嵌套抢同一组织锁 |
| [MatrixStorageModule](../../../server/libraries/nestjs-libraries/src/matrix/storage/index.ts) → Prisma → PostgreSQL | 复用连接、事务和现有组织关系，借鉴 reserveCredit 先预留                                 | 已有[采集原单与执行记录](../04-数据与通信/数据模型与跨端协议.md#采集原单协议草案)。上游 useCredit 回调抛错自动退额，并发 chargeCredits 可能唯一键冲突，不能直接结算供应商费用                                                      |
| Redis → 账号和接口配额                                                                                              | 保留原有入口防滥用，复用 Redis 部署                                                     | 已有独立前缀和两层原子判定。限流失败不放行，补报不消耗新供应商额度。账本与等待截止持久化                                                                                                                                           |
| [Matrix 通知](../../../server/libraries/nestjs-libraries/src/matrix/notifications/) ← 采集异常                      | 复用管理员可见的站内通知                                                                | 先在采集侧按账号、原因、范围合并，持久化影响数和恢复条件。模拟验证不启用发信。Temporal 当前只验证就绪，首轮不依赖新工作流                                                                                                          |
| 桌面后台 → TikHub                                                                                                   | 参考官方 REST 参数及错误分类                                                            | 只向本地模拟服务发包。后端不代搜。上游第三方仓储和可能退回明文的加密路径不托管共享密钥。公共 API、MCP、Webhook 不参与此次授权、回执或核销                                                                                          |

**验证顺序。** 先从隔离 HTTP 入口验证身份和拒绝路径，再用真实事务竞争同页与有限预算，最后接入双后台和独立模拟账单。依次核对[联调验收清单](../../07-开发任务/01-片源发现与采集/05-A批次联调与验收清单.md)。保留 Postiz AGPLv3 许可及源码提供义务的部署前复核。

## 模块与权限怎样落地

已确认采用[混合架构](../07-架构图/已确认方案/05-混合架构与执行边界.svg)。保留模块化业务核心，采集、视频生产与云端发布按工作负载分别治理。详见[功能边界与进度](../../07-开发任务/02-混合架构与进度总览.md#模块与功能)。Postiz 原发帖写入和发帖工作流继续隔离。Matrix 计划在同一短事务保存业务原单和待投递记录，提交后按稳定标识唤醒 Temporal。漏投可补查，外部结果不明先核对原请求。此机制尚未实施。

在现有 NestJS 共享库中按职责组织成员与设备、片源与许可、创作与计费、交付与片库、频道与排期、发布与核对、通知与审计。控制器验证输入和身份，领域服务检查版本与不变量，仓储执行短事务。Temporal 活动和 Pi 工具调用同一用例，避免绕过权限。首版保留三个运行单元，暂不把每个领域拆成独立微服务。

管理台按人员职责显示工作站与博主分配、共享片库、频道与分组、排期日历、发布与待核对、调度配置和站内通知。服务端负责访问控制，列表、计数、导出与详情执行同一范围过滤。无频道权限者只见占用，旧会话不能靠缓存恢复已撤销权限。

## 上游来源

- 固定到 [gitroomhq/postiz-app 的 326cae9](https://github.com/gitroomhq/postiz-app/tree/326cae9e8efc97794a8d75a42301b92425e0de50)，以完整提交号识别版本。[来源清单](../../../server/postiz.upstream.json)保留 Git 树标识、原始归档地址和 SHA-256。引入时逐个核对了 1,115 个文件的 Git 对象摘要和执行权限。
- 采用源码快照，没有嵌套 Git 仓库或自动跟踪上游分支。升级时用清单中的旧提交与目标提交比较，单独审查数据库、鉴权、工作流和锁文件差异，再与本仓改动合并。
- 保留[上游 README](../../../server/README.md)和 [AGPL v3 许可](../../../server/LICENSE)。对修改版开放网络交互时，按许可第 13 条向交互用户显著提供获取对应源码的途径。

## 仓根命令

在 Linux x64 从仓根使用 Node.js 24.x（至少 24.18）和 npm。执行 `npm run install:server` 后，`scripts/postiz-tools/` 提供独立 Node.js 22.24.0 和 pnpm 10.6.1，版本对应[上游清单](../../../server/package.json)。保留 npm 可选依赖。安装按上游 pnpm 锁文件执行，禁用自动安装脚本，单独构建 bcrypt，并通过锁定的 Prisma CLI 生成客户端。首次安装需要访问包仓库和 Prisma 引擎下载服务。

| 命令                   | 检查或启动的内容                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| `npm run build:server` | 生成 Next.js 管理端、按入口依赖编译 NestJS API 和 Temporal 编排服务                              |
| `npm run test:server`  | 检查共享夹具、项目边界和接入脚本格式，重新构建并运行[离线测试](../../../scripts/postiz.test.mjs) |
| `npm run check:all`    | 追加桌面 Web 构建、单测、文档和格式检查                                                          |
| `npm run dev:server`   | 开发环境准备好后，并行启动这三个应用，不启动浏览器扩展                                           |

## 联调前的准备

按[本地联调说明](../../09-部署与运维/本地联调.md)核对 PostgreSQL、Redis、Temporal、服务地址、数据库初始化和健康检查。验证范围见[服务端验证](../../06-开发规范/服务端/verification.md)。

## 后续开发边界

- 从 [Web 入口](../../../server/apps/frontend/)、[API](../../../server/apps/backend/)、[任务编排](../../../server/apps/orchestrator/) 进入对应应用。桌面 [十组契约夹具](../../../server/contracts/fixtures/) 单独保留，字节一致只验证样例，工作站与采集接口已经隔离联调，正式设备证明待接入。
- 沿用六阶段业务方案。真实 Google 频道授权、共享片库、排期规则、R2 和 Workers 发布与回执核验属于后续改造。当前接入验证不使用真实频道、付费服务或生产配置。
