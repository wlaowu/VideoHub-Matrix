# Plan B 管理台界面

按[产品设计总纲](产品设计总纲.md)与桌面共用业务术语、状态含义、数据口径和安全规则。管理台围绕频道、内容和时间组织信息，采用适中密度，为触摸、键盘、浏览器导航和长翻译留出空间。配色、控件和断点由 Web 独立维护。

**当前实现。** [Matrix 页面范围](../../../server/apps/frontend/src/matrix/web.ts)与[业务导航](../../../server/apps/frontend/src/matrix/navigation.ts)共同限定单个管理台。管理员默认到总览，运营成员到[只读日历](../../../server/apps/frontend/src/components/matrix/calendar.tsx)。显式日历链接仍按所选日期和视图打开。

[运营与采集](../../09-部署与运维/本地联调.md#工作站热加载)共用同一个 Next.js 应用。管理员在[采集页](../../../server/apps/frontend/src/components/matrix/collection.tsx)看本矩阵结果，测试样例明确标注模拟数据源。不得展示切换工作站、充值或模拟故障按钮。

「矩阵管理」提供工作站管理。「片源管理」包含博主归属、作品资源库。「采集管理」含采集原单、异常原单、消费统计、采集设置。「运营管理」含发布日历、成员与频道管理。「系统管理」提供事件记录。运营总览独立置顶，退出固定在身份栏。入口一律按原角色授权显示。

**定制目标。** 其余页面随业务迁移，`.vb-tray`、发布状态图标和频道权限流程按接入进度验收。参照[全系统设计方案](Plan-B-全系统设计方案.md)确定页面分工，在[状态图鉴](Plan-B-状态与场景.html)核对轮廓和术语。在[双端样例](Plan-B-双端样例.html)选择「Web 管理台」，可对照列表和日视图的改期结果。

## 主题在哪里生效

在独立的 Matrix 内容区根节点设置 `data-matrix-theme="emerald"`，深色沿用祖先的 `.dark`。[主题文件](../../../server/apps/frontend/src/components/matrix/ui/theme.css)定义画布、表面、焦点、选中和操作配色，局部映射已有日历筛选控件的颜色。主操作的前景与底色由公共组件配对。页面不在全局根节点切换业务主题，不手改控件内部变量。弹层若挂载到区域外，另核对主题继承和焦点返回。

## 页面如何复用组件

Matrix 业务页按[组件开发规范](组件开发规范.md)从 `@gitroom/frontend/components/matrix/ui` 导入控件。[公共入口](../../../server/apps/frontend/src/components/matrix/ui/index.ts)复用 [Postiz 表单库](../../../server/libraries/react-shared-libraries/src/form/)的 `Button`、`Input` 和 `Select`，并导出 `Table`、`TaskStatus`、`Pagination` 及其相关类型和翻译辅助函数。页面负责数据、权限、筛选和布局。控件缺少能力时先扩展公共组件并补测试，避免在页面复制实现或覆盖控件内部样式。

以媒体库工具栏为例，「选择」用默认按钮，「编辑器」用 `<Button variant="editor">`，「清除」用 `<Button secondary>`。编辑器颜色和键盘焦点由[公共按钮](../../../server/apps/frontend/src/components/matrix/ui/button.tsx)维护，页面只用 `mobile:hidden` 控制窄屏显隐。按钮请求中传 `loading`，同时阻止键盘和指针重复触发。公共字段关联翻译后的可点击标签、提示和错误。避免另传与可见标签不一致的 `aria-label`。

[媒体库](../../../server/apps/frontend/src/components/media/media.component.tsx)按文件名搜索用公共 `Input` 的 `search` 类型，名称与提示采用同一翻译。输入停顿后按有效条件直接查询第 1 页。两处素材列表共用[业务错误提示](../../../server/apps/frontend/src/components/media/media-load-error.tsx)，读取失败或响应结构错误提供重试，保留原查询与页码。只有获得有效的空列表才显示空库或未匹配。

### 导航、选择器与浮层

浅色模式使用白色侧栏和浅翡翠选中项。深色模式使用墨绿侧栏，文字、图标和焦点分别核验。宽窗可切至 72px 图标导航，切换后保留全部授权入口和可访问名称。窄屏导航为模态抽屉，进入确认时只允许顶层接管按键，关闭依次返回触发点。

单选通过公共 `Select`，以 `base-select` 定义实际展开层、选中勾、悬停、键盘焦点和长内容换行。列表数据保留原生表单标签、值和变更事件。在支持的浏览器中必须打开选项、定位、取消和确认；再检查禁选、滚动与窄屏边界。仅选值不算完成视觉验收。浏览器不支持标准自定义选择框时保留原输入能力并单列兼容性。对照见[实拍](../../ui-optimization/界面验收对照.html)。

### 表格与任务状态

- [管理员错误列表](../../../server/apps/frontend/src/components/admin/admin-errors.component.tsx)使用 [Table](../../../server/apps/frontend/src/components/matrix/ui/table.tsx)。传入说明内容的 `label`，宽列需要时指定 `minWidth`。页面提供 `thead`、`th scope="col"` 和 `tbody`。窄屏仅表格横向滚动，表外筛选、错误和分页可见。
- [TaskStatus](../../../server/apps/frontend/src/components/matrix/ui/task-status.tsx)按已确认的 `running`、`queued`、`paused`、`completed` 展示不同轮廓和译名。旧快照传 `stale`，保留原状态并标明「上次记录」。[真实组件示例](../../../scripts/ui/gallery/web.jsx)使用本地样本。正式任务数据待业务接入，发布结果另按平台回读展示。

### 统一分页

[Pagination](../../../server/apps/frontend/src/components/matrix/ui/pagination.tsx)只有一份实现。页面按操作需求选择变体，切换月份、日期或时间范围仍由日历控件处理。

- **标准型 `standard`。** [媒体库](../../../server/apps/frontend/src/components/media/media.component.tsx)与[第三方媒体库](../../../server/apps/frontend/src/components/third-parties/third-party.media-library.tsx)在超过一页时显示分页。用户可直接跳页，页数多时保留首尾和当前页附近的页码。视口宽度不超过 1025px 时沿用 [Postiz 移动断点](../../../server/apps/frontend/tailwind.config.cjs)，仅显示前后箭头与当前页 / 总页数。
- **紧凑型 `compact`。** [发布日历列表](../../../server/apps/frontend/src/components/launches/filters.tsx)和[管理员错误列表](../../../server/apps/frontend/src/components/admin/admin-errors.component.tsx)传 `variant="compact"`，只显示前后按钮和页码摘要，适合连续翻阅。[旧星标统计表](../../../server/apps/frontend/src/components/analytics/stars.table.component.tsx)也使用紧凑型，沿用 URL 的起始页 1 和排序参数，不计作新增路由。

两种变体共用以下约定。

1. 界面页码 `page` 和回调 `onChange` 从 1 开始。接口从 0 开始时，调用方传 `page={page + 1}`、`onChange={(next) => setPage(next - 1)}`。筛选变化后由页面重置页码并重新取数。
2. 已知总页数传 `totalPages`。未知时省略该值，按接口返回的 `hasNextPage` 决定能否向后翻，组件自动显示紧凑摘要。只有确认结果为空才传 `totalPages={0}`，此时显示 `0 / 0`，禁用前后按钮且不标记当前页。翻页请求中保留原分页并传 `disabled`。不要将加载期的缺省值当作空结果。焦点留在分页内，响应后优先回原按钮，边界时回当前页或可用方向。用户已移开则不抢回。
3. 用 `labels={paginationLabels(t)}` 接入现有翻译。分页导航与按钮须有可访问名称，有当前页时仅一个元素标记 `aria-current="page"`。首页的上一页和末页的下一页使用原生禁用状态，点击当前页不重复请求。系统强制颜色下用下划线标识当前页，用轮廓标识键盘焦点。

## 页面和视觉基准（定制目标）

- 浅色工作区采用翡翠 `#0e7857` 和白侧栏，深色使用 `#62d9b5` 及深石墨色背景。图标和字标沿用品牌蓝。侧栏宽 220px 或 200px，紧凑宽 72px，879px 及以下进入导航抽屉。左右顶栏底线同高，内容区与工具条共用水平边距。
- `.vb-tray` 承担单层卡片边界与轻阴影，内层卡片取消重复背景、边框和阴影。表格、配置页、弹层按需组合，避免为统一外观添加无业务意义的指标或标签。
- 工作区模块间距 16px，面板内边距 20px 并随断点收紧。面板圆角 12px，控件 8px，常规字段和操作高 38px，身份页 44px。选择行最少 36px，窄屏或粗指针 44px。未知值与零值分开，只有分母可用才画比例条。
- 离线 InterVariable 与 Noto Sans SC 排印正文，数字等宽对齐。页标题 24px，分区标题 16px，正文及导航 14px，辅助 13px，标记 12px。常规顶栏 60px。精细指针遇到高度不足 700px 的窗口，顶栏压缩到 48–56px，导航随可用高度调整。身份区与末项不得遮挡，触摸保留较大的目标。

## 状态、权限和反馈（定制目标）

- 亮绿 `#10b981` 与白色仅 2.54∶1，白底用作装饰。浅色主按钮用深绿 `#0e7857` 配白字，约 5.46∶1。深色可用亮绿配墨绿 `#10251c`，约 6.35∶1。按悬停、选中、禁用提示和实际叠色核对[对比度](Plan-B-评审建议.md)。主操作、分类色和完成态分别表达，链接和键盘焦点须有独立可见提示。
- 主状态使用 16px 语义图标加文字，详情和列表含义一致。明确区别上传中波形、回执待核对文件放大镜、已定时时钟、改期待核对日历问号、未生效圆叹号与已发布地球勾。进度走满只说明对应步骤传完。
- [发布日历](../../01-六阶段方案/依据/VideoHub-Phase5.md#多频道发布日历)是统一入口，列表内通过「发布记录」回查历史。首次打开显示今天的日视图，后续恢复上次视图。频道、封面、标题、定时与异常同屏。展示时区与频道时区不同时并列日期和时间，名额按频道当地日计算。拖拽提供键盘可达的手动改期。已公开不提供拖动重发。
- [Q10 方案 A](../../05-技术架构/03-服务端架构/postiz.md#发布日历与时间规则)要求月视图与实际显示日期一致。夏令时缺失时段不可选，重复时段用偏移区分，同一条记录只落格一次。发布记录分开显示计划和核实的实际公开时间，过期异常仍可按权限查询。
- 铃铛显示本人有权查看的未读总数。最近 10 条仅预览，计数或列表读取失败单独显示重试。用 Tab 聚焦，回车或空格打开，Esc 关闭并返回焦点。
- 改期提交后保留原时刻，另标拟改时刻和原定时仍可能生效。回读原视频确认后更新卡片，明确未生效则保留原时刻和申请记录。撤销未确认的逐条提示仍可能公开。记录过长时按时间展开，风险保留在首屏。
- 先按矩阵和频道权限过滤，再渲染搜索结果、计数、日历、通知和详情。无权查看的占用项只显示「已占用」。交接后同时验证旧链接、权限变化和缓存。批量调整预览影响范围，逐项反馈结果。

## 验收

- 修改分页时运行[组件测试](../../../server/scripts/ui-components.test.mjs)，在开放页面及其余调用方的隔离场景核对请求页码、筛选重置、首尾边界、加载焦点和空结果，旧统计表另验 URL 与排序。多来源按[分页数据要求](通用交互与数据规范.md)核对总量及跨页 ID，组件通过不代表提供方数据完整。用 Tab、Enter 和空格检查操作与焦点，在浅色、深色及系统强制颜色下核对窄屏折叠。
- 按[UI 质量验收规范](UI质量验收规范.md)分别核对 Matrix 区域和外层 Postiz。对受影响界面执行 Vercel `web-design-guidelines` 检查，核对 2560×1392 @1x 原生像素、窄窗和多主题截图，覆盖实际交互、键盘焦点和失败反馈。使用脱敏数据，截图不得含密钥、令牌或凭据。
