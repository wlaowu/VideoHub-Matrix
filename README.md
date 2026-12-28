# VideoHub Matrix 3.0

为公司内部的 YouTube 短剧频道矩阵开发。目标是把获授权的片源从发现、采集、分剧、合成和 AI 创作，送入共享片库，再由云端排期、发布和恢复异常。

**当前可验证**　Windows 工作站能模拟任务、关窗、重连和恢复。[服务端骨架](docs/08-测试与验收/VER-20261226-server-access.md)已在隔离 PostgreSQL 验证管理员建号、首次改密、按频道读取与交接，以及工作站名额和转派。[开发前复核](docs/08-测试与验收/VER-20261226-readiness.md)已验证 Redis 限流键和 Temporal 就绪探针。编排进程目前只注册这个探针。

**尚未贯通**　桌面账号协议、真实素材交付、频道授权、排期写入与云端长视频发布仍待接入或验证。进度以[项目交接](docs/项目交接.md)和[任务台账](docs/07-开发任务/tasks.md)为准。

[项目管理中心](docs/00-项目管理中心/index.html) · [文档导航](docs/README.md) · [离线首页](docs/index.html) · [20 页架构演示](docs/03-架构演示/index.html) · [38 页技术图册](docs/05-技术架构/index.html) · [六阶段统一方案](docs/01-六阶段方案/VideoHub-六阶段统一方案.md) · [验收对照表](docs/01-六阶段方案/VideoHub-阶段与源码验收对照.xlsx)

## 项目目录

从仓根打开项目，先读[协作规则](AGENTS.md)、[双端开发规范](docs/06-开发规范/README.md)和[目录与模块边界](docs/05-技术架构/01-总体架构/项目目录与模块边界.md)。仓根脚本把安装、构建和测试委派给各端。工作站与服务端独立打包，各自保留锁文件。

