# Postiz 入口隔离与模块写入权复验

2026-12-28 · PM-20261228-002 · 总控 · [进度总览](../07-开发任务/index.html) · [对照基线](https://github.com/wlaowu/VideoHub-Matrix/tree/02140823c8bd3ebcd43354c474f36caea1c1e751)

**1.01 复用审计、1.02 写入权与事务规范已完成。** 现有实现还有两处越过模块边界的写入，见下表。没有改业务代码、接入正式身份或启动新会话。第一批仍在进行，T01–T113 状态不变。

## 需要继续处理的两处写入

| 现状和影响 | 应由谁改写 | 整改后怎样复验 |
| --- | --- | --- |
| [M09 频道 invalidate](../../server/libraries/nestjs-libraries/src/matrix/channels/index.ts) 直接更新 UserOrganization.accessRevision。成员权限失效规则有第二个写入点 | M09 发起交接、授权或复核，由 M01 在传入的同一事务里更新权限版本。不得延迟到事务提交后 | 交接失败时负责人、版本和审计均不变。成功后仅管理员及交接相关成员更新一次。复验授权和权限撤销 |
| [M03 目录 applyCatalog](../../server/libraries/nestjs-libraries/src/matrix/collection/catalog.ts) 拒绝时直接写 MatrixSourceAttempt 为 REVIEW。费用状态会受目录内部实现影响 | M03 返回拒绝原因和证据，由 [M04 回执用例](../../server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts)在同一事务内维护执行状态、费用和回执 | 拒绝时保留原拒绝范围和核查证据，返回 409，不推进游标或重复扣费。注入写失败应全部回滚。复验转派、迟到和重放 |

两项均在第一批内跟踪，分别在修改对应业务路径前收口，1.08 联调前复核。现有测试证明关键事务的回滚能力，不能替代上述责任调整。没有证据表明这两处直写已造成脏数据。

## 审计范围与复用依据

- [实际装配](../05-技术架构/03-服务端架构/postiz.md#运行入口与持续隔离)以本仓 [Postiz v1.47.0 来源](../../server/postiz.upstream.json) `326cae9e` 和本次业务基线为准。沿 Web 代理、API 根模块、共享库和编排装配检查，保留组织、权限基础、只读查询和队列基础。上游帖子写入和工作流不挂载，发布业务另走原单。保留 AGPL-3.0 声明和对应源码义务。
- [31 项模块判断与源码](../05-技术架构/01-总体架构/项目目录与模块边界.md#模块复用与写入权)逐项列明直接使用、局部改造、自主实现或暂缓。[上次底座审计](VER-20261226-collection-reuse.md)中的额度、公共接口和供应商限制仍适用。Spacedrive 的本地恢复、Cap 的媒体交付及 Trigger.dev 的幂等只参考设计，版本和许可见[六阶段依据](../01-六阶段方案/VideoHub-六阶段统一方案.md)。本次不引入额外运行时。
- [写入权与事务](../05-技术架构/04-数据与通信/数据模型与跨端协议.md#当前写入权与事务)覆盖 23 个当前存在写入路径的模型、只读策略、工作站本地账本、调试夹具例外和六类关键操作。统计包括内部方法及需测试身份证明的路径，不代表每项都能从正式 HTTP 调用。

## 隔离验证

| 检查 | 本次结果及限制 |
| --- | --- |
| 工程和访问控制 | `npm run test:server` 构建 Web、API、编排并通过测试。临时库与 Chromium 验证建号、首次改密、交接竞争、权限刷新、日历范围与停用 |
| 根应用隔离 | [新增审计](../../scripts/quality/postiz-audit.mjs)分别在默认配置和 MCP_ONLY、RUN_CRON 同时开启的独立进程加载 AppModule、实际 HTTP 配置和 Redis 限流守卫，替换 Temporal 连接。两组结果一致。显式方法与路径精确匹配 25 项。管理员登入并能访问成员后，27 个上游请求均 404，含 `POST /stripe`。9 个工作站请求均 403 STATION_DENIED，帖子、设备、授权请求、原单及执行均未新增 |
| 频道事务 | 在权限版本写入处临时注入数据库约束错误，核对整笔回滚。恢复后再交接一次，双方运营员和管理员版本各加一，无关运营员不变。旧版本重放 409，无增写 |
| 目录成功事务 | 独立 MatrixApiModule 使用测试身份，在末笔回执插入时注入约束错误，确认作品、进度、原单、执行和回执均回滚。补报 ACK 后只推进一页，保留 2000 微美元占用、1800 微美元估算，同回执重放无变化。该注错覆盖成功页，拒绝分支仅复跑既有冲突用例 |
| 采集服务回归 | 临时 PostgreSQL、Redis 与模拟供应商输入覆盖并发登记和转派、原单重放、预算拒绝回滚、补发、账单去重、游标及异常数据。此轮未重跑 Windows、A4 双端和真实第三方调用 |

启动文件 main.ts 单独做源码核查，包含直接挂载中间件和 MCP 的静态检查。上表未通过生产启动命令拉起真实 Temporal，1.08 仍须验证完整启动路径。

### 复现

Linux x64，安装本仓固定工具与服务端依赖，准备 Docker 临时数据库和 Chromium。仓根依次运行，先重建当前版本，使用测试脚本自建的临时库。禁止传入正式连接与凭据。

```bash
set -e
npm run test:server
runtime=scripts/postiz-tools/node_modules/.bin/node
"$runtime" scripts/quality/postiz-audit.mjs
"$runtime" server/scripts/matrix-access.postgres.mjs --browser
for suite in postgres orders catalog edge; do
  "$runtime" "server/scripts/matrix-collection.$suite.mjs"
done
```

## 其余风险与文档校正

- 1.03 正式设备证明仍默认拒绝。W01 是本机调试管理台，调试策略与初筛夹具包含直写，不能随 W02 发布。正式接入前核对工作站身份、重连、管理员权限、测试入口隔离和禁用后的持续拒绝。
- 1.03 与 1.08 须核验来源和重试语义。[认领](../../server/libraries/nestjs-libraries/src/matrix/collection/creators.ts)也能登记来源，当前不会强制关联发现回执。须分别验证可信指定导入与身份未明候选。共享夹具中的 RETRY_ALLOWED 属预留分支，[现行原单](../../server/libraries/nestjs-libraries/src/matrix/collection/orders.ts)未返回此值。不得靠样例恢复发送权。
- 1.04–1.06 [桌面调试循环](../../desktop/crates/desktop-daemon/src/collection/mod.rs)每轮同步后还按历史分配逐个查询，再等待约 1 秒。根守卫按默认处理器与 IP 限制每 60 秒 90 次。共享出口、锁等待、账号预算查询和 429 误拦仍须实测。本轮没有验证容量或 Temporal 持久恢复。
- 已修订接口与后台职责、补发联调状态及唯一键口径，同步 03 演示与 05 技术图册、手册、组件清单和依赖索引。六阶段包原第一阶段增补规则曾造成校验不匹配和后续引用偏一行。原规则保留在同节，重新核对锚点、离线页、打印稿和校验值。正式验收表未改。

## 离线文档复核

- [进度总览](../07-开发任务/index.html) 31 项模块的依据和写入方取自同一份模块表。复查分类数量 12、11、2、6，22 份清单、119 个开发分项和 21 个已有勾选不变。浏览器断网核对目录、筛选、搜索、明细跳转和窄屏。
- [六阶段方案](../01-六阶段方案/VideoHub-六阶段统一方案.html)校验 29 份文件、内嵌 Markdown 和 113 个原用例。16 页打印稿仅第 15 页证据说明及页眉日期变化。复查 F1 第 160、380 行的离线跳转。
- [架构演示](../03-架构演示/index.html) 20 页和[技术图册](../05-技术架构/index.html) 38 页同步 draw.io、讲稿、HTML、PDF 与 PPTX。检查离线播放、跨页跳转、PDF 页数和书签、可编辑对象数量、文字和备注。11 章手册可跨章跳到写入权与接口说明。索引按当前源码和锁文件重新提取 4519 条，含 112 个 Prisma 模型，其中 Matrix 21 个。
