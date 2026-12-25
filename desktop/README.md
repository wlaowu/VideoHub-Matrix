# VideoHub 桌面端

本目录属于 VideoHub 单仓。开发前按[桌面协作规则](AGENTS.md)检索[台账](docs/project/tasks.md)和[文档入口](docs/README.md)。以实际工作树和仓根 CI 的分支条件为准。

在 Windows 的本目录安装依赖后运行 `npm.cmd run dev`。授权服务由 `VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN` 配置，本地联调默认地址为 `http://127.0.0.1:8230/`。验证命令见[按影响选择验证](docs/engineering/verification.md)。

合仓前的 [release2.0 接手说明](docs/handoffs/START-HERE.md)与[架构方案](https://github.com/wlaowu/VideoBuddy-YouTube-platform/blob/release2.0/docs/design/youtube-release2-architecture.md)供历史追溯。

以下为原桌面端的历史记录。

2026-11-19 00:24，PM-20261118-001工程及发布范围已完成，待用户安装与真实授权恢复验收。客户端0.1.16／5a7d19c、平台b19aba7及production恢复合同已接收；676完整UI、签名制品和完整HTTPS通过。[VER-0094](docs/verification/VER-0094-license-self-recovery.md)。

2026-11-18，PM-20261118-001原授权设备自助恢复实施与完整验证中。原授权有效且新旧安装不匹配已真实只读确认；登录前和账号页的密码＋专用验证码恢复已实现，尚未改真实绑定或发布稳定更新。[本轮验收](docs/verification/VER-0094-license-self-recovery.md)。

2026-11-18，重装后授权恢复续接PM-20261108-001。两项隔离诊断通过；真实设备绑定未读回、未修改，待维护连接恢复。当前稳定0.1.15保持。[诊断与恢复条件](docs/worklog/WORK-20261118-license-device-recovery.md)。

2026-11-13 15:06，PM-20261113-001工程与发布范围已完成，用户安装及真实业务待验。Publisher release-1.0源码d6a5581、平台最小生产修复d6dbe3b及0.1.15稳定更新已接收，包含此前本机删除／Google账号移除修复。[本轮验收](docs/verification/VER-0093-material-topic-budget.md)。

2026-11-11 14:54，0.1.13已在videokit.live稳定发布，平台production的457运行文件、原会话／Key和12项只读接口接收及959秒健康观察通过。客户端502核心、101原生／19既有ignored、668桌面UI、7独立AI UI、51Node与714生产输入、完整HTTPS和新旧更新验签一致。15:01平台发布指针已独立核对一致。WSL日常服务保持停止；真实安装、付费AI／YouTube及自然采集周期单列。[更新与下载](docs/updates/publisher-online-updates.md) / [VER-0090](docs/verification/VER-0090-publisher-0112-alignment.md)。

2026-11-11，自动批次持续恢复、话题超限、失效频道与混选删除、独立授权精修完成源码和隔离回归。498核心、101原生／19既有ignored、668完整桌面UI与51Node通过。图片网关已运行接收，客户端修改待新安装包及用户真实业务接收。[VER-0089](docs/verification/VER-0089-account-and-automation-recovery.md)。

2026-11-10 13:39，新域名价目地址BUG-0084已修复并真实接收，现有0.1.11无需重装；同源GET和日常窗口恢复1／5／5／5价目、错误框消失，余额920保持。仅关闭该范围，全仓版本及实际付费生成仍单列。[修复记录](docs/bugs/BUG-0084-production-billing-origin.md)。

2026-11-10 12:39，指定账号续期及日常安装0.1.11接收完成，正式账号／AI地址已为videokit.live、原10条任务接续。全面复查发现服务端价目仍返回旧IP，且新机运行1479ce75与本地／GitHub3750de6不同，当前整体对齐未通过、发布业务待修复。[BUG-0084](docs/bugs/BUG-0084-production-billing-origin.md) / [当前验收](docs/verification/VER-0088-publisher-0111-release.md)。用户本轮不增加积分、不运行付费生成或上传。

2026-11-10 01:46，新服务器平台已部署3750de6，0.1.11已在videokit.live稳定发布，包含受控同账号资料接续及登录式一体更新／授权UI。492核心、100原生／19既有ignored、49Node、664完整桌面UI、7独立AI UI、真实WebView2窗口和完整HTTPS验签通过。旧IP安装版首次切换需安装新域名包，用户安装与有效账号真实AI另验。[安装与更新](docs/updates/publisher-online-updates.md) / [VER-0088](docs/verification/VER-0088-publisher-0111-release.md)。

2026-11-09 23:33:51，0.1.10已发布稳定更新，包含最新自动批次服务恢复、整批继续与授权／更新／加载页面精修。486核心、100原生／19项原ignored、49Node、657完整桌面UI及7独立AI UI及完整HTTPS包验签通过，实际安装与用户业务单列。[更新操作](docs/updates/publisher-online-updates.md) / [本轮验收](docs/verification/VER-0086-publisher-0110-release.md)。

2026-11-09，自动批次短暂检测断网、整批继续预算及重复手动重试锁修复源码与隔离验收完成。486核心、100原生、65相关UI和49Node通过，当前安装包仍为原0.1.9制品，后续更新与真实业务单列。[VER-0084](docs/verification/VER-0084-automation-continuation.md)。

2026-11-09 19:36，0.1.9基线后的独立授权、更新、关于说明及登录加载底栏UI精修源码完成，80项相关UI、49Node及Web构建通过，安装版接收与用户视觉待验。[VER-0083](docs/verification/VER-0083-update-access-polish.md)。

2026-11-09 18:11，0.1.9通过本地受控入口发布稳定更新，包含上传持续恢复、发布账号上限3和原加载UI恢复。481核心、100原生、49Node及647完整UI通过，完整HTTPS包和原生签名通过。Actions仍受GitHub计费限制，实际Windows安装与Authenticode边界单列。[更新操作](docs/updates/publisher-online-updates.md) / [验收](docs/verification/VER-0081-publisher-019-release.md)。

2026-11-09，0.1.8统一客户端完整门禁与稳定更新已发布，平台5ffe33e完整Actions和实际运行已对齐。477核心、100原生、49Node、642UI及完整HTTPS包验签通过，Windows实际安装和真实业务由用户验收，Authenticode未配置。[更新操作](docs/updates/publisher-online-updates.md) / [验收](docs/verification/VER-0076-retry-preflight.md)。

2026-11-08 17:00，Publisher License导入、双端API及远端schema38工程接收完成。0.1.5已发布稳定更新通道，621项完整桌面UI、真实HTTPS下载和版本绑定签名通过。实际Windows安装与用户文件激活待用户验收。[使用与更新](docs/updates/publisher-online-updates.md) / [本轮证据](docs/verification/VER-0074-publisher-license-import.md)。

2026-11-08 06:04，0.1.3在线升级工程接收完成。源码开发继续使用npm.cmd run dev。0.1.3完整／联网签名安装候选、正式独立数据身份、后台检查下载与显式重启已接入，两端Actions和真实HTTPS接收通过。实际安装升级与稳定放行见[操作书](docs/updates/publisher-online-updates.md)和[VER-0071](docs/verification/VER-0071-publisher-online-updates.md)。

2026-11-08，在线升级按本轮授权实施。正式数据身份、签名候选、后台下载及显式重启、开发数据接收、HTTPS 分发和受控稳定晋升见[在线升级操作书](docs/updates/publisher-online-updates.md)，验证状态按[VER-0071](docs/verification/VER-0071-publisher-online-updates.md)更新。

2026-11-08，安装后启动显示构建目录的BUG-0075已修复，旧安装包撤回。新包2f054c6完成实际EXE内嵌与外置资源、生产页面及工程验证，正常安装启动待用户确认。平台4dacde6完整Actions与远端／WSL运行接收完成。[当前验收](docs/verification/VER-0070-latest-release-sync.md)。

2026-11-07，发布文案、任务详情与资源详情三页对齐精修完成源码及隔离验证，正常窗口视觉待验。字段/素材库统一边线，资源图文同顶，已发布任务精简准备操作。[验收记录](docs/verification/VER-0058-publication-detail-polish.md)。

源码仓库为[video-publisher-desktop](https://github.com/wlaowu/video-publisher-desktop)，当前采用dev开发分支。开发中功能、已知问题及验收范围以[当前台账](docs/project/tasks.md)为准。

2026-10-31 19:45：V0.6.0当前范围的源码和隔离验证完成，AI使用API Key＋软件License，保留只读记录、图片缓存恢复及历史兼容；普通频道素材保留，手机适配已撤回。完整140核心/45原生/147 UI通过；真实服务及运行后台重载仍待验，整体迁移未完成。见[本轮验证](docs/verification/VER-0022-v060-sync.md)。

React + TypeScript + Vite + Tauri 2 + Rust，面向 Windows x64。工程根目录为 F:\video-publisher-desktop。

开发入口继续使用源码。默认的 `npm.cmd run package:windows` 生成关闭在线更新的 QA 包。获准正式签名后使用 `npm.cmd run package:windows -- --release`。发行凭据、产物及 Windows 验收条件见[打包说明](packaging/README.md)。
包含工作台、主题、本地设置保存、单实例及通用防回归材料。原项目完整 V0.5 迁移正在实施：账号与工作区、素材、任务执行、Google、频道形象和独立本机 AI 已接入，仍需全量对照与原生业务验收；实际范围与状态见 [当前台账](docs/project/tasks.md)。

2026-10-31 V0.6.0 业务同步进行中；用户最新明确 AI 使用 **API Key＋软件 License 双重授权**，取消横幅手机安全区及手机显示修复要求。普通频道素材、图片缓存恢复、历史兼容和本人只读记录继续按 [当前范围](docs/features/FEAT-0005-source-v060-delta.md) 实施与验证；[原核查](docs/verification/VER-0020-source-v060-audit.md) 保留历史来源事实。

## 现在启动

本机桌面已有带项目 logo 的 **Video Publisher** 快捷方式，双击即可打开工作台，无需输入命令或保留终端窗口。首次启动或源码变化后需等待编译；再次双击会唤回已打开的窗口。关闭应用窗口即可退出。启动失败会弹出提示，日志位于 `artifacts/launcher/`。这是源码开发入口，仍依赖本目录及已安装的开发环境。

本机依赖已安装，进入目录运行：

```powershell
cd F:\video-publisher-desktop
npm.cmd run dev
```

开发窗口已在新路径完成保存、关闭、重开和第二实例验证。验证后已关闭，端口已释放。
仅预览 UI 可用 npm.cmd run dev:web；浏览器预览没有本地保存能力。

独立本机 AI 使用 `npm.cmd run dev:ai`；原有订阅图片适配使用 `npm.cmd run dev:ai -- --codex-images`。本机 AI 独立启动，不创建桌面窗口。默认回环端口 18765，详细参数与限制见 [开发说明](docs/development.md)；真实外部授权和生成尚未通过本轮联验。

## 新电脑或重新安装依赖

准备 Node.js 24.18+、Rust MSVC、Visual Studio C++ 构建工具、CMake 和 WebView2 Runtime，再运行 npm.cmd ci 和 npm.cmd run dev。CMake 用于构建兼容原图片请求指纹的原生 JPEG 库。
依赖首次安装需要联网，package-lock.json 与 Cargo.lock 必须保留。
不复制 target、node_modules 或用户配置。移动目录的处理见 [初始化清单](docs/migration/new-project.md)。

## 开发资料

- [交付与接手](docs/handoffs/START-HERE.md)
- [AGENTS 开发规则](AGENTS.md) / [工程规范](engineering-standards.md)
- [架构](docs/architecture.md) / [开发命令](docs/development.md) / [UI 开发指引](docs/ui-guide/README.md) / [历史规范](docs/ui-guidelines.md)
- [通用 Bug 防回归](docs/bugs/prevention.md)
- [本批验收](docs/verification/BASELINE.md)
- [docs 分类总入口](docs/README.md)

仅编译程序可使用build:desktop / build:release；完整应用及安装资源请使用package:windows。后续更新代码后从同一入口重新构建安装器。

公共组件开发预览：[http://127.0.0.1:5197/__ui](http://127.0.0.1:5197/__ui)（开发服务启动后访问）；使用与维护见 [公共组件文档](docs/ui-components.md)。
