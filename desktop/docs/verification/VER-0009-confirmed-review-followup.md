# VER-0009 复核决定实施与恢复补验

PM-20261030-001；2026-10-30；进行中，非全业务完成。关联 [WORK](../worklog/WORK-20261030-business-migration.md)、[复核清单](../project/migration-review-queue.md)。

R-001 至 R-006 均经用户逐项确认。实际执行结果与确认状态分开登记，真实平台/Google/AI 的条件仍见 [剩余门槛](migration-remaining-gates.md)。

## 解释器与规则

补充 3.12.13 基线及源测试清理限制见 [VER-0001](VER-0001-origin-baseline.md)。采用来源文档指定的 3.12：日期 1,228 样例先在 Rust 上复现 24 点错误接受，再修正小时边界和省略分钟/秒时的小数；Unicode 表依据 UCD 15 重新生成。86 项核心测试通过，包括完整字符折叠/数字摘要、账号和 URL 规则；3.14 历史样例与原源码不改。

## 原待定封面跨实现恢复

`generate_pending_cover_fixture.py` 使用原 Store/providers 在隔离临时目录生成两个真实 SQLite 检查点：JPEG 及带 UTF-8 注释的 PNG。模拟上游未知结果，保留原请求编号/指纹，原版重开为暂停且记录不变。固定样例在 `contracts/fixtures/pending-cover-python312.json`，含原 SQLite SHA256 与实际原请求图片摘要，不含用户数据或真实凭据。

Rust 原生测试 `original_sqlite_pending_cover_survives_two_reopens_and_unknown_result_without_new_key` 通过。载入旧 SQLite、重开、真实回环 HTTP 返回结果不明、再次重开和显式继续，全程沿用原编号/指纹；传输 JPEG 与原版摘要相同，最终原图和 1920×1080 成品均保存，完成状态重开仍保留。测试适配器只将传输目的地重定向至随机本机端口，指纹计算仍使用样例原地址；没有调用外部 AI。

这关闭了 R-003 已指定的隔离恢复补验缺口，不扩大为全部图片格式/编码库版本或真实生成验收。原生定向 1 项内部覆盖两组源检查点通过；后续全量检查另按实际结果追加。

## 工程检查进展

Rust 全量 86 核心 + 28 原生、默认及 native-verification 全目标检查、Clippy `-D warnings`、Rust 格式通过；桌面和本机 AI 前端构建、Node 5 项、桌面 UI 25 项、本机 AI 控制页 UI 3 项通过。桌面 UI 默认测试端口被独立任务占用，使用 artifacts/migration/playwright-review.config.ts 在严格独立的 5207 端口运行，未接入已有服务。首次格式问题修正后 `format:check`、235 个文档链接检查通过。11:42 检测到 PM-20261030-003 后续 UI 变更，25 项是之前字节的结果；11:43 冻结当前 384 文件并继续重验，不能继承旧通过结论。

11:47—11:48 再验报告：`artifacts/migration/review-checks-2026-10-30T03-47-11.692Z/result.json`，同目录保存逐项原始日志及前后非文档文件摘要。87 核心 + 28 原生、Clippy、默认/native 全目标检查、Rust 格式、前端构建、28 项桌面 UI、5 项 Node 命令均返回 0。期间 AccountPanel.tsx、styles.css、account.spec.ts、bridge.ts 被独立 UI 会话继续修改，摘要保护器因此整体返回 1 并标记 stableBytes=false。Rust/迁移核心字节本次稳定，UI 结果不能认作同一冻结版本全通过；不反复覆盖他人改动来获得稳定结论，待 UI 工作落定后续验。

首次格式检查报告 11 个文件未格式化，包含此前未完成的矩阵/原生脚本和新固定样例。固定样例加入 Prettier 排除，维护文件按范围格式化后检查通过，原固定样例字节保留。

实际 `npm.cmd run dev:ai` 包装器生命周期 7 项通过：`artifacts/local-ai/native-739c45635a6141c88c05c21cd469213e/result.json`。两次隐藏控制台启动均核实监听者是本次子进程及项目 exe，Ctrl+C 后 Rust 输出正常停止、自有服务消失、端口释放；重开 DPAPI 字节不变，第二实例与陌生占用拒绝。启动链调用项目 Cargo 包装器按默认 feature 重建。首次测试辅助脚本使用 C argv 引号拼接 cmd，启动即退出；修正为 cmd 引号规则后完成上述实测，未修改生产启动逻辑。原始控制台日志包含 cmd 的本地编码提示，按字节保留，不当作 UTF-8 正文。

11:33 本轮原生重开尝试 `artifacts/native-desktop/2cd12f0880884a5d8caf05bbe855e020/failure.json` 在开发入口因 5197 已占用而失败，未执行任何业务断言。11:39 核对该监听者及现有应用属于另一项运行中的桌面工作，未停止或复用。N-02 浏览器最终地址/短视频提示在新 UI 的实测，及 N-03 桌面 npm 包装器 Ctrl+C 仍待独占时段；本机 AI npm 包装器不受此项未验影响。

