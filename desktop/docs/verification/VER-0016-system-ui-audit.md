# VER-0016 全系统 UI 审查

2026-10-31 品牌漏项补记：用户指出应用内线框 Logo 与 Windows 实心四格不同，原审查未跨入口对照品牌资源。本轮单列 [BUG-0018](../bugs/BUG-0018-brand-icon-consistency.md) 并修复，证据见 [VER-0017](VER-0017-brand-consistency.md)；原 A01—A13 历史结果保留，不将原审查解释为品牌已验收。

当前整改结论见文末“23:11 最终合并身份复验”。以下 22:00 审查及 22:16 补记保留为历史，不代表当前仍待实施。

## 22:16 设置范围修正补记

并行设置重构现已针对A01/A09/A12完成浏览器复验：保存代理时放弃禁用、工作区表单显式校验失败聚焦首错、设置标题图标显式aria-hidden。证据/固定103输入/13相关UI及原生待验边界见[VER-0014](VER-0014-workspace-redesign.md)最新设置节；artifacts/settings-icons-20261030-2154。下文审查快照和latest-findings-status.json保留当时状态，不改写为新代码结论；其余发现沿用原记录，真实读屏和Windows原生未据此通过。

日期：2026-10-30 22:00（北京时间）。工作项 PM-20261030-003，需求 FEAT-0002，执行 Codex。审查已完成；整改待实施，整套 UI 尚未验收。用户先要求账号页优化，随后明确要求先使用 web-design-guidelines 审查全系统；本轮没有修改生产源码，账号继续优化保留为后续。

标准：[官方技能](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines)及本次重新抓取的[最新规则](https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md)。技能已安装，无须另装。规则抓取摘要与时间背景在 `artifacts/ui-audit-20261030-213145/guidelines-provenance.json`；Windows/中文/本地应用的已确认要求优先，差异见下文。

结论：审查快照确认 **10 项 P2、3 项 P3**，另有 **3 项视觉建议**。收口时其中 **A01/A12 两项已由并行源码修正、待针对性复验；11 项仍待改**，状态见 latest-findings-status.json。本次未确认 P0/P1 阻断问题；没有据此宣称全部真实原生能力或所有状态均通过。P2 是应在 UI 验收前处理的交互/可访问性/一致性问题，P3 为完善项。实际症状和静态规范项分别标识，不以既有构建或回归通过代替设计通过。

## 证据与覆盖

固定源码：`artifacts/ui-audit-20261030-213145/source`，115 文件，身份 source-sha256.json；仅 Vite 缓存隔离，见 adapters.json。源码无 Git 元数据，以字节为准。浏览器使用 Edge 和合成 IPC/HTTP，不读真实凭据、不调用真实账号或生成服务；测试端口 5206/5207 严格绑定回环，不复用或结束已有服务。

覆盖登录/注册/找回、窗口/导航/通知、任务列表与详情/发布、来源导入/上传恢复/通用弹窗（源码核对）、发布账号/形象/同步、服务、设置四分区、账号及历史认领、公共控件、独立本机 AI。工作台两套主题各 12 场景，2560×1380 / 1280×900 / 760×560；账号表单两套主题、600/480 宽；独立 AI 1280/760 宽。完成 11 个不同的诊断/观察场景，共 93 张截图。它们验证现象存在或采集布局，不代表系统已经合规。

首次浏览器脚本 6 完成、1 因定位隐藏的宽屏设置页签超时；修正为可见侧栏入口后该场景及两个新增复核完成，另补设置首错焦点及任务预览失败恢复。原始失败保留，不作为产品缺陷。日志 browser-audit.log / edge-audit.log / validation-audit.log / preview-failure-audit.log；脚本 audit.spec.ts，所有证据路径在 findings.json。静态 AST 扫描 56 个控件节点，候选经过人工上下文复核；没有将图标父容器隐藏、CSS 预留图片比例或原生窗口拖动直接误报。

本轮没有操作实际桌面窗口。此前原生选窗存在返回其他程序的异常；真实 WebView2、Windows 系统缩放、读屏软件及原生文件选择/窗口关闭仍需单列。浏览器减少动态模式已覆盖；没有进行全量屏幕阅读器或外部授权验收。

