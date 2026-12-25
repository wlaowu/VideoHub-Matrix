# @videobuddy/platform-ui

[UI 开发指引](../../docs/ui-guide/README.md) 说明设计、组件职责、实际样式验证及审核流程；[项目配置](../../docs/ui-guide/projects/videobuddy-platform.md) 登记当前参数、有效决定和检查前提。新提炼的通用条目保留待审状态，不替代本包现有兼容约束。

平台管理台专用的内部 UI 模块，包含控件、主题、品牌与基础样式。源码保留在 `packages/ui`，仅由本仓的 `apps/admin-web` 使用；不向桌面端导出，不与桌面 UI 联动版本。

平台页面继续复用这里的唯一实现，页面只安排业务布局。修改后运行 `npm run ui:check`、构建及受影响浏览器回归；同仓依赖和锁文件保持一致。不要加入媒体任务、Tauri、桌面运行时或数据库业务。

设置工作区可组合 `TabsTrigger description`、`FormSection layout="stacked" density="compact"` 和 `SettingsSection density="compact"`；不传新参数时保留原布局。资源卡片使用 `Card density="compact" flush selected`，选中视觉由公共样式维护，选择状态和辅助名称仍由调用方管理。`/__ui` 提供默认与紧凑模式示例；`scripts/test-resource-console-ci.mjs` 检查参数组合的实际样式与键盘交互。

桌面端独立维护自己的界面；两端通过平台 HTTP API 通信，见 [仓库职责](../../docs/repository-split.md)。旧 UI 归档只是历史证据，不作为本模块发布入口。

公共字体由 styles/fonts.css 统一加载，英文、数字与代码采用 Fira Code SemiBold 600，中文采用 Noto Sans SC，矢量字标独立。来源、SIL OFL 许可证、分片清单与维护方式见 [字体资产说明](src/assets/fonts/README.md)。业务页面不另建字体加载器或外部 CDN 引用。

页签在自身区域横向滚动，保留标签可读性、键盘聚焦及关联面板；不会因标签较多撑宽所在工作区。

`FormSection` 的 `description` 可省略；省略时不渲染说明段落。用于标题和字段标签已足以说明用途的分区；保留其他调用的既有说明与布局。不要传空节点来制造分区留白。

Tooltip／TooltipProvider 为补充文本提示的唯一实现。content 接收文本，overflowOnly 用于截断标题；保留既有语义和操作入口。Button、StatusLabel 的 title 参数使用同一实现；不要在 Button asChild 与链接之间插入 Tooltip。提示与图表浮层共用公共外观，浮层须覆盖主题、长文本、键盘、顶层及取消场景。

MetricCard可通过可选className参与业务网格布局（例如大数跨列）；默认、inline和compact外观仍由公共组件维护，页面不通过该参数覆盖控件皮肤。

MetricCard的可选appearance="plain"用于业务网格：去掉卡片底色、边界与内边距，由父网格维护换行后的一致列线；card／inline及默认密度继续兼容。
