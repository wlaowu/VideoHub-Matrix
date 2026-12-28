# 服务端验证

先核对[服务端规则](../../../server/AGENTS.md)和 [Postiz 接入版本](../../05-技术架构/03-服务端架构/postiz.md)。在 Linux x64 仓根运行命令，使用项目固定的 Node 和 pnpm。

管理台按[组件开发规范](../UI设计规范/组件开发规范.md)复用控件。`npm run test:server` 含 Web 组件与存量检查。双端依赖齐备时，另运行 `npm run test:ui` 验证主题、键盘与响应式布局。

| 改动                | 验证入口                                           | 能确认的内容                                                                                                                             |
| ------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 共享契约            | `npm run check:contracts`                          | 十组夹具均为普通文件，UTF-8 JSON 有效且逐字节一致。接口鉴权和实际响应另测。                                                              |
| 模型、模板与工具    | `npm run check:data`                               | 包含契约与负例、工具版本和环境模板，隔离副本执行 Prisma 模型校验。真实约束、迁移与并发另验。                                             |
| 工程边界与接入脚本  | `npm run boundaries:check`、`npm run format:check` | 检查旧入口、跨应用引用、模块公开入口、前端及共享策略依赖、Matrix 与接入脚本格式。                                                        |
| Web、API 或编排服务 | `npm run test:server`                              | 包含以上检查，构建三个应用并运行[离线测试](../../../scripts/postiz.test.mjs)，覆盖入口文件、原生依赖、日历与列表数据往返和请求数组边界。 |
| 跨端改动            | `npm run check:all`                                | 追加桌面 Web、Node 测试、文档及格式检查。Windows 原生部分按[桌面验证说明](../桌面端/verification.md)单独执行。                           |

复核 Postiz 入口和写入边界时，先完成 `npm run test:server`，再在有 Docker 的 Linux 仓根运行 `scripts/postiz-tools/node_modules/.bin/node scripts/quality/postiz-audit.mjs`。使用临时 PostgreSQL 和 Redis，替代 Temporal 连接。脚本分别启动默认配置和开启上游开关的独立进程。核对显式 HTTP 操作、管理员越权拒绝、交接及目录末笔写入回滚。[复验范围与限制](../../08-测试与验收/VER-20261228-postiz-boundaries.md)。

跨端改动可用 `npm run check:quality` 快速核查。编排的静态限制与 `npm run test:scenarios` 所需独立环境见[自动检查规范](../通用开发规范/自动检查规范.md)。示范会构建 API 并创建临时 PostgreSQL，不进入默认测试。

构建后的测试由[仓根委派脚本](../../../scripts/delegate.mjs)调用，包括原接入测试和 `server/scripts/matrix-*.test.mjs`。新增业务时同步补充真实调用或隔离模拟。Matrix 的新增测试按同一命名进入检查。模块门禁针对直接依赖，无法判断运行时拼接的路径。新增加载方式时要验证实际启动装配。可按[本期验收](../../08-测试与验收/VER-20261225-server-foundation.md)区分编译、模块加载、回环请求与真实服务。

[S3 隔离验证](../../09-部署与运维/本地联调.md#身份与权限的独立验证)另用一次性 PostgreSQL 空库，覆盖实际数据库约束、交接与设备并发。可同时验证 Next 生产构建和 Chromium。范围与限制见[验证记录](../../08-测试与验收/VER-20261226-server-access.md)。

如需一起检查仓根规则、Rust 核心与后台和双端浏览器交互，在具备两端依赖、Git、Rust、rustfmt、Clippy 和 Chromium 或 Chrome 的 Linux x64 工作树运行 `npm run check:linux`。该命令已经包含 `check:all`，无需重复构建。原生窗口验证在 Windows 独立进行。

需要验证会话、持久化或任务消费时，按[本地联调说明](../../09-部署与运维/本地联调.md)准备隔离环境。涉及外部写操作时，用模拟服务核对并发、超时和重试后的回执。真实凭据、付费请求、上传和发布须另获授权。

在[任务台账](../../07-开发任务/tasks.md)关联本次工程验证和未覆盖项。只有实际执行对应业务用例后才更新[验收对照表](../../01-六阶段方案/VideoHub-阶段与源码验收对照.xlsx)。
