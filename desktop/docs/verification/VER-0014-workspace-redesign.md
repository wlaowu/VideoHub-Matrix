# VER-0014 登录后工作台重构

## 2026-10-31 00:20 全 App 统一精修：详情展开失衡修正

详情保留左封面右文案，将剧情/创意双字段、AI操作与保存/任务底栏移到全宽独立行；刷新放预览标题旁、媒体操作分组，底栏自然滚动。一个表单/原草稿，无自动保存；所有原确认、锁定、失败保留输入及导航行为保留。同步短窗首条任务与筛选、服务/常规字段对齐、模块语义图标、40px/14px页面主操作、频道编辑/预览40/60及统一16:9/760px预览边界、网络编辑/状态分栏。

最终完整报告为verified-results.json / verified-ui.log：closing-source固定161输入（含并行品牌引用的既有native资源），完整127/127桌面UI通过，无跳过或测试自动重试通过；当前输入与副本逐文件一致。覆盖2560/1280/760/608、浅深主题、短窗、长标题/路径、空/有图/失败预览、展开收起留稿、保存失败/重试、放弃/导航、上传确认、任务锁定、焦点及125%浏览器缩放。当前与final-source生产字节的类型/Web构建、Node5及格式通过；closing-source仅品牌测试变化，生产相同。额外静态比对5个维护组件的84个JSX事件表达式与基线一致，见event-preservation.json；该检查不替代业务回归。

保留所有失败：首次定向2/6（服务旧窄窗key-label覆盖导致真实8px错位，修正；两帧resize焦点尚未稳定导致测试读取错时，改为等待已有RAF并保留几何断言）；第二轮及candidate定向均6/6。candidate完整120/123，旧空预览≤220px断言与批准新设计冲突2项，改成16:9/最大宽度并新增空/加载态等值断言，业务断言不变；另1项为并行Logo原始像素差异。merged-source缺新品牌组件的外部SVG依赖，主动停止自有测试，改冻结包含icons。final-source定向13/15，2项为并行登录Logo样例的透明背景/分数像素裁切问题，保留报告；closing-source接入该会话修正后的样例，阈值不变。closing完整126/127，唯一失败发生在页面启动等待发布频道入口超时，尚未进入布局断言；开启追踪的同字节单项复现1/1且页面/网络错误为空，未复现、原因尚未确定。为排除整套运行上下文影响，在相同closing字节开启失败追踪再次完整运行，verified-results最终127/127独立通过。不把历史失败或分次结果合算通过。

实际Windows原生窗口和系统DPI未通过本轮验收：computer-use按真实项目路径/标题只读获取窗口时返回了错误画面，随即停止该路径，未激活/点击/关闭/重启窗口；浏览器模拟不替代原生。用户视觉接受仍待核对。未改Rust/IPC/业务规则/真实用户数据，未提交、推送或打包发布。

最新效果：[详情展开与统一底栏](../../artifacts/ui-polish-20261030-2345/screenshots/detail-expanded-wide.png)、[详情1280](../../artifacts/ui-polish-20261030-2345/screenshots/detail-desktop.png)、[深色短窗](../../artifacts/ui-polish-20261030-2345/screenshots/detail-short-dark.png)、[608底栏](../../artifacts/ui-polish-20261030-2345/screenshots/detail-narrow-footer.png)、[760首屏](../../artifacts/ui-polish-20261030-2345/screenshots/workbench-short.png)、[服务对齐](../../artifacts/ui-polish-20261030-2345/screenshots/services-desktop.png)、[网络分栏](../../artifacts/ui-polish-20261030-2345/screenshots/network-desktop.png)、[频道40/60](../../artifacts/ui-polish-20261030-2345/screenshots/branding-wide.png)。均为隔离浏览器与合成数据。

证据目录artifacts/ui-polish-20261030-2345：before/after、12文件change-manifest.json/source.patch、各阶段输入/适配哈希、closing-source-results.json/closing-ui.log、current-vs-verified.json、screenshots.json和最终verification.json。此轮只维护12文件；BrandLockup/auth/shell/品牌测试来自并行[品牌补修WORK](../worklog/WORK-20261030-2342-brand-consistency.md)，保留其归属。大型证据位于Git排除的artifacts，交接时需独立保管。状态：源码及浏览器验证完成，待用户视觉/真实原生；恢复入口见[WORK](../worklog/WORK-20261030-105900-desktop-ui.md)。

## 2026-10-30 23:04 最终：服务上下全宽工作面

用户否定22:52的左右三卡片后，服务页重新改为上下布局：上方配置全宽，接入方式/地址/密钥宽窗同排，模型另排；下方统一检测工作面内部区分可用性/生成记录与连接环境。按钮与各自标题同行，检查数并入真实检测时间，窄窗逐级堆叠。减少重复分节标题及边框，保留全部原字段、帮助、API/时间、历史订阅、导入/清密钥、保存/草稿/失败/忙态及并行修正。设置四页/账号全宽、去树线和重复头像继续保留。**此前三卡片未获用户视觉接受，旧通过仅作功能证据。**

最新redesign-snapshot固定106输入，14项中13项通过；唯一失败为账号正文与新侧栏同名“管理员授权”导致测试严格定位歧义。限定main后verified-snapshot补验1/1，生产字节完全相同，仅该测试两处定位修改；不称单次14/14。当前/最终副本Web类型与构建通过；格式/链接实测见verification.json。范围含服务读写失败留稿/重开、导入/历史订阅、清密钥、检测/模型、结果组合及不同状态分开、设置/账号浅深/宽窄/期限和无意外业务写入。额外验证上下/同宽几何和所有动作在视口内可达；125%为浏览器放大，真实Windows缩放待验。

最新[宽屏效果](../../artifacts/settings-spread-20261030-2235/screenshots/services-final-wide.png)、[桌面效果](../../artifacts/settings-spread-20261030-2235/screenshots/services-final-desktop.png)、[窄窗深色](../../artifacts/settings-spread-20261030-2235/screenshots/services-final-narrow-dark.png)、[125%](../../artifacts/settings-spread-20261030-2235/screenshots/services-final-125.png)。证据同一artifacts目录：rejected-layout/和摘要、redesign-snapshot及redesign-ui.json/log、verified-snapshot及verified-ui.json/log、redesign-vs-verified.json、11文件change-manifest.json/source.patch/after、current-vs-source.json和verification.json。截图为合成身份/服务/路径，未调用真实业务。真实WebView2/系统缩放及用户视觉接受仍待核对，未改Rust/真实用户数据/后台或提交发布。

## 2026-10-30 设置四页精简与账号合并布局

收口时共享 shell.css 另有底部账号字号13→14的并行改动，完整文件不继承矩阵结论；本轮移除分隔的 .sidebar-settings 片段 SHA 与验收副本相同，其余维护/集成文件仍匹配。实际后续差异及 sidebar-identity 测试边界见 verification.json，没有回退共享文件。

按最新截图续接 PM-003 / FEAT-0002：取消主导航与应用设置之间的线和额外间距；四个设置页直接以实际分区作为唯一页面标题，移除卡片内重复标题、同义说明与主题示意，保留字段限制、保存含义及真实反馈。账号合为一个身份面板，授权与当前登录并列，独立显示两种期限；未知、离线、暂停、管理员、工作区与本机记录、刷新/历史认领继续用原数据与回调。保留并行后续的铺开、去树线/重复头像，以及公共 Button/失败聚焦增量，没有回退其他工作。

人工复核发现短窗保存栏遮挡字段，已改为随页面滚动，并补充实际外观控件在底栏之前、字段完整可见的检查。最新 current-snapshot **2/2** 浅深矩阵通过，覆盖四设置页和账号的 2560/1280/760/608/125%、单一标题、导航间距、两种日期及浏览操作零业务写入；当前 Web 类型/构建和 Node 5 通过，格式/文档实际结果见 verification.json。此前针对 **31/31** 覆盖保存/草稿/失败/取消、代理直连、复制与版本、忙态及账号/权限/认领；旧阶段完整 **100/100** 只对应其自身字节。

