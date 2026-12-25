# Publisher 发布与更新

2026-11-09 23:33:51，0.1.10稳定更新已发布，完整门禁、原生签名及HTTPS包接收通过，用户安装待验。[操作书](publisher-online-updates.md) / [VER-0086](../verification/VER-0086-publisher-0110-release.md)。

2026-11-08 06:04，0.1.3在线升级工程接收完成，614桌面UI及完整Actions通过，完整／联网候选均已签名、上传并真实HTTPS回读。用户正常安装升级、数据接收、Windows证书与PUBLISH继续独立验收。[操作书](publisher-online-updates.md) / [VER-0071](../verification/VER-0071-publisher-online-updates.md)。

2026-11-08，用户重新授权在线升级并要求直接实施，取代此前暂停范围。后台检查／下载、点击重启、开发数据备份接收、Actions 候选及显式稳定放行按[本轮计划](../project/PLAN-20261108-publisher-online-updates.md)执行。[操作书](publisher-online-updates.md) / [VER-0071](../verification/VER-0071-publisher-online-updates.md)。以下 11 月 7 日记录为历史基线。

2026-11-07，用户明确软件内更新暂不开发，只关注打包。本文后续更新能力保持计划，当前只实施[Windows安装候选](../../packaging/README.md)，沿[WORK](../worklog/WORK-20261107-windows-packaging.md)接续。

当前源码采用npm.cmd run dev开发入口，bundle.active=false，build:release仍含--no-bundle。安装器、签名及应用内更新接续以下计划实施。

[Publisher Windows打包与持续更新计划](../project/PLAN-20261107-publisher-packaging-updates.md)为首次安装、日常更新、任务安全停止、数据兼容、Windows流水线及恢复的主计划，沿PM-20261106-002接续R04、R07、R08。需求归[FEAT-0014](../features/FEAT-0014-packaging-updates.md)，实际过程归[WORK](../worklog/WORK-20261106-release-planning.md)。

2026-11-07本轮交付为详细计划，实施状态待实施。推荐Windows x64、NSIS当前用户安装、完整首次包及日常更新包、preview/stable通道、签名更新和受控发布。正式身份、版本、签名材料、下载入口和干净Windows环境在候选前冻结。

原[平台合并与发行计划](../project/PLAN-20261106-dev-merge-ip-release.md)继续保存服务端部署和资源接收事实，具体桌面候选按新计划独立验收。完成记录分别标明源码、构建、干净安装、在线升级、真实业务和稳定分发。
