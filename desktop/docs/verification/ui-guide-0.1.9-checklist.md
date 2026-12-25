# UI-GUIDE 0.1.9 逐项追溯

关联[详细计划](../project/PLAN-20261102-system-ui.md)和[VER-0026](VER-0026-ui-fonts.md)。源码与浏览器范围完成；不是79项独立测试，也不把人工视觉/真实Windows环境算作通过。每行测试族对应本轮完整164项、AI6项或独立原生记录，具体场景见测试正文；没有因没有修改业务代码而删除已有回归。

| 编号    | 区域             | 本轮处理方式                         | 验证族                                                                                                  | 边界                                              |
| ------- | ---------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| UI01.01 | 字体与字阶       | 公共主题/基础控件/字体               | components.spec.ts / typography.spec.ts / brand-consistency.spec.ts                                     | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI01.02 | 语义主题         | 公共主题/基础控件/字体               | components.spec.ts / typography.spec.ts / brand-consistency.spec.ts                                     | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI01.03 | 按钮体系         | 公共主题/基础控件/字体               | components.spec.ts / typography.spec.ts / brand-consistency.spec.ts                                     | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI01.04 | 输入与选择       | 公共主题/基础控件/字体               | components.spec.ts / typography.spec.ts / brand-consistency.spec.ts                                     | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI01.05 | 复选/开关/分段   | 公共主题/基础控件/字体               | components.spec.ts / typography.spec.ts / brand-consistency.spec.ts                                     | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI01.06 | 加载与反馈       | 公共主题/基础控件/字体               | components.spec.ts / typography.spec.ts / brand-consistency.spec.ts                                     | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI01.07 | 数值与时间       | 公共主题/基础控件/字体               | components.spec.ts / typography.spec.ts / brand-consistency.spec.ts                                     | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI01.08 | 公共细节         | 公共主题/基础控件/字体               | components.spec.ts / typography.spec.ts / brand-consistency.spec.ts                                     | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI02.01 | 侧栏主导航       | 已购外壳保持；标题/浮层细化          | workspace-chrome.spec.ts / sidebar-identity.spec.ts / notifications.spec.ts                             | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI02.02 | 设置子导航       | 已购外壳保持；标题/浮层细化          | workspace-chrome.spec.ts / sidebar-identity.spec.ts / notifications.spec.ts                             | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI02.03 | 窗口栏与顶栏     | 已购外壳保持；标题/浮层细化          | workspace-chrome.spec.ts / sidebar-identity.spec.ts / notifications.spec.ts                             | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI02.04 | 页面头部         | 已购外壳保持；标题/浮层细化          | workspace-chrome.spec.ts / sidebar-identity.spec.ts / notifications.spec.ts                             | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI02.05 | 账号与退出       | 已购外壳保持；标题/浮层细化          | workspace-chrome.spec.ts / sidebar-identity.spec.ts / notifications.spec.ts                             | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI02.06 | 消息中心         | 已购外壳保持；标题/浮层细化          | workspace-chrome.spec.ts / sidebar-identity.spec.ts / notifications.spec.ts                             | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI03.01 | 登录表单         | 共享视觉精修，登录单层焦点保留       | account.spec.ts / ui-remediation.spec.ts / layout.spec.ts                                               | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI03.02 | 注册与验证码     | 共享视觉精修，登录单层焦点保留       | account.spec.ts / ui-remediation.spec.ts / layout.spec.ts                                               | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI03.03 | 找回密码         | 共享视觉精修，登录单层焦点保留       | account.spec.ts / ui-remediation.spec.ts / layout.spec.ts                                               | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI03.04 | 保存会话恢复     | 共享视觉精修，登录单层焦点保留       | account.spec.ts / ui-remediation.spec.ts / layout.spec.ts                                               | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI03.05 | 窗口边界         | 共享视觉精修，登录单层焦点保留       | account.spec.ts / ui-remediation.spec.ts / layout.spec.ts                                               | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI04.01 | 状态范围条       | 列表密度/表头/间距/分页精修          | workbench-layout.spec.ts / workspace-redesign.spec.ts / workflow.spec.ts                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI04.02 | 筛选工具栏       | 列表密度/表头/间距/分页精修          | workbench-layout.spec.ts / workspace-redesign.spec.ts / workflow.spec.ts                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI04.03 | 表格标题行       | 列表密度/表头/间距/分页精修          | workbench-layout.spec.ts / workspace-redesign.spec.ts / workflow.spec.ts                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI04.04 | 任务身份行       | 列表密度/表头/间距/分页精修          | workbench-layout.spec.ts / workspace-redesign.spec.ts / workflow.spec.ts                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI04.05 | 状态与异常       | 列表密度/表头/间距/分页精修          | workbench-layout.spec.ts / workspace-redesign.spec.ts / workflow.spec.ts                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI04.06 | 批量操作         | 列表密度/表头/间距/分页精修          | workbench-layout.spec.ts / workspace-redesign.spec.ts / workflow.spec.ts                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI04.07 | 分页与归档       | 列表密度/表头/间距/分页精修          | workbench-layout.spec.ts / workspace-redesign.spec.ts / workflow.spec.ts                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI05.01 | 详情导航         | 详情分区与确认区精修，原操作保留     | detail-navigation.spec.ts / dialog-detail.spec.ts / execution-feedback.spec.ts / unified-polish.spec.ts | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI05.02 | 任务身份与提示   | 详情分区与确认区精修，原操作保留     | detail-navigation.spec.ts / dialog-detail.spec.ts / execution-feedback.spec.ts / unified-polish.spec.ts | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI05.03 | 内容与封面       | 详情分区与确认区精修，原操作保留     | detail-navigation.spec.ts / dialog-detail.spec.ts / execution-feedback.spec.ts / unified-polish.spec.ts | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI05.04 | 剧情与封面创意   | 详情分区与确认区精修，原操作保留     | detail-navigation.spec.ts / dialog-detail.spec.ts / execution-feedback.spec.ts / unified-polish.spec.ts | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI05.05 | 发布设置         | 详情分区与确认区精修，原操作保留     | detail-navigation.spec.ts / dialog-detail.spec.ts / execution-feedback.spec.ts / unified-polish.spec.ts | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI05.06 | 处理记录         | 详情分区与确认区精修，原操作保留     | detail-navigation.spec.ts / dialog-detail.spec.ts / execution-feedback.spec.ts / unified-polish.spec.ts | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI05.07 | 保存与执行区     | 详情分区与确认区精修，原操作保留     | detail-navigation.spec.ts / dialog-detail.spec.ts / execution-feedback.spec.ts / unified-polish.spec.ts | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI05.08 | 恢复与未知结果   | 详情分区与确认区精修，原操作保留     | detail-navigation.spec.ts / dialog-detail.spec.ts / execution-feedback.spec.ts / unified-polish.spec.ts | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI06.01 | 查询工具面       | 筛选工作面/卡片/抽屉精修             | resource-library.spec.ts                                                                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI06.02 | 结果与排序       | 筛选工作面/卡片/抽屉精修             | resource-library.spec.ts                                                                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI06.03 | 资源卡片         | 筛选工作面/卡片/抽屉精修             | resource-library.spec.ts                                                                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI06.04 | 时间与类型       | 筛选工作面/卡片/抽屉精修             | resource-library.spec.ts                                                                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI06.05 | 空/等待/拒绝     | 筛选工作面/卡片/抽屉精修             | resource-library.spec.ts                                                                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI06.06 | 详情抽屉         | 筛选工作面/卡片/抽屉精修             | resource-library.spec.ts                                                                                | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI07.01 | 账号工作面       | 面板/菜单边界精修，账号绑定保留      | channels-layout.spec.ts / workflow.spec.ts / google-onboarding.spec.ts                                  | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI07.02 | 授权状态         | 面板/菜单边界精修，账号绑定保留      | channels-layout.spec.ts / workflow.spec.ts / google-onboarding.spec.ts                                  | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI07.03 | 账号操作菜单     | 面板/菜单边界精修，账号绑定保留      | channels-layout.spec.ts / workflow.spec.ts / google-onboarding.spec.ts                                  | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI07.04 | 频道列表         | 面板/菜单边界精修，账号绑定保留      | channels-layout.spec.ts / workflow.spec.ts / google-onboarding.spec.ts                                  | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI07.05 | 默认频道与帮助   | 面板/菜单边界精修，账号绑定保留      | channels-layout.spec.ts / workflow.spec.ts / google-onboarding.spec.ts                                  | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI08.01 | 形象草稿         | 形象/同步边界、节奏、反馈细化        | branding.spec.ts / channel-settings.spec.ts / unified-polish.spec.ts                                    | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI08.02 | 素材生成操作     | 形象/同步边界、节奏、反馈细化        | branding.spec.ts / channel-settings.spec.ts / unified-polish.spec.ts                                    | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI08.03 | 预览画布         | 形象/同步边界、节奏、反馈细化        | branding.spec.ts / channel-settings.spec.ts / unified-polish.spec.ts                                    | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI08.04 | 本地与Studio出口 | 形象/同步边界、节奏、反馈细化        | branding.spec.ts / channel-settings.spec.ts / unified-polish.spec.ts                                    | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI08.05 | 同步许可         | 形象/同步边界、节奏、反馈细化        | branding.spec.ts / channel-settings.spec.ts / unified-polish.spec.ts                                    | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI08.06 | 同步结果         | 形象/同步边界、节奏、反馈细化        | branding.spec.ts / channel-settings.spec.ts / unified-polish.spec.ts                                    | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI09.01 | 服务配置面板     | 服务/诊断输入与面板对齐精修          | services-layout.spec.ts / services.spec.ts / diagnostics.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI09.02 | 地址与Key        | 服务/诊断输入与面板对齐精修          | services-layout.spec.ts / services.spec.ts / diagnostics.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI09.03 | 模型选择         | 服务/诊断输入与面板对齐精修          | services-layout.spec.ts / services.spec.ts / diagnostics.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI09.04 | 配置导入         | 服务/诊断输入与面板对齐精修          | services-layout.spec.ts / services.spec.ts / diagnostics.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI09.05 | 能力与生成记录   | 服务/诊断输入与面板对齐精修          | services-layout.spec.ts / services.spec.ts / diagnostics.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI09.06 | 诊断工作面       | 服务/诊断输入与面板对齐精修          | services-layout.spec.ts / services.spec.ts / diagnostics.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI10.01 | 账号身份         | 账号工作面列线、数值与间距精修       | account-layout.spec.ts / v060-services.spec.ts / account.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI10.02 | 授权与会话       | 账号工作面列线、数值与间距精修       | account-layout.spec.ts / v060-services.spec.ts / account.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI10.03 | 历史认领         | 账号工作面列线、数值与间距精修       | account-layout.spec.ts / v060-services.spec.ts / account.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI10.04 | 积分与AI记录     | 账号工作面列线、数值与间距精修       | account-layout.spec.ts / v060-services.spec.ts / account.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI10.05 | 流水与订单详情   | 账号工作面列线、数值与间距精修       | account-layout.spec.ts / v060-services.spec.ts / account.spec.ts                                        | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI11.01 | 常规外观         | 路径/关于及公共字段细化              | application-settings.spec.ts / settings.spec.ts / settings-account-concise.spec.ts                      | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI11.02 | 保存位置         | 路径/关于及公共字段细化              | application-settings.spec.ts / settings.spec.ts / settings-account-concise.spec.ts                      | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI11.03 | 高级网络         | 路径/关于及公共字段细化              | application-settings.spec.ts / settings.spec.ts / settings-account-concise.spec.ts                      | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI11.04 | 关于             | 路径/关于及公共字段细化              | application-settings.spec.ts / settings.spec.ts / settings-account-concise.spec.ts                      | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI11.05 | 四页共同保存区   | 路径/关于及公共字段细化              | application-settings.spec.ts / settings.spec.ts / settings-account-concise.spec.ts                      | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI12.01 | 确认框公共结构   | 共用弹窗结构保留，正文与菜单层次精修 | dialog-style.spec.ts / import-actions.spec.ts / components.spec.ts / dialog-detail.spec.ts              | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI12.02 | 草稿与退出       | 共用弹窗结构保留，正文与菜单层次精修 | dialog-style.spec.ts / import-actions.spec.ts / components.spec.ts / dialog-detail.spec.ts              | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI12.03 | 来源导入与批量   | 共用弹窗结构保留，正文与菜单层次精修 | dialog-style.spec.ts / import-actions.spec.ts / components.spec.ts / dialog-detail.spec.ts              | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI12.04 | Google向导       | 共用弹窗结构保留，正文与菜单层次精修 | dialog-style.spec.ts / import-actions.spec.ts / components.spec.ts / dialog-detail.spec.ts              | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI12.05 | 订单/恢复/配置框 | 共用弹窗结构保留，正文与菜单层次精修 | dialog-style.spec.ts / import-actions.spec.ts / components.spec.ts / dialog-detail.spec.ts              | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI12.06 | 菜单与消息浮层   | 共用弹窗结构保留，正文与菜单层次精修 | dialog-style.spec.ts / import-actions.spec.ts / components.spec.ts / dialog-detail.spec.ts              | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI12.07 | 资源抽屉         | 共用弹窗结构保留，正文与菜单层次精修 | dialog-style.spec.ts / import-actions.spec.ts / components.spec.ts / dialog-detail.spec.ts              | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI13.01 | 控制页头部       | 本机AI面板与代码区统一               | local-ai-ui/control.spec.ts / local-ai-ui/ui-remediation.spec.ts / native/local-ai-control.mjs          | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI13.02 | 会话与模型       | 本机AI面板与代码区统一               | local-ai-ui/control.spec.ts / local-ai-ui/ui-remediation.spec.ts / native/local-ai-control.mjs          | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI13.03 | 生成区           | 本机AI面板与代码区统一               | local-ai-ui/control.spec.ts / local-ai-ui/ui-remediation.spec.ts / native/local-ai-control.mjs          | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI13.04 | 本机Key与代码    | 本机AI面板与代码区统一               | local-ai-ui/control.spec.ts / local-ai-ui/ui-remediation.spec.ts / native/local-ai-control.mjs          | 源码与相应自动回归范围已核对；人工视觉仍待确认    |
| UI13.05 | 独立面板与回调   | 本机AI面板与代码区统一               | local-ai-ui/control.spec.ts / local-ai-ui/ui-remediation.spec.ts / native/local-ai-control.mjs          | 控制页通过；回调页样式源码核对，实际回调/原生待验 |

本地联调：L01/02/03匿名入口和两条Rust正常TLS传输通过；L04保留原账号配置未切换；L05/06按用户“无本地测试账号，先完成无需登录的联调”延后；L07仅匿名拒绝已核对，全局videos额外开发门禁仍待平台解除；L08本轮免登录记录完成。原生输入被物理Esc中止，未控制窗口或关闭系统保护。