改为非固定底栏后的 final-snapshot 完整 **108/109**，唯一失败是并行新增封面读取样例在 StrictMode 重复读取时按计数提前返回成功，未出现所断言的失败反馈。当前修订用显式恢复标志；同一冻结生产实现上复验该修订 **1/1 通过**，执行前后测试 SHA 不变，严格失败/重试/只读断言保留。旧完整报告不覆盖，不把分次通过称作单次全量通过；当前并行审查/服务页后续字节单独验收。

开工 bytes-2026-10-30T14-23-47.173Z；本轮证据 artifacts/settings-account-concise-20261030-2224 含初期114/后续116输入快照、开工与最终10文件 SHA/副本、当前对照、各次报告与截图、构建/检查日志及 verification.json，原来源71文件不变。测试中邮箱、路径、2099/2100期限、9.8.7版本均为合成样例；实际运行版本仍由 Tauri 读取，失败保持未知。源码与针对验证完成，待用户视觉和真实 WebView2/Windows 缩放、剪贴板/版本/目录选择核对。本轮没有控制日常窗口、访问凭据、修改 Rust/IPC 或执行真实授权/生成/发布；artifacts 排除于 Git，交接需外部保管。

[常规](../../artifacts/settings-account-concise-20261030-2224/screenshots/general-light.png) / [保存位置](../../artifacts/settings-account-concise-20261030-2224/screenshots/storage-light.png) / [网络](../../artifacts/settings-account-concise-20261030-2224/screenshots/network-light.png) / [关于](../../artifacts/settings-account-concise-20261030-2224/screenshots/about-known-version.png) / [账号](../../artifacts/settings-account-concise-20261030-2224/screenshots/account-light.png) / [短窗深色](../../artifacts/settings-account-concise-20261030-2224/screenshots/general-dark-short.png)。

## 2026-10-30 22:52 设置/账号全宽、去重复图形与服务布局

按用户最新截图纠正：**四设置页和账号铺满统一主内容宽度**，移除960px/1200px上限；宽容器中名称/主题、版本/平台并排，窄容器堆叠。**侧栏树状竖线/支线移除，账号卡片重复UserRound移除**，保留原导航/选中态、页面标题图标、邮箱/连接和所有授权/登录事实。保留并行四页精简与账号合并布局，不回退为早期大标题/主题示意。

服务连接改为自然高度的配置面板与独立状态/环境结果区，消除左侧等高大空白；收紧重复标题、装饰和间距，复用公共Button/ui-input；相同状态/相同说明的检查项合并展示全部名称，任一不同分别呈现。保留两类检测、真实时间/最近生成、模型候选、失败焦点/结果播报及历史订阅/导入/清密钥/忙态/草稿全部语义。宽窗两列、1180以下配置在前诊断并排、850以下单列。

**最新14/14合并相关浏览器UI通过，当前/固定副本Web类型与构建通过**。最新105输入逐项与当前一致，10维护文件前后身份和补丁保留。设置/账号阶段31/31另列；未宣称最新全系统全量通过，未继承并行审查或早期97/114项结果。针对性覆盖2560/1280/760/608、浅深/125%浏览器放大、所有关键按钮可达、面板两侧精确对齐、无树线/重复头像、长邮箱/路径、登录与授权期限分开、无无故写入；原服务保存失败留稿/轮询焦点/重开、导入失败重试及成功、历史订阅仅成功切换、密钥确认与独立检测/模型列表仍通过。结果相同只显示一次，相同原因但状态不同仍显示两条，断言保留全部项目。

证据artifacts/settings-spread-20261030-2235：before-sha256.json/before、acceptance-snapshot及ui.json/log（31）、services-snapshot及services-ui.json/log（14）、current-vs-source.json、change-manifest.json/source.patch/after、verification.json。已查看[设置全宽](../../artifacts/settings-spread-20261030-2235/screenshots/settings-wide.png)、[账号全宽](../../artifacts/settings-spread-20261030-2235/screenshots/account-wide.png)、[服务宽屏](../../artifacts/settings-spread-20261030-2235/screenshots/services-wide.png)、[服务桌面](../../artifacts/settings-spread-20261030-2235/screenshots/services-desktop.png)、[服务窄窗深色](../../artifacts/settings-spread-20261030-2235/screenshots/services-narrow-dark.png)、[125%](../../artifacts/settings-spread-20261030-2235/screenshots/services-125.png)。截图为合成身份/目录/服务/日期；关于无版本图专门呈现模拟读取失败，不代表真实运行版本结论。原始71/71哈希不变。

真实WebView2/Windows缩放和用户视觉接受待验，浏览器模拟不证明真实服务/磁盘/进程。未修改Rust/业务规则/真实配置/用户数据，未重启日常窗口或后台，无提交/推送/发布；artifacts需外部保管。最终格式/本地链接结果在verification.json。

## 2026-10-30 22:16 侧栏图标、设置四页与四子菜单

沿用PM-003 / FEAT-0002。九处侧栏图标统一20px/1.75描边并按语义区分，设置父级与主业务分隔；四子菜单重做缩进、连接线和选中态，紧凑侧栏时提供正文2×2或1×4入口，同一导航/草稿协调。四页采用统一分区标题和设置行：工作台名/主题与小预览、目录/长路径与操作反馈、代理/直连草稿、动态版本/基本信息。均使用原状态和保存API，新增复制只在剪贴板成功后反馈，失败可重试。关于版本不再写死；缺工作区时保持未知并禁用相应操作。

**最新13/13相关浏览器UI通过**，当前与固定副本Web类型/构建通过，Node5通过；最终格式/文档结果见artifacts/settings-icons-20261030-2154/verification.json。测试包含：直连未保存不改权威值，切页取消留稿，失败重试/重开回读；目录新值、取消保留、长中文逐字复制及打开回调；复制拒绝无假成功；版本失败保持未知、可重试、复制信息无身份/路径；任务运行锁与未知状态；九图标/分区在2560/1100/608/浅深/125%浏览器放大无横向溢出，外观键盘切换；首错焦点及网络保存期间放弃锁；原设置4例与2例分区草稿回归。固定current-snapshot103输入和当前相同，8维护文件前后SHA/补丁/after完整保留。

此前阶段固定全量97/97、首版子菜单15/15也通过，但后续只做了最新13项定向复验，不将97项结论套在后续字节。初轮9/14和修正轮5/6的模拟/定位/Windows CRLF差异及修正见WORK，旧副本/日志/报告/截图保留；未跳过或删除断言。具体脚本tests/ui/application-settings.spec.ts；运行配置current.config.ts，结果ui-current.json/log；宽窄截图见[常规与外观](../../artifacts/settings-icons-20261030-2154/screenshots/settings-general.png)、[保存位置](../../artifacts/settings-icons-20261030-2154/screenshots/settings-storage.png)、[高级网络](../../artifacts/settings-icons-20261030-2154/screenshots/settings-network.png)、[关于](../../artifacts/settings-icons-20261030-2154/screenshots/settings-about.png)、[窄窗深色](../../artifacts/settings-icons-20261030-2154/screenshots/settings-narrow-dark.png)、[125%](../../artifacts/settings-icons-20261030-2154/screenshots/settings-dark-125.png)。

与并行审查关联：A01的保存期间放弃锁、A09的显式校验首错焦点、A12的设置标题装饰图标已修正并有定向证据；保留原审查快照。截图使用合成账号/目录和测试版本9.8.7，不代表真实业务/磁盘或加载版本通过。当前仅浏览器模拟、Web类型/构建通过；真实WebView2剪贴板、应用版本IPC、系统目录选择器/磁盘、Windows系统缩放及用户视觉接受仍待验。未改Rust/后台/用户数据，未重启日常窗口，无提交/推送/发布。artifacts为外部保管证据，不纳入源码Git。

## 2026-10-30 任务详情右上导航精修

按最新红框，将返回列表改为轻量入口，前后箭头和当前列表位置组成 40px 控件，统一文字/图标/间距；窄窗口自然换行。位置来自原 visible/position，不是页码；列表外明确显示，前后仍按原条件禁用，补充首尾和操作提示。所有操作继续通过原 select/request 保护草稿，不改变业务、筛选或排序。

最终固定副本相关 **17/17 浏览器 UI 通过，0 跳过/重试通过**；当前 Web 类型/构建、Node 5、本轮维护文件格式与本地链接检查通过，实际结果见 verification.json。新增 5 项覆盖顺序/首尾、筛选排序上下文、列表外、取消/放弃/失败保存/成功保存、键盘和浅深宽窄/短窗/125%；回归来源/详情和工作台 12 项。首轮 15/17 的两个失败为程序 focus 与键盘 :focus-visible 的测试前提不同，改用真实 Tab/Shift+Tab 后保留原严格断言；旧报告保留。

