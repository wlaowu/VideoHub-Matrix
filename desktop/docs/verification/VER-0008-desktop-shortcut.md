# VER-0008 桌面快捷启动

关联 [PM-20261030-002](../project/tasks.md)、[WORK](../worklog/WORK-20261030-104500-desktop-shortcut.md)。北京时间 2026-10-30；执行人 Codex；本项结果：passed。

## 验证范围

Windows 本机真实 .lnk → Windows Script Host → 既有 npm dev → Tauri/WebView2。复用蓝色四格 icon.ico，不交付 EXE/安装器，不改变业务或 Rust 启动规则。

| 检查                  | 实际结果                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 快捷方式属性与 logo   | 桌面 `Video Publisher.lnk` 的目标、参数、起始目录与 IconLocation 经 COM 回读；Explorer 中可见名称、项目 logo 和快捷方式标记。                          |
| 首次启动              | 通过 Windows Shell 打开实际 .lnk，真实工作台出现；PID 37432，路径为本项目 target/debug；无命令行窗口。日志显示默认 dev 编译完成，加载 127.0.0.1:5197。 |
| 重复打开 / 最小化恢复 | 最小化后再次打开 .lnk，由原生单实例恢复同一窗口；PID 仍为 37432，没有新增开发启动日志。                                                                |
| 关闭与清理            | 点击本次测试窗口关闭；即时采样尚处退出清理，随后原应用、启动宿主及所采样开发进程全部退出，5197 释放。没有强制结束进程。                                |
| 端口冲突              | 临时自有监听 PID 35536 占用 127.0.0.1:5197；快捷入口弹出可读中文说明和日志路径，监听仍存活；测试监听 60 秒后自行退出。                                 |
| 重开                  | 端口释放后再次打开 .lnk，工作台正常出现，PID 31868；开发端口仅监听回环。完成后保留应用供用户使用。                                                     |
| 源码身份              | scripts/desktop.mjs、scripts/environment.mjs、package.json、icon.ico 的 SHA256 与开工一致；本项维护文件及 .lnk 另有最终摘要。                          |

启动记录及进程/端口证据在 [证据目录](../../artifacts/desktop-shortcut/20261030-1045)，启动输出在 [launcher](../../artifacts/launcher)；证据不入 Git，需外部保管。文件身份见 [最终摘要](../../artifacts/desktop-shortcut/20261030-1045/final-sha256.json)。

代码仅新增 WSH 开发入口及针对其旧版 JScript 语法的 Prettier 配置；定向格式检查、Node 语法检查和文档链接检查执行结果见 WORK。本批未改业务源码，没有重跑全业务、Rust 测试或外部平台联验。

## 限制

依赖本机已安装的 Node/Rust/WebView2/Windows Script Host 和当前工程路径；首次编译需要等待。若编译中连续打开，沿用端口冲突保护并提示重试。普通关闭后的清理需要短暂时间。迁移工程后按 [开发说明](../development.md)重建依赖并更新快捷方式。本项通过不改变全业务迁移的进行中状态。

## 2026-11-07 启动恢复复验

PM-20261030-002，Codex，12:23，恢复子范围passed。用户两次快捷入口日志及本轮npm run dev均因5197占用退出1，现场只有本项目凌晨遗留的dev:web，原生客户端未运行。核实后清理该预览进程，从同一WSH快捷入口启动成功。

| 检查       | 实际结果                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------- |
| 归属与清理 | 旧Vite24348、父npm24160的dev:web链及完整本项目路径已核实，清理前再次复核PID/监听归属，仅结束旧Vite。                |
| 原启动入口 | startup-1794025310262-90060.log记录正常BeforeDevCommand、Vite就绪、Cargo完成并运行本项目EXE。                       |
| 原生实例   | PID18072，12:21:52启动；窗口标题Video Publisher，Visible及Responding为true，1296×909，6个WebView2子进程。           |
| 实际二进制 | target/debug/video-publisher-desktop.exe，SHA256 A47501F2808D77E76A4ECD0540D809E44E1BF2AE56BAB747D79B7FE3CE3D3804。 |
| 开发服务   | 新Vite20080监听127.0.0.1:5197，HTTP根页面正常，旧Vite已不存在。                                                     |
| 环境回归   | node --test tests/environment.test.mjs，2通过、0失败。                                                              |

证据位于artifacts/startup-recovery-20261107-1221，含1059份开工SHA、dirty补丁、失败/成功启动日志、native-window.json与entry-check.json。只读采样证明启动和窗口可用，本轮没有视觉操作或业务功能验收。源码启动器保持原样，应用继续运行供用户使用。
