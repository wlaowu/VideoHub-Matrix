# VER-0060 标题固定开头

PM-20261105-001 / FEAT-0012，Codex，P2，2026-11-07。本子范围源码、隔离验证及普通后台加载完成，真实窗口内入口操作与用户视觉待验。

## 当前可用范围

入口为发布频道 → 发布文案 → 素材处理模式下方的标题固定开头。32项预设、自定义、格式示例、通用默认、频道独立覆盖及恢复继承采用现有显式保存。默认保留当前标题格式，用户选择并保存后用于后续任务。

沿用原素材和AI重新生成使用同一Rust标题组合规则。已知格式开头替换，没有则添加，重复处理保持一致。未知括号作品名保留。自定义最多40个Unicode标量，完整标题最多100个标量，超限显示预算并保留输入。生成请求只在配置前缀时追加正文预算，未配置时保持既有请求输入。已有成果复用，任务、批次快照及人工标题编辑采用冻结前缀。

配置版本4，工作区17→18事务升级，校验归属及现有配置/草稿后提交，既有数据字节保持，迁移前备份。能力标识publication_title_prefix_v1。未配置时省略字段，保留既有请求指纹。旧任务及锁定上传保持原快照。

原方案中的独立任务级前缀选择器没有加入本轮。当前选择位于通用或频道配置，任务使用冻结值并显示采用值；标题正文仍可人工编辑。未知自定义旧前缀保持原文，避免误删作品名。

## 源码与证据身份

dev，HEAD82409bba40fa176b3a0caecf981f20ce94abf292。证据根artifacts/title-prefixes-20261107。baseline.json记录1042份开工文件SHA，baseline.patch及before保留维护前内容。fixed-final-identity.json记录完整门禁的748份固定输入，fixed-final-identity-v2.json记录补验时最新合并输入。共享文件后续变动由shared-changes.json及最终交付清单区分，不继承先前通过结论。

交付清单delivery-identity.json记录1056份实际文件SHA及相对开工变化，post-recheck-shared-changes.json核对补验后非文档源码无新增变化。文档链接检查末轮3212项通过，最新普通Web与独立AI构建通过，公共体积提示保留。交付文档自身后续追加以最后清单为准。

主要实现为contracts/title-prefixes.json、contracts/publication-copy.ts、PublicationPanel、SourceCleanupTask、JobEditor、publication/title_prefix.rs及现有publication/materials、rules、store/publication、store/automation和desktop能力声明。没有新增另一套任务控制器或平台接口。

## 验证结果

| 范围       | 实际结果与证据                                                                                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 核心专项   | core-prefix-handoff.log，8项通过。覆盖32预设、受控替换、正文保留、Unicode预算、两模式、一次AI复用、任务编辑失败回滚、批次接手冻结、升级及重启回读                             |
| 完整Rust   | rust-complete.log，403核心、72原生通过，17项显式外部联验忽略。忽略项未执行付费模型或真实上传                                                                                  |
| Rust工程   | rust-check-final.log通过；clippy-recheck.log和rust-format-final.log通过。首轮Clippy的共享诊断测试默认初始化告警以结构体初始化修复                                             |
| Web与Node  | web-final.log构建通过，node-final.log共22项通过，构建体积提示保留                                                                                                             |
| 固定完整UI | ui-complete.log，568项中562通过、6失败。包含旧maxlength断言、并发下行高/滚动/初次导航及共享批次按钮旧名称，未把此轮登记为完整全绿                                             |
| 失败补验   | ui-recheck-v2.log原5项通过，相关批次案例在ui-related-final.log通过。保留行高与吸顶原断言；标题测试改验100个Unicode字符，不降低长度限制                                        |
| 最终相关UI | ui-related-final.log，5个套件共59项通过，包含上述原失败中的5项。积分中心导航另在5项失败补验通过，继续覆盖前缀入口、失败留稿、继承、浅深主题、760×560、1280×900及缩放/键盘检查 |
| 独立AI     | ui-ai-final.log，7项通过；构建见ai-build-final.log                                                                                                                            |

全工程format:check仍有5份文档格式告警，见format-full-final.log。其中3份为原有合同/历史验证，另2份为并行会话的VER-0058与VER-0059。本轮维护源码及文档的定向Prettier检查通过，保留他人文档增量，整仓格式未登记通过。

未针对本地前缀组合消耗真实AI积分。本轮模型验证采用隔离假服务，覆盖请求正文预算及既有成果复用，前轮真实模型结论保持原证据范围。没有实施真实频道上传。

## 普通后台与原生边界

已观察自有窗口与5197端口退出后，隐藏启动npm.cmd run dev。normal-launch.json、normal-dev.log、normal-dev-error.log与normal-runtime.json记录实际身份。普通进程34812于00:39:17启动，映像SHA256为09893CE1D16098DD38CD055AA2E0AC69F6A8449A2F214E3049B964D81AE913AF。只读核对当前工作区schema18及迁移前备份存在。

实际WebView2能读取新版普通任务工作台，7条任务已完成。点击发布频道时桌面工具返回coordinate input geometry is unavailable，已停止该操作。因此真实窗口内前缀配置点击、保存与最后视觉未验，浏览器截图只证明模拟桥UI。用户原有前缀配置没有由本轮代选或保存。

浏览器截图位于ui-prefix及ui-recheck目录，浅深与宽窄分别留存。源码交付继续沿本地开发工程，不生成安装包或提交。

[方案](../project/PLAN-20261106-title-prefixes.md) · [WORK](../worklog/WORK-20261107-title-prefixes.md)