收口全库格式检查仅因并行新增 VER-0016-system-ui-audit.md 未格式化失败，本轮未改写其内容；全库失败与维护文件通过分开保存。验收后设置页样式/测试继续出现并行差异，实际清单见 verification.json；维护 3 文件与固定副本仍一致，其他后续字节不继承本轮 17 项结论。

开工 bytes-2026-10-30T13-50-01.566Z；首次验收输入 bytes-2026-10-30T13-56-19.242Z 后设置页出现 4 个并行文件增量，保留并另冻 113 文件复核，不沿用旧完整字节结论。3 个维护文件的前后 SHA256/副本、固定输入、当前对照和最终完整摘要位于 artifacts/task-detail-navigation-20261030-2150/verification.json，原 71 文件不变。本轮未重跑全套 UI，不将此前 86 项继承到新字节。源码/浏览器完成，待用户视觉、真实 WebView2 与 Windows 缩放；未控制日常窗口、修改后端或调用真实外部业务。合成截图、历史失败及日志保留于同一 artifacts，交接需外部保管。

[宽窗](../../artifacts/task-detail-navigation-20261030-2150/screenshots/navigation-light-1280.png) / [深色窄窗](../../artifacts/task-detail-navigation-20261030-2150/screenshots/navigation-dark-760.png) / [125%](../../artifacts/task-detail-navigation-20261030-2150/screenshots/navigation-light-125.png)。

## 21:28 来源弹窗、任务详情、退出确认与账号授权收口

连续四图均已实施：来源弹窗采用 640px 表单、单视频/频道单选、输入初始焦点、原 300 条扫描与 1–50 数量限制、Enter 单次提交、忙态锁和失败留稿；任务详情缩小封面占比，整理元信息、媒体按钮、AI 区和保存/发布/记录；退出确认采用共享标题/图标/关闭/按钮体系，默认取消焦点及手动暂停退出保护保留；账号页合并身份与发布授权主区，登录信息独立，未知/离线/暂停/管理员及真实期限分开，原刷新/历史认领接口不变。全系统边距和原任务/身份/发布条件保留。

本轮当前相关 **21/21 浏览器 UI 通过**，覆盖浅深、宽窄/短窗、125% 浏览器放大、成功/失败/重试/忙态、表单焦点/Tab/Esc/归还、授权分支及退出/认领。Web 类型/构建、Node 5 通过，最终格式/本地链接另记 verification.json。固定全量 84/86，两项失败是新账号测试未限定 main，误匹配侧栏同名区域；已精确限定主内容并补验 3/3，再对当前四文件 21/21 复验。本轮维护生产文件一致，后续频道/形象与测试差异列于 current-vs-final-snapshot.json；不宣称单次完整全量零失败。

此前首轮 72/73 的成功模拟错误多返回 upload_locked，按真实 Job 响应投影后保持原成功断言；合并轮 75/76 的服务分隔符旧断言属于并行服务改造，保留报告不改对方业务。全系统弹窗的默认 Info/关闭和基础 460px/宽表单由并行范围合并，保留其最新实现。临时叠加的旧认领关闭名称与额外步骤已撤销，保留实际关闭按钮顺序检查。

证据 artifacts/dialog-detail-20261030-2050：before/、account-before-sha256.json、各次固定副本/摘要、ui-frozen/ui-integrated/ui-verified 旧报告、ui-current-verified.json/log、ui-account-verified.json、after/、source.patch、change-manifest.json、verification.json。已查看[来源弹窗](../../artifacts/dialog-detail-20261030-2050/screenshots/source-link.png)、[任务详情](../../artifacts/dialog-detail-20261030-2050/screenshots/task-detail.png)、[退出确认](../../artifacts/dialog-detail-20261030-2050/screenshots/logout.png)、[账号页](../../artifacts/dialog-detail-20261030-2050/screenshots/account.png)及失败/窄窗/深色，全部为合成数据。Vite 模块 200 仅证明服务提供新代码，不替代真实原生像素；本轮未操作/重启日常窗口或真实外部授权。artifacts 排除于 Git，交接需外部保管。

## 2026-10-30 频道形象精修与应用内弹窗统一

沿用 PM-003 / FEAT-0002，按用户红框继续优化右侧预览，并按退出确认参考图统一应用内弹窗。横幅和头像成为独立素材块，名称/尺寸标签/空态/说明各自对齐；预览容器不超过 680px 时上下排列，避免 1280 窗口中横幅被编辑栏和头像挤窄。实际横幅仍为 16:9、最多 760px，头像 1:1，原手机安全区、读取取消、失败重试、旧横幅提示和素材/Studio 出口保留。尺寸文字至少 12px，小头像空态不拆成单字行；未生成时不展示假成品。保存和生成的文字、层级同步精简，原 80/1000 字限制、确认/用量、暂停和编号恢复不改。

公共弹窗统一为普通宽 460px、24px 内距、14px 圆角、38px 浅蓝图标底、20px 标题、右上关闭、14px 正文、分隔底栏和右对齐取消/主操作。配置与批量宽 560px，来源表单 640px，按视口收敛并仅滚动正文。新增默认图标/X，普通初始焦点仍为取消，来源表单保留首输入；忙态、Esc、Tab/Shift+Tab 和焦点归还保留。未保存的三项选择及各项原有人工确认条件不删减；系统文件选择器维持原生。

应用内仅有公共 ConfirmationDialog 持有原生 dialog；11 个业务调用组件及开发预览同源，独立本机 AI 复用公共组件和主题 CSS。

| 业务组件             | 覆盖弹窗                         |
| -------------------- | -------------------------------- |
| AccountPanel         | 历史工作区认领                   |
| BrandingPanel        | 成对、单头像、单横幅生成确认     |
| GooglePanel          | 备注、断开、撤销、移除           |
| MaterialWorkspace    | 归档、恢复、批量准备和上传       |
| JobEditor            | 单任务上传确认                   |
| UploadRecovery       | 结果核对、绑定和旧会话重置       |
| SourceLinkDialog     | 视频链接和频道扫描表单           |
| UnsavedChangesDialog | 取消、放弃、保存并继续           |
| ServicePanel         | 配置导入、历史通道切换、清除 Key |
| PublisherApp         | 普通及忙时退出确认               |
| 本机 AI ControlPage  | 撤销/断开订阅及轮换本机 Key      |

### 本轮验证与身份

针对性桌面 23/23；最终 acceptance-snapshot 完整 **86/86 UI 通过，0 跳过/重试通过**（约 3.7 分钟）。独立本机 AI 3/3 通过，相关输入与最终源码相同；Web 与本机 AI 类型检查/构建、Node 5、格式和文档检查通过，日志及实际统计见本轮 verification.json。覆盖浅深、2560/1280/760/608、短窗/缩放、长表单、图标/关闭/底栏、Tab/Shift+Tab/Esc/焦点归还、忙态锁、失败保留和原确认条件。

此前完整当前工程 84/86 的两项为并行账号测试同名区域定位冲突，已由对应会话限定 main；中途修改样式的第二轮 85/86 不作为固定字节结论。首个固定副本 86/86 后的小头像文案精简另行复验，发现原滚动用例点击视口外第 11 行会被测试驱动自动滚到 1041，却断言返回 640；独立观测五次均记录 pointerdown 为 1041。固定第 8 行仍部分裁切，新增可见性断言如实拒绝后，改为选择列表/表头/main/视口交集内的完整可见按钮；原 640/0 断言不改，针对性连续 5/5，再完成上述最终 86 项。没有修改生产滚动规则、删除断言或跳过门禁，旧成功/失败/观测报告保留。

起始摘要 bytes-2026-10-30T12-58-33.431Z；最终验收输入 110 文件，当前工程逐项 SHA256 对应，13 个本轮维护源码/测试的前后身份列于 verification.json，原快照 71/71 不变。共享文件仅合并本轮增量，保留其他会话的来源、任务详情、服务、账号与公共组件变更。证据目录 artifacts/branding-dialogs-20261030-2058，含各次报告、acceptance-snapshot/、acceptance-snapshot-sha256.json、current-vs-snapshot.json、构建/检查日志及截图；artifacts 不入 Git，交接须单独保管。

