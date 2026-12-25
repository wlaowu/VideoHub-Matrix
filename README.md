# VideoHub

Windows 桌面客户端位于 `desktop/`。会员授权、账务、热点视频库与管理台由 `server/` 中同一个 Node.js 24 服务提供，业务数据存放于 PostgreSQL 17。

在仓根运行 `npm run install:server`、`npm run build:server` 和 `npm run test:server`。本地服务与数据库配置见 [服务端说明](server/README.md)。桌面端独立安装依赖与打包，见 [桌面开发说明](desktop/README.md)。跨端契约通过 `npm run check:contracts` 校验。
