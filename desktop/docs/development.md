# Windows 开发说明

## 环境

Windows x64、Node.js 24.18+、Rust MSVC 工具链、Visual Studio C++ 桌面构建工具、CMake、Microsoft Edge WebView2 Runtime。CMake 编译固定 Cargo 依赖中的原生 JPEG 库；当前不要求 NASM，不运行 Python 业务服务。
本批验证版本记录在 [验收记录](verification/BASELINE.md)。前端 npm 锁文件与 Cargo.lock 一并交付。

官方入口：[Windows prerequisites](https://v2.tauri.app/start/prerequisites/)、[Tauri Commands](https://v2.tauri.app/develop/calling-rust/)。

## 日常流程

本机无需终端的入口：双击桌面的 **Video Publisher**（使用 `crates/desktop-shell/icons/icon.ico`）。快捷方式通过 Windows Script Host 执行 `scripts/start-desktop.js`，隐藏运行下列既有 dev 命令；没有新增业务后台。首次启动/源码变更需要等待编译，启动日志按次写入 `artifacts/launcher/`，失败显示中文提示。

已有本工程桌面实例时，由现有 Rust 单实例逻辑恢复窗口；独立 `--local-ai` 服务不作为桌面实例。关闭窗口后 Tauri CLI 清理本次开发服务。端口冲突不会结束其他进程；若连续双击恰逢编译中，保留先启动的开发进程并提示稍后重试。

快捷方式只属于本机。搬迁后按下文重建依赖/缓存，并重新设置快捷方式：目标为 `%SystemRoot%\System32\wscript.exe //Nologo "新目录\scripts\start-desktop.js"`，起始位置为新工程根目录，图标为新目录下的 `crates/desktop-shell/icons/icon.ico`。启动脚本自身根据所在目录定位工程。保留命令行入口用于开发诊断：

```powershell
npm.cmd ci
npm.cmd run dev
```

从项目根执行。dev 先检查 5197 端口再启动 Tauri CLI，由 CLI 管理 Vite 和 Rust 开发进程；端口冲突时退出，不结束已有服务。前端由 Vite 热更新。为迁移长任务，Rust 开发监控已通过 --no-watch 关闭；后台修改后先安全暂停、退出，再重新启动，并核对实际加载版本。不得把前端热更新当作后台修改已生效。
在终端按 Ctrl+C 停止开发。开发窗口关闭与退出清理按本批原生记录核验；不要通过按进程名结束 Node/Rust 的方式清理。

## 构建与检查

独立本机 AI：运行 `npm.cmd run dev:ai`，打开本项目的控制页；默认端口 18765。启用原版订阅封面适配使用 `npm.cmd run dev:ai -- --codex-images`，首次准备固定官方 Codex 0.165.0 工具，校验后再启动。可传 `--port`、`--proxy`、`--no-browser`；没有 Node 业务后台，也不初始化 Tauri 窗口。

需要固定启动参数时，将根目录 `local-ai-settings.example.json` 另存为本项目自己的 `local-ai-settings.json` 后修改；不从来源目录复制配置。文件默认关闭图片，命令行覆盖相应字段。只预览控制页可运行 `npm.cmd run dev:ai:web`，它不提供真实 API。正式验证以 Rust 回环服务为准；控制页启动票据只用一次且 30 分钟过期，会话有效 12 小时。端口/实例冲突退出，不打开其他产品服务。

个人程序调用现有本机接口的 PowerShell 示例见 [本机 AI 调用](local-ai-integration.md)：模型列表、明确的一次文字请求、隐藏 Key 输入、无代理/重定向及未知结果不重试。它替代来源附带的个人 HTTP 示例文档，不新增业务后台。

```powershell
npm.cmd run format
npm.cmd run format:rust
npm.cmd run format:check
npm.cmd run format:rust:check
npm.cmd run build:web
npm.cmd run build:ai
npm.cmd run check:rust
npm.cmd run lint:rust
npm.cmd test
npm.cmd run test:rust
npm.cmd run test:ui
npm.cmd run test:ui:ai
npm.cmd run check:docs
npm.cmd run build:desktop
```

UI 测试使用本机 Edge 和模拟 IPC，只验证页面状态；原生验收必须实际打开 EXE。

原生隔离验收专用 feature 为 native-verification（默认不启用）。该构建强制要求 VIDEO_PUBLISHER_VERIFICATION_ROOT 指向本工程 artifacts/native-desktop 下单次 32 位十六进制目录，拒绝符号链接和缺失参数；配置、业务与输出都留在该目录。WebView2 用户目录由验收脚本独立指定。该 feature 不改变业务接口，不读取或回退到真实应用数据；正常 `npm.cmd run dev` 不启用它。验收后重新按默认 feature 构建并核对加载版本。

当前 Google 客户接入从“发布频道 → 添加 Google 账号”进入。本人明确选择当前软件账号的本机应用，或按向导创建并导入桌面 JSON；应用密钥在本机工作区加密保存。配置保存与 Google 账号添加分开，只有本次授权、频道核实和保存成功才显示连接完成。对应命令与返回值见 [Google 接口映射](verification/google-onboarding-command-map.md)。

发行方配置转换兼容入口：`npm.cmd run configure:google -- "C:\\路径\\桌面应用.json"` 对应原 configure_release.py，由 Rust 读取 UTF-8/BOM 的 Google 桌面 OAuth JSON，只取 installed 中的 client_id/client_secret，原子写入本工程根目录 publisher-config.json。这是旧发行方配置上下文，不是客户向导的必需前置；新授权仍须本人明确选择应用。该命令不会启动窗口、导入用户令牌或自动重新启动正在执行的后台；失败保留旧文件。本机配置不入 Git，不能从来源工程复制真实配置。
build:desktop 通过 Tauri CLI 注入 custom-protocol 并内嵌前端；普通 cargo build 的开发窗口不能冒充可独立启动的交付 EXE。

## 搬迁与失败排查

不复制 node_modules、target、dist 和测试产物；在新路径重新 npm ci 和构建。
缓存标记检测到工程移动会拒绝复用。确认是新工程自己的生成目录后移走 target 重建，不能修改权限索引或借用其他项目 target。
读取设置失败先查看日志和文件，不删除用户配置来掩盖问题。源码检查成功不代表运行窗口已经使用新代码。