本项源码与浏览器验证完成，子范围待用户视觉及真实 WebView2/Windows 系统缩放核对。截图/IPC/素材为隔离合成样例，原生停止控制的依据继续有效；本轮没有操作日常原生窗口、重启后台、读取私密配置、执行真实外部授权/生成/发布、修改 Rust/IPC 或提交/推送。整个业务迁移不由本次 UI 通过替代。

[大屏预览](../../artifacts/branding-dialogs-20261030-2058/screenshots/branding-light-2560.png) / [1280 预览](../../artifacts/branding-dialogs-20261030-2058/screenshots/branding-light-1280.png) / [深色窄窗](../../artifacts/branding-dialogs-20261030-2058/screenshots/branding-dark-760.png) / [参考弹窗](../../artifacts/branding-dialogs-20261030-2058/screenshots/logout-light.png) / [草稿三项选择](../../artifacts/branding-dialogs-20261030-2058/screenshots/unsaved-light.png) / [短窗表单](../../artifacts/branding-dialogs-20261030-2058/screenshots/source-light-compact.png)。

## 20:52 状态同步与频道形象两页优化

沿 PM-003 / FEAT-0002。状态同步移除独立侧栏说明卡，将开关、三类原同步内容、最近成功时间及实际反馈放在同一工作面，底栏保留原手动同步。原生 checkbox 保留可访问名称和 Space 操作，外观为开关；busy 时锁定两处入口，失败后保持实际持久状态及重试。没有因无 Key 或关闭而增设前端禁用规则，开启/关闭/手动同步仍分别发送 true/false/null。空反馈且开启时只显示等待首次结果，不伪装成功；旧成功时间与当前错误反馈分别呈现。

频道形象采用紧凑编辑轨与预览工作面，成对生成主操作在上、两项单独生成在下；保存草稿与生成区分层。空态横幅 190px、头像 88px 行，实际横幅恢复 16:9、最多 760px 宽，头像 1:1，原手机安全区不改。原输入限制、生成确认与用量、暂停/编号恢复、banner_needs_refresh、预览取消/失败重试、文件夹和 Studio 手动操作全部保留；空态不使用伪生成图片。

实际验证：针对性 10/10；完整浏览器 UI 69/69（约 2.6 分钟），无跳过；Web TypeScript/构建及 Node 5 通过。包括默认关闭/初次打开零请求、true/false/null、忙态/Space/失败保值及重试、元数据与成功时间区分、原清除未确认、草稿不生成/生成确认/暂停/预览/目录与 Studio、浅深 2560/1280/760/608 视口与长反馈。608×448 为缩小视口检查，不冒充真实 Windows 缩放。截图均为合成 IPC/图片，实际 AI、Google 发布和远端同步不因此通过。

起始字节 bytes-2026-10-30T12-35-03.726Z，冻结字节 bytes-2026-10-30T12-48-58.348Z，完整前端/契约/UI 输入验证前后相同，6 个维护源码/测试逐项 SHA256 对应，原 71 文件不变。证据目录 artifacts/channel-settings-20261030-2034，包含 focused-ui-result.json、ui-result.json、build-final.log、node-final.log、截图和 verification.json；格式/文档实际结果及最终身份见索引。保留其他会话的 65 项历史范围及并行变更，不继承其字节通过；未修改后端、控制原生窗口、访问秘密、提交/推送/部署。当前子范围待用户视觉与真实 WebView2 验收，artifacts 需单独保管。

[同步页](../../artifacts/channel-settings-20261030-2034/screenshots/sync-light-2560.png) / [形象页](../../artifacts/channel-settings-20261030-2034/screenshots/branding-light-2560.png) / [深色同步](../../artifacts/channel-settings-20261030-2034/screenshots/sync-dark-760.png) / [深色形象](../../artifacts/channel-settings-20261030-2034/screenshots/branding-dark-760.png)。

## 20:42 并行变更后的验收边界

20:40 再次核对发现 GooglePanel.tsx、channels.css 及新增状态同步组件属于其他会话后续修改。本轮 4 个操作区维护文件仍与 65 项固定副本相同，不能将该全量通过继承到新的频道/同步字节。已对当前工程另跑 import-actions.spec.ts，**3/3 操作区 UI 通过**，当前 Web 类型检查/构建通过；ui-current.json/log、build-current.log 与 current-vs-snapshot.json 记录具体边界。65 项固定报告和截图继续作为其自身字节的证据，频道/同步后续验收由对应范围记录。当前本轮子范围待用户视觉/真实 WebView2 验收。

## 20:39 任务导入操作组与菜单优化

用户两次补图指定三个按钮及整个展开菜单。导入本地视频置前作为主操作，来源链接为次操作，更多入口减轻边框；统一 40px 高、14px/500、16px 图标、8px 间距。菜单采用图标、名称与说明，沿用蓝色 token。TaskImportActions 只持有展示/菜单生命周期，MaterialWorkspace 原业务回调保持唯一。

新增 3 项 UI 覆盖浅深 2560/1280/760、760 下 125%、控件对齐/菜单边界、箭头/Enter/Esc/Tab/Shift+Tab、外部关闭/焦点归还、演示失败可重试、链接弹框键盘可达和忙态不重入。首轮 2/3：新测试误认为链接框初始聚焦输入；复读完整 ConfirmationDialog，原行为是先聚焦取消，改测其真实取消→方式→链接键盘路径，没有修改弹框或降低焦点检查。

固定 78 文件在独立 5428 回环端口完整 **65/65 UI 通过，0 跳过/重试通过**（约 2.6 分钟），与当前工程逐文件 SHA256 一致；Web 类型检查/构建、Node 5 通过。最终格式/链接结果记录 verification.json。本轮只维护 MaterialWorkspace、TaskImportActions、tasks.css、import-actions.spec.ts；Rust/IPC/数据不变。Vite 5197 新组件返回 200，仅证明服务提供新前端，不替代原生像素验收。

证据 artifacts/workbench-actions-20261030-2028 包含 before/after、逐文件摘要、runtime-snapshot/、current-vs-snapshot.json、change-manifest.json、source.patch、ui-focused.json（首轮失败）、ui-frozen.json/log 与 verification.json。已查看[浅色操作组](../../artifacts/workbench-actions-20261030-2028/screenshots/actions-light-1280.png)、[窄窗](../../artifacts/workbench-actions-20261030-2028/screenshots/actions-light-760.png)、[深色 125%](../../artifacts/workbench-actions-20261030-2028/screenshots/actions-dark-125.png)、[忙态](../../artifacts/workbench-actions-20261030-2028/screenshots/actions-busy.png)，均为合成数据。子范围待视觉/真实 WebView2 验收，本轮未操作日常原生窗口或重启后台；artifacts 不入 Git，交接需外部保管。

## 19:46 合并后最终复验

19:40 的 59 项固定副本之后，并行消息 hook 和 notifications.spec.ts 再变更，19:42 当前对照记录已检出；原 59 项只适用于 runtime-snapshot，不作为当前字节结论。本轮 8 个工作台/边距维护文件未变化。另冻 integration-snapshot/，最终 **60/60 UI 通过，0 跳过/重试通过**；73 文件与当前工程逐项 SHA256 一致，当前/副本 Web 类型检查和构建通过、JS/CSS 产物一致。最终报告 ui-integrated.json/log、身份 integration-snapshot-sha256.json、对照 current-vs-snapshot.json、汇总 verification.json；59 项副本及旧失败原样保留。下方截图稳定副本来自本轮最终 60 项。格式/文档结果另记 verification.json；视觉及原生限制仍按下节保留。

状态：待验收；PM-20261030-003 / [FEAT-0002](../features/FEAT-0002-desktop-ui.md) / [WORK](../worklog/WORK-20261030-105900-desktop-ui.md)。

## 19:40 任务工作台重构与全系统留白收口

最新两图范围已实施，待用户视觉验收。取消业务页 1680/1360px 居中和频道整面板 960px 上限，共用 32/24/16px 响应式边距，路径与内容对齐。重构状态范围计数、列表标题/筛选、16:9 缩略图、文件/状态说明、频道/可见性、选中/批量/分页与详情预览编辑区。列表和详情共用 JobStatus；原有请求、草稿保护、身份与运行条件保留。