## 按文件列出的发现

以下 file:line 以固定源码为准；每项证据可在 artifact 原路径复验。相关共享文件后续变化不继承此结论。

### apps/web/src/components/ApplicationSettings.tsx

- `apps/web/src/components/ApplicationSettings.tsx:70` — **UI-A01 / P2 / 并行已改待复验：保存网络设置时仍可放弃修改**。保存请求等待中，“放弃修改”仍可点击。表单代理从新值回到空值，随后请求完成又变为新值，造成“已放弃却仍保存”的反馈冲突。 建议：保存过程中禁用放弃；若要支持取消，必须有可确认的取消语义，不能只回滚表单。 [证据](../../artifacts/ui-audit-20261030-213145/edge-evidence/audit-diagnostic-repro-net-c8bf1-rd-and-result-announcements/network-busy.json)。
- `apps/web/src/components/ApplicationSettings.tsx:37` — **UI-A12 / P3 / 并行已改待复验：部分装饰图标未显式隐藏**。高级网络、保存位置、关于标题前的 Network/FolderOpen/Info 没有 aria-hidden。PageHeader 和 ConfirmationDialog 已有隐藏图标的父容器，这些不计入。 建议：为有相邻等效文字的装饰 SVG 设置 aria-hidden，避免读屏产生无意义图形节点。 [证据](../../artifacts/ui-audit-20261030-213145/static-candidates.json)。

### apps/web/src/components/JobEditor.tsx

- `apps/web/src/components/JobEditor.tsx:489` — **UI-A02 / P2：归档任务仍能点击继续**。合法的 archived=true、paused、action=text 样本中，“继续上次步骤”仍 enabled；与“恢复后才能执行”不一致。这里只确认错误可用态，不声称绕过 Rust 的归档校验。 建议：继续入口也检查 archived；显示恢复入口和不可用原因，沿用 Rust 最终校验。 [证据](../../artifacts/ui-audit-20261030-213145/edge-evidence/audit-diagnostic-repro-arc-cf90d-ilability-and-large-history/archive-history.json)。
- `apps/web/src/components/JobEditor.tsx:81` — **UI-A04 / P2：编辑或放弃后仍残留保存错误**。保存失败后，修改标题及点击“放弃修改”，临时 state.error 均仍显示“任务保存失败，请重试。”。 建议：编辑和放弃时清理对应表单的临时操作反馈；保留 job.message/history 中真实任务故障。 [证据](../../artifacts/ui-audit-20261030-213145/browser-evidence/audit-diagnostic-repro-task-focus-and-input-errors/focus-errors.json)。
- `apps/web/src/components/JobEditor.tsx:571` — **UI-A10 / P3：处理记录一次渲染全部历史**。history 未分段，1000 条有效合成记录产生 1000 个 li。确认了无界 DOM 增长，不据此声称已测得卡顿。任务列表已有每页 50 条，不计入此项。 建议：对处理记录分页/分段加载；需要时采用虚拟化，保留阅读位置和键盘可达性。 [证据](../../artifacts/ui-audit-20261030-213145/edge-evidence/audit-diagnostic-repro-arc-cf90d-ilability-and-large-history/archive-history.json)。

- `apps/web/src/components/JobEditor.tsx:191` — **UI-A13 / P2：任务预览读取失败没有就地重试**。带 cover_path 的任务在 preview IPC 失败后显示“封面预览读取失败，请重试。”，当前任务内可匹配的重试按钮数为 0。频道形象已有预览重试，两处恢复体验不一致。 建议：给任务封面/参考图读取错误提供只重读文件的重试操作，避免借助重新生成或切页恢复。 [证据](../../artifacts/ui-audit-20261030-213145/preview-failure-evidence/audit-diagnostic-repro-task-preview-failure-recovery/preview-failure.json)。

### apps/web/src/components/ConfirmationDialog.tsx

