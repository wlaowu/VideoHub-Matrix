# PM-20261225-012 · 工作站基础架构

[架构](../../05-技术架构/02-桌面端架构/Desktop.md) · [工程验证](../../08-测试与验收/VER-20261225-desktop.md) · [台账](../tasks.md)

先归档架构、标注五个开源项目的借鉴范围，再在现有桌面工作区内实现第一条可运行的模拟流程。保留现有包名、应用标识、默认入口、七组共享夹具及 0.2 暂缓决定。未修改六阶段需求和业务验收表。

| 步骤     | 实现和取舍                                                                                                                                                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工具链   | React 与 React DOM 19.3.1，Vite 8.4.6，Tauri 和 CLI 2.13.1，JS API 2.13.0，Radix Select 2.5.1、Dialog 1.3.6。TypeScript 7.1.2 单独试编译后引入。移除对旧编译器预处理函数的依赖，沿用 Vite 解析器检查模块导入                                                                                                                                |
| 分层     | [domain](../../../desktop/crates/app-core/src/simulation/domain.rs) 约束命令及快照，[ops](../../../desktop/crates/app-core/src/simulation/ops.rs) 控制状态转换，[infra](../../../desktop/crates/app-core/src/simulation/infra.rs) 串行提交 SQLite。前端组件经 api 使用 Tauri。新增 [模块检查](../../../desktop/tests/architecture.test.mjs) |
| 基础设施 | Rust 与 Zod 共用[工作站样例](../../../desktop/tests/fixtures/workstation.json)，对齐工作区名称、控制字符和 Unicode 校验。thiserror 提供本地错误分类，tracing 记录后台生命周期和错误类别。界面错误由白名单映射                                                                                                                               |
| 后台     | [进程入口](../../../desktop/crates/desktop-daemon/src/main.rs) 仅接受显式模拟参数。Tokio 处理命令及定时，rusqlite 在阻塞线程写进度。单写入、暂停、恢复和重放均按原记录核验                                                                                                                                                                  |
| 窗口     | [调试外壳](../../../desktop/crates/desktop-shell/src/workstation.rs) 提供 IPC 与托盘。[工作站](../../../desktop/apps/web/src/features/workstation/Workstation.tsx) 按需加载。TanStack Query 查询，Table 分页。沿用 Plan B，修正下拉框语义和控件样式加载                                                                                     |
| 验证     | 默认窗口和模拟功能分开验证。Windows 工作流保留原生默认检查并追加可选后台检查。即时进度和平台差异见工程验证                                                                                                                                                                                                                                  |

## 复核后补齐的保护

- [后台客户端](../../../desktop/crates/desktop-daemon/src/client.rs)和外壳核对同一实例。只有显式连接可以换实例，其他指令校验原实例。退出后确认单写入锁释放，自己启动的进程还要确认系统已回收。
- [工作区归属](../../../desktop/crates/desktop-daemon/src/transport.rs)区分新建和重新打开。已有工作区缺库时停止，前端区分任务库、程序缺失、连接及退出错误。
- [页面控制](../../../desktop/apps/web/src/hooks/useWorkstation.ts)按原编号核对未确认提交，自动定位任务所在页。刷新后解除过时的冲突提示，连续提交在命令发送前拦截。
- [开发启动](../../../desktop/scripts/development.mjs)在构建前复核端口和已运行窗口。通过 Windows 原生工作站验证托盘隐藏、原窗口恢复、暂停重连、退出失败保留窗口及再次退出。
- Windows 持续集成沿用 `check:workstation`，已包含启用工作站特性时的 Rust 测试。本次只在本地执行，没有触发远端工作流。
- [任务状态](../../../desktop/apps/web/src/features/workstation/TaskTable.tsx)同时用图标、文字和颜色区分执行、完成、暂停与排队。只有当前执行的任务显示动态波形。失联时保留上次进度并淡化状态，系统要求减少动态效果时停用动画。

