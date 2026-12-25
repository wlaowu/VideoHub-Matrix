# 整体架构

当前为原项目完整 V0.5 业务迁移中的 Windows 源码工程。功能实现与验收边界由 [迁移矩阵](migration/business-matrix.json) 和 [验收记录](verification/README.md) 决定，不能把模块存在视为全业务完成。

```mermaid
flowchart LR
  UI[React 页面与 Hooks] --> API[IPC 适配与 Zod 校验]
  API --> CMD[Tauri Rust Commands]
  CMD --> CORE[video-publisher-core 模型与存储]
  CORE --> DATA[工作区 SQLite 与 DPAPI 接口]
  PAGE[独立 React 本机 AI 控制页] --> HTTP[受限回环 HTTP]
  HTTP --> AI[app-core 本机 AI]
  AI --> NATIVE[desktop-shell HTTP / DPAPI / 自有进程]
```

UI 技术：React 19、TypeScript 5、Vite 8、CSS 主题变量、Lucide 图标。
桌面技术：Tauri 2、Windows WebView2、Rust 2024。Serde 处理 JSON，tempfile 完成同目录临时文件和原子替换。

桌面进程承载 Tauri 壳和 Rust 核心，阻塞工作放入 spawn_blocking。独立本机 AI 模式在创建桌面窗口之前分流，通过单独的 HTTP 入口提供控制页和兼容接口。

`app-core/publisher` 按账号与工作区、素材、AI、任务执行、Google、频道形象、诊断和状态同步组织；`app-core/local_ai` 管订阅、身份与会话、文字流、图片请求缓存及 Codex 协议。核心不依赖 Tauri/HTTP。`desktop-shell/native` 实现网络、Windows DPAPI、图像、受控进程和文件打开能力。长任务捕获工作区及任务身份，保存请求编号/检查点；迟到结果不能写入新账号；重开暂停中断任务，不自动恢复队列。

Node 用于开发构建；业务运行例外仅限第三方下载工具需要的 JS 运行时和原版使用的官方 Codex 启动器，没有 Node 业务后台。工具版本、来源、许可证及 SHA256 保存在 `tools/manifest.json` 和 `tools/codex-manifest.json`；工具原样缓存，不修改 vendor 源码。

## 设置示例链路

SettingsPanel → useSettings → invoke(save_settings) → 输入校验 → SettingsStore 串行保存 → 同目录临时文件 flush/sync → 原子替换 → 返回持久化值 → UI 显示保存成功。
写入失败保留表单草稿；读取失败保留磁盘原文件；未知错误在用户侧显示固定提示。
核心类型与前端合同分别用语言原生类型表达，修改字段时必须同步并运行跨层样例验收。

## 身份和数据

- 应用 ID：com.example.video-publisher-desktop。
- 全局互斥量：VideoPublisher.Desktop.Instance.v1，独立于来源项目。
- 设置：Tauri app_local_data_dir()/settings.json，Windows 通常为当前用户 LocalAppData 下应用 ID 目录。
- 诊断：同目录 logs/app.log，约 1 MiB 轮转，保留一个前日志。
- 前端开发端口：127.0.0.1:5197；打包 EXE 不依赖该端口。
- 业务工作区位于独立 publisher 目录，按平台 origin、产品和账号派生；平台登录和权限验证前不暴露旧内容；历史认领显式进行且锁定归属。
- 本机 AI 位于 LocalAppData/com.example.video-publisher-desktop/local-ai，独立 instance.lock、DPAPI 凭据和 image-requests 缓存，不读取来源软件凭据。默认回环端口 18765，控制页开发预览 5198；端口冲突退出，不连接未知监听者。

## 开发与边界

`npm.cmd run dev` 启动桌面。Vite 保留 UI 热更新，Rust 使用 --no-watch；后台修改须暂停任务、安全退出后重新启动，确认实际加载版本。`npm.cmd run dev:ai` 是独立本机 AI 源码入口，参数和验证限制见 [开发说明](development.md)。

平台 /api/v5、统一 AI、Google、独立本机 AI 协议分别维护，能力格式和授权方式的原有差异不自行合并。真实授权、生成和发布尚须本轮实际联验证据；支付、定时发布、安装器、自动更新不在本次已有业务迁移范围内。