- `apps/web/src/components/ConfirmationDialog.tsx:38` — **UI-A03 / P2：本机 AI 页模态背景可滚动**。760×560 的本机 AI 页面打开确认框，在弹框标题处滚轮 600 后背景 scrollY 从 345 变为 945。内部 dialog-content 已设置 contain，但不能覆盖标题/遮罩区域。 建议：模态打开期间锁定底层页面滚动；内层保留独立滚动，关闭恢复原位置，兼容连续/嵌套弹窗。 [证据](../../artifacts/ui-audit-20261030-213145/edge-evidence/audit-diagnostic-repro-local-AI-modal-scroll-containment/modal-scroll.json)。

### apps/web/src/components/MaterialWorkspace.tsx

- `apps/web/src/components/MaterialWorkspace.tsx:129` — **UI-A05 / P2：进入任务详情缺少明确焦点落点**。键盘在列表“打开”按 Enter 后 document.activeElement 为 BODY；下一次 Tab 到“内容与封面”，没有把焦点落在新标题/详情上下文。 建议：进入详情聚焦标题或主区域；返回列表恢复原任务入口焦点，上一条/下一条也保留清晰上下文。 [证据](../../artifacts/ui-audit-20261030-213145/browser-evidence/audit-diagnostic-repro-task-focus-and-input-errors/focus-errors.json)。

### apps/local-ai/src/components/ControlPage.tsx

- `apps/local-ai/src/components/ControlPage.tsx:29` — **UI-A06 / P2：状态读取失败被显示成未连接**。模拟状态接口 503，页面已有“本机状态暂时无法读取”提示，标题仍为“尚未连接 ChatGPT”，旁边显示等待授权。未知状态被混同为确定未连接。 建议：把加载、读取失败、已确认未连接分开；失败保留重试入口，不诱导重新授权。 [证据](../../artifacts/ui-audit-20261030-213145/browser-evidence/audit-local-AI-inventory-and-unavailable-state/local-ai.json)。

### apps/web/src/components/ServiceDiagnostics.tsx

- `apps/web/src/components/ServiceDiagnostics.tsx:49` — **UI-A07 / P2：服务检测结果缺少异步播报落点**。检测结果更新的 health-parts 不在 aria-live/status/alert 范围，完成后也不移动焦点；保存区的 status 内容在检测期间仍是配置未修改。DOM/source 已确认，真实读屏行为仍待核。 建议：给检测完成摘要提供一个 polite 状态区域，保持焦点；不要让每一行和轮询同时重复播报。 [证据](../../artifacts/ui-audit-20261030-213145/edge-evidence/audit-diagnostic-repro-net-c8bf1-rd-and-result-announcements/network-busy.json)。

### apps/web/src/styles.css

- `apps/web/src/styles.css:73` — **UI-A08 / P2：工作台仍有多套未统一的输入规格**。同一工作台内，设置输入为 14px/40px，任务编辑约 14px/42.3px，服务与形象为 16px/45.2px。公共 ui-input 只被部分页面采用；40px 控件 token 没有成为统一业务表单规格。登录的 48px 是已确认的独立规格，不计入此问题。 建议：为标准/紧凑输入明确统一规格和边界；接入公共控件或统一基础样式，页面样式只控制布局。 [证据](../../artifacts/ui-audit-20261030-213145/browser-evidence/audit-whole-workbench-light-visual-and-control-inventory/inventory-light.json)。

### apps/web/src/components/SettingsPanel.tsx

- `apps/web/src/components/SettingsPanel.tsx:48` — **UI-A09 / P2：设置校验失败未聚焦首错字段**。工作区名称清空后点击保存，字段 aria-invalid=true 且已关联错误，但 activeElement 仍是“保存设置”按钮。 建议：校验失败后聚焦工作区名称，保留现有 inline error 和描述关联。 [证据](../../artifacts/ui-audit-20261030-213145/validation-evidence/audit-diagnostic-repro-settings-first-validation-focus/settings-error-focus.json)。

### apps/web/src/components/AuthPage.tsx