后续业务需要接入正式工作站身份和服务端分配复核。现有模拟指令没有访问媒体、执行外部程序或发起付费请求的权限。业务接入时需为每个步骤定义实际完成依据，不能用计数代替分片回执或质检结果。

## 桌面骨架强化

1. [待确认请求](../../../desktop/apps/web/src/api/pendingStart.ts)按工作区保存编号和集数，窗口重载后核对原任务。存储写入失败不发送，迟到结果不能清除另一条请求。
2. [SQLite 存储](../../../desktop/crates/app-core/src/simulation/infra.rs)区分短暂占用与其他故障。模拟推进受限退避，人工请求不自动重发。
3. [调度规则](../../../desktop/crates/app-core/src/simulation/ops.rs)由 Rust 决定当前执行者和等待位置。恢复任务不能抢占。原测试曾明确期待抢占，现改为验证执行权、进度、重启和交接。
4. [本机诊断](../../../desktop/crates/desktop-daemon/src/diagnostics.rs)保留脱敏的近期事件，限制体积，拒绝覆盖未知文件。
5. [后台循环](../../../desktop/crates/desktop-daemon/src/lib.rs)使用提交后的快照，消除每次模拟推进紧接着的重复读取。
6. [命令适配器](../../../desktop/apps/web/src/api/workstation.ts)校验实例、工作区、任务、进度、目标状态及修订号，异常回执不替换可信快照。后台连接协议升级至第 2 版。
7. [组件检查](../../../desktop/tests/ui-boundaries.test.mjs)约束业务页面使用公共组件入口。[Tauri 入口](../../../desktop/scripts/desktop.mjs)将锁定参数传至实际 Cargo 命令。
8. 增加[重载与回执](../../../desktop/tests/receipt-recovery.test.mjs)、[队列和事务](../../../desktop/crates/app-core/tests/simulation.rs)、[故障诊断](../../../desktop/crates/desktop-daemon/tests/storage.rs)等回归测试。模拟记录不替代真实业务验收。

## 骨架收尾

- 按生产、工具、平台和测试用途核查 npm 与 Cargo 直接依赖，未发现可安全移除的声明。移除无调用的维护入口、多余的启动诊断字段、旧版装饰和表单样式。保留公共组件、离线字体、旧标识、授权保护与七组冻结夹具。
- [模块检查](../../../desktop/tests/architecture.test.mjs)负责进程、文件和 Tauri 访问边界。[组件检查](../../../desktop/tests/ui-boundaries.test.mjs)共用统一规则，覆盖别名、路径折叠及 Windows 大小写。模拟集数范围在[前端契约](../../../desktop/contracts/workstation.ts)统一定义，非法请求在本地存储写入前拦截。
- [模拟模块](../../../desktop/crates/app-core/src/simulation/mod.rs)单独导出任务类型与存储。默认 Web 产物排除模拟入口，非调试后台拒绝启动。调试入口和原有模拟数据库格式保留。
- [工作区身份](../../../desktop/crates/desktop-daemon/src/transport.rs)随首次建库创建。若已有库同时遗失标记与会话，停止启动并保留任务。只有能识别旧版会话时才补建遗失的标记。恢复原标记后核对暂停进度与原编号重放。

## 继续复查构建入口与任务恢复

- [Vite 配置](../../../desktop/apps/web/vite.config.ts)以开发服务命令控制模拟入口。复现开发环境变量使模拟代码进入构建产物后，补齐两种环境的[产物检查](../../../desktop/tests/build-isolation.test.mjs)。[工作站测试](../../../desktop/tests/workstation.test.mjs)使用真实开发配置验证路由。
- [工作区校验](../../../desktop/crates/desktop-daemon/src/transport.rs)在发布新会话前读取已有记录，对照工作区标记。编号不一致或已有记录不可读时拒绝启动。保留仅会话丢失时的恢复能力及已验证的第 1 版升级路径。
- [Desktop QA](../../../.github/workflows/desktop-qa.yml)增加发布配置的后台入口测试。调试配置继续执行真实子进程恢复用例。
