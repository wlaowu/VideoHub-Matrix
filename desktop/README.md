# VideoHub Matrix 桌面端

[桌面工作站架构](../docs/05-技术架构/02-桌面端架构/Desktop.md) · [验证步骤](../docs/06-开发规范/桌面端/verification.md) · [工程验收](../docs/08-测试与验收/VER-20261225-desktop.md)

**升级前先核对模拟任务。** 在上一个 3.0 骨架窗口核对所有待确认的提交，然后从托盘正常退出窗口和模拟后台。新版本保留原模拟任务库和 `workspace.id`。应用标识和开发端口已变，旧窗口的主题和未确认请求编号不会自动出现在新窗口。若仍有不确定的提交，先按原任务编号核对，避免直接新建。

## 程序身份与运行目录

当前开发版本为 `3.0.0-dev.1`。Windows 主程序为 `videohub-matrix.exe`，模拟后台为 `videohub-matrix-daemon.exe`。详见[身份与隔离验收](../docs/08-测试与验收/VER-20261225-desktop-identity.md)。

| 环境                       | 应用标识                  | Windows 本地目录与 WebView2 配置根目录   |
| -------------------------- | ------------------------- | ---------------------------------------- |
| 调试，含内嵌页面的调试构建 | `app.videohub.matrix.dev` | `%LOCALAPPDATA%\app.videohub.matrix.dev` |
| 非调试，仅允许内嵌页面     | `app.videohub.matrix`     | `%LOCALAPPDATA%\app.videohub.matrix`     |

Tauri 配置与漫游数据以 `%APPDATA%\<应用标识>` 为根目录。两种构建分别限制单实例。设置了共享 WebView2 目录时，程序会拒绝启动。请先核对启动环境中的 `WEBVIEW2_USER_DATA_FOLDER`，不要删除已有配置或凭据。

## 开发入口

在 Windows 原生开发目录使用 Node.js 24.18 或更新的 24.x、MSVC、Rust 和 WebView2。在 `desktop/` 执行 `npm.cmd ci`，再选择一个入口。三个入口共用 5297 端口。

| 命令                          | 内容                                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm.cmd run dev`             | 原有最小窗口，启动时不注册任务命令、不打开数据库、不读取旧凭据                                 |
| `npm.cmd run dev:workstation` | 调试验证入口。构建独立后台，启动带托盘的窗口，自动打开模拟工作站                               |
| `npm.cmd run dev:web`         | 浏览器预览。访问 `http://127.0.0.1:5297/#workstation` 可检查未连接时的页面，浏览器不会启动后台 |

只有 Vite 开发服务提供 `#workstation` 预览。即使终端设置了 `NODE_ENV=development`，`npm.cmd run build:web` 生成的文件仍只提供启动页。模拟后台只有调试程序接受 `--lab` 和绝对目录，发布配置拒绝启动。

[工作站页面](apps/web/src/features/workstation/Workstation.tsx)通过[桌面壳](crates/desktop-shell/src/workstation.rs)连接[独立 Rust 后台](crates/desktop-daemon/src/lib.rs)，由[模拟模块](crates/app-core/src/simulation/mod.rs)保存模拟任务。验证数据在 Windows 当前用户临时目录的 `VideoHub-Matrix-Workstation-Lab-v1` 中。系统清理临时文件可能移除进度。此入口只处理模拟计数，不传输真实素材。

关窗隐藏至托盘，任务可以继续。再次运行 `npm.cmd run dev:workstation` 可唤醒同一工作站。只有端口已占用时才通过 Windows PowerShell 核验用户、程序路径、版本与窗口标记。核验失败保留占用提示，可从原托盘恢复窗口。页面“退出后台”保留检查点，“重新连接”可按原记录继续。要停止开发，请在托盘选择“退出窗口和模拟后台”。如果退出未得到确认，窗口会保留，请先核实状态再重试。已有验证目录缺少任务库时，请保留现场并恢复同一工作区的原库。切勿用空库覆盖。Rust 使用 `--no-watch`，修改后手动重启。默认关闭安装包、更新及发布流程。

更新模拟工作站前，先从原托盘正常退出窗口和后台。新版外壳与后台使用本机通信协议第 2 版。保留模拟目录中的 `workspace.id` 和任务库。已有任务库的工作区标记和现存会话编号不一致，或会话文件无法读取时，后台会停止启动。请保留原目录，核对同一工作区的备份，切勿混用标记或删除会话来绕过核对。窗口重载后请先核对上次提交，已登记的记录直接确认，未查到时用“重试原任务”沿用原编号。清空 WebView 数据会丢失未确认的请求编号。

遇到任务库占用时，已启动的后台会等待后再尝试推进模拟进度。请稍后重新连接核对，人工操作不会自动重发。其他存储故障应保留原库，先核查磁盘与权限。模拟目录中的 `diagnostics.jsonl` 记录近期故障和恢复情况，最多 64 KiB。
