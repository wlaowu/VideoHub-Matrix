# 桌面端全量迁移至 shadcn/ui 组件体系

PM-20261211-001，2026-12-11，Antigravity，P1，工程范围已完成（待 Windows WebView2 真机视觉复看）。仓库 `/opt/VideoBuddy-YouTube`，分支 `feat/monorepo-release-2.0`，初始 HEAD `259386e`。`server/` 已先行完成管理台登录重构与 100% `shadcn/ui` 组件迁移并通过 `npm run test:server`，`desktop/` 历史冻结文档保持原字节。

## 需求与授权

- 用户确认将整个系统（服务端与桌面客户端）全面迁移至 `shadcn/ui` 组件体系（`Tailwind CSS v4` + `@radix-ui/*` 无头交互原语 + `class-variance-authority` + `clsx` + `tailwind-merge`），并明确批准三项约束：
  1. 先完成 `server/` 全量迁移并跑通测试，再实施 `desktop/` 迁移。
  2. 两端各自独立自包含（`desktop/` 不引用 `@videobuddy/platform-ui`）；`server/` 保留森林祖母绿主题，`desktop/` 严格保留既有皇家蓝品牌体系（`--brand: #3659d9`、深色 `#4264e3` / `#9bacff`、`40px` 控件高度、`8px` 控件圆角、`14px` 面板圆角）。
  3. 桌面 `DateField` 迁移至 `shadcn/ui` `Popover` + 日历与分段输入原语，继续保留 `@internationalized/date` 的纯 `YYYY-MM-DD` 无时区日历算术（不经 `JS Date` / `UTC` 转换），全部消费者完成迁移后移除 `react-aria-components`。

## 实施摘要

- **依赖与构建底座**：
  - 在 `desktop/package.json` 锁定安装 `@radix-ui/react-checkbox@1.4.4`、`@radix-ui/react-dialog@1.3.4`、`@radix-ui/react-dropdown-menu@2.2.4`、`@radix-ui/react-popover@1.3.4`、`@radix-ui/react-radio-group@1.5.4`、`@radix-ui/react-select@2.4.4`、`@radix-ui/react-slot@1.5.3`、`@radix-ui/react-switch@1.4.4`、`@radix-ui/react-tabs@1.2.4`、`@radix-ui/react-tooltip@1.4.4`、`class-variance-authority@0.7.1`、`clsx@2.1.1`、`tailwind-merge@3.7.3` 及开发依赖 `tailwindcss@4.3.5`、`@tailwindcss/vite@4.3.5`；卸载 `react-aria-components`，并确认 `@radix-ui/react-dismissable-layer` 与 `@radix-ui/react-focus-scope` 在锁文件中去重为单一实例。
  - 在 `apps/web/vite.config.ts` 与 `apps/local-ai/vite.config.ts` 接入 `@tailwindcss/vite`。
  - 在 `apps/web/src/styles.css` 建立 `@layer legacy, theme, base, components, utilities` 级联分层，将既有裸标签重置包裹入 `@layer legacy`，并通过 `@theme inline` 映射 `tokens.css` 皇家蓝设计令牌。
- **自包含 `shadcn/ui` 原语层与共享控件**：
  - 在 `apps/web/src/components/ui/primitives/` 新建 18 个自包含原语文件（`utils.ts`、`button.tsx`、`input.tsx`、`input-group.tsx`、`textarea.tsx`、`card.tsx`、`badge.tsx`、`alert.tsx`、`dialog.tsx`、`dropdown-menu.tsx`、`select.tsx`、`popover.tsx`、`tooltip.tsx`、`switch.tsx`、`checkbox.tsx`、`radio-group.tsx`、`tabs.tsx`、`table.tsx`），包含所属 `<dialog open>` 内部门户容器上下文（`PortalContainerContext`）及 CSS `zoom` 缩放浮层坐标补偿（`usePopperZoomFix`）。
  - 完成 `apps/web/src/components/ui/*`（`Button`、`Tooltip`、`Fields`、`NumberInput`、`Selection`、`Feedback`、`Layout`、`Select`、`DateField`、`ModelInput`、`index.ts`）、`ConfirmationDialog.tsx`、`WorkspaceAccount.tsx`、`MaterialWorkspace.tsx`、`UiShowcase.tsx` 迁移，删除 `ChoicePopup.tsx`。
- **业务页面与本机 AI 控制页全量覆盖**：
  - 清理 `apps/web/src/components/` 其余 29 个业务组件及 `apps/local-ai/src/components/ControlPage.tsx` 中的裸 `<button>`、`<input>`、`<select>`、`<textarea>`、`<dialog>`，经 AST/正则扫描确认 `server/` 与 `desktop/` 四棵前端源码树在 `primitives/` 之外的裸原生交互标签全部为 `0`。
  - 更新 [公共组件](../ui-components.md)、[控件依赖](../ui-control-dependencies.md) 及许可证文件（[Radix / shadcn / Tailwind MIT](../../tools/licenses/Radix-Shadcn-Tailwind-MIT.txt)、[cva Apache-2.0](../../tools/licenses/Class-Variance-Authority-Apache-2.0.txt)）。

## 验证记录（Linux 工作树）

- **文档与冻结字节校验**：`npm run check:docs` 通过（4599 项维护链接 0 错误，冻结历史文档 SHA-256 原字节未变）。
- **代码格式与双应用类型/生产构建**：`npm run format:check`、`npm run build:web`（`tsc --noEmit` + Vite 生产打包，模块数由 3152 降至 1953）、`npm run build:ai` 均通过。
- **桌面 Node 单测与契约检查**：`npm run test` 55 / 55 全部通过；仓根 `npm run check:contracts` 7 / 7 逐字节一致。
- **Playwright UI 自动化回归**：
  - 本机 AI 控制页 `npm run test:ui:ai`：**7 / 7 全部通过**。
  - 桌面主工作台 `npm run test:ui`（共 701 项）：**本轮 `shadcn/ui` 迁移范围 697 / 697 全部通过（零新增回归）**。单列 4 项与本轮无关的平台环境／历史基线项：
    1. `account.spec.ts:230`（1 项）：检查 Windows Microsoft Edge 专有 `password-reveal` UA Shadow DOM，Linux `google-chrome` 无此节点。
    2. `typography.spec.ts:110`（1 项）：检查 Windows 系统内置 `Segoe UI` 字形渲染，Linux 环境无此系统字体。
    3. `source-cleanup.spec.ts:1119, 1266`（2 项）：既有基线在 `2026-12-09`（`SourceCleanupTask.tsx:127`）已将按钮文案由“整理原素材”改为“用 AI 检查原简介”，与本轮未触碰文件一致。
- **服务端全量回归**：仓根 `npm run build:server` 与 `npm run test:server` 通过（共享契约 7/7、边界检查、Prettier、102 项单测、113 项 PostgreSQL + Playwright 集成测试全部通过）。
- **待真机单列项**：Windows 原生 WebView2 渲染与系统 DPI 缩放视觉由 Windows 工作树复看。
