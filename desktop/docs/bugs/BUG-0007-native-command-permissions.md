# BUG-0007 原生业务 IPC 缺少权限声明

状态：closed；PM-20261030-001；2026-10-30。

真实 WebView2 隔离验收发现账号页无法显示表单。直接调用得到 `publisher_snapshot not allowed. Command not found`；证据在 `artifacts/native-desktop/b1b638dd96b144d1bec2fb1b5f7e8068/failure.json`。此前 Rust 核心和模拟 IPC UI 测试均未覆盖 Tauri 命令授权。

启动处理器虽注册了业务命令，但 build.rs 的应用命令清单和主窗口 capability 仍只有模板设置两项。补齐当前 50 项命令（48 业务 + 2 模板），只授权本地主窗口，不新增远端来源。生成权限由 Tauri 重建，未手工修改生成文件。

增加命令处理器、构建声明与 capability 三者一致性检查；真实原生快照、账号和任务链继续复验。记录见 [VER-0007](../verification/VER-0007-equivalence-audit.md)。

后续真实 WebView2 已完成 7 组隔离检查，含注册/找回/登录、AI 暂停续接、频道形象、账号切换、关闭重开与密钥落盘检查。证据 `artifacts/native-desktop/50dd98e06f8f42eb8ab66ebc9d9bbe50/result.json`；50 项命令声明/授权一致性检查通过。原生能力通过仅限本机合成服务，不是实际外部账号授权。
