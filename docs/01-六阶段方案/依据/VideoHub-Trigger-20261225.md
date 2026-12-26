# Trigger.dev 能接管矩阵调度吗？

VideoHub Matrix 3.0 · Trigger.dev 专项调研 · 2026-12-25 · [Trigger.dev 固定源码 33ff85059](https://github.com/triggerdotdev/trigger.dev/tree/33ff850594f22d5bb0303c45cc9a5be500c6e039)

**首版建议由 VideoHub 服务端派单，Windows 后台执行，暂缓部署 Trigger.dev。** 它适合安排云端任务、控制并发、追踪每次执行。博主归哪台电脑、一次 AI 是否已经扣费、同一部剧能否再发布，仍需 VideoHub 做最终判断。优先借鉴定时唤醒、执行版本和失败分类。

## 01　先回答要不要装

以一部已下载 24 集、第 25 集传输中断的短剧为例。Trigger.dev 能再安排一次任务，只有原工作站知道前 24 集还在不在、临时文件属于哪个版本。即使使用托管云，调度系统也不会自动拿到这台电脑的本地磁盘、应用授权和 FFmpeg 进度。

| 用法 | 能得到什么 | 对首版的影响 |
|---|---|---|
| 现有服务端加 PostgreSQL 到期记录 | 复用已有账户、分配和任务记录，短任务可从数据库领取。 | **建议首选。** 自己补到期扫描、崩溃恢复、失败展示和重复提交保护。 |
| 接入 Trigger.dev Cloud | 有托管运行历史、调度与等待能力，减少平台运维。 | 需核对数据出境、调用量和计费。云端检查点覆盖它执行的程序，本机文件仍由桌面维护。 |
| 自托管 Trigger.dev | 平台数据和运行环境自行管理，具备独立的运行面板和容器执行能力。 | 多维护一套基础设施。官方自托管方案无进程检查点，长时间等待需另行设计。 |
| 深度修改运行引擎 | 能按业务重写底层规则。 | 引擎与数据访问、队列和部署平台关联度高，升级时持续承担合并成本。现阶段缺少明确收益。 |

**最值得研究的代码**　[界面重放入口](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/app/v3/services/replayTaskRun.server.ts#L178-L217)、[超时前复查当前快照](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/internal-packages/run-engine/src/engine/index.ts#L4094-L4124)、[取消中的状态](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/internal-packages/run-engine/src/engine/systems/runAttemptSystem.ts#L2466-L2496)。复用这些判断顺序，就能让团队在不部署另一套平台的情况下检验关键业务规则。

## 02　工作站与云端怎样分工

    Web 运营端  ·  查看、暂停、转派、核对原单
    Pi 智能体  ·  调用同一套业务动作
    ↓　按登录角色和当前分配检查权限
    VideoHub 服务端 + PostgreSQL  ·  保存博主归属、分配编号、到期时间、请求回执和发布单
    ↓　工作站领取短任务或接收到期提醒，执行前复查
    Windows 工作站  ·  原片留在本机，Rust 后台执行并保存断点
    服务端后台任务  ·  整理已到期的记录，复核状态并登记通知
    ↓　每一步返回跟原业务单关联的证据
    本机任务库  ·  分集清单、素材盘、用户操作
    云端业务记录  ·  收费依据、交付回执、频道占用
    建议结构。将来可以让 Trigger.dev 承担部分到期唤醒，工作站归属和业务判定留在 VideoHub。


### 三个名称相近的执行端

| 名称 | 它运行在哪里 | 本项目中负责什么 |
|---|---|---|
| VideoHub 工作站 | 获准登录的 Windows 电脑 | 指定素材盘、TikHub 采集、本地合成、模型调用、质检和 R2 交付。Pi 通过受限业务接口发出指令。 |
| Trigger.dev Worker | 采用官方 Docker 方案时，由 Supervisor 运行任务容器 | 未来可执行一次到期检查、补查或通知。[Named machines](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/docs/named-machines.mdx#L1-L30)设置镜像和计算规格，无法据此指定某位员工的电脑。 |
| Cloudflare Workers | Cloudflare 执行环境 | 可作为云端发布或核验候选。大文件分段操作、配额和长任务成本需另验。接入 Trigger.dev 不会自动获得此能力。 |

### 谁能改变状态

**服务端**　保存矩阵、博主、稳定剧 ID、工作站、当前分配编号、审核通过的素材版本和许可。转派和提交在同一业务边界内串行检查。旧机返回的信息最多作为原请求的核对线索。服务端主动核对后才允许记账，旧机不能借此恢复执行权。

**桌面端**　保存分集清单、临时文件、完成证据、手动暂停和待核对请求。关窗再打开先连接现有后台，核对本机状态和最新分配。原机断线后新机不会凭云端百分比自动重建分集。换机前检查材料及未决请求。

**智能体与运营人员**　两者走相同的「核对原单」「继续未完步骤」「重新生成」接口。前两种不能隐式产生第二笔付费请求。操作日志记录谁在何时请求了哪一步。不要让 Pi 直接改任务库或持有整个调度平台的管理凭据。

## 03　防止重复扣费和重复发布

### 并发限制、触发去重和业务记账有三种寿命

| 层次 | 固定源码中查到的行为 | VideoHub 的处理 |
|---|---|---|
| 并发键 | [按键限制同一时间的执行数](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/docs/concurrency.mdx#L8-L37)。同一任务前后仍能执行多次。 | 用工作站控制执行容量，另按博主保存归属。一次只执行 1 个博主，最多 2 个就绪。分集并发单独控制。 |
| 触发键 | [默认作用域带父运行 ID](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/packages/core/src/v3/idempotencyKeys.ts#L142-L181)。同一父运行重试时相同，换父运行时不同。按尝试作用域随重试变化。global 可跨父运行复用。 | 传已登记的业务操作号。global 仍受环境、任务、过期和状态影响。不能用当前机器、排队消息号或运行号替代业务号。 |
| 保留期 | [未另行设置时默认 30 天](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/app/runEngine/concerns/idempotencyKeys.server.ts#L259-L266)。[过期或指定失败状态可解除占用](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/app/runEngine/concerns/idempotencyKeys.server.ts#L514-L543)。 | 博主 60 天复查会跨越默认窗口。按作品 ID、目录轮次和上次成功范围处理增量，已发布的剧保留独立防重记录。 |
| 人工重放 | [并发键可继承原值，去重键取显式覆盖项](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/app/v3/services/replayTaskRun.server.ts#L196-L216)。[重放](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/docs/replaying.mdx#L1-L15)会创建另一次执行。 | 业务界面「恢复」默认查原单。确认允许重做后才分配下一次生成机会。 |
| 一剧一频道 | 短期运行记录无法覆盖跨部署和永久归属。 | 在服务端按矩阵 ID 与同一博主下的稳定剧 ID 唯一占用。上传开始前冻结实际频道。已上传但未确认时查原会话。换标题、清视频、转派都不释放。 |

**一笔请求怎样走完**　发出前，先查当前分配、版本、人工决定、许可与剩余次数，同一事务写入操作意图和预留。提交后才发网络请求。确认得到结果后关联原单。发出后崩溃、无回执或请求超时时，先查对方是否受理。无法核对就停在该笔，放出执行位置，保留未决记录。

**容易漏掉的边界**　已有本地意图而外部结果未知时，数据库无法单独断定请求有没有发出去。只有上游明确支持稳定请求号去重或原单可查时，才按其协议恢复。需要保留证据，不能承诺所有第三方调用都只会发生一次。

### 三个计数器分开

1. **网络传输次数。** 上游[本地 503 测试](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/packages/core/src/v3/apiClient/retryAfter.test.ts#L42-L82)在启用额外等待预算时，同一请求体实际发送 4 次。它是 SDK 传输行为，不能推断 AI 已收取四次费用。
2. **素材生成次数。** 标题、简介、封面各自上限 3 次，首次文案调用可以同时产生两个成果。分别记成果轮次，共用原付费请求号。仅重做未合格项，换机不刷新次数。
3. **发布占用。** 已知视频 ID 时复用。缺封面只补封面。原上传结果未知时，不新建第二个上传任务。占用和许可变动均要留下可追溯记录。

## 04　等待、掉线与恢复

### 让等待中的剧释放工作站

[官方自托管说明](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/docs/self-hosting/docker.mdx#L18-L24)明确没有进程检查点。[等待与并发文档](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/docs/concurrency.mdx#L318-L342)将等待期间释放并发与检查点关联。自托管仍能进行延迟调度，但不能照搬托管云的等待资源假设。建议记录到期依据并结束这次执行，到时再安排一次短检查。

| 到期事项 | 什么时候开始算 | 到期后第一步 |
|---|---|---|
| 连载剧 15 天未更新 | 本剧最近有效更新。补入新分集会使旧检查失效。 | 按既定完结策略复核。到期只发起检查，AI 结局判断和成片质检仍保留。 |
| 60 天目录复查 | 对应来源和范围最近一次成功核对。人工提前刷新可更新基线。 | 从最新页比对。不能靠单个旧作品认定后面的目录已经读过。 |
| 公开核验满 1 小时 | 频道和视频 ID 正确、视频处理完成、封面生效并已公开，首次全部满足的时刻。 | 复核对应发布单、版本和引用。只有该成片进入清理流程。 |
| 付费结果不明 | 原请求发出后未能确认结果。 | 仅核对原单。无可靠凭据时保留待核对。没有跨日自动重置机会。 |

[延迟任务在到期后排队](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/docs/triggering.mdx#L718-L722)，使用启动时的部署版本。[相同延迟不会自动合并](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/docs/triggering.mdx#L753-L757)。建议同一业务对象、到期类型、输入版本共用一个登记号。每次到期均重新查询当前版本。服务中断后由补查任务找回已到期未处理的记录。

### 失联还要看失联发生在哪一步

| 源码行为 | 本项目应该怎样响应 |
|---|---|
| [应用默认配置](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/app/env.server.ts#L1568-L1575)待启动和待取消各 60 秒，执行中 300 秒，挂起 600 秒。可由部署覆盖。 | 心跳超时只能表示失联。人工指定的博主仍等原机。转派需要确认任务和素材，不能直接接管收费步骤。 |
| [启动前丢失](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/internal-packages/run-engine/src/engine/index.ts#L4146-L4193)与[运行中丢失](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/internal-packages/run-engine/src/engine/index.ts#L4232-L4319)走不同处理分支。 | 确认未开始才可再派发。已调用服务时先对账。仅失去界面连接时重连原后台。 |
| [旧快照启动检查](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/internal-packages/run-engine/src/engine/systems/runAttemptSystem.ts#L425-L441)与[当前尝试重复启动检查](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/internal-packages/run-engine/src/engine/systems/runAttemptSystem.ts#L2623-L2656)不同，后者受策略影响。 | 每次申请上传权限、确认入库、提交收费操作时都核对分配编号。独立保存迟到的证据，不让旧执行推进当前进度。 |
| [超时可完成取消](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/internal-packages/run-engine/src/engine/index.ts#L4392-L4400)。 | 阻止新增操作，保存原请求与上传会话。取消记录本身无法证明外部已撤销。 |

## 05　实测与可复核证据

### 上游选取的 7 份测试文件

| 测试范围 | 通过 | 验证对象 |
|---|---|---|
| [触发键创建与重置](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/packages/core/src/v3/idempotencyKeys.test.ts#L1-L48)、内存目录 | 18 + 5 | 元数据保留、重置与本地 HTTP 行为 |
| [有效期解析](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/test/resolveIdempotencyKeyTTL.test.ts#L1-L22) | 10 | 时间格式、可存储边界 |
| [并发限制解析](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/internal-packages/run-engine/src/engine/gateParsing.test.ts#L1-L16)、[队列路由](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/internal-packages/run-engine/src/engine/workerQueueRouting.test.ts#L1-L18) | 7 + 12 | 规则解析与工作队列名 |
| [迟到完成与失联关联](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/internal-packages/run-engine/src/engine/staleCompletions.test.ts#L1-L18) | 5 | 快照和时间条件 |
| [HTTP 等待预算](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/packages/core/src/v3/apiClient/retryAfter.test.ts#L55-L82) | 3 | 本机模拟 503、等待和相同请求体 |

**上游 60 项全部通过。** 另加 16 项直接调用固定提交的 SDK 和服务端辅助函数，确认默认、跨运行、按尝试作用域及不同状态的清键规则。[状态判断](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/app/v3/taskStatus.ts#L54-L87)中超时和崩溃满足清键条件，取消、暂停、已成功单凭状态不会清键。过期判断仍独立生效。

### VideoHub 候选规则的数据库实验

在无网络、无宿主端口的临时 PostgreSQL 17.11 容器中使用独立连接。12 项检查全部通过。以下是自建的最小数据模型，不属于上游测试，也没有写入产品数据库。

| 实验 | 观察结果 |
|---|---|
| 8 个会话同时申请同一轮封面 | 1 个取得预留，其他 7 个等待原结果。 |
| A 转给 B，A 的请求仍未确认 | 旧机提交不推进状态，新机不能重复申请或跨过未决轮次。 |
| 人工暂停、事务回滚、换机 | 暂停保持。回滚不消耗新轮次，原有 3 次上限保留。 |
| 同一矩阵的 8 个频道争抢同一部剧 | 只有一个归属。不同矩阵可以使用各自的同名本地 ID。 |
| 旧定时器和 6 个并发唤醒 | 过期版本不推进，未到期不执行，当前版本只登记一个待投递事件。 |

**边界。** 上游测试在 Node.js 24.21.0 和 Vitest 4.1.12 的裁剪环境运行，缺少生成依赖时按上游脚本补齐后复跑。没有部署完整 Trigger.dev、访问托管账户或连接真实收费服务。数据库模型只验证表中约束，未测外部请求落地、队列端到端投递和生产容量。

## 06　部署代价与接入时机

### 自托管会多出什么

[官方 Docker 文档](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/docs/self-hosting/docker.mdx#L27-L52)分别给出 Webapp 侧至少 3 vCPU、6 GB 内存，Worker 侧至少 4 vCPU、8 GB 内存。允许同机测试。这些是上游分角色要求，不能简单相加后当作 VideoHub 的单机采购规格。

| 部分 | 固定模板所列内容 |
|---|---|
| [Webapp 模板](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/hosting/docker/webapp/docker-compose.yml#L10-L55) | Webapp、PostgreSQL、Redis、ClickHouse、镜像仓库、MinIO、S2、一次性初始化任务。 |
| [Worker 模板](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/hosting/docker/worker/docker-compose.yml#L10-L74) | Supervisor、Docker Socket Proxy。执行时另起任务容器。10 个服务定义不等于 10 台服务器或 10 个永久进程。 |
| [托管与自托管差异](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/docs/self-hosting/overview.mdx#L30-L50) | 自托管自行维护扩缩容、升级和可靠性。部分服务可外接，不能按最简模板推算云端价格。 |

### 何时值得引入

1. **现在。** 业务事务登记任务和待投递事件。后台按到期时间领取，执行后再核对。先统计到期延误、积压、重复提交、未确认付费单和人工干预次数。
2. **需要跨服务追踪时。** 若定时检查积压持续影响排期、运营人员无法追踪失败步骤，优先在隔离环境试用「到期提醒」或「只读补查」。只传任务 ID 与版本，不传原片、下载凭据或模型密钥。
3. **有明确收益后。** 对比同一组任务的恢复时长、运维成本、重复事件与未决请求。若引入，切换同一类任务时只允许一个调度来源发生产指令。即使切回自有调度，原业务单仍可继续。

**版本及许可。** [SDK 清单为 4.9.9](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/packages/trigger-sdk/package.json#L1-L6)。[上游建议锁定配套的发布标签与 CLI](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/docs/self-hosting/overview.mdx#L7-L18)。根[许可证](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/LICENSE#L1-L8)为 Apache-2.0，[核心包](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/packages/core/LICENSE#L1-L13)和[SDK](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/packages/trigger-sdk/LICENSE#L1-L13)为 MIT。各组件、镜像、托管服务条款单独核对。版本号来自本次快照，无线上版本推断。
