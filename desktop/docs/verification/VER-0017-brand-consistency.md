# VER-0017 应用标志一致性补验

工作项 [PM-20261030-003](../project/tasks.md)，缺陷 [BUG-0018](../bugs/BUG-0018-brand-icon-consistency.md)，过程 [WORK](../worklog/WORK-20261030-2342-brand-consistency.md)。实际工作跨北京时间 2026-10-30 23:42 至 2026-10-31；本条仅覆盖品牌补修，不替代并行全 App 精修验收。

## 原因与修复

BrandLockup 用 Lucide Grid2X2 和主题背景临时拼出线框图标，Windows 一直用本项目既有的实心四格；此前逐页审查没有将品牌跨原生入口对照，这是实际漏项。现在 BrandLockup 直接导入 `crates/desktop-shell/icons/source.svg`，CSS 只控制 42px/28px 显示尺寸。侧栏、登录标题栏、开发预览均由同一组件承载；原生图标和快捷方式不变。

## 本轮证据

目录：`artifacts/brand-consistency-20261030-2342`，需随外部验收材料保管，不入源码 Git。初始全工程字节身份：`artifacts/migration/bytes-2026-10-30T15-55-59.017Z.json`；原项目 71 文件仍逐项相同，未搬运真实数据或凭据。

- 原始真实 React 侧栏截图与 native PNG 比较，平均 RGB 通道差 **42.030234315948604**，断言小于 3 失败；报告保存在 `red/ui-result.json`，原失败截图保留在 `red/results`。
- 修复后原单项通过。扩展到登录页时，测试本身未正确处理透明祖先背景、28px 标志位于半像素处时的 28×29 截图边界，以及 512px PNG 缩小的采样质量。保留 expanded-first/second/third、login-layout、login-snapping 各报告；根据实际矩形/像素修正比较方法，生产实现没有因此变化，阈值始终小于 3。
- 最终品牌 UI **5/5**：侧栏浅/深分别 **1.7417 / 1.6374**，登录浅/深 **2.5895 / 2.4216**，favicon 文件一致性通过；实际图像以透明祖先合成背景、显示尺寸、截图像素边界和高质量缩小比较，pageerror 为空。`ui-result.json` 及 4 个 `brand.png` 对应这次测试。
- 侧栏身份、125% 浏览器像素比例、草稿保护/键盘退出、消息提醒两主题等既有 **8/8** 在前两轮 13 项中分别通过（整批为 11 通过/2 登录测量失败）；生产文件此后未改，不将它写成最终单批 13/13。
- 当前 EXE 从文件提取的 32×32 关联图标，与 native ICO 对应帧逐像素相同。favicon/native ICO 全字节 SHA256 同为 `7a8363a0045be40bda93c7c0e17d462384fadf5b12367ccf4edce80062ec5e56`；16、24、32、48、64、256 六帧相同，现有对应 32/64 PNG 也一致。见 `resource-check.json` 和只读检查脚本。
- 桌面 `Video Publisher.lnk` 目标为 Windows wscript，参数是本工程 `scripts/start-desktop.js`，IconLocation 为本项目 `crates/desktop-shell/icons/icon.ico,0`，归属明确。
- Web 类型检查/构建通过，Node **5/5** 通过；未修改 Rust/原生资源，不运行无关 Cargo 构建或重启应用。

## 原生边界与恢复入口

当前 PID 38444/本项目 EXE 路径已核对。只读工具绑定该窗口后，截图却返回了错误窗口；该截图不保存进项目、不作为本产品证据，停止此路径，不再尝试激活/切换。**本轮不能声称真实 WebView2、任务栏和系统缩放的最终屏幕逐像素验收通过**。程序内嵌图标文件核对与浏览器实际渲染各自有效，不替代系统显示检查；未清图标缓存或启动/关闭其他窗口。

源码修复及浏览器/资源补验已完成；BUG 状态 fixed，保留真实原生视觉待验。恢复时只需用正确归属的只读原生截图复核侧栏和任务栏，无须重新设计 Logo 或复制凭据。字节最终清单见 WORK 收尾补记；共享文件后续变化须重新核对。