2560px 的主内容左边距先复现 355px，修复后五业务页浅深主题均为 32px。新增检查覆盖 2048/1280/760、125% 放大、标题至少 120px、详情内容/发布/记录与搜索空态、控制台/请求异常。初次截图发现放大后固定列挤压标题，采用实际容器宽度收起次要列修正。现有 760×560、1100×730、1440×900、长中文、分页/跨页选择/滚动、归档恢复、批量/上传确认和失败保留继续回归。

在线两轮完整 UI 分别 49/54、58/59，期间消息提醒并行修改造成源码漂移，不能作稳定字节的最终结论。随后将 73 个前端/契约/测试/配置文件复制冻结，以独立 5418 回环端口执行：**59/59 UI 通过，0 跳过/重试通过**，约 2.2 分钟；验证后当前工程与副本逐文件 SHA256 一致。当前/副本类型检查及 Web 构建通过，JS/CSS SHA256 一致；Node 5 项通过。最终格式与本地文档检查结果写入 verification.json。

证据根目录 `artifacts/workbench-spacing-20261030-1916/`：before/、before-sha256.json、runtime-snapshot/、runtime-snapshot-sha256.json、current-vs-snapshot.json、after/、source-final-sha256.json、change-manifest.json、source.patch、verification.json 和各次日志/报告。共享 shell.css 的最终补丁同时包含并行 chrome 增量，归属以 WORK 为准；没有覆盖其实现。artifacts 不入 Git，交接需外部保管。

已查看最终[大屏列表](../../artifacts/workbench-spacing-20261030-1916/screenshots/workbench-light-2560.png)、[深色列表](../../artifacts/workbench-spacing-20261030-1916/screenshots/workbench-dark-2560.png)、[1280](../../artifacts/workbench-spacing-20261030-1916/screenshots/workbench-1280.png)、[760](../../artifacts/workbench-spacing-20261030-1916/screenshots/workbench-760.png)、[125% 批量](../../artifacts/workbench-spacing-20261030-1916/screenshots/batch-125.png)、[详情编辑](../../artifacts/workbench-spacing-20261030-1916/screenshots/detail-content.png)与[发布设置](../../artifacts/workbench-spacing-20261030-1916/screenshots/detail-publish.png)。均为合成数据。本轮未操作日常原生窗口/重启后台，任务页真实 WebView2 与 Windows 系统缩放待验，不继承其他轮的原生结论。

## 19:44 标题栏压缩与消息提醒

用户两图要求标题栏更紧凑、右上不再显示无用的后台空闲，随后追加“高度可以再小一点”。工作台标题栏及窗口按钮最终为 28px，原 44px 与本轮中间 32px 被替代；登录栏 52px 和拖动/双击/窗口控制事件不改。WorkspaceNotifications/useWorkspaceNotifications 取代 WorkspaceStatus，任务状态权威仍为原快照，没有增加 Rust/IPC/依赖、服务端或系统推送。

消息显示真实任务结果/已发布、失败、Google 失效、读取/后台异常、权限和缺能力提醒；可全部已读，打开精确任务或相关页面，离开草稿仍经原保存/放弃/取消。初次加载历史/演示任务不算新完成；相同轮询不增消息，已读不因轮询恢复未读。近期结果仅当前打开期间最多 30 条，当前异常按真实状态恢复移除。账号改变、退出或同账号工作区不可用时立即隐藏并清空历史消息/观察基线，恢复后不重放历史结果。

最终完整浏览器 UI 60/60（约 2.3 分钟）、Web TypeScript/构建、Node 5 通过。覆盖通知行为、原页面交互、28px 高度、浅深 2560/1280/760 与 608×448 缩小视口、长标题、内部点击/外部关闭、Tab/Shift+Tab、Esc 焦点及草稿导航；没有把缩小视口当作真实 Windows 125% 缩放。旧原生 Esc 停止记录保留，本轮没有恢复原生控制、重启日常实例或执行真实外部授权/发布。

首轮针对性 10 通过/1 失败：测试以已读后的零未读标签等待换号，条件在旧身份已成立，导致新身份到来时面板被正常重建。改为先观察实际新身份，再检查没有旧消息，原业务断言保留；随后 59 项通过。补查发现同账号工作区不可用时消息仍保留任务名称，新增 UI 用例明确复现失败后，将观察状态与渲染同时绑定工作区就绪状态，最终同场景及完整 60 项通过。失败 JSON/上下文分别保存在 first-pass、pre-isolation 和 isolation-before，未覆盖为成功。

证据目录 artifacts/workspace-notifications-20261030-1924：verification.json 包含起止/冻结字节、8 个维护源码/测试摘要、删除旧组件记录及结果；final-ui-result.json、build-final.log、screenshots 与失败证据独立保存。原源码 71/71 保持一致，其他会话工作台与统一留白保留。格式/文档实际结果见 verification.json；artifacts 不入 Git，需单独保管。当前状态待用户视觉与真实 WebView2 验收，不将旧窗口通过继承到新字节。

## 本轮范围与身份

Windows，React/TypeScript/Vite + Tauri/WebView2 + Rust，F:\video-publisher-desktop。工程没有 .git，因此没有可报告的分支/HEAD；以实施前副本、逐文件摘要和最终摘要作为验收身份。保留 A-01/A-02 修复与其他会话 PM-004 暂停增量。无提交、推送、远端部署、安装器或发布包。

- 实施前：artifacts/workspace-redesign/before-sha256.json 与 before/ 源码副本。
- 文件归属：artifacts/workspace-redesign/owned-files.json。
- 最终字节与验证结果：artifacts/workspace-redesign/after-sha256.json、verification.json；artifacts 不纳入 Git，后续交接须外部保管。

任务表格和独立详情、频道三个分区、AI 服务/应用设置拆分、全局退出、手动保存提醒和归档恢复均已接入。表格每页 50 项、当前页全选、跨页选择/滚动/筛选保留；全局退出在任务停止后由用户再次触发。账号信息不包含退出按钮；普通页面不展示平台连接或发行方配置。

接口新增 archive_jobs(ids, archived)、save_branding_draft(name, style)；前后端校验，权限仅授予本机 main 窗口。快照新增 workspace_features 能力列表；旧后台缺字段时默认无新增能力，Job.archived 缺失按 false 兼容。新后台始终返回明确字段。工作区 schema 1→2 完整校验后事务升级，不重写旧 Job JSON；归档不删除文件和已发布来源记录。升级后旧程序拒绝写入，不能直接降级覆盖。

## 验证与证据

已通过：Web 类型检查与构建；Node 5 项（含全部 IPC 声明/授权一致性）；Rust 96 核心 + 29 原生适配测试（3 个既有真实外部案例默认忽略，未新增跳过）；全目标 check 与 Clippy。UI 45 项在冻结的最终源码上完整通过，含“状态读取失败独立于操作失败、重试恢复不丢草稿”；验证期间 45 个维护源码/契约/测试文件摘要无变化，最终结果记录在 verification.json。

最终维护源码通过 Prettier/rustfmt，文档本地链接与编码检查通过 388 项。浏览器预览只证明 UI，不能替代真实 WebView2 新功能验收。

检查覆盖保存/放弃/取消、失败保留与重开、分页与跨页选择、滚动恢复、归档重启回读、整批校验/数据库失败回滚、旧版本升级及坏记录回滚、后台忙碌退出、频道形象保存不生成、旧后台热更新、原有登录和过期会话控制。UI 验证采用 Edge 隔离合成账号，不操作真实上传或计费生成。

截图采用合成任务和身份，仅证明 UI 布局：[任务列表](../../artifacts/workspace-redesign/screenshots/01-task-list.png)、[任务详情](../../artifacts/workspace-redesign/screenshots/02-task-detail.png)、[发布设置](../../artifacts/workspace-redesign/screenshots/03-publish-settings.png)、[发布频道](../../artifacts/workspace-redesign/screenshots/04-channels.png)、[服务连接](../../artifacts/workspace-redesign/screenshots/05-services.png)、[应用设置](../../artifacts/workspace-redesign/screenshots/06-settings.png)、[账号授权](../../artifacts/workspace-redesign/screenshots/07-account.png)。浅深主题与 760×560、1100×730、1440×900、125% 缩放证据保留在 ui-results/。

