# Spacedrive 能为 VideoHub 省下哪些开发工作

VideoHub Matrix 3.0 · Windows 客户端架构研究 · 2026-12-25 · [Spacedrive 固定源码 3a26b221f](https://github.com/spacedriveapp/spacedrive/tree/3a26b221f492e3f861dcc091b1f644cb54778307)

**选型建议　保留 VideoHub 的 Tauri 界面，让一个独立 Rust 进程接管本机任务。首版用 Tokio 执行，任务状态由 VideoHub 自己保存。** Spacedrive 提供了可借鉴的后台连接、进度订阅和文件保护设计。直接集成整套后台，会引入媒体库、网络和另一套任务状态，仍需补齐收费核对、跨机转派、R2 回执和安全清理。

## 01　先看 Windows 上能做到什么

**做到了什么**　Windows 原生环境中，四个模块独立编译成功。启动器退出后，独立后台继续工作。另一个实验只用 Tokio 执行相同步骤，同样能恢复。两个实验都由我们写的代码保存进度、识别暂停、拦截重复操作。

**边界在哪里**　这次用控制台进程模拟前台退出。还没实际关闭 Tauri 窗口、执行 Windows 注销、断电、安装更新，或调用真实云服务。进程中断后由测试程序重新启动。后台崩溃后自动拉起，仍需产品实现。

### 官方所说的 Windows 预览

| 问题 | 固定版本的实际情况 |
|---|---|
| 能直接安装完整 Windows 桌面版吗 | [上游说明](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/README.md#L251-L258)列出 Windows x64 的命令行程序和后台程序，尚未提供对应桌面应用。现有 Rust 和 Tauri 源码仍然可读、可拆分验证。 |
| 有没有做过 Windows 测试 | [上游 CI 配置](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/.github/workflows/core_tests.yml#L422-L442)覆盖核心、命令行、部分监听和备份测试。[冒烟流程](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/.github/workflows/nightly-smoke.yml#L134-L164)还涉及建库、索引和重启。该快照没有宣称文件、来源、磁盘全套验收通过。 |
| 是不是装完就能开机运行 | [命令行安装路径](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/apps/cli/src/domains/daemon/mod.rs#L589-L612)未为 Windows 配置自启。[Tauri 源码](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/apps/tauri/src-tauri/src/main.rs#L1253-L1391)另有登录后触发的计划任务逻辑。二者入口不同。无人登录、关闭窗口、退出账号是三种运行条件。 |
| 能否通过一个 Rust 包拿到后台能力 | [sd-tauri-core](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/apps/tauri/sd-tauri-core/src/lib.rs#L1-L54)主要提供消息结构、命令占位和路径函数。[应用清单](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/apps/tauri/src-tauri/tauri.conf.json#L60-L70)把后台和命令行程序列为外部程序。任务恢复代码在更大的核心内。 |

**对当前项目的影响**　Matrix 3.0 的桌面骨架已有单实例窗口、诊断、安全存储和设置模块。完整旧版授权、业务任务、上传和升级仍需按新项目接入。本轮没有改动骨架、生产服务或阶段方案。

## 02　建议给客户端怎样分工

**用户只操作一个 VideoHub。** 点关闭窗口时，已获授权的本机任务可以继续。再次打开，先找到同一个后台，读取任务快照，再订阅后续变化。界面开两次也只能执行一份任务。

    Tauri 桌面窗口           Pi 智能体
           ↓ 用户指令           ↓ 受控工具
           本机 Rust 后台（任务唯一写入方）
             ├─ 本机任务库　　 断点、暂停、原请求与回执
             ├─ 本机素材目录　 下载、合成、质检、创作和交付
             ├─ 业务服务　　　 归属、权限、文本、入库和发布单
             └─ 私有 R2　　　 成片和封面直传
    云端按发布单另行安排发布。业务服务不需要中转整部视频。

### 以一部 60 集的剧为例

| 谁负责 | 它要做的事情 | 谁保存最终依据 |
|---|---|---|
| Web 管理端与服务端 | 统一博主归属、工作站权限、分配编号、付费请求记录、片库和频道排期。Web 展示权限内的结果。 | 服务端数据库保存分配、入库和发布归属。 |
| Tauri 客户端 | 选择目录和博主，查看当前任务、缺集和等待原因，发出暂停、继续或退出指令。 | 界面断线后从后台重读状态，事件只刷新显示。 |
| 本机 Rust 后台 | 收到第 37 集后保存文件身份、大小和可用性。重新启动时只处理未确认的部分。组织分剧、合成、质检、创作和交付。 | 本机任务库记录每集和每一步的状态，云端记录不能证明文件仍在本机。 |
| Pi 智能体与模型 | Pi 按允许的业务动作协调流程。具体分剧、完结判断、标题、简介、封面和审核通过固定模块调用模型。 | 后台验证权限、原请求编号和结果。Pi 退出不会丢任务，也不能跳过授权或清理条件。 |
| 私有 R2 与发布执行端 | 成片和最终封面由工作站直传，标题与简介交给业务接口。入库后由云端按发布单执行。 | 服务端核对入库，另行核验 YouTube 的实际结果。发布执行端是否采用 Cloudflare Workers 仍需单独实测。 |

按第一阶段的规则，同一工作站同时执行 1 位博主、就绪排队 2 位。等待补集、计时或回执时保留顺序并让出位置。当前负载下，优先解决排队、断点和核对。等并行处理大量独立子任务确实成为瓶颈，再评价通用调度库的收益。

### 三种搭建方式

| 方案 | 能省什么 | 付出的代价与结论 |
|---|---|---|
| Tauri 收到关闭请求后隐藏到托盘 | 一个进程，最少改造 | 适合只需隐藏窗口。界面进程崩溃会带走任务。以后若需求缩小到隐藏窗口，可以改选它。 |
| Tauri 加独立 Rust 后台 | 前后台可独立重启，沿用 Windows 壳，业务状态只有一个写入方 | **推荐。** 多做一层本机连接、版本握手和升级停机。首版可随应用启动，系统登录自启另设选项。 |
| 完整 Spacedrive 后台加业务适配 | 有现成的通用文件库、索引和部分任务设施 | 需要同时维护上游数据库、后台协议、网络组件和自有任务规则。未来若要做通用跨设备文件管理，再重评。 |

## 03　真正值得借用的源码

### 依赖规模与拆分成本

取自固定提交的 Cargo 工作区元数据，共 45 个成员。下表按直接依赖原包名去重，包含构建依赖及所有目标平台，排除开发和可选依赖。「本地」为其中的路径依赖。数字无法推断安装包大小、运行内存或 Windows 实际编译量。

| 模块 | 直接 / 本地 | 核对结果与取舍 |
|---|---|---|
| [sd-core](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/Cargo.toml#L180-L214) | 130 / 20 | [默认可选功能](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/Cargo.toml#L7-L19)可关闭重型媒体功能。[后台入口](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/bin/daemon.rs#L99-L118)仍开启网络，默认来源另有开关。整套嵌入收益偏低。 |
| [sd-tauri-core](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/apps/tauri/sd-tauri-core/src/lib.rs#L35-L54) | 7 / 0 | 已编译，无测试。借消息分层的思路。它无法直接提供任务库和后台执行。 |
| [sd-task-system](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/task-system/src/lib.rs#L4-L14) | 11 / 0 | 已编译。支持优先级、暂停、取消、工作窃取。停机后保存及恢复原任务由调用方完成。首版暂缓。 |
| [sd-fs-watcher](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/fs-watcher/Cargo.toml#L11-L35) | 8 / 0 | 已编译。以后若供应商通过本地投递目录交片，可以评估。当前下载器自己报告完成更明确。 |
| [sd-sidecar-path](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/sidecar-path/src/lib.rs#L1-L15) | 2 / 0 | 已编译。它解决派生素材文件路径共享。这里的 sidecar 指素材旁的衍生文件，与启动后台程序无关。沿用自有任务目录。 |
| [sd-client](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/sd-client/src/lib.rs#L1-L28) | 7 / 1 | 静态核对。可借用同类订阅合并、后台发现和重连思路。协议依赖它的核心类型。 |
| [sd-supervisor](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/supervisor/src/probe.rs#L35-L46) | 8 / 0 | 静态核对。该 PID 存活辅助函数在非 Unix 平台固定返回 false。Windows 应使用进程句柄和身份握手。此发现只针对该函数。 |
| [sd-ffmpeg](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/ffmpeg/Cargo.toml#L13-L28) | 10 / 1 | 静态核对。[转码实现](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/ffmpeg/src/footage.rs#L367-L414)适合研究抽帧、取消和部分输出。首版保留独立 FFmpeg，兼容的分集优先直接拼接。 |

### 有四处不能照搬

**后台身份。** 上游 [先探测再启动](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/apps/tauri/src-tauri/src/main.rs#L2314-L2337)，使用本机 TCP 和[启动期密钥](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/apps/tauri/src-tauri/src/rpc_auth.rs#L1-L55)。建议 VideoHub 使用只允许当前 Windows 用户访问的本机命名管道，核对产品、协议、后台实例和工作区，并先取得单写锁。命名管道是本方建议。用户身份仍需跟工作站授权和分配编号一起核对。

**升级停机。** [关窗分支](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/apps/tauri/src-tauri/src/main.rs#L2386-L2404)只记录状态。[一条更新重启路径](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/apps/tauri/src-tauri/src/main.rs#L1573-L1676)依赖 ps 和 kill，[手动停止](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/apps/tauri/src-tauri/src/main.rs#L935-L958)也有直接终止子进程的逻辑。VideoHub 必须等已知后台和它的 FFmpeg 子进程释放文件后再替换程序，不能只看进程名。

**任务恢复。** 上游 [JobManager](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/infra/job/manager.rs#L56-L77)依赖媒体库、上下文和任务数据库。[先登记再调度](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/infra/job/manager.rs#L623-L662)值得借用。[恢复扫描](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/infra/job/manager.rs#L1444-L1484)包含运行、暂停与排队任务。VideoHub 需要持久保存人工暂停原因和原始任务键，防止重启后擅自续跑。

**云端文件操作。** [S3 后端](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/volume/backend/cloud.rs#L62-L88)支持自定义端点。[一个条件删除方法](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/volume/backend/cloud.rs#L608-L621)先查 ETag，再发独立删除请求。两步之间对象可能被替换。这里反映的是该适配器的实现，无法据此推断 R2 平台能力。VideoHub 宜用每个成片版本专属且禁止覆盖的键，受控删除前重新核对当前引用。

## 04　Windows 实测记录

在独立临时目录运行 Windows 原生 x86_64 MSVC，系统版本 10.0.26300.0，Rust 和 Cargo 均为 1.98.1。上游[指定 Rust 1.97.1](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/rust-toolchain.toml#L1-L4)。本次验证的是另一套稳定版工具链。模块源码、测试和各自 Cargo.toml 共 29 个文件与快照逐字节一致。新工作区保留四个成员，裁剪后锁文件的 156 个外部包在原锁文件中均有相同来源、版本和对应校验值。

### 第一轮上游测试

| 模块 | 通过 | 失败 | 忽略 | 说明 |
|---|---|---|---|---|
| sd-task-system | 13 | 2 | 0 | 单元 4 项，集成通过 8 / 10，文档 1 项。 |
| sd-fs-watcher | 35 | 1 | 2 | 两个忽略项为上游标记的文档示例。 |
| sd-sidecar-path | 6 | 0 | 0 | 路径相关测试。 |
| sd-tauri-core | 0 | 0 | 0 | 编译成功，没有测试用例。 |
| **合计** | **54** | **3** | **2** | 独立复跑和本次新增的实验均另计。 |

### 三个失败分别意味着什么

**jobs_test**　单独复跑仍失败。[测试用的异步迭代](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/task-system/tests/common/jobs.rs#L39-L49)进入开发依赖 lending-stream 1.0.1 的 next.rs 第 53 行，Pending 分支尚未实现。它出现在[开发依赖](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/task-system/Cargo.toml#L24-L35)中。该用例未能完成，无法据此断定生产任务引擎也会崩溃。

**many_pauses_test**　同一测试进程中[注册全局日志订阅器](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/task-system/tests/integration_test.rs#L162-L170)时发生冲突。单独运行通过。首轮失败保留，尚不能把整个测试套件判定为通过。

**浅层监听测试**　[原测试](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/fs-watcher/src/watcher.rs#L594-L630)连续三次单独复跑都超时。它只对目标路径做了规范化。额外实验分别运行三次浅层监听和三次递归监听，每次新建一个临时文件。总计 12 条事件都匹配未转换的路径，直接与规范路径比较为 0 条，两边统一规范化后为 12 条。这支持路径表示差异解释，不能把超时解读成 Windows 一定收不到文件。删除后路径可能已经不存在，届时要按清单与文件身份核对。

### 增加一个没有 Spacedrive 的对照组

两组都使用独立 Windows 进程、相同的四步模拟任务、文件互斥和进度记录。实验组调用 sd-task-system。对照组在单独的 Cargo 工程中只直接依赖 Tokio 与临时文件库 tempfile。每组跑三轮，每轮六个场景。

| 模拟场景 | 观察到的结果 | 调度库组 | 独立对照组 |
|---|---|---|---|
| 启动器已经退出 | 后台仍依次执行 1、2、3、4。 | 3 / 3 | 3 / 3 |
| 第二个后台同时接手 | 文件锁拒绝重复执行。 | 3 / 3 | 3 / 3 |
| 第 2 步确认后进程退出 | 新进程读取 2，继续 3、4。 | 3 / 3 | 3 / 3 |
| 第 3 步已产生结果，回执未确认 | 重启后停在待核对，未重复第 3 步，未做第 4 步。 | 3 / 3 | 3 / 3 |
| 状态为人工暂停 | 未执行，暂停保留。 | 3 / 3 | 3 / 3 |
| 状态文件损坏 | 原文件保留，没有从头重做。 | 3 / 3 | 3 / 3 |

**实验说明的范围**　两组各通过 18 次场景检查，说明这些要求可以由相同的业务控制实现。没有比较吞吐量、CPU、长期稳定性或真实并发任务数。进程调用 exit 模拟中断，只覆盖指定边界。状态文件简化了持久化，真实产品需用事务和可恢复的操作记录。测试没有验证任意一步突然断电都能安全续做。

**完整构建的限制**　完成了完整工作区的清单解析。隔离缓存没有 specta 对应的 Git 源，完整 sd-core 的离线依赖树解析停在该处。没有构建整套后台或桌面程序，也未把依赖缓存缺失算作上游编译错误。

## 05　哪些状态必须由 VideoHub 自己保存

### 一个最容易造成误删的时间差

上游一条正常成功路径先[发送 Completed 通知](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/infra/job/executor.rs#L337-L346)，再[尝试将终态写进数据库](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/infra/job/executor.rs#L366-L399)。写入失败会记录错误。另有[暂停保存路径](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/infra/job/executor.rs#L405-L453)在写入失败后仍可能发出完成信号。若界面据此显示「文件已安全入库」并立即删片，数据库与素材就可能同时失去恢复依据。

**建议分三次确认。** 本地步骤完成后，工作站先保存结果。服务端把成片、最终封面、标题和简介核对齐全并登记入库后，返回与交付清单对应的回执。工作站持久保存回执，再按清单核对可清理的独占文件。界面上即使显示 100%，也不能跳过后两步。

| 中断位置 | 持久保存的最小信息 | 重启后如何处理 |
|---|---|---|
| 领取或转派 | 账号、工作站、博主、分配编号、人工决定 | 联网核对归属。旧机一旦失去分配，不能继续提交、领取新权限或据旧回执清理。 |
| TikHub 目录读取 | 原请求、分页游标、已确认范围、作品 ID | 请求结果未知时先查原单。确认一页后才推进游标。重新登录不重开相同轮次。 |
| 分集下载与补集 | 作品 ID、文件身份、已写字节、来源版本和核验结果 | 验证原件及续传条件。缺盘等待，损坏原件保留。更新中的剧继续等，未完成分集不因缓存清理被删除。 |
| 合成或质检 | 排序清单、输入版本、工具参数、临时输出 | 已通过质检且输入不变的成片可复用。中断的输出重新核验，必要时只重做合成，不能用百分比推算拼接点。 |
| AI 文案和封面 | 剧 ID、素材版本、生成轮次、原请求编号与有效候选 | 确定失败才按规则再生成。结果不明就待核对。标题、简介、海报各最多 3 次，重启不刷新额度。 |
| R2 上传 | 原交付单、不可覆盖的对象键、原上传会话、分片清单和完整摘要 | 重新核实上传进度。完成请求超时先查原对象和原单，核对通过再入库。单个 ETag 不足以证明整部成片正确。 |
| 清理时中断 | 匹配的入库回执、逐文件待删记录、文件身份和引用 | 先核对原文件与当前任务归属，再逐项处理。文件被替换、仍有引用、权限不明或盘符变化时保留。 |

### 文件夹里看到一个 MP4，不能直接认定下载结束

[上游监听队列](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/fs-watcher/src/watcher.rs#L306-L325)在投递失败时会记录错误。[Windows 事件处理](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/crates/fs-watcher/src/platform/windows.rs#L102-L163)还要配对重命名。自带下载器写临时文件，完成后校验、切换到目标文件名并登记。后台重启时核对清单和磁盘差异。未来增加投递目录后，监听负责提醒复查，定期扫描补漏。

[快速候选摘要](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/domain/content_identity.rs#L143-L196)适合找疑似相同文件。[整文件校验](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/domain/content_identity.rs#L261-L301)适合确认完整性。VideoHub 应按交付约定使用完整摘要。即使两个文件相同，也不自动改变剧 ID、授权或发布归属。首版继续只按同一博主的稳定剧 ID 防重。

### 两个清理时间互不影响

**本机工作站**　收到并保存正确的入库回执后，立即清理该任务独占且不再使用的原始分集、成片和草稿。未完结、异常、存在其他引用的文件保留。借用上游[同路径内容被替换的验收案例](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/ops/files/acceptance.rs#L482-L549)，再补上列出待删清单后才替换文件的案例。建议对已打开的原件核验身份并使用受约束的删除方式，防止核验后被换掉。

**私有 R2**　例如 09:00 入库、10:00 上传完成、12:00 公开、12:03 首次确认目标频道、视频 ID、处理成功、封面生效、已公开全部满足。到 13:03 才具备清理该版本成片的时间条件。最终封面、标题、简介和发布历史长期保留。清理前再核对版本、引用与状态，不能按前缀删除整个目录。

**一剧一频道**　服务端按矩阵与稳定剧 ID 锁定排期归属。原上传结果未知时先核对原发布单。工作站换机、封面重做和队列重投都不能另发一个视频。上游[活动任务合并](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/core/src/infra/job/manager.rs#L580-L600)无法独自解决跨机器和跨重启的重复发布问题。

## 06　怎样决定进入开发

### 第一版的五条操作约定

| 用户动作 | 建议行为 |
|---|---|
| 关窗口 | 有任务时提示后台仍在运行，保留可见的查看与暂停入口。后台由当前 Windows 用户运行。 |
| 再次打开 | 连接同一后台，先读持久状态，再补最新事件。连接超时先查实例和锁，避免重复启动。 |
| 暂停并退出 | 停止新工作，保存已知进度，记录未确认请求，确认状态写入成功后再退出。暂停意图在下次启动时仍生效。 |
| 退出账号或撤销工作站权限 | 立即阻止新的收费、上传和清理。已发出的请求只记录待核对，不让下一个账号继承。 |
| 更新程序 | 停止领取，写入断点，等待后台明确退出并验证进程句柄。文件占用未释放则推迟升级。新版本先核对协议与任务记录版本。 |

### 值得先做的三个验证

1. **接真实 Tauri 壳，仍用模拟任务。** 在独立 Windows 试验目录启动前后台，关窗、重开、重复启动、退出账号、升级中断。验收要求是只有一个执行者，重连拿回原进度，人工暂停不反弹，旧进程仍在时不替换程序。
2. **换成真实本机任务库和合成工具。** 用自制的 3 段测试素材模拟下载、合成和质检，分别在写文件、改名、登记进度时中止。加上磁盘满、盘符复用、同名文件替换、目录联接和文件占用。原件不得误删，任务库损坏不得自动重置。
3. **用模拟服务核对费用和交付。** 服务端已接收但回执丢失、两台机器争抢、旧分配迟到、分片已合并、封面缺失、私密待发和重复核验都要覆盖。未确认不重发，匹配回执后才清本地，首次公开核验满一小时后只清对应云端视频。真实 R2 与 YouTube 另行验收。

**采纳条件**　首版先完成第一个验证。若独立后台在真实壳下可以可靠退出和重连，就继续自有后台。若以后有明确的并行队列瓶颈，再用同一任务与故障样本比较 sd-task-system 和 Tokio。只有增加的调度能力能抵消依赖维护和回归成本，才引入通用库。

### 版本、许可与范围

[上游 NOTICE](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/NOTICE#L1-L11)与[许可证](https://github.com/spacedriveapp/spacedrive/blob/3a26b221f492e3f861dcc091b1f644cb54778307/LICENSE#L1-L15)说明本次快照采用 Apache-2.0。2026 年 3 月 24 日以前发布的版本保留 AGPL-3.0 许可。若以后复制和分发代码，应保留适用声明、许可证与 NOTICE，标明修改过的文件，另核对各依赖、FFmpeg 和商标。内部使用也应记录实际引入的版本。Postiz 的许可另行核对。

证据基线为 2026 年 12 月 25 日所见的 VideoHub Matrix 第一至第五阶段方案、桌面骨架和既有验证记录。重点对照第一阶段的账号与工作站、排队与恢复，以及第四阶段的自动入库、发布归属和保留规则。本文是选型研究，未更改既有决策或产品代码。未请求真实 TikHub、AI、R2 或 YouTube 业务，也未使用用户素材、凭据或生产环境。
