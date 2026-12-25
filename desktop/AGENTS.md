# VideoBuddy YouTube 桌面端

本目录是单仓中的 Windows 客户端。技术入口见 [README](README.md)。先核对工作树，按编号或关键词查[当前台账](docs/project/tasks.md)和相关源码、测试、最新验收。按需读取下列文档，旧项目交接只用于追溯。

| 工作                                   | 查阅与执行                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| 新建、续接或交接工程任务               | [登记与追溯](docs/engineering/workflow.md)，先查重，沿用已有 PM                 |
| 选择门禁或记录验收                     | [按影响验证](docs/engineering/verification.md)，用户指定项目全部执行            |
| 涉及授权、资源、计费、任务、上传或清理 | [业务安全与恢复](docs/engineering/invariants.md)，按相关场景核对                |
| 调整业务界面                           | [Plan B 桌面基准](docs/ui-guide/plan-b.md)及[页面索引](docs/ui-guide/README.md) |
| 修复缺陷                               | 复现用户样本，检索[防回归经验](docs/bugs/prevention.md)中适用条目               |

## 代码与状态归属

- React、TypeScript、Vite 负责 UI。`apps/web/src` 的 components 表达界面，hooks 协调生命周期，api 处理 IPC 与响应校验，domain 承载独立纯规则。入口负责装配。页面不操作文件、进程或实现后台业务。
- `crates/desktop-shell` 负责 Tauri、WebView2、单实例、IPC 与系统适配。`crates/app-core` 负责模型、业务规则与存储，核心规则独立于 UI、Tauri 和 HTTP。接口校验输入、调用能力、转换响应。前端类型不能替代 Rust 运行时校验。
- contracts 只放跨层数据和共同样例。保持唯一权威状态和写入入口，显式传递依赖。允许按变化原因调整模块、提取有复用价值的逻辑，同步引用、资源路径、脚本及当前文档。
- Node 用于开发构建。运行时仅保留既有第三方下载工具与官方 Codex 启动器例外，不新增 Node 业务后台。见[迁移决定](docs/adr/ADR-0001-business-migration.md)。
- 保持严格类型，不以 any、空 catch、强制断言或全局 allow 掩盖问题。复用 Prettier、rustfmt 和 Clippy。Rust 启动逻辑放 main.rs，lib.rs 暴露必要接口，默认私有，按边界选择可见性。正常使用模块目录，不用 path/include 别名伪装拆分。单测就近或放所属模块子目录，集成测试放 tests，产物远离源码和用户数据。

## 不可丢失的行为

- 权限无法确认时拒绝受保护操作。资源展示受服务端租期和可见性约束，保护隐藏来源。未知结果保留未知，不伪造统计、进度或成功。
- 手动与自动任务按原任务身份、冻结输入和检查点恢复。付费结果不明时保留原键及回执，禁止盲目重发。上传结果不明先核验远端，已完成的操作不得重复执行。
- 只处理授权目录内归属可证的对象。设置原子保存，失败保留原文件和草稿。坏数据、未知 I/O 和未来 schema 不得静默重置。迁移、清理及覆盖须核对归属、引用和恢复条件。
- 请求关联当前身份，丢弃迟到结果，卸载释放监听和计时器。失败保留输入和重试入口，界面用业务语言，诊断脱敏。用户数据、凭据和私密连接配置不得进入源码、日志或交付包。

## 开发与交付

- 在 Windows 的 desktop 目录运行 `npm.cmd run dev`。Vite 更新前端。修改后台先暂停任务、安全退出再手动重启，核对加载版本，保留 Rust 的 `--no-watch`。
- Cargo 统一经 [scripts/cargo.mjs](scripts/cargo.mjs) 或调用它的 npm 脚本执行，固定本项目 target。Cargo 检查、Clippy、测试、构建使用 `--locked`，未经授权不加依赖、不动清单与锁文件。位置变更后重建缓存，禁止手改生成权限文件绕过路径错误。
- 脚本从自身位置定位资源，Rust 使用 CARGO_MANIFEST_DIR。PowerShell 管道传中文显式指定 UTF-8 并读回核对。只控制已确认归属的自有进程，不按名称批量结束进程，不擅自关机、修改系统时间或安全策略。
- 大版本 QA 包使用 [package-windows.mjs](scripts/package-windows.mjs)，专属更新源启用前关闭自动更新。按[打包说明](packaging/README.md)分别报告构建、签名、安装、真实授权、更新与干净机器验收。