## 原生与恢复入口

本轮原生核对中用户物理 Esc 停止 Computer Use，之后未继续控制窗口，未关闭/重启正常开发实例。因此本轮真实 WebView2 新页面、原生离开保存对话框与新增 IPC 的窗口链路尚未验收；Rust 原生适配单元测试不能替代该项。已更新原生流程脚本的导航、频道分区、退出确认和演示入口，但本轮未运行该脚本。

UI 可热更新；旧后台运行时提示在任务安全停止后关闭并重新打开应用，以载入归档和形象草稿保存能力。正常运行仍用桌面快捷方式或 npm.cmd run dev，Rust 继续 --no-watch。恢复原生检查时先核实自有实例与后台空闲，使用隔离 native-verification 构建及 artifacts/native-desktop/<32hex> 数据根，执行更新后的 tests/native/desktop-workflow.mjs；不得结束其他项目窗口或将隔离结果称为真实发布成功。

## 18:39 起视觉重开：参照 VideoBuddy app 的布局与风格

用户否定前轮视觉与侧栏，随后再次明确要求参考 `E:\videobuddy-desktop` app、保留 Publisher 色系。该视觉范围重开；前文工程/业务通过记录保留，不视作用户视觉验收。当前 PM-003 / FEAT-0002 仍待验收。

本轮基线为 `artifacts/workspace-visual-20261030-183906/before-sha256.json` 与 `before/` 副本；同目录 `reference-sha256.json` 记录来源当前字节。工程仍无 .git，分支/HEAD 不适用。仅调整 React 组件、布局 CSS、相关 UI 测试与记录；Rust、契约、运行进程和平台均未修改。

| 参照实际实现                                                | Publisher 的对应实现与取舍                                                                                                                            |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| WorkspaceLayout / NavigationItem / navigation.css           | 232px 侧栏、44px 单行菜单、20px 图标、浅蓝选中底及左标记；760px 及以下 76px 图标栏，保留名称提示                                                      |
| SettingsNavigation / useAppNavigation / settings-layout.css | 主导航下展开应用设置，常规与外观/保存位置/高级网络/关于；同一分区配置与根页面状态，复用原未保存协调；收起不卸载表单，窄栏在内容区提供分区入口         |
| SidebarAccount / workspace-chrome.css                       | 底部 34px 身份头像、名称/邮箱、真实授权标签；保留用户要求的独立常驻退出，未复制来源积分或菜单退出位置                                                 |
| WorkspaceTopbar / window-frame.css / tokens.css             | 52px 状态栏、实际工作区/页面/设置路径，内容最大 1680px，设置/服务/账号最大 1360px，居中工作面；原后台缺能力的提示移到顶部可展开说明，安全重启限制保留 |
| PageHeader / page-header.css                                | 复用 48px 页面业务图标、28px/600 标题、说明及右侧操作；应用到列表/详情/频道/服务/设置/账号，不涉及登录                                                |
| workspace.css / styles.css                                  | 14px 面板圆角、统一控件、列表信息密度；16:9 视频预览、真实任务计数与状态快捷筛选，搜索限宽，状态/频道/时间/操作列合理分配                             |

颜色继续采用原有 Publisher 蓝色 token，深浅主题与状态色不从来源替换。来源文档存在历史布局参数，取实际当前组件/CSS；不移植积分、转码、音轨、通知、授权、凭据、任务或窗口控制安排。应用设置状态只保留一个权威入口，不建立第二套工作区控制器。

### 本轮验证记录

先通过 2 项大窗口/单任务布局预览和 47 项中间方案回归；用户最新指定来源后重新实施，旧中间截图 `preview/` 与其通过不用于最终验收。参考实施的 48 项首轮通过后，人工查看 1280px 列表截图发现“打开”按钮列宽导致两行，修正为足够列宽并禁止按钮内换行；截图用减少动态模式记录最终导航状态，避免过渡帧。最终源码另行冻结、回归和记录，结果在下文收口条目。

截图均为 Edge 浏览器合成身份/素材，不是实际账号业务证据。当前轮未恢复此前被物理 Esc 停止的原生操作，未关闭或重启正常开发实例；真实 WebView2 新页面视觉、系统缩放与原生能力仍待验，恢复步骤继续按前文执行。普通 UI 可由现有 Vite 热更新加载。

### 19:06 最终复验与证据

最终冻结源码完整 UI **48/48** 通过（约 1.5 分钟），含新增嵌套设置折叠保留草稿、取消/放弃、窄栏切换；原有失败保存保留、分页选择/筛选/滚动、归档恢复、发布目标确认、运行退出保护等继续通过。测试使用隔离回环 5198；正常 5197 实例未操作。Web 类型检查/构建通过。13 个本轮维护源码/测试文件验证前后 SHA256 一致，14 个来源文件 SHA256 一致。控制台/页面错误断言通过的范围见各 UI 用例，不扩展声称实际外部调用通过。本轮没有 Rust/IPC 改动，未重复后端测试；前文后端结果只属于原冻结字节。

证据根目录为 `artifacts/workspace-visual-20261030-183906/`：实施前副本与 before-sha256.json、source-frozen-sha256.json、source-after-verification-sha256.json、after-sha256.json、change-manifest.json、source.patch、reference-sha256.json、ui-verified.log、build-verified.log 与 verification.json。最终套件原始目录为 reference-release（仅测试运行目录名，不是发行构建）；稳定截图在 screenshots。旧中间方案和原 workspace-redesign 证据不覆盖，artifacts 继续需外部保管。

已人工查看浅深 2560 单任务/侧栏、1280 任务列表/详情/频道/服务/账号、760 列表/设置；没有把通过自动检查视为用户视觉接受。截图：[任务列表](../../artifacts/workspace-visual-20261030-183906/screenshots/01-task-list.png)、[任务详情](../../artifacts/workspace-visual-20261030-183906/screenshots/02-task-detail.png)、[发布频道](../../artifacts/workspace-visual-20261030-183906/screenshots/04-channels.png)、[服务连接](../../artifacts/workspace-visual-20261030-183906/screenshots/05-services.png)、[应用设置](../../artifacts/workspace-visual-20261030-183906/screenshots/06-settings.png)、[账号授权](../../artifacts/workspace-visual-20261030-183906/screenshots/07-account.png)、[侧栏](../../artifacts/workspace-visual-20261030-183906/screenshots/sidebar-light.png)、[大窗口单任务](../../artifacts/workspace-visual-20261030-183906/screenshots/single-task-light-2560.png)。均为合成数据。

PM-003 状态待验收；剩余为用户视觉接受、真实 WebView2 新页面/系统缩放与既有原生门槛。本轮未提交、推送、部署、打包或操作其他项目窗口。格式及文档检查的实际结果写入 verification.json，检查失败不继承旧通过。

## 19:20 用户三处红框续改

沿用 PM-003 / FEAT-0002；范围为登录后窗口栏、右上状态和底部账号。工程仍无 .git；实施前字节与副本位于 artifacts/workspace-chrome-20261030-191121/before-sha256.json 和 before/，原轮证据保留。

- 左上重复的窗口栏产品名称已去除；空白拖动区和原拖动/双击、主题、最小化、最大化/还原、关闭事件保留，登录窗口品牌未改。
- 右上由“更新已就绪＋工作区就绪”两处文字改为一个可展开的运行状态入口。按既有快照真实区分空闲、运行、操作中、读取/后台异常及工作区不可用；使用一个原子 live region，错误不再显示绿色就绪含义。缺归档或形象草稿能力时显示需重启，展开解释部分功能待启用及安全停止后手动重开的条件；保留直接暂停/停止。
- 底部账号去除重复邮箱前缀和独立大授权色块，改为软件账号＋真实短授权、单行邮箱两行；长邮箱只省略一次，悬停/账号资料页可查看完整值。整卡点击进入账号页，退出仍为独立按钮；窄栏仍保留头像和可访问名称。

新增 WorkspaceStatus 仅管理说明浮层的展开/关闭生命周期，业务状态继续来自原 usePublisher。复用现有蓝色/浅深 token、图标、按钮及草稿离开规则。没有新增后端、IPC、依赖或自动重启逻辑，不修改平台或来源工程。

