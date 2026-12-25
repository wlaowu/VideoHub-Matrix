# 公共组件维护

2026-12-11（PM-20261211-001），桌面端（`apps/web` 与 `apps/local-ai`）全面迁移至自包含 `shadcn/ui` 组件体系（`Tailwind CSS v4` + `@radix-ui/*` 原语 + `cva` + `clsx` + `tailwind-merge`）。基础原语位于 `apps/web/src/components/ui/primitives/`，对外公共契约继续由 [components/ui/index.ts](../apps/web/src/components/ui/index.ts) 导出，保留皇家蓝品牌 token、`40px` 控件高度、`8px` 控件圆角与 `14px` 面板圆角；移除 `ChoicePopup.tsx` 与 `react-aria-components`，除 `primitives/` 外业务页面与共享组件不再保留裸原生交互标签。见[WORK](worklog/WORK-20261211-shadcn-ui-migration.md)与[控件依赖](ui-control-dependencies.md)。

2026-11-04，ConfirmationDialog增加可选`returnFocus`元素，用于异步请求禁用触发按钮后展示的通知。关闭时核对元素仍连接，普通调用沿原默认焦点归还。发布文案失败采用单一通知弹框，原草稿、失败结果与刷新保持。见[BUG-0039](bugs/BUG-0039-publication-feedback-duplicate.md)。

2026-11-03当前展示扩展：PageHeader可选`variant="toolbar"`仅用于详情，默认page及原compact保持；JobActivity可选`presentation="summary"`保持真实进度/计时/暂停恢复，附加步骤展开，原compact不变。BrandLoadingMark复用权威Logo四格opacity，减少动态静态显示。见[页面模式](ui-guide/page-patterns.md) / [VER-0029](verification/VER-0029-ui-layout-polish.md)。

