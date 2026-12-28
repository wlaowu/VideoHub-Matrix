# PM-20261225-018 · 桌面产品身份与运行隔离

2026-12-25 · [任务台账](../tasks.md) · [工作站架构](../../05-技术架构/02-桌面端架构/Desktop.md)

本次按 0.2A 实施产品更名、版本、应用标识、可执行文件、单实例及开发与正式运行目录隔离。原有 3.0 模拟工作区保留。0.2B 的正式数据库和账号迁移继续暂缓。旧工程、业务凭据、签名及发布通道不接入。

## 实施记录

1. [桌面清单](../../../desktop/package.json)、[Rust 工作区](../../../desktop/Cargo.toml)和 [Tauri 配置](../../../desktop/crates/desktop-shell/tauri.conf.json)同步到 `3.0.0-dev.1`。本地包名使用 `videohub-matrix`、`videohub-matrix-core` 和 `videohub-matrix-daemon`，保留源码目录和模块边界。更新锁文件的本地元数据和 [CI 后台检查命令](../../../.github/workflows/desktop-qa.yml)。
2. [身份选择](../../../desktop/crates/desktop-shell/src/identity.rs)在创建窗口之前生效。调试构建使用 `app.videohub.matrix.dev`，非调试构建使用 `app.videohub.matrix`。非调试程序拒绝开发服务器，两种模式都拒绝覆盖专属目录的配置。
3. [单实例管理](../../../desktop/crates/desktop-shell/src/single_instance.rs)按应用标识区分全局锁和窗口属性。[开发启动器](../../../desktop/scripts/development.mjs)按清单定位程序、核验同一用户、模式、路径与版本，端口取自 Tauri 的开发地址。[前端服务](../../../desktop/apps/web/vite.config.ts)与[工作站命令](../../../desktop/crates/desktop-shell/src/workstation.rs)共用该地址。
4. 保留 Matrix 模拟库、进度、工作区标记、保护会话的 DPAPI 用途和回执存储键。更换应用标识和开发端口后，WebView 本地存储不会自动迁移。更新前应在原窗口核对待确认请求，详见[升级说明](../../../desktop/README.md)。

已完成[专项验证](../../08-测试与验收/VER-20261225-desktop-identity.md)。此前清理和骨架报告中的旧标识、版本与命令记录的是各自验收时的状态。
