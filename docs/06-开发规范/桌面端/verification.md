# 骨架验证

页面改动先按[组件开发规范](../UI设计规范/组件开发规范.md)检查复用和布局。桌面测试包含组件边界和行为。两端依赖齐备时在仓根运行 `npm run test:ui` 验证真实组件，另用工作站实际窗口检查布局、焦点和断连恢复。

在 Linux x64 仓根首次安装用 `npm run install:all`。运行 `npm run check:all`，覆盖桌面 Web 构建、格式、文档、骨架单测、项目边界、七组冻结夹具及 Postiz 三个应用的构建和接入测试。仅验证桌面时用 `npm run install:desktop`、`npm run build:desktop:web` 和 `npm run test:desktop`。

## 仓根验证入口

| 执行环境         | 命令                        | 范围与前提                                                                                                                                                                                                                                       |
| ---------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Linux x64 或 WSL | `npm run check:linux`       | 顺序运行 `check:workspace`、`check:all`、`check:rust` 和 `test:ui`。准备 Git 工作树、两端依赖、Rust、rustfmt、Clippy 和本机 Chromium 或 Chrome。                                                                                                 |
| 只验证核心和后台 | `npm run check:rust`        | 在仓根执行。检查 Rust 格式，运行核心与后台 Clippy、调试和发布配置测试。无需启动桌面窗口。                                                                                                                                                        |
| Windows 原生     | `npm.cmd run check:windows` | 在独立目录先执行 `npm.cmd run install:desktop`，准备 MSVC、WebView2 及 [Desktop QA](../../../.github/workflows/desktop-qa.yml) 所列工具链。检查七组夹具、两种格式、Web 构建、默认与模拟特性的 Rust 工作区、Node 测试、文档和发布配置的后台入口。 |

平台专用命令在错误平台会直接失败。Windows 自动检查不覆盖托盘人工操作、安装包或更新。浏览器检查可用 `CHROMIUM_PATH` 指定浏览器。