- `apps/web/src/components/AuthPage.tsx:239` — **UI-A11 / P3：表单元数据未完整统一**。auth-email/password/code 没有 name；邮箱/验证码未显式禁用拼写检查。服务/网络等技术输入也缺少完整 name/autocomplete 策略。当前标签与登录 autocomplete 已存在，不将其误报为无标签或不能填充。 建议：补全稳定字段名；保留 username/current-password/new-password/one-time-code，非账号技术字段按用途明确 autocomplete 和 spellcheck。 [证据](../../artifacts/ui-audit-20261030-213145/static-candidates.json)。

## 视觉建议（不当作硬性规则违规）

- **UI-V01** `apps/web/src/styles/account.css:10`：账号有限信息仍被 1.3fr/0.7fr 的全宽卡片拉长，身份、授权与登录缺少紧凑的阅读关系，刷新远离身份。保留统一外边距，收敛内部读数宽度，按身份→授权→会话组织；作为原账号页优化的继续方向。[宽屏账号截图](../../artifacts/ui-audit-20261030-213145/browser-evidence/audit-whole-workbench-light-visual-and-control-inventory/account-light-2560.png)。
- **UI-V02** `apps/web/src/components/MaterialWorkspace.tsx:183`、`apps/web/src/components/JobEditor.tsx:121`：760×560 首屏叠加页面标题、返回/切换、任务标题、元数据、状态、页签，实际编辑区到首屏底部才开始。操作可滚动到达，未归为不可达；建议短窗口采用更紧凑的详情头部。[审查快照](../../artifacts/ui-audit-20261030-213145/browser-evidence/audit-whole-workbench-light-visual-and-control-inventory/task-detail-light-760.png)。并行会话后来已调整详情导航，见后续字节说明；此旧截图不代表新导航视觉验收。
- **UI-V03** `apps/web/src/styles/channels.css:707`：形象输出区同时出现工作面边框、预览卡片边框和虚线占位边框，空态层次偏重。建议输出分区只保留必要边界，统一头像/横幅的标题、尺寸和操作关系。[深色形象截图](../../artifacts/ui-audit-20261030-213145/browser-evidence/audit-whole-workbench-dark-visual-and-control-inventory/branding-dark-1280.png)。

## 规则覆盖与适配

| 类别                      | 本次结果或边界                                                                                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 可访问性与焦点            | 已有主内容 skip link、表单标签、图标按钮名称、原生语义；首错/切页焦点与结果播报见 A05/A07/A09，装饰图标见 A12。真实读屏未验。                                           |
| 表单与反馈                | 登录有字段错误、首错聚焦、正确密码自动填充类型及粘贴；导航草稿使用原协调器。A01/A04/A11 待处理。没有把字段错误与任务持久故障混在一起。                                  |
| 动态与性能                | 公共 reduced-motion 覆盖，未发现 transition:all 或 GIF 反模式；任务每页 50、通知保留 30。处理历史见 A10；未宣称测出性能瓶颈。                                           |
| 排版与长内容              | 长中文标题、文件名和路径在样本尺寸无页面/主区域横溢出；同类控件规格 A08。V01–V03 为视觉判断。                                                                           |
| 图片                      | 3 个图片入口有 alt（任务缩略图为空 alt 属于装饰）；CSS 预留固定尺寸/比例，未仅因缺少 width/height 属性而宣称 CLS 缺陷。频道形象读取失败有重试，任务预览恢复缺口见 A13。 |
| 导航与状态                | 本地视图由既有控制器保留，原生操作通过 IPC 按钮执行；A02/A05/A06 待处理。没有强行要求桌面页签同步网页 URL。                                                             |
| 交互与滚动                | 原生拖动/双击有窗口按钮替代；菜单有键盘/Esc/离开关闭逻辑。独立 AI 模态背景滚动见 A03。                                                                                  |
| 主题与国际化              | 使用统一蓝色 token、color-scheme、显式 select 颜色及系统字体；日期使用 toLocale/Intl 链路。中文不机械套用英文 Title Case、引号或 & 规则。                               |
| SSR、字体/CDN与手机安全区 | 工程为 CSR Windows 桌面、系统字体与本地资源；SSR hydration、移动刘海和远程字体预加载不作为本轮缺陷。                                                                    |

未修改时禁用保存、运行时禁止改连接/目标、平台和发行方配置封装，均来自用户已确认要求；保留，不能为匹配通用网页建议而取消。登录的独立尺寸、桌面窗口按钮大小和公共工作台控件用途分别处理。

