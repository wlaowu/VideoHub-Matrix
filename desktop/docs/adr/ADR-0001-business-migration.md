# ADR-0001 等价迁移的模块与运行边界

状态：已接受（用户确认实施计划）；日期 2026-10-30；关联 [FEAT-0001](../features/FEAT-0001-business-migration.md)。

React/TypeScript/Vite 展示与生命周期协调，Tauri 提供窗口和窄 IPC，Rust 核心承担规则和唯一状态写入。SQLite 保存任务及业务设置；模板主题设置保留原能力。DPAPI 保存敏感凭据和上传会话。核心不依赖 Tauri/HTTP/UI，技术适配显式传入。

独立本机 AI 同样迁为 Rust，保留独立启动和本机 HTTP 控制页；不增加 Node 业务后台。用户明确允许 Node 仅供原第三方下载工具与官方 Codex 启动器运行。媒体工具必须核实版本、来源、许可证和哈希。

长任务启用之前，开发入口使用 Tauri --no-watch 禁用 Rust 自动重启，Vite HMR 保留。后台修改后安全停止并重启验证。重开不得自动执行旧队列。

目标应用和数据独立；旧格式仅用于显式认领能力及隔离兼容测试，本次不搬真实用户数据。外部平台协议维持来源 v5/productsVersion 1，不修改、部署或代验平台。
