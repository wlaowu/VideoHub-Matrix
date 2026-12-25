# 桌面客服诊断

PM-20261210-001，2026-12-10，Codex。仓库 `/opt/VideoBuddy-YouTube`，分支 `feat/monorepo-release-2.0`，初始 HEAD `1321f1c`。开工时桌面、服务端及根目录已有并行改动，以本轮文件清单和校验结果追溯。

用户授权桌面运行日志、诊断包和授权服务请求 ID 联动，冻结文档保持原字节。Linux 核对前端、合同和服务端，Rust 在独立 Windows 工作树验证。

## 实施范围

- Windows 客户端在自身应用数据目录下的 `logs/runtime` 写入 JSON Lines。日志按本地日历日切分，单文件 10 MB、总量 100 MB，最多保留 14 个日历日。正常应用进程与本机 AI 进程通过文件锁协调。会话头包含版本、渠道、Windows 构建和授权服务来源。
- 自定义 Tauri 命令在参数解析前开始计时，记录成功、业务错误和参数错误。授权 HTTP 日志记录本机请求和服务端响应 ID、状态以及服务端错误码。服务端接纳 UUID 格式的请求 ID，其他请求使用服务器生成的 UUID。现有结构化错误日志附带该 ID。
- 任务日志复用 SQLite 的阶段记录，并记任务执行、失败诊断、重试与暂停原因。媒体工具记录完整可执行文件路径、退出码和脱敏后的 stderr 末尾 4 KB。Google 上传记录发起和确认偏移及配额错误。AI 请求记录模型、状态和耗时。
- 应用设置的「关于」中提供打开日志目录与导出 ZIP。导出前展示范围，用户选择保存位置，文件以原子方式新建。包内包含保留的结构化日志、会话信息、设置摘要和当前工作区最近 50 个任务的阶段历史。旧工作区没有带计时阶段时，仍能保留原有状态转换记录。
- 写入层统一处理字段和文本。前端异常只保留错误类别和应用脚本位置，60 秒内最多处理 20 条，每条输入最多 4 KB。设置与任务历史按字段取数，略去账号、工作目录、素材、凭据和原设置文件。冻结文档 SHA-256 与原登记值一致。
- ZIP 依赖为 crates.io 的 `zip 6.0.0`（MIT），SHA-256 为 `eb2a05c7c36fde6c09b08576c9f7fb4cda705990f73b58fe011abf7dfb24168b`。Cargo.lock 保留其来源及校验值。

## 验证记录

- Linux 桌面 Node 55 项通过。桌面 Web 构建通过。Playwright 关于页及设置流程 8 项通过，包含确认范围、键盘焦点、取消、导出忙态及失败重试。
- 仓根 `check:contracts`、`build:server` 和 `test:server` 通过。服务端定向回归覆盖 ID 生成、有效 ID 复用、敏感输入回避和错误日志关联。
- Windows 原生副本使用独立 Node 和 Rust 依赖，按锁定版本准备下载工具与 Codex 测试夹具。首轮缺少 Codex 夹具和本机 AI 控制页构建，补齐后重新执行门禁。Rust 格式化输出只同步本任务源码。
- Windows `test:rust` 通过，共 120 项桌面原生测试和 530 项核心测试，另有 20 项既有显式忽略项。诊断专项覆盖脱敏、单文件与总量轮转、ZIP 导出和 panic 堆栈落盘。Windows `format:rust:check` 和 `check:rust` 通过。
- Windows 严格 `lint:rust` 仍由原有更新/维护模块的未使用项触发，包括 `start_automatic`、`prepare_data` 和 `acquire_maintenance`。本轮新增代码的 Clippy 问题已修正。
- 确认弹窗沿用已有原生对话框组件，参考 Modern Web Guidance 复核了 Tab、Shift+Tab、Esc 和焦点归还。Playwright 通过模拟 IPC 验证设置页。原生 Rust 单测在磁盘生成和读取真实 ZIP。现场 WebView2 文件选择与资源管理器交互待验。
- 本轮 42 个源码及测试文件的 SHA-256 清单在 `desktop/artifacts/support-diagnostics/source-sha256.txt`，开工工作树状态在同目录的 `worktree-baseline.status.zlist`。Windows 参与验证的 Rust 变更文件和 Cargo 依赖清单与 Linux 工作树逐字节一致。