| 位置                                                                | 负责内容                                                             |
| ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [desktop/](desktop/README.md)                                       | Windows、Rust、Tauri、React 工作站。浏览器预览和原生运行使用不同入口 |
| [server/](docs/05-技术架构/03-服务端架构/postiz.md)                               | 自托管 Postiz 二次开发。Next.js 管理台、NestJS API、Temporal 编排    |
| [docs/](docs/README.md#日常维护)                                    | 统一维护原稿、开发规范与验收。Windows 快捷方式访问同一目录           |
| [scripts/](scripts/)                                                | npm 命令委派、跨端检查、组件验证和文档导出                           |
| [.github/](.github/workflows/) 与 [.vscode/](.vscode/settings.json) | GitHub Actions 工作流与共享工作区设置。本机配置、缓存与验收证据默认隐藏           |

## 首次开发

GitHub Actions 已开启，直接推送 develop 或任务分支不会触发 push 工作流。先按[角色与触发范围](docs/06-开发规范/Git协作规范.md#检查边界)完成本地验证。以下命令均在仓根运行。仓根与桌面建议使用 **Node.js 24.x（至少 24.18.0）** 和 npm。服务端在 Linux x64 使用[仓内工具](scripts/postiz-tools/package.json)提供的 Node.js 22.24.0 和 pnpm 10.6.1，不切换全局环境。

### Linux x64 或 WSL

```sh
npm run check:workspace
npm run install:all
npm run check:all
```

首条检查需要 Git 工作树，无需安装项目依赖。安装步骤按各端锁文件安装，生成 Prisma Client。只做一端时运行 `npm run install:desktop` 或 `npm run install:server`。服务端的启动与数据库验证单独进行。

- `npm run dev:recovery` 启动[采集与恢复热加载](docs/09-部署与运维/本地联调.md#工作站热加载)。Windows 可在 WSL 仓根运行 `bash scripts/quality/install-recovery-shortcut.sh` 创建 Windows 客户端和管理台快捷方式。
- 客户端快捷方式启动 Windows Tauri 调试窗口。管理台快捷方式启动 Next.js 采集管理页，可用 `npm run dev:admin` 单独启动管理台。两端复用本机 5398 隔离服务。支持[双站归属、原单和模拟核账](docs/09-部署与运维/本地联调.md#双站联调步骤)，本机重启保留数据。运行 `npm run test:collection` 后，可用 `npm run test:recovery-matrix`、`npm run test:recovery-ui`、`npm run test:recovery-admin` 依次复验。
- `npm run dev:desktop:web` 在 `http://127.0.0.1:5297/` 预览前端，`/#workstation` 可查看未连接的模拟页面。浏览器不会启动 Rust 后台。
- `npm run dev:server` 依赖已配置的隔离环境。先按[本地联调说明](docs/09-部署与运维/本地联调.md)准备 PostgreSQL、Redis、Temporal 与本机变量。不得使用旧项目数据或生产凭据。

### Windows 原生工作树

使用独立的完整仓库工作树。契约和文档检查需要两端源码，只需安装桌面依赖。在本机安装 Node.js、MSVC、Rust 和 WebView2。准备 rustfmt 和 Clippy，Rust 工具链使用 1.98.1。不要从 WSL 复制依赖或 target 缓存。

```powershell
npm.cmd run install:desktop
npm.cmd run check:windows
```

`npm.cmd run dev:desktop` 启动默认窗口，`npm.cmd run dev:desktop:workstation` 启动带独立后台的调试工作站，只运行模拟任务。它们和浏览器预览共用 5297 端口，一次选择一个入口。切换版本前按[桌面说明](desktop/README.md)确认待处理请求并安全退出旧后台。

## 按影响选择验证

| 仓根命令                                             | 实际覆盖                                                                                                                   |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `npm run check:branch`                               | [日常分支核对](docs/06-开发规范/Git协作规范.md#检查边界)，总控加 `-- --control`，开发加 `-- --task <分支> <基线SHA>`                                              |
| `npm run check:workspace`                            | Git 索引、忽略与换行规则、VS Code 过滤、平台分流、分支隔离测试                                                             |
| `npm run session:titles` | 按总控登记顺序自动生成会话标题，见[会话登记](docs/07-开发任务/01-并行任务状态与依赖清单.md#会话编号登记) |
| `npm run check:quality`                              | 快速检查工作区、文档、数据、架构与服务端格式，需安装两端依赖                                                               |
| `npm run test:collection` | [A4 双端隔离联调](docs/08-测试与验收/VER-20261226-collection-a4.md)，需 Linux、本机 Docker 与预置镜像 |
| `npm run test:scenarios`                             | [隔离示范](docs/06-开发规范/通用开发规范/自动检查规范.md#4-跨端示范)验证 T04、T05，单独运行                                |
| `npm run check:architecture`                         | Linux x64 或 WSL 安装两端依赖后运行，检查服务端模块边界、桌面 IPC 与 Rust 直接依赖，无需构建应用                           |
| `npm run check:docs` · `npm run check:contracts`     | 分别核对文档与历史证据、十组跨端夹具路径、UTF-8 JSON 和字节                                                                |
| `npm run build:desktop:web` · `npm run test:desktop` | 前者构建桌面 Web，后者运行桌面 Node 测试、文档与格式检查                                                                   |
| `npm run check:data`                                 | Linux x64 或 WSL 安装服务端依赖后运行，离线检查契约及反例、工具版本、环境模板与 Prisma 模型。已纳入 `test:server`          |
| `npm run build:server` · `npm run test:server`       | 前者构建三个应用，后者已包含该构建、契约、边界、格式、组件及离线接入测试                                                   |
| `npm run check:all`                                  | 保持原有跨端工程检查，顺序执行桌面 Web 构建、`test:desktop`、`test:server`                                                 |
| `npm run check:ui` · `npm run test:ui`               | 前者检查组件入口和目录，后者包含前者、双端示例、浏览器交互和视觉检查。需本机 Chromium 或 Chrome，可用 `CHROMIUM_PATH` 指定 |
| `npm run check:rust`                                 | 通过桌面 Cargo 包装脚本检查格式、核心与后台的 Clippy、调试及发布配置测试。依赖本机 Rust 工具链                             |
| **`npm run check:linux`**                            | Linux x64 综合验证，依次运行 `check:workspace`、`check:all`、`check:rust`、`test:ui`。需要上述全部前提                     |
| **`npm.cmd run check:windows`**                      | Windows 原生验证，覆盖契约、桌面格式、Web 构建、Rust 工作区与模拟特性、Node 测试、文档及发布配置下的后台拒绝模拟测试       |

两种平台验证分别记录。隔离数据库读写、真实登录、窗口人工操作、NSIS 安装升级和平台发布需另验。详细范围见[桌面验证](docs/06-开发规范/桌面端/verification.md)和[服务端验证](docs/06-开发规范/服务端/verification.md)。0.2A 已启用独立桌面身份，0.2B 正式数据库与账号迁移暂缓。禁止沿用旧签名和发布通道。

## 接入记录

- [上游提交及摘要](server/postiz.upstream.json) · [Postiz 上游文档](server/README.md) · [AGPL v3](server/LICENSE)
- [服务端接入与备份](docs/07-开发任务/worklog/WORK-20261225-postiz.md) · [原骨架与本地参考快照](docs/07-开发任务/worklog/WORK-20261225-skeleton.md)