## 后续字节与验收边界

审查期间其他会话先更新 MaterialWorkspace.tsx、tasks.css 和对应测试，后续又更新设置页面、设置分区、版本读取与相关样式/装配。current-vs-audit-source.json 单列实际身份，later-source 保存观察到的新字节；本轮未覆盖，source 固定副本未变。详情 select 的焦点路径未变，A05 源码根因仍在；新导航已补齐的图标未计入 A12。V02 旧图不代表新导航视觉验收。

收口重新读取新版 NetworkSettings 与 SettingsPanel：A01 的放弃按钮已有 disabled={busy}，A12 涉及的设置标题图标也已有 aria-hidden，标记“并行已改、待复验”，不继续称为当前未修。A09 的校验分支仍只设置 validation，没有首错聚焦。新版设置页外观及新增功能不继承本轮截图/通过结论，也未在本次针对性复验。其他未改源码的发现仍按原证据保留。

真实原生关闭还需重点补核：账号备注草稿与全局关闭保护的联动、忙态停止后手动退出、原生文件选择和高 DPI。没有把这些未执行项记为通过或新确认缺陷。

## 建议整改顺序

1. 对并行已改的 A01/A12 补复验；修正 A02、A03，保证操作含义和页面反馈一致。
2. 修正错误与焦点：A04、A05、A06、A07、A09、A13；将对应复现转成正式防回归用例。
3. 统一业务表单规格 A08，再继续账号 V01、短窗口详情 V02、形象预览 V03；保留现有蓝色和全部真实业务能力。
4. 完成 A10/A11 等细节，再进行真实 WebView2/系统缩放和用户视觉验收。

以上为审查与后续建议，本轮没有实施这些整改，也没有提交、部署或打包。PM-003 的账号优化和全系统整改仍保留为下一步。工程/文档检查的实际结果见 artifacts/ui-audit-20261030-213145/verification.json。大型截图与源码副本不入 Git，交接应外部保管。

## 22:56 全部审查项整改与复验

用户授权“有问题的帮我全部修改或者优化”；继续 PM-20261030-003 / FEAT-0002。本节为当前整改结论，替代上文“整改待实施”的状态，不改写旧源码、失败样本和审查证据。A01–A13 均先记录 fixed，针对性验证后按**浏览器/DOM 与静态复核范围 closed**；真实读屏、Windows 系统缩放和原生能力不据此关闭。整体 UI 保持待用户视觉与原生验收。

### 修正清单

| 审查项 | 当前实现与可复验结果                                                                                                                                                              |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI-A01 | 保留并行 NetworkSettings 忙态锁；延迟网络保存时字段与放弃均禁用，提交成功才回读已保存值，没有“放弃后又保存”。                                                                     |
| UI-A02 | JobEditor 继续按钮禁用归档任务，执行入口再次防护；恢复后才能运行，Rust 最终校验不变。                                                                                             |
| UI-A03 | ConfirmationDialog 按文档计数管理页面滚动锁，保留原 overflow、补偿、位置；关闭释放并归还焦点。本机 AI 滚轮复验背景不移动，Esc/Tab/关闭恢复通过；其他确认忙态/焦点沿用完整回归。   |
| UI-A04 | 任务编辑和放弃清理临时操作错误；保存失败仍保留草稿，job.message 中真实任务故障不被清掉。                                                                                          |
| UI-A05 | 进入详情及前后切换聚焦标题，返回列表聚焦对应入口；轮询不重新聚焦，原筛选、选择、页码和滚动仍保留。                                                                                |
| UI-A06 | 独立 AI 明确区分读取中、读取失败、已确认未连接；失败保留刷新，不再把未知显示成等待授权。                                                                                          |
| UI-A07 | 检测完成在独立 polite/status 摘要中播报真实结果；只随用户检测完成更新，不让首次加载/轮询逐行重复播报。                                                                            |
| UI-A08 | 业务单行输入/选择共用 14px、40px，长文本高度按内容用途保留；认证页继续 48px/15px，复选框 16px 不混入字段高度。40 场景、136 次可见控件观测均为 14px，标准字段高 40px。             |
| UI-A09 | 保留并行 focusInvalid 修正；名称为空显式保存时聚焦首错并关联 inline error，草稿确认保存不抢背景焦点。                                                                             |
| UI-A10 | 处理记录每页最多 50 条；1000 条实际只渲染 50 li。阅读第 2 页时追加记录不移动当前内容，点击“查看最新记录”才回到最新页。                                                            |
| UI-A11 | 所有原生业务字段补稳定 name 与明确 autocomplete，认证保留 username/current-password/new-password/one-time-code；邮箱、验证码及技术标识关闭拼写检查。复选/单选不强加文本填充策略。 |
| UI-A12 | 有相邻文字的 Lucide 装饰图标显式隐藏；余下静态候选位于已有 aria-hidden 父容器，未机械误报。保留并行设置图标修正。                                                                 |
| UI-A13 | 封面/参考预览提供读取状态和当前种类的就地重试；仅重新读取文件，不调用生成/保存。读取失败恢复及切任务后的旧响应隔离通过。                                                          |

