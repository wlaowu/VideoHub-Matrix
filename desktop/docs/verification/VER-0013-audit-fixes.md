# VER-0013 审计差异修复与原生复验

PM-20261030-001；2026-10-30；Codex；用户要求“那就继续处理”。续接 [VER-0012](VER-0012-independent-business-audit.md)，本批实施已发现差异的修复，不覆盖原审计和其他会话的通过记录。

## 当前结果

- A-01 / [BUG-0015](../bugs/BUG-0015-expired-session-task-controls.md)：closed。新增独立后台忙态，失效会话仍可停止自有任务，真实原生关闭事件在忙态被阻止。
- A-02 / [BUG-0016](../bugs/BUG-0016-workspace-navigation-state.md)：closed。同账号跨页保留当前任务、批量选择、搜索和筛选；移除任务剔除选择，退出/换号清空，旧回调不回写新身份。
- A-03 / [BUG-0008](../bugs/BUG-0008-historical-provider-selection.md)：fixed，安全转换路径已通过；[R-008](../project/migration-review-queue.md) 的不兼容取舍待复核。保留历史 local 和素材/请求记录，显式连接成功后才切到当前账号 AI 服务；不恢复共享个人订阅，不自动生成或重发旧任务。

因此，已修复两处交互遗漏并落实历史模式的推荐转换路径，仍不能宣布“原行为 100% 无偏差”。A-03 决策边界、真实外部剩余门槛和新 PM-004 的远端授权需求分别维护，不能混成一次全面通过。

## 代码与契约

Rust PublisherSnapshot 增加严格的 background_work={tasks,branding}，由真实执行状态计算，失效身份隐藏 jobs/settings/active 时仍保留该非敏感状态。任务持久化失败导致驱动停止时沿用可关闭重开恢复语义，不将旧队列记录误认为仍执行。React 关闭保护、登录页及账号资料页使用同一状态；停止失败可重试，停止完成前保持关闭锁。

useWorkspaceView 在页面上层协调四项界面状态，以不透明 profile_key 为边界，列表变化剔除无效 ID；表单草稿和弹层不转为长期持久化。App.tsx 继续只装配。ServicePanel 复用既有配置导入和确认弹框，为历史模式增加明确入口、通道/额度说明、失败和成功分支。

本批主要代码：publisher/model.rs、desktop.rs 及所属测试、services/tests.rs；contracts/publisher.ts；PublisherApp、AuthPage、AccountPanel、MaterialWorkspace、ServicePanel、useWorkspaceView；对应 UI 桥及回归。没有修改 Google/发布规则、共享个人 Vault、官方工具版本或运行后台技术栈。

## 实际验证

| 检查          | 结果与范围                                                                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原始失败回归  | 新 Rust 会话失效用例先出现缺少 background_work 的断言失败；UI 先出现关闭命令错误放行与跨页搜索为空；历史转换先缺少说明/入口。旧审计探针不改写                                 |
| Rust 全量     | 最终 91 核心 + 29 原生通过，3 个真实外部手动测试默认 ignored；日志 `artifacts/migration/fixes-20261030-1413/rust-validated.log`                                               |
| 定向业务分支  | 下载/排队、频道生成中会话失效/停止/重登；上传创建中失效/暂停，重登后 creating/指纹及上传锁保持；历史重连失败不保存、成功/重开保持完整已持久化任务及待定请求，其他账号密钥不变 |
| 桌面 UI       | 38 项通过，包含新增 5 项；停止失败重试、关闭保护、跨页与移除、退出后同号重登/换号、历史重连失败/成功/重开；浅深/窄窗与原回归保留。独立 Vite 5298，`ui-green.json`             |
| 真实 WebView2 | 5 组通过：历史认领/显式转换无生成；跨页四状态；失效文案任务原生关闭/取消；失效频道生成原生关闭/取消；空闲关闭/自有包装器退出。账号、服务、SQLite 全部为隔离合成数据           |
| 工程          | build:web、check:rust 全目标、Clippy -D warnings、Rust 格式、全局 Prettier、Node 5 项通过；最终文档及字节核对见证据索引                                                       |

原生证据为 `artifacts/native-desktop/86ca10f7d47f455ebfe1a8925baac4a2/fix-result.json`，包含实际原生 IPC、模拟账号失效和真实 Rust HTTP 取消。直接调用原生 window.close 触发 CloseRequested，并非仅测试标题栏 JavaScript 判断。没有真实 Google 上传/订阅调用/付费生成，上传创建保留仅为 Rust 隔离适配用例，E-02 保留。

第一轮原生用例因 Playwright 把跨进程拒绝转换成 Error 而丢失自定义 code，断言失败；改为在 WebView 内捕获并返回 code 后通过，未修改生产错误合同。失败结果保留在 `artifacts/native-desktop/26e3187c3c7044dca31eb8d965cb6c4c/fix-result.json`。

全量 Rust 一次暴露新测试基准的 JSON 浮点时间往返差异：该断言拿 add 返回的未序列化内存值与落库回读比较，与“转换前后已持久化记录保持”的验证边界不同。将基准改为转换前实际落库回读，保留完整任务/请求逐字段相等断言，没有删除或放宽断言，也未修改存储实现；失败日志 `rust-final.log` 保留，最终全量通过另存。

## 原生启动与当前窗口

先核对本项目唯一进程路径、窗口以及本机工作区仅有 1 个数据库、busy 任务和 running 频道均为 0；旧后台配合新 UI 热更新时出现合同读取失败。使用 computer-use 正常关闭该空闲窗口，端口释放后启动 native-verification 隔离实例。首次点击因窗口最小化缺少几何失败，恢复并重新观察本项目窗口后正常关闭；没有按进程名终止或操控其他窗口。

原生验收完成后，经本项目 Cargo 包装器恢复默认 feature 编译，再通过既有 dev 包装器隐藏启动日常应用。Cua 只读确认真实工作区已载入、原演示任务仍在、无读取错误；未输入真实密码或发起真实任务。正常应用保持打开。相关启动日志为本轮目录 `restored-dev.log` / `restored-dev.err.log`。

## 证据身份与剩余项

两个目录无 Git 元数据，起点为 `artifacts/migration/bytes-2026-10-30T06-13-24.717Z.json`，原 71 源文件摘要一致。最终逐文件摘要、本人维护清单、共享文件差分、测试/原生/默认程序摘要在 `artifacts/migration/fixes-20261030-1413/evidence-index.json`；artifacts 不入 Git，须另行保管。共享字节后续变化不能继承本次通过。

本轮使用 diagnosing-bugs 和 computer-use；没有提交、推送、发布或建立安装包。保持原服务/真实生成通过，并按 [剩余门槛](migration-remaining-gates.md) 继续 Google、源站下载、独立订阅等实际联验；另一个工作项的 FEAT-0003/PM-004 未在本批代为实施。
