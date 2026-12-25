# VER-0002 账号与工作区基础阶段验证

日期：2026-10-30，北京时间；PM-20261030-001；状态：部分验证，迁移继续进行。

对应 [FEAT-0001](../features/FEAT-0001-business-migration.md)、[WORK](../worklog/WORK-20261030-business-migration.md) 和 [迁移矩阵](../migration/business-matrix.json)。

## 本轮范围与结果

- Rust 核心 18 项测试通过（包含模板 5 项）：SQLite 持久化、任务恢复、工作区归属、上传编辑锁、平台协议、会话恢复、权限及历史认领。
- Windows 原生适配 2 项测试通过：DPAPI 密文读写/错误用途拒绝；合成本机 HTTP 跳转拒绝及 64 KiB 响应上限。
- 浏览器 UI 5 项测试通过：登录失败反馈与原版密码清空行为、连接草稿保留、轮询焦点、认领确认键盘循环/失败保留/Esc/焦点归还，以及原主题设置与短窗口。
- 前端构建、Rust 全目标检查、Clippy 通过。

## 失败与修正

认领弹框第一轮 Shift+Tab 没有可靠循环，第二轮发现 React autoFocus 在 effect 捕获触发按钮之前已经移动焦点。修复显式 Tab 边界、捕获原触发元素及关闭恢复后，第三轮 5 项 UI 全通过。未放宽断言。适用经验为 [防回归 BUG-0089](../bugs/prevention.md)。

## 实际限制

账号及部分任务命令已接入；其余素材、频道、服务设置、AI、发布及独立本机 AI 仍在实施。浏览器模拟只证明 UI，不代表 Windows WebView2 联验。DPAPI 原生测试只使用合成秘密，不含真实账号、授权或媒体。没有真实平台登录、Google 授权、AI 生成或上传发布证据。

源码身份使用 scripts/migration-evidence.mjs 逐文件保存到 artifacts/migration，原 71 文件同时重新核对；后续变更不继承本次通过结论。artifacts 为外部保管证据，不入 Git。