[后台恢复测试](../../../desktop/crates/desktop-daemon/tests/recovery.rs)包含长整数经过本机 IPC 和任务库重启的回读验证。日常测试自带三个边界 ID。需要串联 26 个作品 ID 和服务端转派核验时，按[跨端示范](../通用开发规范/自动检查规范.md#4-跨端示范)从 Linux x64 仓根执行。Windows 命名管道和本机权限另验。

## 分项定位

以下命令在 `desktop/` 目录执行。这里的 `check:rust` 只做全工作区的编译检查。Cargo 命令统一通过本仓包装脚本执行。

```sh
npm run format:rust:check
node scripts/cargo.mjs test --locked -p videohub-matrix-core
node scripts/cargo.mjs clippy --locked -p videohub-matrix-core --all-targets -- -D warnings
```

Windows 原生工作树独立安装依赖，运行 `npm.cmd run check:rust`、`npm.cmd run lint:rust`、`npm.cmd run test:rust`。如需验证原生应用，用 `npm.cmd run build:desktop` 构建调试程序。当前没有安装包、签名和发布步骤。

桌面 Web 入口应独立显示启动状态。Postiz 服务端接入检查不连接数据库，工作区和频道联调需单独验证。旧业务测试随对应模块保存在本地参考区。后续提取具体能力时，将适用的行为及异常恢复验证一起带入。

## 桌面身份与运行隔离

1. 在 Windows 独立工作目录执行上方检查及 `npm.cmd run check:workstation`。验证 Tauri 上下文与窗口标记使用同一标识。不同环境的互斥锁可同时持有，同一环境重复启动必须复用已有实例或提示版本占用。
2. 使用 `npm.cmd run build:desktop` 构建无安装包的调试程序。检查 `target/debug/videohub-matrix.exe` 的产品名称和版本与桌面清单一致。开发后台用 `node scripts/cargo.mjs build --locked -p videohub-matrix-daemon` 构建。
3. 核对开发服务、CSP、端口探测与工作站来源校验。调试构建只使用开发身份，非调试构建不得连接开发服务。遇到外部数据目录覆盖时停止启动。不要通过移动真实目录或连接 2.0 验证这些条件。
4. 版本或端口调整后同步核对[升级说明](../../../desktop/README.md)和[本次验收](../../08-测试与验收/VER-20261225-desktop-identity.md)。原窗口的待确认请求需在切换前核对。

## 工作站模拟任务

在 `desktop/` 运行以下命令。Linux 验证核心规则和真实子进程的持久化、重连、退出与重放。Windows 使用独立原生工作目录验证命名管道、DPAPI 及托盘代码编译。工具入口与[启动说明](../../../desktop/README.md)相同。

```sh
npm test
npm run build:web
node scripts/cargo.mjs test --locked -p videohub-matrix-core -p videohub-matrix-daemon
node scripts/cargo.mjs test --locked --release -p videohub-matrix-core -p videohub-matrix-daemon
node scripts/cargo.mjs clippy --locked -p videohub-matrix-core -p videohub-matrix-daemon --all-targets -- -D warnings
```

[构建测试](../../../desktop/tests/build-isolation.test.mjs)分别在默认环境和 `NODE_ENV=development` 下检查产物不含模拟页面、路由及请求存储。[入口测试](../../../desktop/tests/workstation.test.mjs)加载实际 Vite 配置，确认开发服务仍能打开指定路由。两种 Rust 配置都校验协议样例和存储行为。调试版另用[真实子进程](../../../desktop/crates/desktop-daemon/tests/recovery.rs)测试重连、重放、身份丢失、编号冲突与会话损坏。非调试版用[入口测试](../../../desktop/crates/desktop-daemon/tests/entry.rs)确认明确传入 `--lab` 仍被拒绝，新目录未创建、已有文件未改写。[Desktop QA](../../../.github/workflows/desktop-qa.yml)另行执行 `node scripts/cargo.mjs test --locked --release -p videohub-matrix-daemon --test entry`。该命令只验证后台入口，不生成安装包。

Windows 额外运行 `npm.cmd run check:workstation`，在启用工作站的配置下执行 Clippy 和 Rust 工作区测试。用 `npm.cmd run dev:workstation` 观察原生窗口，分别记录以下结果。

1. 新建一份模拟任务，记录编号。关闭窗口后从托盘重新打开，核对编号和进度。再次启动不应重复创建任务。
2. 暂停任务，退出后台，重新连接。暂停和已完成进度应保留。继续后只处理剩余部分。
3. 关闭后台后确认页面停止轮询，重新连接才可启动新后台。检查退出确认框的键盘焦点，断线时旧确认框应失效。
4. 在托盘退出窗口和模拟后台，核对归属本次验证的进程均已退出。不要按进程名批量终止程序。
5. 在独立临时目录测试已有工作区缺库、未来版本和初始化中断。核对库文件未被补建或覆盖。单独占用模拟库时退出应保留窗口并提示，释放占用再退出。
6. 先建立 10 条任务，模拟第 11 条已登记但回执丢失。重连后核对页面定位及重复提交保护。两次同步提交只能登记一次，原请求未登记时重试沿用原编号。
7. 保持退出确认框打开，替换临时后台实例。旧确认和控制操作须失效。手工重新连接后，窗口才能操作新实例。

8. 在独立模拟目录中让 A 先执行、B 排队，暂停 A 后恢复。确认 B 继续运行且重启后仍拥有执行位置。B 完成后 A 自动接续。保存新执行者失败时，两条任务的进度与状态一起回滚。
9. 模拟新建已登记但回执未返回，重载整个页面。同一工作区先定位并确认原任务。原请求未登记时检查原编号及集数，切换工作区不得串用请求。本地记录损坏或写入失败时不能发出新建命令。
10. 在持续运行的独立模拟库上持有写锁超过 6 秒，检查后台仍存活、进度未误报、人工控制未自动重发。释放锁后等待原任务继续。检查近期诊断仅含允许字段且不超过 64 KiB。不得对用户工作区执行此项试验。

模拟任务和受控进程中断无法证明真实外部请求或断电后的业务恢复。验证记录见[工作站工程验收](../../08-测试与验收/VER-20261225-desktop.md)。
