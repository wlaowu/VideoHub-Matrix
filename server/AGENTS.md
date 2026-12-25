# VideoBuddy YouTube 服务端

- 生产入口为 Node.js 24 的 `dist/server.mjs`。HTTP、静态管理台、采集与补偿任务共用一个进程。唯一数据库为 PostgreSQL 17，定义在 [src/db/schema](src/db/schema/)。Drizzle SQL 与快照一起纳入版本管理。
- 管理员使用唯一超管会话。管理写接口统一检查 Origin、会话及 CSRF。桌面账号协议位于 `/api/account/v1/`。资源和计费接口校验 Bearer 会话及工作台权限，权限无法确认时拒绝访问。设备凭据、兑换卡原文及上游 Key 不得进入日志。
- 外部写操作先在短事务中记录意图，释放连接后调用上游，以请求标识和状态 CAS 确认结果。结果不明先核对原请求。并发测试、失败恢复与实现一起交付。
- 客户端契约与七组物化夹具由单仓两端共同维护。资源页复用私有 `@videobuddy/platform-ui`。管理台按[Plan B 翡翠曜石](docs/plan-b.md)核对主题与交互，布局按业务需要选择。
- 在仓根运行 `npm run format:check` 检查服务端格式。提交前运行 `npm run check:contracts`、`npm run build:server` 和 `npm run test:server`。数据库环境和本地启动见[服务端说明](README.md)。