正式案例在 [桌面整改回归](../../tests/ui/ui-remediation.spec.ts)、[独立 AI 整改回归](../../tests/local-ai-ui/ui-remediation.spec.ts)；现有 account/settings/services/detail/components/workflow/layout 等继续覆盖成功、失败、草稿取消/保存/放弃、授权和退出保护。单项映射与 fixed→closed 记录：`remediation-status-fixed.json`、`remediation-status.json`、`status-events.json`。

### 视觉与并行取舍

- UI-V01：账号身份、授权与此设备登录合并为一个工作面，刷新置于身份区，期限分开，历史认领独立，反馈降为细行；保留独立退出。随后按 22:37 用户的新决定保留全宽、去重复头像，不恢复早期 1200px 限制。测试验证主内容左右边界一致、长邮箱换行、浅深与状态真实；宽度取舍见 [UI 规范](../ui-guidelines.md) 最新节。
- UI-V02：短窗口详情压缩页面标题/图标、元数据间距、任务说明和分区栏；760×560 页签底部小于 390px，详情导航仍直接可达。长标题允许自然换行，内容通过正常局部滚动到达。
- UI-V03：频道输出工作面保留素材标题、尺寸、真实图片/空态及出口，去除中间预览卡重复边框；不改变图片比例、手机安全区和生成确认。

最终截图从最新有效副本单独整理 24 张：任务列表、详情、频道形象、服务、常规设置、账号，各浅深及 1280/760。目录 `artifacts/ui-remediation-20261030-222512/screenshots`，每图来源和 SHA256 见 screenshots-manifest.json。另有 2560×1380、608×448、125% 浏览器放大/有效像素比例、长邮箱与标题、空态/未知态和减少动态的原始截图。人工复看宽屏账号、短窗详情、浅深服务、设置与形象区域，无确认的横向溢出；用户的审美接受仍单列。

### 输入身份与实际检查

本轮产物根 `artifacts/ui-remediation-20261030-222512`。无 Git 元数据，开工 before/ 与 before-sha256.json 为真实基线；保留其他会话设置、账号、侧栏和服务精修。首副本的测试脚本修订单列，不称原始 source-sha256 未变；source-tested-sha256.json 记录实际 114 项运行输入。

| 阶段              | 实际结果与范围                                                                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 定向首轮          | 9/11；两处脚本假设错误，分别为重复初始化读取与徽标补充文案。明确模拟恢复开关/完整状态后 11/11，旧失败日志保留。                                                                         |
| 首副本完整        | 114/114 UI，4.5 分钟；source-tested-sha256.json，full-ui.log。                                                                                                                          |
| 合并副本完整      | **115/115 UI，4.3 分钟**，含新增预览迟到响应；merged-source/ 与 merged-source-sha256.json / merged-adapters.json，merged-ui.log。                                                       |
| 最新服务/侧栏增量 | 再固定 final-source 118 输入，**44/44 相关 UI**，两端 Web 构建通过；final-ui.log、final-build-web.log、final-build-ai.log。                                                             |
| 最后侧栏字号      | 13→14px 仅一处 CSS 增量；latest-source 固定、**19/19** 相关回归和 Web 构建通过。另复制并行新增侧栏测试，**6/6** 通过，增加文件身份单列 latest-test-additions.json；不冒充全量重新通过。 |
| 工程检查          | 全仓 format:check 与 check:docs 的最终结果见 verification.json。Rust/契约/业务存储未改，不执行无关 Cargo 和业务后台测试。                                                               |