11:45 第二次原生尝试预检时端口空闲，但 Vite 开始监听前已有其他进程占用，strictPort 再次正常拒绝；证据 `artifacts/native-desktop/97254f4056984bf4ae4575fe2cb01da0/development.log`。未修改端口保护、停止其他进程或计入业务通过。

## 从原目录取得联验信息

用户要求直接从 F:\video-publisher-desktop-origin 获取信息。已读原 platform_account.py 默认值及 README，确认平台地址 `https://43.128.202.6`、AI 地址 `https://43.128.202.6/ai/v1`、管理台路径 `/admin/ai-gateway`。11:31 实际使用系统 TLS 校验、无代理、无授权进行只读探测：平台 `/api/v5/products/publisher/me` 返回 401、protocolVersion 5、productsVersion 1、profile staging、SESSION_EXPIRED；AI `/ai/v1/models` 返回 JSON 401。证据为 `artifacts/migration/origin-platform-readonly.json`，只保留允许的响应元数据，没有调用验证码、登录、生成、同步或发布。

SOURCE_SNAPSHOT.json 明示排除了 ignored/Git 数据。快照内 desktop/publisher-config.json、local-ai-service/settings.json 均不存在；原代码指定的当前用户 `%LOCALAPPDATA%/VideoPublisher/Desktop` 与 `LocalAI` 也不存在。因此地址已取得，尚未找到发行方 Google 配置、平台会话、AI Key 或订阅授权，不能把 401 当作业务联验通过。已异步请求原来实际运行程序或数据目录的路径，不要求用户在聊天中发送密码/Key；不搜索无关产品凭据。

11:45 再次核对上述四个位置均不存在，路径与布尔结果保存在 `artifacts/migration/origin-config-locations.json`；未读取或复制真实密钥。外部证据目录不入 Git，需与源码交付记录一并保管。

## 11:52 本轮检查边界与恢复

最新文档本地链接 239 项通过。本任务维护文档已定向格式化；全局 `format:check` 返回 1，唯一提示为独立 UI 会话仍在修改的 MaterialWorkspace.tsx，没有代写该组件。原生验收需等 5197 和窗口空闲后恢复；新登录/窗口布局另有用户授权的独立变更，续接时按实际新 UI 更新必要的测试选择器，保留原业务断言。外部联验先取得实际运行目录或在新应用配置有效测试授权，再按 E-01 至 E-06 执行，不以本轮只读 401 探测替代。

本任务没有创建/提交 Git、停止其他窗口、复制用户数据、真实授权或发布。当前代码身份另由 migration-evidence 逐文件登记；共享 UI 的后续变更不继承本轮结果，整体迁移保持进行中。

本轮证据与文件摘要总索引：`artifacts/migration/review-execution-20261030-1153.json`。索引引用完整逐文件 SHA256、源 71 文件复核、各隔离报告、后续变更及尚未完成项；不将整体格式或 UI 未冻结状态改写为通过。

11:53 后续：本任务维护文档定向格式检查通过；共享 FEAT-0002 新增的 VER-0010 链接当时尚无目标文档，全局文档检查因此返回 1，已将准确失败保留在总索引，不创建空验收记录补洞。11:52 的 239 项通过只代表其当时字节；独立 UI 工作继续写入时，全工程验收需再次对齐。

## 12:17 原目录完整复查

用户再次指定原目录后，完整枚举包含隐藏/ignored 的 80 个文件，无重解析点或未跟随的外部链接。71 个来源文件 SHA256 全部匹配；其余恰为 SOURCE_SNAPSHOT.json、源码包说明.txt 和已登记的 7 个 Python 缓存。没有 publisher-config.json、settings.json、DPAPI、SQLite/DB、.env、Google 客户端 JSON 或压缩/可执行构建产物；前后 80 文件字节完全相同。证据为 `artifacts/migration/origin-config-deep-audit-20261030-1215.json`，只含路径、摘要和状态，不含凭据值。

补充直接依据：原目录“源码包说明.txt”第 4 行明确写明排除 Git 历史、本机凭据、数据库、依赖缓存及构建产物；.gitignore 列明上述配置/授权文件。local-ai-service/settings.example.json 只有 port=8765、proxy=null、codex_images=false，没有 Key。

逐条复读加载逻辑：Google 先读工作区安全存储 google_client，再读打包资源/desktop 下 publisher-config.json；平台会话在 accounts-secure/credentials.dpapi，工作区在 secure/credentials.dpapi；独立 AI 在当前用户 LocalAI/credentials.dpapi。默认 Desktop/LocalAI 目录再次核实不存在。额外核查 desktop/main.py 的 VIDEOPUBLISHER_TEST_ROOT，在进程、用户及机器环境均未设置；独立 AI CLI 没有另一个数据根目录选项。未运行会创建目录或凭据的原程序/Store/Vault，也未检查无关产品授权。

本次找到了完整配置来源和缺失依据，没有找到可用于真实联验的授权配置；沿用原已取得地址。E 项仍须在新应用取得有效配置/授权，不能从这份排除凭据的包恢复实际 Key。此次只读核查不改变迁移业务或其他会话平台连接调整，也不重复要求用户提供同一目录。文档身份与本轮检查索引为 `artifacts/migration/origin-config-deep-audit-docs-20261030-1217.json`。
