# 交付接手说明

## release2.0 交接（2026-12-09）

桌面端与管理台分别使用独立 GitHub 仓库，均提交到 `release2.0`。[桌面仓库](https://github.com/wlaowu/VideoBuddy-YouTube/tree/release2.0) · [管理台与服务仓库](https://github.com/wlaowu/VideoBuddy-YouTube-platform/tree/release2.0) · [服务端交接与发布状态](https://github.com/wlaowu/VideoBuddy-YouTube-platform/blob/release2.0/docs/product/youtube-release2/developer-handoff.md)

| 接手事项         | 当前实现与状态                                                                                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 会员开通与工作区 | 卡密绑定设备，邮箱验证后设置密码。配套服务支持使用会员邮箱、密码、卡密登录，重开续期 72 小时。工作区及凭据按会员隔离。密码与续期规则待配套服务切换。       |
| 资源库           | 读取新管理台的已发布目录，支持概览、搜索、详情和从资源创建草稿。桌面全局资源自动化及订单列表仍待接通。                                                     |
| Google 与发布    | 可手填或导入桌面 OAuth JSON 进入 Google 授权。素材页支持直接采用原素材、结构化 AI 响应和具体的上传缺项提示。真实 Google 同意、付费生成和公开上传单独验收。 |
| 模型和积分       | 原生层读取本人可用模型及积分，连接状态在「应用设置 → 服务连接」只读显示。PowerTokens 按上架模型价格结算。                                                  |

### 本机接续

在 Windows 安装 Node.js（按 `package.json` 的 `engines`）、Rust MSVC 工具链、Visual Studio C++ Build Tools、CMake 和 WebView2。检出 `release2.0` 后在仓库根目录执行 `npm.cmd ci`。本机启动用 `npm.cmd run dev`，前端构建用 `npm.cmd run build:web`，Node 回归用 `npm.cmd test`。需要用隔离服务联调时，在启动开发版前设置 `VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN` 为隔离服务的根地址，例如 `http://127.0.0.1:8230/`。构建 Windows 联网 QA 安装器用 `npm.cmd run package:windows -- --qa --online`，详细步骤见[打包说明](../../packaging/README.md)。

已验收的固定桌面候选为 `0.1.23`，文件 `VideoBuddy-YouTube-QA_0.1.23_x64_online.exe`，SHA-256 `801f687469eac8b702b7191589bed3b59cc2e9839bf5c44f711446eaf40f4165`。这是未签名的本地 QA 包，自动更新关闭。每轮交付应记录安装包版本、下载位置与哈希。实际安装、冻结界面和线上业务分别记录。[本轮验收与成品位置](../worklog/WORK-20261209-publication-recovery.md)

交接复核通过前端构建和 54 项 Node 测试。当前构建源码与 0.1.23 安装包的冻结输入核对一致，`materials.rs` 仅有换行格式差异。

## 2026-10-30 历史工作记录

11:43 续接索引：R-001 至 R-006 全部确认，3.12 兼容差异和旧待定封面恢复已补验，实际 npm 本机 AI 生命周期通过；[VER-0009](../verification/VER-0009-confirmed-review-followup.md) 为最新结果。已从原源码取得并实连平台/AI 地址，源码快照没有实际授权配置；等待实际运行目录或新授权。保留独立 UI 工作的源码、文档和运行窗口，5197 占用期间不重复启动原生验收。

2026-10-30 正在执行原项目完整 V0.5 业务等价迁移，PM-20261030-001 仍为进行中。桌面账号/工作区、素材、AI、Google、上传恢复、频道草稿、同步诊断与独立本机 AI 已接入，不能把接入等同于全业务验收完成。

先读根 README、AGENTS 和 [当前台账](../project/tasks.md)，沿用 [WORK](../worklog/WORK-20261030-business-migration.md)。[迁移矩阵](../migration/business-matrix.json) 明列 48 操作、156 来源定义与 9 后台能力；[VER-0007](../verification/VER-0007-equivalence-audit.md) 管本批结果，[剩余门槛](../verification/migration-remaining-gates.md) 管继续执行条件，[明日复核](../project/migration-review-queue.md) 管用户要求汇总的取舍。

启动仍是 `npm.cmd run dev`；独立本机 AI 为 `npm.cmd run dev:ai`。不搬入真实配置/任务/授权，不擅自提交、推送、部署或发布。两个目录均无 Git 元数据，代码身份依据逐文件 SHA256，不能用来源历史 HEAD 代表当前验收字节。

## 2026-10-29 模板历史交付

以下描述建立模板时的范围，不代表当前业务能力和验收状态；旧哈希及证据保留原样。

- 完整基础源码与依赖锁：React UI、Tauri 壳、Rust 核心。
- 原生设置示例：改名、主题、保存失败保护、重开回读。
- Windows 单实例与数据隔离、开发端口检查、构建路径检测。
- 通用 AGENTS、工程/Rust/UI 规范，docs 分类、索引和填写模板。
- [非业务 Bug 防回归清单](../bugs/prevention.md)及来源摘要清单。
- [验证记录](../verification/BASELINE.md)；仅交付源码，不附 EXE 或安装器。

## 模板历史能力边界

模板不带账号/License/计费、HTTP 服务、媒体引擎、数据库、正式安装器、签名或自动更新。
这些内容按新产品需求单独决定，不能把来源项目的部分实现当作模板已实现。
存储示例是单个 JSON 配置文件，锁仅覆盖同进程共享存储；多用户共享数据库、事务和外部编辑冲突须另行设计。
单实例是本产品的 Windows 全局互斥量。跨 Windows 账号的窗口激活受系统权限限制，权限失败时不另开实例。

## 来源与维护

源于 VideoBuddy 的通用分层和开发经验，单实例实现按独立标识改造；其他业务代码未复制。
来源基线、文件摘要见 source-provenance.json。本交付不是对来源项目所有缺陷已修复的声明。
第三方依赖保留各自许可证；此工程未擅自为用户自有代码选择开源许可证。正式对外发布前确定发行授权与依赖声明。

文件范围见 [交付清单](DELIVERY.md)，通用规则映射见 [AGENTS 对照](agents-mapping.md)。

## 2026-11-05 发布计费接续

用户指定客户端会话负责后续开发与验收。请读[PM-009交接](publisher-billing-20261105.md)，沿主工程final-integration WORK接续；旧独立副本通过不替代当前合并/正常加载证据。