所有 Vite 适配仅隔离开发缓存；各轮端口 5208–5220 严格回环且不复用已有服务。未安装依赖、修改系统代理或停止其他进程。应用源码/用例/文档的最终哈希、与各固定副本的差异及维护归属见 after-sha256.json、change-manifest.json、current-vs-tested.json；不能把历史通过继承给后来共享字节。

本次重新抓取官方 web-design-guidelines 最新规则，并复核所有变更。静态原生字段无缺失 name，文本类无缺失 autocomplete；图标候选按父容器复核。大列表已有分页，预览图片已有 CSS 固定比例；Windows 侧栏动作、中文文案、未修改禁用保存等已确认差异继续保留，不引入网页路由或 SEO 改造。

原生只读 AX 本次确实读取到本项目 5197 的 Video Publisher WebView2 服务页和新状态节点；截图接口随后返回其他窗口，因此停止，不保存错窗、不进行真实账号检测、生成、授权、保存或数据操作。该 AX 证据仅证明加载与语义结构，**不证明原生视觉、系统 DPI、真实读屏、文件选择/剪贴板/关闭能力通过**。见 native-observation.json。交付为本地源码，无提交/推送/远端/安装包；大型 artifacts 需外部保管。

### 23:02 启动失败分支与最终身份补充

最后检查发现新增的读取状态在本机 AI bootstrap 失败分支仍停留 loading；已将该分支同步到 error，补充“握手失败→明确失败→手动刷新恢复”正式案例。固定 closing-source 共119输入（含并行新增侧栏测试），独立AI完整6/6及build:ai通过。该增量仅useControl与独立AI回归；桌面业务字节未改，最新Web构建仍归latest-source，差异在current-vs-tested.json。13项关闭范围包含此A06补充分支，不把115项旧全量继承给新AI代码。最终生产/用例与closing-source逐文件一致。

静态最终复核见closing-static-candidates.json和static-assessment.json；字段元数据齐全，4个剩余图标候选都有隐藏父容器。最终首版格式检查仅过程文档未整理，收口已统一后重跑；最终检查/真实字节见verification.json、after-sha256.json。原审查快照和各轮失败日志均保留。

### 23:11 最终合并身份复验

纠正23:02身份说明中的不完整判断：比较latest-source与closing-source后发现，同次捕获还包含并行服务页上下全宽、侧栏权限文案及相关测试增量，不能称“仅AI两文件变化、桌面字节未改”。不覆盖这些实现；以重新固定的**verified-source 119输入**为最终代码身份，包含最新账号定位修正。对此版本独立完成**30/30桌面相关UI（1.4分钟）**及build:web，覆盖本轮全部桌面整改、服务/诊断、侧栏与账号；本机AI与已通过6/6/build:ai的closing-source生产字节一致。另有账号定位修正3/3单列，未合成历史全量通过。

verified命令第一次将文件名被CLI的可变project参数吸收、未实际运行测试；改为--project=desktop后30项通过，原错误保留verified-command-error.log，不算产品失败。源码副本均保留，snapshot-integrity.json无漂移；最终current-vs-tested.json逐份比较，不将115项旧全量自动继承到新共享代码。

最终24张整理图中的任务/详情/形象/服务/账号来自verified-results；设置主面板字节未变，其图保留latest-results来源并注明之后侧栏文案独立复验。覆盖/来源/哈希见screenshots-manifest.json；服务最新截图为上下全宽工作面。最终format:check、check:docs、静态复核和当前字节收口汇总verification.json。13项浏览器/静态范围关闭；用户视觉、真实WebView2视觉/原生能力、系统缩放与真实读屏仍待验，范围不扩大。
