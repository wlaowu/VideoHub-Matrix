# Postiz 全栈架构与 YouTube 发布研究

VideoHub Matrix 3.0 · 技术调研 01 / 05 · 2026-12-25 · PM-20261225-006

**建议保留 3.0 现有骨架。** Postiz 最值得借鉴的地方，是它把运营人员的排期、后台执行和平台差异分开处理。3.0 还要由服务端分别判断运营人员能管理哪些频道、这部剧归哪个频道，以及哪些证据足以允许删除 R2 成片。

| 可以现在吸收 | 需要按 3.0 重做 | 暂不引入 |
|---|---|---|
| 编辑与服务端数据分开、提交时复核、平台适配、到期补查、断点查询、区分通知和发布失败 | 唯一频道归属、许可预留、工作站转派、首次公开核验、R2 延迟清理 | 多租户订阅体系、多平台插件市场、完整 Temporal 部署、13 版工作流兼容、前后端源码绑定 |

本次跟踪 [Postiz 固定提交 326cae9](https://github.com/gitroomhq/postiz-app/tree/326cae9e8efc97794a8d75a42301b92425e0de50) 的网页发布路径和工作流 v1.1.3。蓝色链接可定位到具体实现。对照材料为 12 月 25 日 17 时 53 分所见的第一至第五阶段稿及本机 2.0 归档。正文区分源码事实、3.0 已确认规则和研究建议。未运行外部代码或真实账号。本文不决定工程目录、技术选型或数据库结构。

## 01　系统由谁负责

### 运行架构

```text
运营人员
   ↓ 选频道、编辑内容、提交排期
Next.js 前端 ── HTTP ──▶ NestJS 后端 ── 发起流程 ──▶ Temporal
                            │                         │ 派发工作
                            │                NestJS 编排进程
                            │                  ├─ 主队列，安排时间与重试
                            │                  └─ 平台队列，执行接口调用 ──▶ YouTube
                            ↓                         ↓
                     共用业务服务与 Prisma 数据访问层
                                    ↓
                              PostgreSQL

Redis 支持授权临时状态和限流。Temporal 另有运行记录。
```

[后端入口](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/app.module.ts#L21-L45)组装网页接口、公开 API、数据库及 Temporal 客户端。[编排入口](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/app.module.ts#L15-L36)注册帖子、自动发布、邮件、视频、媒体等执行单元。两个进程都使用[同一个数据库模块](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/database.module.ts#L65-L104)。它们可以独立运行，业务代码和数据库仍有关联。把三个进程直接理解成三个数据完全隔离的微服务，会高估各自的独立性。

### 仓库与模块职责

| 位置 | 负责什么 | 对 3.0 的启发 |
|---|---|---|
| apps/frontend | Next.js 页面、日历、编辑、预览与提交 | 编辑状态归页面，任务最终状态归服务端 |
| apps/backend | 接收请求、身份上下文、参数及权限检查、提交排期 | 手动、自动和批量排期经过同一业务判断 |
| apps/orchestrator | 等待时间、编排调用顺序、恢复和通知 | 从业务入口拆出长时间执行职责，部署方式再定 |
| libraries/nestjs-libraries | 业务服务、Prisma 数据访问、平台实现和任务注册 | 可共享服务端业务规则。数据库模块目前也装配外部平台服务，照搬会放大依赖范围 |
| libraries/react-shared-libraries 与 helpers | 通用表单、翻译和工具 | 分离通用控件和业务规则。保留现有两端独立构建 |
| apps/extension、sdk、commands | 浏览器扩展、客户端开发包、命令工具等外围入口 | 3.0 目前没有必要准备同样的入口 |

[工作区声明](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/pnpm-workspace.yaml#L1-L3)用 pnpm 管理 apps 和 libraries，[主构建](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/package.json#L12-L31)选择前端、后端和编排端。[TypeScript 路径](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/tsconfig.base.json#L27-L37)让应用直接引用库源码。3.0 已经有桌面和服务端各自的锁文件，保留这个边界。跨端共享字段含义、版本和样例，避免桌面打包依赖服务端源码。

## 02　运营人员看到的排期

[路由页](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/frontend/src/app/%28app%29/%28site%29/launches/page.tsx#L1-L11)只装配发布工作区。[频道列表](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/frontend/src/components/launches/helpers/use.integration.list.tsx#L7-L22)通过 SWR 获取。新建时[频道选择器](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/frontend/src/components/new-launch/picks.socials.component.tsx#L84-L112)过滤停用、尚未完成授权以及需要刷新授权的频道。打开既有内容时按原频道及同批内容限制选择。

| 数据 | Postiz 的处理 | 3.0 可以采用的做法 |
|---|---|---|
| 未提交的编辑 | [Zustand 编辑状态](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/frontend/src/components/new-launch/store.ts#L177-L220)维护选择、内容和编辑操作 | 保存运营人员正在编辑的内容，不能据此认定已占用频道 |
| 已保存的日历和列表 | [SWR 查询](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/frontend/src/components/launches/calendar.context.tsx#L237-L296)分开缓存，活动视图配置一小时刷新间隔，并提供[主动刷新](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/frontend/src/components/launches/calendar.context.tsx#L389-L393) | 变更后立即更新相关列表。其他客户端的旧页面仍须在提交时核对归属 |
| 平台差异 | [YouTube 表单](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/frontend/src/components/new-launch/providers/youtube/youtube.provider.tsx#L4-L18)组合共享控件和服务端库里的设置类型 | 可复用表单分层。桌面通过独立契约检查数据 |
| 批次结果 | [提交代码](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/frontend/src/components/new-launch/manage.modal.tsx#L911-L957)按修改、排期、立即发送、草稿顺序分批。前批已保存而后批收到错误时，仍刷新已保存结果 | 逐剧展示成功、失败、待核对，失败后不整批重发 |

**例子**　运营人员一次安排 10 部剧，9 部排期成功，剩下 1 部已被另一个频道抢先选中。界面应保留 9 部的排期结果，只标记冲突的剧。若第 10 部是响应丢失，则先查提交记录，不能直接显示失败并允许再次安排。此例是 3.0 的设计建议。

## 03　从点击保存到持久排期

### 源码中的主流程

```text
编辑器预检 /posts/valid
  ↓ 运营人员正式保存 /posts
控制器复核权限和内容 → 按组织查频道 → 用真实平台类型校验设置
  ↓
PostsService 按频道处理 → PostsRepository 写入主帖、内容及关联
  ↓
非单纯更新时调用 startWorkflow → 草稿不启动发布
  ↓
等待排期 → 重新加载主帖和频道 → 发起平台请求
  ↓
查询处理状态 ⇄ 继续上传或设置封面
  ↓
记录平台视频 ID 和链接 → 写入发布状态 → 通知
```

1. [编辑器](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/frontend/src/components/new-launch/manage.modal.tsx#L700-L765)先向服务端预检。[网页控制器](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/api/routes/posts.controller.ts#L226-L278)正式保存时再次验证，草稿检查较少。[公开 API](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/public-api/routes/v1/public.integrations.controller.ts#L147-L230)也进入同一创建服务。两处入口有各自的准备步骤。
2. [平台类型映射](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts#L528-L573)根据组织和频道记录确定实际平台，再做类型转换与校验。[创建服务](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts#L1338-L1389)产生批次号并检查组织归属。[数据访问层](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L938-L1052)按帖子 ID 新建或更新。一次请求中存在多次写入，不宜由页面假定整个批次只能全成或全败。
3. [保存后的启动](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts#L1422-L1469)与数据写入分为两个动作。启动没有阻塞网页成功返回。[启动实现](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts#L1156-L1213)尝试停止同帖旧流程，非草稿再以帖子 ID 启动工作流。数据库里已保存的排期可能尚无运行中的任务。

**给 3.0 的建议**　排期时把“检查唯一归属、预留许可、产生发布单和待执行记录”放在同一次本地数据库事务中，提交后再唤醒执行端。网络调用放在事务外。如果队列暂时不可用，已有的待执行记录应能被重新发现。这里的记录可以由发布单本身承担，无需现在引入新服务。

## 04　数据库里真正的业务单位

```text
User ── UserOrganization（角色、停用状态）── Organization
                                               ├─ Integration（外部账号或频道）
                                               │       └─ Post（发布对象）
                                               │              └─ 子帖或评论
                                               ├─ Media（媒体资料）
                                               └─ Post（按组织直接查询）
```

| 记录 | 约束与用途 | 能否直接采用 |
|---|---|---|
| [UserOrganization](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/schema.prisma#L154-L168) | 用户与组织组合唯一，记录成员角色和停用状态 | 用于人和组织的关系，不能代表设备名额和工作站授权 |
| [Integration](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/schema.prisma#L383-L430) | 组织与外部标识组合唯一，记录平台、频道、原登录身份、授权范围和刷新状态 | 借鉴外部身份与频道分离，保持内部记录 ID 和真实 YouTube 频道 ID 可区分 |
| [Post](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/schema.prisma#L477-L518) | 一条记录指向一个频道连接。group 组织关联内容，batchId 关联联合编辑，releaseId 存远端标识 | 同一批次可有多个频道，不能拿批次号做稳定剧 ID |
| [Media](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/schema.prisma#L228-L253) | 按组织维护媒体路径、大小、处理状态和缩略图等 | 不能代表 3.0 的成片版本、四项交付清单与授权回执 |

**最重要的模型差异**　Postiz 允许一份内容对多个频道编排。3.0 第四阶段要求同一矩阵内同一部剧只能由一个频道发布。服务端按“矩阵 ID ＋ 归并后的稳定剧 ID”判定归属。频道是占用结果。若把频道也加入唯一判断，A 和 B 会变成两条不同记录，仍可能同时成功。第五阶段明确首版共享片库，未来拆分运营人员片库时仍保留矩阵级防重，不能把运营人员或片库 ID 加入防重范围。版本、封面和上传次数也不能改变该归属。取消后能否释放归属，取决于后续确认的取消条件。

**查询与性能**　Postiz [按组织和时间读日历](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L225-L268)，把[区间排期和周期排期分开查询](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L289-L319)，使普通排期可以利用[组合索引](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/schema.prisma#L521-L539)。[搜索](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L551-L579)按组和频道去重。3.0 的片库筛选需按稳定剧 ID 去重，先查可见记录和状态，再按需加载详情。后续用实际规模比较跨频道片库、按频道日历和到期任务三类查询，尤其检查总数、分页和重复命中。暂不复制索引清单。

## 05　系统身份、工作站与频道授权

### 账号和权限

Postiz [注册及登录](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/services/auth/auth.service.ts#L51-L147)包含本地账号、组织创建和激活流程。[身份中间件](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/services/auth/auth.middleware.ts#L131-L165)复查用户及会话有效时间，[组织选择](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/services/auth/auth.middleware.ts#L205-L237)排除停用成员。[权限守卫](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/services/auth/permissions/permissions.guard.ts#L34-L64)按路由声明和组织角色裁定操作。[配额判断](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/services/auth/permissions/permissions.service.ts#L54-L114)区分新增连接和重连。

3.0 一期对采集工作站采用单账号、单卡密、多设备，首版无采集子账号。第五阶段对运营人员采用独立 Web 身份。两套规则适用于不同的操作。建议分别回答下面五个问题。任何一项无法确认时，涉及写入、收费、上传或清理的步骤应等待核对。

| 问题 | 依据 | 发生变化后 |
|---|---|---|
| 这个人还能登录吗 | 系统账号与会话 | 撤销会话后不再接收该会话的新操作 |
| 这个运营人员能管理哪些频道 | Web 身份、矩阵成员关系和对目标频道的明确授权 | 移除频道权限后拒绝后续操作，保留原发布归属，不增加采集设备名额 |
| 这台设备仍有权工作吗 | 卡密期限、工作站 ID、设备绑定 | 解绑甲不影响乙，不能用可改名的电脑名称恢复身份 |
| 这项工作由谁执行 | 当前分配或发布执行编号、操作状态 | 转派后甲仍可做其他任务，旧结果只能供原单核对 |
| 可以向这个频道发布吗 | Google 授权、实际频道 ID、剧与配乐许可 | 授权失效时暂停这一单，不能偷偷换号或替换频道 |

### 共享片库中的权限差异

第五阶段首版采用共享片库。Postiz 的[组织角色](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/schema.prisma#L1906-L1910)和套餐上限可帮助理解成员与配额的区别。[日历查询](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L279-L287)会选取频道标识、名称和图片等字段。我们的共享片库若把这些字段原样返回，再由页面隐藏，其他运营人员仍会收到不应获得的详情。建议由服务端先检查频道权限，再决定哪些字段可以返回。

| 同一矩阵中的操作 | 甲有频道 A 权限 | 乙仅有频道 B 权限 |
|---|---|---|
| 甲排期前查看两人都有选片许可的剧 | 可以拟定片单 | 可以拟定片单，浏览无需复制素材 |
| 甲为 A 排期成功后 | 可查看获准的 A 排期详情 | 可选列表移除本剧，全库仅提示“已占用”，不返回 A 的标识、排期明细或运营数据 |
| 乙沿用旧页面提交 B 排期 | 原归属不变 | 本次不预留许可。拒绝信息也不透露 A 的私有详情 |
| 加入或移出运营人员 | 不影响已存在的矩阵级发布记录 | 不自动授予公共素材删除权、工作站名额或采集任务 |

服务端在列表、详情、批量操作和提交冲突提示中都要保持相同的权限边界。清理 R2 成片后仍要遵循同样的可见范围。

**第五阶段已确认的接入方式**　运营人员从 Web 端“我的频道”自行发起 Google 授权。服务端核对发起人、矩阵和本次请求，获取真实频道 ID 及授权范围，由运营人员确认。管理员负责矩阵内的权限分配，无需取得运营人员的 Google 密码。人员变动时的交接流程待定。

**需要两项不同的唯一性检查**　绑定频道时按矩阵和真实 YouTube 频道 ID 防止重复连接。排期时按矩阵和稳定剧 ID 防止重复发布。两人同时添加一个频道只能创建一条绑定。本人重复回调不重复新增，其他人添加已绑定频道应联系管理员，不能直接改写原凭据或获得管理权。Postiz 组织内连接唯一的约束可供参考，发生冲突后由谁更新、谁能查看和发布，仍须单独判断。

### 连接 YouTube 的三个阶段

1. **发起授权。** [连接入口](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/api/routes/integrations.controller.ts#L295-L327)用临时状态关联组织、平台、浏览器、重连目标等信息，示例有效期一小时。[回调处理](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/api/routes/no.auth.integrations.controller.ts#L87-L136)确认上下文，在相应情形下要求再次确认。返回给调用方的[连接结果](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/backend/src/api/routes/no.auth.integrations.controller.ts#L504-L518)剔除了访问令牌、刷新令牌等字段。
2. **明确频道。** [Google 登录和频道枚举](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts#L317-L392)是分开的动作。[频道选择服务](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts#L602-L683)在确认实际外部标识后保存连接。[重连](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts#L441-L470)要求可用频道中存在原频道 ID。运营人员重新登录成功，仍有可能无法恢复某个频道。
3. **处理并发刷新。** [写入条件](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/integrations/integration.repository.ts#L585-L612)同时检查原组织、外部标识、原登录身份及未删除状态。[重读分支](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/refresh.integration.service.ts#L96-L168)在竞争失败时检索已存的新令牌，所查分支期望两个令牌都变化。但 [YouTube 刷新逻辑](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts#L294-L315)允许沿用原刷新令牌。不要把两个字符串都变化当作 Google 授权成功的必要条件。

**建议**　保存时核对连接版本。若甲开始刷新时操作员又重连了同一账号，同一外部账号 ID 可能保持不变，旧响应仍须被识别并丢弃。记录授权版本、频道、请求结果和时间即可。令牌、卡密原文、上传会话地址和签名链接不进入普通日志。凭据最终部署在桌面还是服务端，需结合发布执行位置再定。

## 06　工作流与异常恢复

[工作流入口](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.3.ts#L153-L209)先读取主帖及状态，等待排期时间，到点再读内容和频道。主队列负责等待与决策，[平台执行单元](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/activities/post.activity.ts#L524-L550)调用适配器查询状态或继续发布。这样的分工允许等待期间更新业务状态，减少长期占用实际上传资源。

### 漏排如何被发现

| 步骤 | Postiz 的实际实现 | 迁移到 3.0 的限制 |
|---|---|---|
| 注册 | [启动注册](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/temporal/infinite.workflow.register.ts#L8-L27)依赖 RUN_CRON，捕获注册异常后未在此处上报 | 应能看到补查是否已启动、上次成功时间和最早逾期任务 |
| 检查 | [补查流程](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/workflows/missing.post.workflow.ts#L14-L35)启动即扫，之后每小时扫描。[候选查询](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L62-L88)取过去两天到期的 QUEUE 主帖，排除失效连接 | 函数名中的 ThreeHours 与实际过滤条件不同。长期离线的工作站不能因超出时间窗丢失原单 |
| 再确认 | [补查执行单元](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/activities/post.activity.ts#L117-L154)再次读取状态，仍在排队才按原工作流 ID 唤醒或启动 | 业务状态和远端接受证据都要核对。不能只凭队列状态重开上传 |

### 任务停止后，外部操作可能仍然有效

[删除排期](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L630-L650)先标记逻辑删除，[业务服务](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts#L1115-L1145)再尝试终止工作流。这条链路没有提供“平台未接收”的证明。第四阶段将取消条件列为建议边界，值得结合下列情形确认。

- 取消先完成，且可证明尚未发起上传。作废原执行编号，按同一提交释放占用和许可预留。旧指令即使晚到也不能继续。
- 上传先取得执行权，或已有有效会话、私密视频、未决请求。保留原频道，只允许查单或补齐步骤。操作员取消了本地等待，也不能据此判定远端没有收到请求。

**容易误判的时间窗**　[超时判断](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.3.ts#L259-L280)在特定心跳超时且没有心跳详情时允许重试。[心跳发送端](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/temporal/temporal.heartbeat.ts#L8-L79)先保存本地详情，再按间隔上报。若平台请求已离开机器而第一次心跳尚未抵达就崩溃，缺少心跳并不能排除已经受理的可能。这是根据源码推断的风险，未复现 Postiz 上的重复发布。建议恢复时优先派发“查询原单”动作。

## 07　YouTube 上传与后续操作

[平台注册表](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/integration.manager.ts#L43-L81)提供统一入口。[主工作流](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.3.ts#L335-L378)在平台返回尚未结束时查询处理状态，允许继续后再执行下一次写入。查询与写操作的[超时、重试配置](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.3.ts#L60-L90)不同。对我们来说，保留这个区别比引入一套通用插件体系更重要。

| 发生的事 | Postiz 的处理 | 3.0 应保存或复查的事实 |
|---|---|---|
| 准备视频 | [读取媒体](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts#L474-L548)先取大小，再按字节范围读流。该版本每片 8 MiB，约 4 分钟后可交回流程 | 可参考按需从私有 R2 读取，先核对清单和对象身份。参数应按带宽和长视频实测 |
| 创建会话 | [创建请求](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts#L670-L743)传入帖子配置的可见性，得到可续传信息 | 优先沿用 2.0 私密首传。发出请求前登记发布单、执行编号、频道、文件版本和创建意图 |
| 传输中断 | [原会话查询](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts#L559-L614)与[继续传输](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts#L817-L915)先读远端状态，再选择补传位置。没有确认范围时不猜已传长度 | 复用已知视频 ID，未知时先核对原会话。换机无权访问原会话时应暂停核对 |
| 设置封面失败 | [特定封面错误](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts#L937-L985)携带已产生的视频 ID 和链接，[执行端](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/activities/post.activity.ts#L363-L383)尝试先保留这些结果 | 允许“有视频 ID，封面待补”的组合。封面失败时不重传视频 |
| 通知或本地写入失败 | [工作流](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.3.ts#L468-L555)区分平台受理、结果保存及通知。尝试记录待核验，避免通知失败重发 | 远端已成功而本地证据不完整时，保留核对入口。只能单独重试通知 |

**不能据此推断换机一定可恢复。** 所查路径在工作流内传递上传状态。仅凭 Post 表的远端 ID 和链接无法证明另一台工作站可认领未完成会话。3.0 需要明确谁有权读取受保护的会话信息，谁负责在失联后查询原视频。该问题可单独讨论，暂不固定云端或桌面执行。

## 08　发布完成和清理成片有不同的条件

**Postiz 的语义。** [帖子状态枚举](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/schema.prisma#L1877-L1882)只有排队、已发布、错误、草稿。[结果写入](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts#L733-L744)保存远端 ID、链接及当时的时间。YouTube 适配器的[封面等待判断](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts#L617-L665)在停止处理中或等待超过上限时可以返回 ready。这个信号允许后续动作，不能单独证明视频处理成功、封面正确且按计划公开。

**2.0 的语义。** [处理检查](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/google/upload.rs#L30-L46)拦截明确失败，[可见性检查](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/google/upload.rs#L742-L752)验证实际值符合设定。[原先允许的设定](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/model.rs#L63-L68)含私密、非公开列出和公开，满足原设定即可进入[完成状态](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/store/upload_recovery.rs#L428-L435)。原有业务条件与新一期的公开核验条件存在差异。

### 3.0 已确认的时间线

```text
09:00 入库  →  10:00 私密上传完成  →  12:00 按计划公开
                                              ↓
                               12:03 首次全部核验通过
                                              ↓
                         13:02:59 保留  →  13:03 最早可清理
                                              ↓
                         复查对象、版本、引用和发布结果
                         ├─ 有疑点 → 保留，等待核对
                         └─ 确认可删 → 仅删除本次 R2 成片
```

按第四阶段第 56–76 行，服务端须核对频道与视频 ID、处理成功、最终封面已设置和按计划公开。首次全部通过的时间只写一次。到期复查当前交付、专用对象键、版本及引用，登记删除意图并防止替换。删除超时只查询原对象。已登记删除且确认不存在才补记完成。封面、正文、发布归属、许可结算和 YouTube 视频不受影响。

**值得独立验证的证据缺口**　[YouTube 视频资源](https://developers.google.com/youtube/v3/docs/videos)有明确的处理状态，可要求 processingStatus 为 succeeded。封面方面，[设置接口](https://developers.google.com/youtube/v3/docs/thumbnails/set)返回缩略图信息，[官方数据结构](https://www.googleapis.com/discovery/v1/apis/youtube/v3/rest)中的 Thumbnail 是网址和尺寸，不能据此直接判定与原始封面的完整摘要相同。建议绑定发布单、视频 ID、最终封面版本和设置成功响应。响应丢失或其后人工替换时，哪些证据能重新放行，需要单独验证。证据不足时不启动清理计时。

## 09　性能、运行与维护成本

| 观察 | 可借鉴的地方 | 3.0 的取舍 |
|---|---|---|
| [容器启动示例](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/Dockerfile.dev#L18-L28)与[反向代理](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/var/docker/nginx.conf#L14-L22) | 同一容器可承载多个进程。网页和 API 分别由代理转发 | 模块职责可以先分开。只有明确需要隔离资源、失败或伸缩时再拆进程 |
| [Compose 示例](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/docker-compose.yaml#L139-L262) | 业务 PostgreSQL、Redis、Temporal 及其数据库、Elasticsearch 与管理工具分工明确 | 整套运维包含备份、监控及升级。3.0 当前仅计划使用其中的业务 PostgreSQL，其他组件按需评估 |
| [平台并发分配](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/libraries/nestjs-libraries/src/temporal/temporal.module.ts#L10-L80) | 仅主队列加载工作流，平台执行端按服务器数分摊并发，每份至少一项。上限较小时还需把队列限定到单台服务器 | 工作站数量会变，不宜手动平分。服务端管理跨机名额、平台配额与许可次数，工作站按磁盘、带宽和编码能力限制并发 |
| [编排健康检查](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/health.controller.ts#L5-L27) | 确认能连接 Temporal 并读取命名空间 | 同时观察排期积压、最老未决上传、补查上次成功时间、待清理数量。HTTP 可访问不能证明任务正在推进 |
| [工作流版本](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/apps/orchestrator/src/workflows/index.ts#L1-L13) | 同时导出 13 个发布流程版本，可供历史流程继续使用 | 先为长任务、清单和回执标版本，规定升级中如何恢复未决操作。避免为尚无用户的阶段预建大量兼容分支 |
| [工程脚本](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/package.json#L32-L40)、[构建](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/.github/workflows/build.yml#L50-L54)和[静态检查](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/.github/workflows/codeql.yml#L35-L44) | 有 Jest 脚本和 CodeQL，所查主构建只安装和编译 | 递归文件树未发现按常见命名组织的发布故障测试。[既有报告](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/reports/junit.xml#L2-L4)仅记录 2025 年的 11 个权限用例。不能据此断言所有发布情形已验证，或断言项目没有其他测试 |

**安全与数据边界**　服务端不接受客户端自报的最终许可、归属或发布时间。对于长任务，执行前复查当前权限，结果落库时再检查原请求、执行编号和对象版本。账号切换后拒绝把上一身份的结果写入新任务。日志可用请求号和错误类别追踪，运营界面按权限展示频道详情。

## 10　与已有能力对照

| 问题 | 2.0 本地归档 | 对 3.0 的建议 |
|---|---|---|
| 原账号断开怎么办 | [授权刷新](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/google/mod.rs#L216-L265)拒绝自动换号，[错误频道重授权测试](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/google/tests/authorization_tests.rs#L369-L411)验证原绑定保留 | 优先复用错误处理和测试。增加同一账号发生重连时，旧刷新响应迟到的保护 |
| 创建会话时断电 | [上传意图](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/google/upload.rs#L349-L411)先绑定账号、频道、文件指纹并标记创建中 | 保留原有防重逻辑。考虑原工作站不可用时，服务端如何记录“曾尝试创建” |
| 最后一片已经收齐但响应丢失 | [会话探测](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/google/upload.rs#L412-L430)查原上传。[过期处理](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/google/upload.rs#L520-L542)不盲目创建新会话 | 未确认远端结果时保留原频道和许可预留。不能把新队列任务当成新上传授权 |
| 只失败在封面或最终设置 | [发布回读](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/google/upload.rs#L627-L684)、[丢响应测试](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/google/tests/upload_reconciliation.rs#L450-L535)、[封面失败测试](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/google/tests.rs#L1153-L1173) | 沿用私密首传和原视频核对，单独补封面。增加服务端首次全部核验时间 |
| 删除文件后进程退出 | [本地清理](../../../artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/store/deletion.rs#L378-L455)有引用复核及逐项进度 | 借鉴恢复原则。R2 由服务端按不可复用对象键和版本处理，保留长期发布与许可记录 |

**可独立讨论的六项职责**　频道授权维护真实外部身份。排期决定唯一归属与许可预留。执行调度决定现在谁能做。YouTube 适配器负责调用及查询。发布核验保存首次通过的证据。存储清理只处理满足条件的具体对象。这是职责划分建议，不代表六个服务或六组目录。

**首选顺序**　先拿 2.0 既有测试做回归基准，再补跨机和许可场景。现阶段保留 Tauri、Rust、React、Node.js、PostgreSQL 及 Drizzle，不引入 NestJS、Prisma 或 Temporal。第一阶段的采集和工作站功能仍按阶段稿安排，此次提前研究发布约束，不调整实施顺序。

## 11　后续验证清单

以下均为模拟验收建议，尚未执行。对应第四阶段 T40–T43 和第五阶段运营权限，未新增正式需求编号。

| 场景 | 制造故障或竞争的时点 | 通过条件 |
|---|---|---|
| 共享片库越权检查 | 乙与甲同矩阵但无 A 权限，甲已为 A 排期，乙查列表、详情、提交冲突 | 乙最多得到“已占用”，不返回 A 的 ID、名称或运营数据。不同矩阵之间不共享片库 |
| 运营权限与采集授权 | 新增乙的 Web 身份，再移除其频道权限，并用原页面提交 | 新增人员不占设备名额、不接管采集任务。撤权后拒绝操作，原剧仍归原频道 |
| 两人同时绑定同一频道 | 甲乙分别完成 Google 授权，返回相同频道 ID，随后重放甲的回调 | 矩阵内只留一个绑定。未获授权者不能覆盖凭据、转走频道或直接看到其运营明细 |
| 双频道抢同一剧 | 两个客户端均通过预检，再同时提交排期 | 仅一条有效归属、一次预留、一份有效待执行记录。另一方刷新后看到已占用 |
| 批量部分成功 | 前批已保存，后批提交回包丢失 | 恢复后按原提交查结果，未决项单独标记。已成功的剧不重复提交 |
| 排期已保存但调度离线 | 数据库提交后、启动执行前停机 | 恢复后能找到原单，只允许一份有效执行。超过通常补查窗口也可发现 |
| 取消与上传并发 | 取消与登记开始上传同时请求 | 按建议边界串行判定。旧执行编号被拒，存在未决上传时不释放频道 |
| 重新授权撞上旧刷新 | 同一个 Google 账号重新连接，旧请求后返回 | 仍绑定原目标频道，新授权未被旧结果覆盖。设备名额不变 |
| 远端成功但写库失败 | 最后一片被平台接收后断线，换机接管 | 优先查原单。确认成功则复用视频 ID，不能确认则待核验，不投向其他频道 |
| 封面失败或仅通知失败 | 视频已存在，单独让其中一个步骤失败 | 前者只补或核对封面，后者只重试通知，均不新增视频 |
| 封面设置响应丢失 | 远端可能已完成，无法确认最终版本 | 不单凭缩略图网址启动清理。原视频保留，按同一发布单核验 |
| 公开但转码没完成 | 视频 ID 正确、已公开，处理状态仍为 processing | 暂无首次核验时间。处理成功且其他条件全满足后首次记时 |
| 时间边界与重启 | 首次核验后 59 分 59 秒及满 60 分钟，期间重启并重放回执 | 前者保留，后者才可复查并清理，截止时间不移动 |
| 删除超时或对象已变 | 登记意图后请求超时，或发现有新增引用或对象变化 | 查原对象。确认已删除则补记，存在冲突则保留，绝不连带删除封面或其他版本 |
| 完成清理后重新筛选 | 换频道、改标题、重做版本、重复触发清理 | 原剧仍归原发布频道，许可不重复扣减，发布历史与最终素材可查 |

## 12　结论与待讨论项

**建议现在先讨论一个问题**　假设由工作站执行发布，原机永久离线，服务端已知它开始上传，却没有拿到视频 ID。下一台机器能获得哪些证据和权限，才能安全地继续？建议先模拟“远端未收到、已收一部分、已收完但回包丢失、原会话已不可查”四种情况。这个答案将决定发布执行位置和会话保存边界。

**继续跟踪**　最终封面设置成功的证据标准、取消排期允许释放的条件，以及公开与核验时间分离后的恢复策略。R2 成片整文件核验成本见[第一轮调研](../../../artifacts/PM-20261225-005/VideoHub-Matrix-GitHub-Research.md)。下一项 Immich 研究可继续跟踪媒体身份、入库、对象引用及清理。

**来源与限制**　外部证据均指向所查提交或官方接口说明。[Postiz 许可证](https://github.com/gitroomhq/postiz-app/blob/326cae9e8efc97794a8d75a42301b92425e0de50/LICENSE#L1-L8)为 AGPL-3.0。这里研究可观察的工作流程、失败情形和职责划分，未复制业务实现。后续若考虑整合代码，需按实际使用、分发和网络服务方式单独评估许可义务。

本地依据为 /mnt/d/Download/VideoHub-Matrix-20261223/ 下的 VideoHub-Phase1.md 第 46–63、85、256 行，VideoHub-Phase3.md 第 130–141 行、VideoHub-Phase4.md 第 43–87 行和 VideoHub-Phase5.md 第 5–37 行。取消排期边界仍属建议。阶段稿由需求会话维护。固定行号仅适用于本次读取的版本。历史代码在 PM-20261225-004 的 reference 目录，不属于当前运行骨架。报告和材料存放在本地 Git 忽略目录，迁移时需另行保管。