### 失败、修正与验证层级

针对性初次 2 通过/2 失败是合成测试输入未沿 bridge 的 active/jobs 重算规则；改为真实任务身份与运行状态，再使用暂停命令验证返回空闲，4 项通过。截图发现分段邮箱产生两个省略号，改为单行邮箱和非重复标签。首轮完整 50 项通过后，补充内部点击回归复现浮层错误收起：无焦点文字点击的 relatedTarget 为空；修正失焦分支，内部阅读保持展开，外部 pointer/Tab/Esc 负责关闭，Esc 归还焦点。两个失败用例和上下文保留在 internal-click-before/，未删断言、跳过或改生产规则掩盖问题。

最终源码重新冻结后完整回归，结果和字节清单以下文为准。浏览器为隔离 Edge＋合成数据，仅证明 UI；真实 WebView2 拖动、原生窗口状态和系统缩放仍待验。本轮继续尊重此前物理 Esc，未恢复桌面控制、关闭/重启正常实例、提交/推送/部署/打包。Rust/契约未改，未重复无关后端检查。

### 19:22 三处细化最终结果

最终 50/50 UI（约 1.7 分钟）和 Web 类型检查/构建通过。7 个本轮源码/测试文件验证前后 SHA256 一致；包含内部阅读不关闭、Tab/外部/Esc 关闭、焦点归还、异常恢复、运行→暂停、旧后台能力、未保存草稿与其余现有工作台分支。最终在 verified-ui/，稳定副本在 screenshots/；此前 focused/、internal-click-before/ 的失败保留，不将 first-pass 通过冒充最终字节通过。维护源码无 Rust 或契约改动。

当前证据根目录为 `artifacts/workspace-chrome-20261030-191121/`，包含 before/、before-sha256.json、source-frozen-sha256.json、source-after-verification-sha256.json、after-sha256.json、change-manifest.json、source.patch 与 verification.json。ui-verified.log、build-verified.log、format-check.log、docs-check.log 分别记录本轮实际结果。artifacts 不纳入源码 Git，交接需外部保管。

已查看 1280 浅色状态与账号、760 深色状态、2560 浅色全页；浅深全部尺寸及错误分支截图/自动检查保留，视觉接受仍由用户核对。[完整预览](../../artifacts/workspace-chrome-20261030-191121/screenshots/workbench-light-1280.png) / [账号区](../../artifacts/workspace-chrome-20261030-191121/screenshots/account-light.png) / [状态展开](../../artifacts/workspace-chrome-20261030-191121/screenshots/status-light-1280.png) / [760 深色](../../artifacts/workspace-chrome-20261030-191121/screenshots/status-dark-760.png) / [2560 大窗口](../../artifacts/workspace-chrome-20261030-191121/screenshots/workbench-light-2560.png)。均为合成数据。PM-003 / FEAT-0002 待验收；原生 WebView2、系统缩放和此前未验门槛仍保留，不继承旧字节原生结论。

19:24 最后检查：本轮维护文件 Prettier 单独检查通过，文档本地链接 425 项通过；全库 format:check 未通过，原因是本轮运行期间新出现、未由本任务维护的 tests/ui/workbench-layout.spec.ts（创建/修改时间 19:20:47）未格式化。未改动该文件；观察摘要见 concurrent-file-observed.json。最终 50 项套件在该文件创建前已收集，不包含该新增用例，不宣称当前并行工作区所有测试/格式均通过。7 个维护源码/测试摘要再次核对无变化，因此本轮验证继续有效；并行增量需其后独立复验。

## 19:38 当前日常实例的原生补核对

用户反馈“没有变化”后改为检查真实日常实例；自有进程 38444、开发页 127.0.0.1:5197 归属已核对。先前截图失败后，文本读取成功；最终像素捕获也成功，[当前原生截图](../../artifacts/native-ui-load-20261030-193526/native-current.png) 已实际查看。画面显示空白窗口栏/原窗口控制、右上铃铛消息、底部软件账号/授权与单行邮箱，以及独立退出。证据身份与实际记录见 artifacts/native-ui-load-20261030-193526/live-signals.json、pixel-observation.json、observed-sha256.json。

这是当前并行修改后的“发布频道”页，不是之前合成截图；WorkspaceStatus 已被另一批修改替换，当前 PublisherApp/shell.css 不再是此前 50 项冻结字节。本轮未改业务源码、任务、账号或重启实例。当前已确认上述控件实际加载并绘制，不能反推最初是缓存故障；用户视觉接受仍待验。本次没有新增窗口操作、系统缩放、外部授权/发布或全量 UI 通过结论。完整取证及初次工具失败见原 WORK 最新增量。

## 20:38 发布频道布局重构

本轮继续 PM-003 / FEAT-0002，范围为发布账号、默认频道、频道形象和状态同步的页面层级及管理入口。基线和副本：`artifacts/channels-redesign-20261030-200942/before-sha256.json`、before/。保留其他会话的任务工作台/通知和统一留白；不改 Rust、契约、授权配置、用户数据或部署。

实现为账号主面板＋默认频道/说明辅栏，显式添加/刷新/创建，低频管理收起但保留原确认/失败留存；复合频道身份选择和旧任务不变。形象草稿、生成操作、实际预览分组，保存不发生生成；大屏横幅限宽且头像并列。同步许可、实际结果、最后成功时间和数据内容分组。连接缺失/空账号/断开/过期与忙态有真实不可用原因；快照旧结果作为静态最近连接结果，不当作实时提示。

宽屏视觉发现预览无限长高，已保留 preview-size-before 两个失败与上下文，按固定比例限宽修正后全套复验。常规失败/取消/重试与新菜单焦点、外部/Tab/Esc 关闭、底部上翻、同频道不同账号选择、浅深 760/1280/2560 在 UI 用例中覆盖；另有 wide-checked 视觉用例包含 125% 浏览器放大。浏览器使用合成账号/素材，仅证明 UI。

真实日常 WebView2 初版账号工作面已查看，最终同步页像素证据在 [实机同步页](../../artifacts/channels-redesign-20261030-200942/native/03-sync.png)。工具后续选窗不可靠并触发用户输入保护，已停止控制；最终账号/形象和系统缩放仍待补核。用户已明确使用独立桌面窗口，不能用选窗故障解释为用户操作错误。未改变真实授权/同步设置，未点击 OAuth/生成/移除等外部或数据动作。UI 视觉仍待用户接受。

当前并行 MaterialWorkspace.tsx/tasks.css 字节与最早冻结值不同，本轮保留并记录在 concurrent-delta.json，最新 71 文件身份与 frozen-source 副本重新合并验证；实际最终结果、源码稳定性及检查见下文。

### 20:47 发布频道最终验证身份

当前共享文件在验证期有并行续写，最终采用 `artifacts/channels-redesign-20261030-200942/verification-source/` 的 82 份实际文件副本。摘要见 verification-source-sha256.json；副本只对 Vite 开发缓存目录作隔离适配，原值/适配摘要见 verification-adapter.json，不改应用代码或断言。依赖使用现有 node_modules 联接，不复制用户数据或安装新依赖。

固定副本 **65/65 UI（约 2.5 分钟）**、固定副本 Web 类型/构建和当前工程 Web 类型/构建通过；current-vs-verification-source.json 确认当前工程与捕获源码/测试一致。最终截图来自这份快照，合成身份/素材：[空账号](../../artifacts/channels-redesign-20261030-200942/screenshots/empty-light-1280.png)、[多账号](../../artifacts/channels-redesign-20261030-200942/screenshots/accounts-light-1280.png)、[频道形象](../../artifacts/channels-redesign-20261030-200942/screenshots/branding-light-1280.png)、[状态同步](../../artifacts/channels-redesign-20261030-200942/screenshots/sync-light-1280.png)、[大屏形象预览](../../artifacts/channels-redesign-20261030-200942/screenshots/branding-light-2560.png)、[窄窗账号](../../artifacts/channels-redesign-20261030-200942/screenshots/accounts-dark-760.png)。不是外部 Google 授权或实际生成/发布证据。

