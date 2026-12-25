# 外部集成

2026-11-18，Publisher原授权设备恢复新增独立版本合同，旧严格快照保持，专用邮件码和原子迁移由服务端负责，原生读取安装身份；部署与稳定更新另验。[合同](publisher-license-recovery-v1.md)／[VER-0094](../verification/VER-0094-license-self-recovery.md)。

2026-11-11，Publisher0.1.13／7920e95与平台7bdf57b的3份OpenAPI及5份共同样例逐字节一致，原冻结文件不改写。正式Origin的资源预期显式采用production，旧密文和LIC的迁移兼容由提供方独立接收；固定源码、实际部署和用户业务分别记录。[VER-0090](../verification/VER-0090-publisher-0112-alignment.md)。

2026-11-09，客户端0.1.8／99f6f42与平台5ffe33e核对HTTP40条路由、6份共同样例及3份OpenAPI一致，83项提供方专项及完整Actions通过。远端443份执行文件、schema38和HTTPS入口已接收，客户端稳定更新已发布。[VER-0076合同与运行证据](../verification/VER-0076-retry-preflight.md)。

2026-11-08，[软件更新准入与模板衔接](publisher-update-admission-v1.md)记录publisher_update新增状态、真实会话及License核验、共享业务门禁、30分钟周期和模板真实频道预览，采用现有HTTPS更新合同。

2026-11-08，[Publisher License文件激活v1](publisher-license-v1.md)记录用户导入、产品/账号/设备绑定、schema38、OpenAPI及可执行合同摘要。远端bb7457c和客户端0.1.5稳定更新工程接收完成，真实用户激活待验收。

[Publisher发布前API矩阵](publisher-release-api-audit-20261107.md)对照页面、IPC、Rust、HTTP、平台持久化、实际本地／远端格式和版本化文档差异。

2026-11-07，[自动选片规则v1](automation-selection-v1.md)记录全局与频道覆盖、目录时长、历史剧入选范围与展示租期、algorithm2冻结及schema20游标，沿现有平台资源接口。

2026-11-07，[自动批次流水线v2](automation-pipeline-v2.md)记录一次确认、下载前置、补选与自动文字策略，包含共同样例、schema19及既有平台格式接收边界。

2026-11-07，[发布文案本机扩展](publication-copy.md)增加可选title_prefix、配置version4和能力publication_title_prefix_v1，工作区schema18；本轮无平台接口变更。[验收](../verification/VER-0060-title-prefixes.md)。

2026-11-06，[发布素材两模式合同](publisher-material-modes-v1.md)接收formats5、稳定片段ID、真实图片参考及本地运行文件组合，旧格式兼容保留。

2026-11-06，PM-20261106-003 / PM-20261104-009，[清理组装与Token重试保护](publisher-cleanup-projection-v1.md)采用显式version4协商，本机平台与桌面已加载，正式远端发布及新真实模型效果单列。

2026-11-06 14:00，PM-20261105-001 / FEAT-0012，Codex，P1，本轮语境替换与九组示例已完成源码、隔离回归及本地加载，待用户效果验收。368核心/70原生、117相关UI、22Node、平台900及候选最终59/实际PG通过，既有任务字节保持。并行PM-003的后续主页变体/prompt5和真实AI接续单列。 [v3合同](publisher-source-cleanup-v3.md)。

2026-11-06 02:52，PM-20261105-001 / FEAT-0012，Codex，P1，待用户验收。统一AI清理T01–T08工程实施完成，362核心/70原生/21Node、463完整UI及最后80/7项补验通过。本地WSL新格式与正常桌面后台已加载，6条既有任务正文保持原字节；真实AI质量、收费账号及Google发布由用户验收。 [合同与运行接收](publisher-source-cleanup-v2.md)。

2026-11-06，[source_cleanup_v2](publisher-source-cleanup-v2.md)采用合同包0.28.0及显式version=2能力，默认旧响应保留，本机运行接收分项记录。

2026-11-05 22:10，[资源库数量概览](resource-library-summary.md) v1已在当前本机WSL接入，正常Rust IPC、六项DOM及20封面通过，总量4782。提供方镜像398eebc811c8，使用方15372/F0A25D48；固定源码与契约摘要、失败修正及回退各自留证。