统一入口：[components/ui/index.ts](../apps/web/src/components/ui/index.ts)。开发时打开 [组件预览](http://127.0.0.1:5197/__ui)，也可先运行 `npm.cmd run dev:web`；桌面继续使用 `npm.cmd run dev`。预览只在 Vite 开发模式提供，生产构建移除预览模块；不增加登录入口或业务能力。

参照用户指定的 `http://127.0.0.1:5186/__ui` 的状态覆盖方式，保留 Publisher 的蓝色、Inter + Noto Sans SC 字体和现有交互。源码与验证记录见 [WORK](worklog/WORK-20261030-210615-shared-ui.md)。这套组件属于本项目 React UI，不是另一个 npm 包或运行时服务。

## 当前组件

| 组件                                         | 用途与边界                                                                                                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Button / IconButton                          | 主、次、轻量、危险操作；默认 type=button，表单提交须显式 type=submit。busy 禁用防重复操作；IconButton 必填 label。                                                                               |
| Field / TextField / PasswordField / TextArea | 必填 label，自动生成或接受稳定 id；hint/error 分别关联描述，保留调用方 aria-describedby、ref、原生属性和事件。错误由所属表单校验，不内置业务规则。                                               |
| Toggle                                       | 原生 checkbox 的 switch 语义，支持 Space、disabled、受控 checked 和原生 change 事件；不负责保存。                                                                                                |
| Segmented                                    | 类型化 options 和 value；普通按钮组，Tab 可达，方向键、Home/End 切换并聚焦，跳过禁用项。                                                                                                         |
| Notice / StatusLabel / LoadingState          | 状态带文字和图标。静态 Notice 默认不播报，错误默认 alert，可用 announce 显式控制；LoadingState 使用 status。不要将轮询的每个标签都做成 live region。                                             |
| Card / EmptyState                            | 标题/说明/操作与内容布局；空态的下一步由调用方提供，不推断成功或生成假数据。                                                                                                                     |
| Pagination                                   | 调用方提供 page/pageSize/total/onChange，负责筛选、请求和状态身份。pageSize 是正安全整数、total 是非负安全整数；无效数字拒绝呈现。空列表禁用所有翻页，越界 page 按最后一页展示，不自动写回状态。 |
| PageHeader / ConfirmationDialog              | 重导出现有实现，原路径兼容；不复制第二套。确认框仍由调用方持有 busy、失败、草稿、关闭与异步操作。                                                                                                |

当前应用设置复用 `Card`、`Segmented` 和 `TextField`。外观即时持久化，网络代理保留显式保存、失败重试和离开前的草稿确认。[ApplicationSettings](../apps/web/src/components/ApplicationSettings.tsx)

## 使用方式

```tsx
import { Button, TextField } from './ui';

<TextField
  label="服务代理"
  value={proxy}
  onChange={(event) => setProxy(event.target.value)}
  hint="支持 HTTP / HTTPS 地址。"
  error={validation}
/>;
<Button type="submit" variant="primary" busy={busy} busyLabel="正在保存…" disabled={!dirty}>
  保存网络设置
</Button>;
```

从页面现有相对位置调整 import；不要从另一工程引用组件。`components/ui/index.ts` 加载 [controls.css](../apps/web/src/styles/controls.css)，基础元素继续共用 [styles.css](../apps/web/src/styles.css)，已有标题/分段/确认框布局来自应用的 shell 样式。主题唯一来源是 [tokens.css](../apps/web/src/styles/tokens.css)：40px 控件、8px 控件圆角、14px 面板圆角；页面 CSS 只负责布局，不另写基础按钮/字段颜色。

2026-12-11 全量升级至 `shadcn/ui` 原语体系（取代 2026-11-03 的 React Aria / ChoicePopup 实现，外部调用契约保持不变）：

- Select（含 label/hint/error）和 SelectControl（保留页面已有标签与布局）基于 `primitives/select`（`@radix-ui/react-select`）。value/defaultValue 为原字符串（空串通过内部哨兵双向映射，表单提交由隐藏 `Input` 保持原始空串），onValueChange 直接传原值；option 声明只作为数据读取。空值、禁用项和复合身份保持精确对应。方向键、Home/End 同步切换焦点并跳过禁用项，Tab 关闭弹层后从触发器按序移动。
- DateField 基于 `primitives/popover` 与中文分段 `spinbutton` 输入 + 日历网格，结合 `@internationalized/date` 纯无时区日历运算，支持键盘、月份导航、闰日、今天及清除。对外只接收有效 YYYY-MM-DD 或空串；不经 JS Date/UTC 转换，不给旧业务增加时间字段。
- ModelInput 基于 `primitives/popover` + `primitives/input`，为允许自由填写的建议框；不得把未知模型替换成第一项，异步诊断更新不覆盖输入。
- NumberInput/NumberField 基于 `primitives/input` 与 `primitives/button`，显示统一减/加操作，仍保留 number 输入的 min/max/step 与原始字符串草稿。不会在失焦时自动裁剪或修正手输内容。
- CheckboxInput / RadioInput / SwitchInput 封装于 `primitives/checkbox`、`primitives/radio-group`、`primitives/switch`，保留标准 input、checked/indeterminate/disabled 语义与共用外观；已有 Toggle 和同步开关仍使用各自统一轨道。
- ConfirmationDialog 基于 `primitives/dialog`（`@radix-ui/react-dialog`），渲染受控 `<dialog open>` 并通过 `PortalContainerContext` 将内部浮层门户挂载至当前对话框内；Esc 先关闭内层浮层，再关闭对话框，忙态锁定与 `returnFocus` / 初始焦点归还保持一致。系统文件/目录选择器维持系统能力。

版本、许可证和原包 SHA256 见[控件依赖](ui-control-dependencies.md)，入口及验收见[VER-0027](verification/VER-0027-custom-controls.md)。

## 预览与验证

[UiShowcase](../apps/web/src/preview/UiShowcase.tsx) 在入口的 DEV 条件下懒加载，不挂载 PublisherApp，不读写用户设置、不发送 IPC。主题只修改本页根属性，离开时恢复；示例确认中的 1.5 秒等待明确用于演示，失败保留输入，可取消失败模拟并重试。不要把合成数据、等待或成功文案复制进生产业务。

`npm.cmd run test:ui -- --config playwright.components.config.ts components.spec.ts` 使用独立回环端口 5201，冲突直接退出，不复用或结束现存服务。省略末尾文件名可执行完整 UI 回归。新增组件同时补预览所需状态；按交互覆盖键盘、焦点、关闭与忙态，按布局覆盖长中文、608/760/1280/2560、浅深主题、减少动态和 125% 浏览器放大。真实 WebView2/Windows 系统缩放单列验证，不把浏览器检查当作原生通过。

本轮需求与结果沿用 [FEAT-0002](features/FEAT-0002-desktop-ui.md)、[PM-20261030-003](project/tasks.md)，详细结果见 [VER-0015](verification/VER-0015-shared-ui.md)。大型截图和字节清单放 artifacts，须另行保管，未纳入源码交付。

## 审查整改补充（2026-10-30）

TextField/TextArea/Select默认name跟随稳定id、非认证autocomplete=off，调用方可显式传name/autoComplete覆盖；业务调用优先给语义id/name，认证明确传username/current-password/new-password/one-time-code。图标由等效文字容器隐藏。PageHeader新增可选headingRef与compact，只协调焦点落点及短窗外观，不持有导航状态。ConfirmationDialog统一管理文档级滚动锁计数及恢复，不新增业务控制器。JobEditor复用现有Pagination分段处理记录，不把业务存储迁入公共组件。验收见[VER-0016](verification/VER-0016-system-ui-audit.md)。

## 2026-11-03 补充提示与精细排版

总体基准见[桌面UI指引](ui-guide/README.md)。Tooltip基于当前React Aria 1.22.1的公开Focusable/Tooltip/TooltipTrigger，不增加依赖；只包装原生button触发器，不添加影响网格/侧栏/表格的布局节点。Button/IconButton的title参数转为统一提示，原type、ref、disabled/busy、事件和已有aria-describedby保持；补充信息在hover/键盘focus显示，首次真实鼠标进入可用，Esc先收提示，滚动和卸载清理。

内容放在所属native dialog顶层，长文本受视口约束；重要错误、禁用原因与操作仍在页面。静态文本不因此增加Tab停靠点，正文/邮箱不套技术字体。调用方不要重新向内部子元素加原生title造成两套提示。

React Aria公开render扩展用于保持提示ID与原描述关联，门户与当前ChoicePopup采用相同的所属dialog策略。升级依赖时复验最初鼠标进入、焦点描述、Esc默认动作、滚动关闭、取消归焦和原事件；不能只做类型检查。新技术文本采用--font-family-mono/.ui-technical-text、translate=no和完整选择，数字比较按场景tabular-nums。规则/差异及证据见[对照](ui-guide/platform-comparison-20261103.md)和[WORK](worklog/WORK-20261103-ui-refinement.md)。

## 2026-11-03 Card媒体布局能力

资源卡片统一组件整改续接PM-20261101-001 / FEAT-0006。现有Card增加className、titleAs（h2/h3）、density（default/compact）和flush。默认调用仍采用h2标题、说明、操作及ui-card-body；flush直接组合子内容，compact采用14px/1.6标题与16px信息边距，flush与compact组合标题区为12px 16px且无底线。媒体封面、信息顺序和操作区由业务组件组合，基础边框、背景、圆角及阴影由公共Card维护。

ResourceVideoCard采用Card、Button和IconButton，公共预览增加紧凑卡片。媒体来源与详情共用useResourceSource，负责取消、忙态、拒绝、404及迟到保护。分页位置由资源页布局控制，与卡片相隔36px。当前字节和默认兼容回归见[VER-0025](verification/VER-0025-resource-library.md)。

## 2026-11-04 关闭式只读详情

公共ConfirmationDialog的confirm回调可省略。提供confirm或formId时显示原确认/提交操作；省略时保留关闭、Esc、焦点循环与归还。资源详情采用此模式，业务请求的取消与失效由原hook管理。统一资源卡片仅组合静态封面、内容信息及右对齐详情按钮。来源专用前端hook及无调用方入口已移除。验收见[VER-0025](verification/VER-0025-resource-library.md)。

## 2026-11-04 排名徽标

RankBadge从公共ui入口导出，接收服务器校验后的正整数rank。采用platform同款Trophy图标与金银铜配色，前三名图标加补零序号，第四名起普通补零数字。role=img及完整第N名可访问名称提供名次，装饰图标和视觉数字对辅助技术隐藏，非动态live状态。浅深样式由独立rank-badge.css维护，资源页面只安排位置，组件预览包含1/2/3/4/23。来源两项SHA归artifacts/resource-card-rank-20261104/platform-reference.json，平台card背景token映射到本产品surface。
