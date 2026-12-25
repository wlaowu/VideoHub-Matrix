# 应用内原生控件升级

PM-20261030-003 / FEAT-0002 / Codex / P1 / 进行中。用户认可上一轮提升，要求先全面升级下拉、日历等原生控件，再进入下一任务。此要求取代旧UI文档“保留原生select/日期输入”的本轮范围。已购壳层、主题、Logo、业务语义和已完成字体/视觉保留。

范围：全部可见select、日期筛选、模型datalist、数字步进、checkbox/radio；统一自定义可见组件/弹层与键盘、焦点、禁用、错误、长内容、宽窄浅深。保留系统文件/目录对话框及标准输入语义；不把组件升级扩大到业务或平台部署。仅本地WSL基准，Google M08暂缓。

实施顺序：1盘点与冻结；2公共选择/日历/建议/数字/勾选控件及DEV状态例；3替换桌面和本机AI所有实际入口；4真实交互回归、嵌套Esc/Tab/焦点、日期边界/清空/时区、失效选项、忙态、草稿和业务回归；5格式/两前端构建/文档与证据交付。

采用React Aria的无样式可访问交互，皮肤使用本项目token；不从平台复制组件。可见弹层放在所属dialog内部或body，防止原生dialog将外部portal设为inert；不增加业务控制器。所有选项语义、默认值、未知/失效项、精确账号频道值、模型自由输入和日期YYYY-MM-DD/清空语义保留。

完成条件：原生弹出选择/日历/datalist不再作为可见操作面；应用内全部调用使用唯一组件；测试真正打开选项/日历，不依赖隐藏原生元素selectOption；原业务断言、输入/草稿/请求与错误保留。源码、浏览器和实际WebView2分别记录，上一轮物理Esc后本轮继续不操作用户窗口。

仓库F:\video-publisher-desktop，dev，HEAD a4ad30ad4ec08769024e07596709bac16deb2cbc。开工676文件SHA及dirty patch见artifacts/custom-controls-20261102/before.json/before.patch；保留其他会话，未提交推送。

2026-11-03 续接同一范围，未重开 PM。已完成全部入口接入、字段语义和最终构建/定向检查；最终完整 UI 复跑进行中。实际失败和修正、共享文件归属、验收边界集中见[VER-0027](../verification/VER-0027-custom-controls.md)。不继承上一批 Rust/原生通过结论；本批未改 Rust，不进行后台重启。

实现文件：ui/Select、DateField、ModelInput、NumberInput、ChoicePopup；Fields/index 及桌面任务、频道、资源、服务和本机 AI 调用；choice-controls 与原页面布局样式。Checkbox/radio 保留语义，数字手输不失焦裁剪，模型自定义值不被建议覆盖。原生文件对话框、认证自动填充和已购壳层保留。

测试通过可见菜单选择，不用 selectOption 访问隐藏回退；新增闰日/时区、纯日期到原 UTC 边界、清除、数字上下限和非法草稿、长列表、复合 ID、原始表单值、Tab/Shift+Tab、Esc、焦点归还、浅深窄窗案例。按样例失败定位后修复，不跳过断言。

2026-11-03 00:52 收口：控件源码和隔离验证完成，子范围待原生/人工视觉。当前共享副本combined-ui.log为41/41，输入冻结为combined-ui-inputs.json；随后其他会话改动由final.json的stageDrift单列，不继承其后续字节。BUG-0027 closed，普通勾选disabled规则不再显示隐藏switch input。两端当前构建通过，保留中途共享Tooltip类型失败；未修改Tooltip或认领并行精修成果。最终逐文件身份、补丁和归属见artifacts/custom-controls-20261102/final.json。没有进入下一项任务，没有提交/推送/发布。
