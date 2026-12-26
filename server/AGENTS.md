# VideoHub Matrix 3.0 服务端与管理台

先读[仓根协作规则](../AGENTS.md)、[Postiz 接入说明](../docs/05-技术架构/postiz.md)和[服务端验证](../docs/06-开发规范/服务端/verification.md)。本目录按 Postiz 的 pnpm 工作区进行二次开发。保留上游 [README](README.md)、[LICENSE](LICENSE) 和[提交来源](postiz.upstream.json)。改动记录与产品文档统一维护在仓根 docs。提供修改版网络服务前核对 AGPL 对应源码提供义务。

## 代码与数据

- 按[工程架构](../docs/06-开发规范/通用开发规范/工程架构规范.md)和[模块开发规范](../docs/06-开发规范/通用开发规范/模块开发规范.md)选择公开入口。Matrix 的 HTTP 和编排适配层通过领域服务访问数据。输入与错误处理见[代码编写规范](../docs/06-开发规范/通用开发规范/代码编写规范.md)。
- `apps/frontend` 是 Next.js 管理台，`apps/backend` 是 NestJS API，`apps/orchestrator` 执行 Temporal 工作流与活动。共用领域规则和存储逻辑优先放入现有 `libraries/` 模块。复用上游功能前按六阶段方案核对权限、触发时间和完成条件。
- 从 [API 装配](apps/backend/src/matrix/api.module.ts)和[编排装配](apps/orchestrator/src/app.module.ts)核实实际注册的能力，按[验收记录](../docs/07-开发任务/tasks.md)区分在研和已验证范围。新增能力显式登记，按[现有模块边界](../docs/05-技术架构/postiz.md)使用公开入口，不恢复上游整套业务路由、全局数据库模块或旧队列。
- 数据模型以 [Prisma 定义](libraries/nestjs-libraries/src/database/prisma/schema.prisma)为入口。[历史 SQL 和快照](src/db/migrations/)保留原始字节，禁止加载或迁移到 Postiz。开发与验证使用隔离的 PostgreSQL、Redis、Temporal，不复用旧项目数据或密钥。安装、构建和默认检查不得自动写库、迁移、签名或发布。
- 客户端契约与七组物化夹具由两端共同维护。按[通信规范](../docs/06-开发规范/通用开发规范/API与通信规范.md)另验身份、权限、错误响应和重放。改动[数据库](../docs/06-开发规范/通用开发规范/数据库开发规范.md)或[配置与依赖](../docs/06-开发规范/通用开发规范/配置与依赖规范.md)时运行 `npm run check:data`，已纳入 `test:server`。数据库约束、迁移和运行环境另验。

## Matrix 接入约束

以下是[目标业务规则](../docs/项目交接.md#首版业务边界)。Postiz 可构建不代表已实现这些能力。

- 分开采集账号与设备授权、运营成员登录和 Google 频道授权。超管使用唯一超管会话，运营成员由管理员建号、首次改密、自行授权频道。管理写接口统一检查 Origin、会话及 CSRF。按当前频道权限过滤后再计数，交接后旧请求和旧回调不能覆盖新归属。
- 桌面账号协议预留 `/api/account/v1/`，尚未接入。桌面资源、计费和模型授权接口均须校验 Bearer 会话及工作台权限。权限不明时停止受保护操作。设备凭据、卡密原文、上游密钥与上传会话地址不得进入日志或工作流检索属性。
- 业务库保存分配、费用、入库回执、频道占用和结算。Redis 保存临时状态。Temporal 负责持久等待、调度与恢复。外部写操作先在短事务中登记意图及预留，提交并释放连接后调用上游，再按请求、执行编号、版本和预期状态条件更新。结果不明优先查原请求。补齐并发、超时、重复回执和恢复测试。
- 按[入库、排期与恢复规则](../docs/05-技术架构/入库排期与发布恢复.md)区分入库、占用、上传、定时和实际公开。服务端不转发大文件。计划时刻只查询，取得视频 ID 后不重复上传。公开结算和延迟清理分别核验。发布异常只通过 Web 站内通知当前有权人员。

## 界面与验证

- 新增 Matrix Workflow 按[任务与工作流规范](../docs/06-开发规范/通用开发规范/任务与工作流开发规范.md)分离编排与 I/O。按[自动检查规范](../docs/06-开发规范/通用开发规范/自动检查规范.md)执行静态检查，另验运行装配、回放和重复投递。
- 管理台按[产品设计总纲](../docs/06-开发规范/UI设计规范/产品设计总纲.md)共用业务语义，采用适中密度。新 Matrix 区域按 [Plan B 翡翠曜石](../docs/06-开发规范/UI设计规范/管理台-Plan-B.md)局部启用主题，保留上游来源和其他区域的 Postiz 外观。禁止导入桌面控件、类型和样式。按[UI 质量验收](../docs/06-开发规范/UI设计规范/UI质量验收规范.md)核对窄屏、触摸和浏览器导航。
- 按[组件开发规范](../docs/06-开发规范/UI设计规范/组件开发规范.md)从 [Matrix UI](apps/frontend/src/components/matrix/ui/index.ts) 导入。分页只用 `Pagination`。页面不直接引入底层库或覆盖控件外观，迁移时同步削减[上游存量](../scripts/ui/postiz-controls.json)，不得放宽。
- 从仓根执行 `npm run install:server` 获取固定工具链并按锁文件安装。提交前运行 `npm run check:contracts`、`npm run build:server` 和 `npm run test:server`。日常验证可直接运行 `test:server`，包含契约、边界、格式、Web 组件、三个服务端应用构建及离线测试。单独检查格式用 `npm run format:check`。涉及双端界面另验 `npm run test:ui`。
- 真实登录、数据库读写和工作流消费按[本地联调说明](../docs/09-部署与运维/本地联调.md)单独验证。未经明确授权不得使用正式凭据、调用真实付费服务、发信、上传、部署或发布。
