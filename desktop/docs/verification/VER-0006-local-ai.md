# VER-0006 独立本机 AI 阶段验证

PM-20261030-001；北京时间 2026-10-30；状态：阶段通过，完整迁移验收仍进行中。关联 [WORK](../worklog/WORK-20261030-business-migration.md)、[矩阵](../migration/business-matrix.json)。

## 已实际验证

- 03:44 后全量 Rust：68 核心 + 15 原生通过；此后新增原生 Codex 管道和缓存两项，定向 13 本机核心 + 4 本机原生通过。新增固定官方工具空账号握手单项再验通过。没有将这几个不同时间的结果写成同一次全量运行。
- 请求共同样例包含原版实际验证的 12 个合成 RS256 身份和 10 个文字请求；PKCE、一次性 state、nonce/subject、串行刷新、临时失败保留与终止失败清理、订阅权限、模型名单、完成流及截断、并发生成锁、Key 轮换已覆盖。
- 图片核心验证已开始/已完成缓存、24 小时过期、请求指纹冲突、重开未知结果不重发、清理失败不丢已完成结果、只接受横版及实际尺寸返回。DPAPI 缓存已在真实 Windows 读写验证，未保存明文副本。
- HTTP 实际回环测试覆盖重复 Host/Authorization、跨站、启动票据一次性、Cookie/CSRF、Key 轮换、Content-Length/分块拒绝、大小限制、multipart 二进制/重复字段、端口冲突；未访问真实外部业务端点。
- 官方 Codex 0.165.0 两个 npm 包按 registry 的 SHA512 下载复核，再冻结包和 48 个文件 SHA256。实际 `--version` 与 `app-server --help` 通过，支持原版 `--stdio` 参数。空 `CODEX_HOME` 的 initialize/account/read 握手通过，缺少订阅时按预期拒绝，没有继承真实授权、发起生成或读取真实 auth.json。
- 3 项本机控制页 UI 测试通过：启动片段及时清除、草稿/模型选择保留、失败后仅手动重试、未知 tokens、撤销不明、确认弹框键盘循环/Esc/焦点归还、迟到模型响应与失效会话锁定。深色 760×560 / 125% 截图已目视检查，无横向溢出；截图 `artifacts/local-ai/control-dark-narrow.png` 为合成账号。
- 本机控制页 `build:ai` 通过；接入 HTTP 和控制页时工作区 Clippy 通过。后续新增工具校验及用例仍需最终格式、Clippy 和字节冻结。

## 实现与限制

Rust 的 `--local-ai` 分支在桌面实例检测和 Tauri 窗口创建之前执行；控制页为 `apps/local-ai` 独立 React 入口，HTTP/DPAPI/进程在 desktop-shell，订阅和图片规则在 app-core/local_ai。`npm.cmd run dev:ai` 构建控制页后通过项目 Cargo 包装器启动；图片选项额外准备固定官方工具。没有增加 Node 业务后台。

03:57 时尚未进行独立启动端到端浏览器回读；后续增量见下文。真实订阅授权/撤销/生成与全部来源测试逐项对照仍未完成；不能据构建或合成通过声称真实业务通过。管理台导入与本机 `/v1/capabilities` 的格式差异保持原样。平台账号桌面不能直接共用个人授权的限制未取消。

首次启动接入编译出现 run 的跨模块可见性问题，改为实际需要的 pub(crate) 后通过；第一次 UI 文件批量补丁因 .gitignore 上下文不符被原子拒绝，确认未写入后重试。一次 Node 命令行引号被 PowerShell 去除导致语法失败，改为项目 artifacts 下明确脚本后完成许可证下载，未执行失败片段中的文件写入。

源码与运行证据将于本批最终检查后冻结；此前 VER-0005 的摘要不覆盖本批增量。大型证据保留 artifacts，由交付方另行保管；不将日志或缓存中的密钥、票据写入证据。

## 04:22 增量

- 本轮后续全量 Rust 70 核心 + 21 原生、桌面 15 UI + 独立控制页 3 UI 通过；新增两项 Windows junction 用例定向各通过，验证输出目录和 DPAPI 路径不能穿越到链接目标，外部文件保持原样。最后一次 Clippy 通过。
- 独立原生 CLI 生命周期 7 项通过：专属目录启动、真实 health、DPAPI 持久化、同产品第二实例拒绝、Ctrl+Break 正常退出、重开原加密字节不变、陌生端口占用拒绝。证据 `artifacts/local-ai/native-93e56aa93f834429a26cae4e97b78359/result.json`。该证据不等于 npm 包装器 Ctrl+C 已实测。
- 编译后控制页通过真实 Rust HTTP 在隔离 Edge 中回读并目视检查截图 `artifacts/local-ai/actual-http-control.png`。一次并行测试发生 30 秒等待超时，根因未明，登记 [BUG-0003](../bugs/BUG-0003-local-control-intermittent.md) open；随后单项连续 8 次和全量通过不能替代修复证明。
- 修复关闭状态同步时后台瞬时占锁导致误报忙碌，详见 [BUG-0002](../bugs/BUG-0002-disabled-status-monitor.md)；参考帧超时恢复原错误分类，详见 [BUG-0004](../bugs/BUG-0004-reference-timeout-code.md)。保留失败记录，没有放松原断言。
- 来源本机 AI 的 39 个定义已逐项登记改写目标和 Rust 测试名称；桌面 102 与 DOM 15 的逐项核对继续进行。平台账号模式 `open_local_ai` 的原拒绝行为已接入 IPC；独立入口继续保留。