menu/复合身份/失效账号限制/缺配置禁用/空态、原确认失败/草稿、浅深 760/1280/2560 与预览不无限增高已覆盖。全局通知与工作台/导入并行改动保留，增加的 StatusSyncPanel 沿用相同同步 IPC。原生03-sync为抽取之前的中间版本，不继承到最终组件。因为选窗工具返回其他程序画面，最终三分区原生及系统缩放待验；已停止输入并避免保存无关内容。用户视觉接受也仍待验。

执行身份：before-sha256.json/before、verification-source-sha256.json/verification-source、after-sha256.json、change-manifest.json、source.patch、verification.json；完整日志 ui-snapshot.log、build-snapshot.log、build-current-final.log、format-check.log、docs-check.log。仅本轮维护源码/文档计入归属，GooglePanel/channels.css 的后续共享变动和新 StatusSyncPanel/TaskImportActions 单列保留。artifacts 不纳入 Git，后续交接需外部保管。Rust/契约未由本轮修改，未重复无关后端检查；没有安装器、提交、推送或远端部署。

### 20:53 最终共享字节与 69 项复验

20:47 记录后的形象/同步及测试并行续写保留，旧 82 文件副本不再代表当前源码。最终权威为 `artifacts/channels-redesign-20261030-200942/verification-final-source-sha256.json`（83 文件）及 verification-final-source/；缓存隔离适配单列 verification-final-adapter.json。**69/69 UI（2.6 分钟）**、固定副本类型检查/Web 构建通过，当前工程构建产物相同；current-vs-final-source.json 的变化、额外文件和副本变化均为空。完整日志 ui-final-snapshot.log、build-final-snapshot.log、build-current-final.log；格式与文档检查/归属/补丁汇总见 verification.json / change-manifest.json / after-sha256.json / source.patch。

最终图库为 screenshots/24 图，映射 screenshots-manifest.json：原上文链接已更新为这次 69 项副本图，另有 [608px 深色形象](../../artifacts/channels-redesign-20261030-200942/screenshots/branding-dark-608.png)。旧 65 项图保留 screenshots-snapshot65。新同步用例覆盖不自动请求、历史成功与反馈区分、键盘/忙态/失败旧值/重试；紧凑形象空态与 608/760/1280/2560、浅深主题通过。人工查看最终浅色账号/形象/同步、深色窄账号和 608px 形象。所有浏览器数据为合成，未触发真实授权/生成/同步/移除。

第一次文档链接检查在图库复制前失败并保留日志，复制后通过。原生03-sync是中间版本；最终原生三分区、系统缩放、用户视觉接受仍待验。本次只交付本地源码，不改登录/注册、底层服务配置、Rust/契约、数据、远端或安装包。

## 21:20 服务连接精细化重构

范围继续 PM-003 / FEAT-0002：配置与诊断合成一个工作面，字段分组/响应式并列、导入与清密钥位置、手动保存及就近错误、健康与真实生成、逐项连接诊断。保留原服务 IPC/草稿/历史订阅、现有主题和并行修改；不涉及 Rust、契约、登录、实际凭据、部署或安装包。过程见原 WORK 同时段。

身份：`artifacts/services-redesign-20261030-210222/before-sha256.json`、before-additional-sha256.json 与 before/；最终验收副本 merged-source / merged-source-sha256.json（102 文件），仅回环测试端口 5204 和 Vite 缓存隔离，适配值见 merged-adapters.json。当前比对 current-vs-merged-source.json；后续只有开发预览两文件和新账号布局测试，不影响本页源码/生产构建，不能继承此处结论到新文件。最终 after-sha256.json / source.patch / change-manifest.json 说明共享归属，verification.json 汇总最终检查与日志。

- 首次针对性服务 7 项通过。原全量副本 72 通过/4 失败，日志 ui-final.log 与 final-ui 保留；原因是新状态行与原拼接文字断言不符，以及并行弹窗关闭按钮新增带来焦点顺序/模糊定位变化。本轮诊断改为逐行同时验证名称、状态、原消息与模型，不删不自动生成/草稿断言；导入保留原循环并增加关闭按钮节点。其他账号/通用弹窗修正在并行工作中保留。
- 最终固定副本 **83/83 UI（3.5 分钟）** 通过，包含服务相关 9 项；ui-merged.log / merged-ui。副本与当前 Web 类型检查/构建通过，build-merged.log / build-current.log，生产产物一致。
- 新布局覆盖浅深、2560×1380、1280×900、760×560、608×448、125% 浏览器放大，全部操作滚动后可达，无页面/主容器横溢出、无控制台异常。未知保持未检测；共享健康说明一次展示；保存使用原失败草稿和权限/确认流程，不自动生成。相关文本/状态在主题表面最低对比度 4.60:1，contrast-check.json。
- 实机观察首先显示频道页；导航尝试被 16×16 临时截图边界拒绝，未输入。刷新同一目标又返回其他程序画面，停止后未保存无关图像或继续操作。最终服务页原生与 Windows 系统缩放未通过，不以浏览器等价替代。实际授权/服务检测/生成/同步均未操作。

最终合成截图：[浅色宽屏](../../artifacts/services-redesign-20261030-210222/screenshots/services-light-2560.png)、[浅色 1280](../../artifacts/services-redesign-20261030-210222/screenshots/services-light-1280.png)、[深色未知状态](../../artifacts/services-redesign-20261030-210222/screenshots/services-empty-dark.png)、[深色窄窗](../../artifacts/services-redesign-20261030-210222/screenshots/services-dark-760.png)、[125% 放大](../../artifacts/services-redesign-20261030-210222/screenshots/services-light-125.png)。最终 12 图映射见 screenshots-manifest.json；原预览图/失败及旧副本均保留。状态为待验收：用户视觉、最终原生和系统缩放待核。

21:22 身份补充：收口比对又观察到并行 components.spec.ts 续写；最终 current-vs-merged-source.json 单列开发预览/公共控件测试及新增账号布局测试。服务范围字节仍一致、固定副本未变；83 项结论只归固定副本，不继承给之后任何并行变化。其余工程检查以各日志运行时字节为准。

## 22:54 侧栏底部账号入口重构

用户红框只指底部入口，本轮重排为邮箱主行/账号类型及授权次行、36px圆形头像与轻背景，移除整卡描边；保留原授权/导航、完整邮箱描述和独立退出。实际操作与文件归属见[WORK](../worklog/WORK-20261030-224532-sidebar-identity.md)。

artifacts/sidebar-identity-20261030-224532保存初始4文件、副本及SHA256，最终verification-final-source冻结117文件，final-source-sha256.json/final-adapters.json分别记录代码和隔离缓存/5207端口。26/26相关UI与当前/副本Web类型构建通过，current-vs-fixed.json确认当前117文件一致；24图及来源摘要在screenshots-manifest.json，已人工查看浅深/选中/紧凑与缩放焦点。首轮CSS zoom模拟两项失败保留；改用独立1.25DPR/有效视口并保留全部可见性/焦点断言，两主题通过，不称为Windows系统缩放。

[浅色账号入口](../../artifacts/sidebar-identity-20261030-224532/screenshots/sidebar-identity-sidebar-i-a4833--and-a-usable-compact-entry/light-1280-selected.png) / [深色账号入口](../../artifacts/sidebar-identity-20261030-224532/screenshots/sidebar-identity-sidebar-i-c86a0--and-a-usable-compact-entry/dark-1280-selected.png)。最终格式/文档检查与字节汇总见verification.json。子范围待验收，真实WebView2/Windows缩放与用户视觉接受仍待，未修改后端/真实数据、控制日常窗口或提交/发布。

## 23:01 侧栏账号次行文案续改

明确为发布权限已开通/发布权限未开通/管理员授权，移除重复账号类型，仅改展示文案与原断言期望。artifacts/sidebar-copy-20261030-225805记录来源基线、逐文件补丁、117文件副本/摘要及缓存端口适配；8/8相关UI与当前Web类型/构建通过，当前与副本一致。已查看浅深完整文案，草稿/键盘/紧凑与像素比例检查保留。具体失败脚本修正、文件归属和原生待验边界见[WORK](../worklog/WORK-20261030-224532-sidebar-identity.md)。不继承上轮26项或其他会话全量通过结论。

23:01文案身份补充：收口后account-layout.spec.ts出现其他会话后续修改，current-vs-fixed.json单列该测试差异；生产源码与本轮4维护文件仍等于固定副本，8项结论不继承到后续账号测试。格式/781链接检查按实际日志时间点保留。
