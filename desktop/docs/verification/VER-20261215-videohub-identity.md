# PM-20261215-011 VideoHub 品牌与任务状态入口验收

2026-12-15，分支 `feat/monorepo-release-2.0`，基线 `84ffb3ca023c0331fa09741c9678739f8765bbb7` 加已有双端改动。工作区维护期间形成的检查点为 `d5946a95`，已复核受测输入。见[执行记录](../worklog/WORK-20261215-videohub-identity.md)。

## 可见效果与操作

- [桌面字标](../../apps/web/src/components/BrandLockup.tsx)与[登录界面](../../apps/web/src/components/YouTubeLogin.tsx)显示 VideoHub 和中文副标题。检查三种工作台配色、侧栏收起及展开、浅色与深色登录。保留原生图标。
- [任务状态](../../apps/web/src/components/JobActivity.tsx)将过程入口并入整枚标签。有记录时点击或按 Enter 打开，按 Esc 关闭，焦点回到原标签。无记录时没有箭头和多余焦点。保留原业务状态、筛选和任务操作。
- Linux Chrome 模拟桥检查 2560×1392、1280×900、1280×840、1100×730、760×560、608×520 和 1600×1000 模拟 125% 缩放。三主题下状态列、侧栏字标和页面无额外横向溢出，窄窗保留表格局部滚动。登录使用 480×460。
- 管理台连接临时 PostgreSQL 17，核对 1280×900 浅色和深色登录、两种主题下的常规与宽屏导航字标及窄窗折叠图标。管理台保留翡翠色。邮件和导出通过本机夹具核对，未向外部收件人发送邮件。

## 工程验证

- 根目录 `npm run check:contracts` 七组共享文件和既有 34 项 SHA-256 基线一致。`npm run format:check`、`npm run build:server`、`npm run test:server` 通过。服务端六组共 187 项通过。补充的静态资源、管理台页面与导出、上游夹具共 5 项通过。
- 桌面 Node 测试 66 项通过。Linux 和 Windows 的 Web 与本机 AI 前端构建通过。构建有第三方模块指令等提示。独立 AI 界面在 Linux Chrome、Windows Edge 各 7 项通过。Windows Edge 另通过侧栏、登录和过程标签 5 项。
- Linux 经桌面 Cargo 包装器执行格式、检查、Clippy 和核心测试，排除 Windows 壳，658 项通过。Windows 独立目录使用 MSVC 执行原生四项，全部退出 0。核心 662 项和原生壳 140 项通过，原有 20 项需授权或环境的用例忽略。未改变用例的忽略条件。见 `rust-final.log` 及 `windows/fresh-*.log`。
- Windows 使用项目的 `native-verification,custom-protocol` 调试构建，独立数据目录、本机模拟账号服务及真实 Tauri IPC。在 WebView2 125% 缩放下核对 480×460 登录、1280×816 工作台、原生窗口标题、字标副标题和键盘收展侧栏。空工作台使用模拟账号，任务状态的交互另由 Edge 和 Chrome 模拟桥覆盖。验证专用构建另有一个未用常量提示。
- 先后核对 537 项 Windows 源码与包装输入、50 项本机工具摘要、576 项前端输入。桌面工作台、独立本机 AI 和服务端构建产物中未检出旧字标。客户端与管理台字标几何一致，六个更名的管理台图标与开工原件逐字节一致。
- 初次全量界面检查在 362 项通过后中断，六个在途用例的跟踪文件显示浏览器或页面已关闭，无最终退出记录。使用 PM-20261215-010 续接的合并副本复验，相同的 576 项输入清单逐字节一致。无筛选 `npm run test:ui -- --workers=5 --fully-parallel` 832 项全部通过，0 失败、0 跳过、0 重试。六个先前中断的用例也通过了。结果保存在 `final-ui.log` 和 `final-ui.json`。桌面文档链接与格式检查通过。

## 验收范围

本机 `desktop/artifacts/PM-20261215-011/` 保留输入清单、测试日志、改前和改后截图、离线 `index.html` 与八页 `VideoHub.pdf`。截图均使用演示数据。沿用既有安装标识、可执行文件名、用户目录、授权凭据及协议。未生成 NSIS 安装包、签名、安装或发布。已有安装升级、快捷方式迁移和真实账号授权未验证。