2026-11-05 18:36，PM-20261105-002 / FEAT-0013，Codex，P1，待用户素材与视觉验收。手动流程和频道文字整改完成，8份真实AI成果回执全部成功，横幅原号恢复、封面及空简介清理通过；平台0.27.0本地更新、前后备份恢复和正常桌面15372加载完成。334核心/70原生/相关81UI及工程门禁留证，头像小字和审美边界单列。 [记录](publisher-ai-text-formats.md)。

2026-11-05，[资源库数量汇总](resource-library-summary.md)，RESOURCE-SUMMARY-20261105，平台只读summary版本1及桌面独立接收已实施；真实运行更新另行验收。

2026-11-03，PM-20261101-001 / FEAT-0006 / Codex / P1，分页缓存与平台同步开发及命令行收尾完成，状态待验收。API0.23.0和本地WSL镜像98a33d5d已接入，正常进程实际重启复用及60.501秒核验已留证。最终平台34步CI/702 Node/PG11、桌面179核心/55原生/222固定UI及只读真实HTTPS探针通过。按用户最新指令，本轮收尾使用命令行；正常窗口最后人工视觉、控制台与网络复核保留未验。 见[分页缓存接收](resource-library-cache.md)。

2026-11-03：PM-20261101-001 / FEAT-0006 / Codex / P1，本地WSL资源库对接及首版技术验收完成。实际入口https://127.0.0.1、schema30和固定镜像21d7f66c已运行，普通publisher全局及旧接口、Rust/DPAPI和正常桌面加载3条资源通过。平台34步完整CI、693 Node、PG11、同镜像及真实29/30备份恢复通过，桌面215 UI、162核心/55原生通过。当前使用已准备的本地临时publisher账号。 [实际运行与恢复记录](resource-library-local-wsl.md)。

2026-11-03：[资源库完整性复核](resource-library-audit.md)明确0.22.0已本地交付；RL01–RL35分别记录源码、隔离与运行接收状态。候选同镜像、发布CI、日常备份恢复/迁移切换和目标联合验收继续待做。

2026-11-03：[资源库18组要求及RL01–RL35](resource-library-coverage.json)、[平台正式合同与7天规则交付依赖](resource-library-platform-gaps.md)；本仓不代写平台通过结论。

2026-11-02：用户要求服务端以本地WSL代码与环境为准，入口https://127.0.0.1；本轮[免登录联调](local-wsl.md)及客户端系统证书信任已落实，完整登录/目录因无本地测试账号待后续，不使用远端会话。

2026-11-01：[资源库只读接入合同](resource-library.md)：旧 0.21.0 与新全局接口提案分开记录，平台新合同及真实联验尚未签收。

正在迁移原业务的外部接口；[来源兼容基线](origin-contracts.md)。新实现尚未完成联验。

[总入口](../README.md) / [模板](TEMPLATE.md)

已接入平台 /api/v5、统一 AI、Google 与独立本机 AI 的 Rust 适配；本机合成服务器和官方空账号协议测试只能证明相应接口行为。实际外部账号、权限和生成/发布结果以本轮联验记录为准，当前未签收这些真实外部能力。

2026-10-30 新增 [真实连接记录](../verification/VER-0011-server-configuration.md)：用户授权 SSH 配置后，账号登录/发布权限/退出、AI 模型与能力、Rust 配置导入及加密重开已通过；后续真实文案/视频封面成功与持久化也通过。频道草稿、邮件、Google 或完整发布链仍待验，非平台方整体验收签收。

2026-11-04，发布文案本机契约v1。 [合同](publication-copy.md) / [验收](../verification/VER-0036-publication-copy.md)。

2026-11-05 17:38，PM-20261105-002 / FEAT-0013，Codex，P1，进行中。真实头像、普通文案和发布标题/导语/14标签成功；横幅报价413已定位32KiB网关限额并修复，实际代理6项通过。用户已授权仅隔离本地快照提交、同镜像验证及本地WSL更新。70原生、42相关UI和Clippy通过；平台新候选完整CI继续，不把源码修复当实际加载。 [记录](publisher-ai-text-formats.md)。
