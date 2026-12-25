# FEAT 0014 Publisher 打包与持续更新

2026-11-09 23:33:51，本轮0.1.10工程稳定发布完成，486核心、100原生／19项原ignored、49Node、657完整桌面UI及7独立AI UI、固定源码、签名安装包、完整HTTPS和CAS回读通过。Actions在runner启动前受GitHub计费限制，本轮采用已有本地受控发布流程。Windows Authenticode尚未配置，实际安装、连续发布与最终视觉由用户验收。[VER-0086](../verification/VER-0086-publisher-0110-release.md)。

2026-11-09 18:11，按用户继续发布及取消关机指令，0.1.9完成本地受控候选、HTTPS整包、原生验签和CAS稳定晋升。完整本机481核心、100原生、49Node、647UI通过，云端Actions受计费限制未执行，实际安装及Windows Authenticode单列。[VER-0081](../verification/VER-0081-publisher-019-release.md)。

2026-11-09 16:02，0.1.9源码ad35b339已推送，原加载布局、账号容量3及持续上传恢复通过647完整UI、481核心、100原生、49Node与本机签名包接收。Actions因GitHub账号付款／消费限额未启动，稳定更新仍0.1.8，待Billing恢复后完成候选与晋升。[VER-0081](../verification/VER-0081-publisher-019-release.md)。

2026-11-09 14:07，用户明确沿用之前登录加载UI，恢复96px品牌与外圈、原文字和底部身份／重试布局。13:40的64px紧凑方案被取代。当前精修集中于长错误换行和图标对齐，原更新面板及授权流程参加回归。[VER-0079](../verification/VER-0079-auth-loading-polish.md)。

2026-11-09，登录过程加载UI子范围按用户反馈重开。本机读取与授权后版本检查采用统一64px品牌和相邻状态，失败原位重试，实际下载及安装按原真实状态执行。源码、固定浏览器截图和安装版实际加载分别记录。[VER-0079](../verification/VER-0079-auth-loading-polish.md) / [WORK](../worklog/WORK-20261109-auth-loading-polish.md)。

2026-11-08，授权后强制更新子范围源码与0.1.7签名候选已接收，待实际安装及稳定确认。用户确认所有更高稳定版本必须升级，登录且License有效后核验，失败阻止业务，下载验签后显式点击安装。Rust共享准入覆盖业务启动与AI，原生周期核验独立于页面轮询。认证页精简并移除更新入口，授权后使用专用更新页。本决定取代此前登录前自动检查、登录页更新入口及稳定新版可稍后进入业务的对应条款。472核心、100原生及完整UI/补验分别见[VER-0077](../verification/VER-0077-mandatory-updates.md)，[计划](../project/PLAN-20261108-mandatory-updates.md)及[WORK](../worklog/WORK-20261108-mandatory-updates.md)保留范围与原失败。

2026-11-08，用户明确对外版本撤去开发数据接收，当前电脑使用正式版新数据。0.1.4删除对外入口及新导入能力，既有正式数据升级备份与旧暂存恢复分别保留。本决定取代此前0.1.3提供接收入口的需求子项，历史交付保持原记录。[WORK](../worklog/WORK-20261108-formal-release-data-isolation.md) / [VER-0072](../verification/VER-0072-formal-release-data-isolation.md)。

2026-11-08 13:08，安装连接反馈已定位、待用户安装及远端登录验收。实际0.1.0沿用开发本地Origin，平台容器停止产生502。0.1.3包体及远端默认地址核对通过，旧本地会话在远端失效，开发数据接收与平台切换分开恢复。[WORK](../worklog/WORK-20261108-installed-login-connection.md)。

2026-11-08 06:04，PM-20261106-002，Codex，P1，待用户实机验收。0.1.3在线升级工程接收完成，正式身份、版本签名、自动检查下载、显式重启、迁移备份、维护门禁及Actions受控分发已实现。614完整UI、41Node、454核心、95原生及两端完整流水线通过。正常安装升级、开发数据接收、Windows发行证书及稳定放行独立接收。[VER-0071](../verification/VER-0071-publisher-online-updates.md)。

2026-11-08，PM-20261106-002，Codex，P1，在线升级实施及候选验收进行中。用户选择后台自动检查下载、点击重启、开发数据备份接收、Actions 候选验收后放行。正式 ID、签名、Rust 更新状态、迁移及维护门禁、UI 和 HTTPS 分发已接入，完整回归和固定候选继续核对。[本轮计划](../project/PLAN-20261108-publisher-online-updates.md) / [VER-0071](../verification/VER-0071-publisher-online-updates.md)。本次决定取代原软件内更新暂停状态。

2026-11-08 00:59，PM-20261106-002，Codex，P0，双端最新运行和修复包工程接收完成，待用户安装启动验收。首包8ae30b2因BUG-0075撤回，当前包2f054c6具备112项内嵌／169项外置资源，平台4dacde6完整Actions及远端／WSL运行验证通过。数字签名、正式应用ID、第三方履约和干净Windows实机仍分别核对，软件内更新按用户决定暂缓。[VER-0070](../verification/VER-0070-latest-release-sync.md)。

2026-11-07 14:09，PM-20261106-002 / FEAT-0014，Codex，P1，待用户安装验收。本轮Windows离线测试安装候选已生成，约464.40MiB，660份源码和169项资源核验通过；404核心/75原生与Clippy通过，真实服务条件18项ignored及格式剩余分别保留。软件内更新暂停。[VER-0061](../verification/VER-0061-windows-packaging.md)。

2026-11-07，PM-20261106-002 / FEAT-0014，Codex，P1，Windows打包实施进行中。用户明确软件内更新暂不开发，只关注打包。当前推进P01–P04的资源独立、受控装配和NSIS测试候选，P05–P07软件内更新已暂停。签名、正式身份和干净机器验收分开记录。[WORK](../worklog/WORK-20261107-windows-packaging.md)。

计划基线为2026-11-07，PM-20261106-002，Codex，P1；当前打包候选待安装验收，软件内更新暂停。[详细计划](../project/PLAN-20261107-publisher-packaging-updates.md) / [WORK](../worklog/WORK-20261106-release-planning.md)。

## 需求

用户要求接续原打包方案，形成详细、完善的Windows打包及后续快速更新计划。目标覆盖首次安装、后续应用内升级、自动构建发布、原任务及授权保留、失败恢复和日常维护。

## 采用方向

Windows x64、NSIS当前用户安装、完整首次安装包与日常更新包、preview和stable通道、Tauri签名更新、Rust安全安装协调、独立Windows发布流水线。具体身份、版本、签名材料、下载目录及干净测试环境在首个候选前冻结。

更新前按现有控制器处理草稿、任务检查点、AI原请求、上传ID、账务、OAuth和独立本机AI占用。数据、缓存及安装资源分离，备份、schema兼容及恢复范围按实际候选验证。

## 验收

详细计划中的P01至P11及验收矩阵为实施依据。完成包含一次干净安装、一次旧版到新版的应用内更新、一次由流水线产生第二版本及一次失败恢复。各阶段记录具体提交、制品SHA和实际运行证据。

## 当前交付

本轮完成计划制定、源码基线核对及文档登记。安装器、更新流程、CI和正式发行接续对应实施批次。
