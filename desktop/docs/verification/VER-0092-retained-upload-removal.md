# VER-0092 待核对上传的本机删除与账号移除

2026-11-13 15:06，此前0.1.14本机删除和Google移除修复已累计纳入0.1.15稳定更新，旧签名制品保持。工程与分发接收见[VER-0093](../verification/VER-0093-material-topic-budget.md)，实际用户删除／移除行为仍由用户验收。

2026-11-11，PM-20261110-002／PM-20261106-002，BUG-0087重开范围。本轮源码修复、完整回归及0.1.14本地安装包校验完成，用户实际安装与原任务待验。正式更新通道仍为0.1.13，本轮未晋升或推送正式分支。

## 问题与边界

用户的最后一条上传任务尚待核对，原Google账号已断开。旧删除预检与账号移除均拒绝该任务，原reset_upload又需要原有效授权，形成没有本机退出路径的相互阻挡。此前混选删除通过只能说明其他任务可删除，未覆盖此分支。

新增两个类型化桌面IPC：retained_upload_deletion_preview与delete_jobs_retaining_upload，使用既有DeletePreview／DeleteResult；实际删除必须携带本轮模式、工作区归属、任务、文件及上传检查点绑定的预检token。普通delete_jobs及reset_upload保持原保护。此次不改变平台HTTP／License／AI／Google合同，无需部署平台业务代码。

用户显式确认仅停止本机跟踪，保留素材、上传检查点、防重、账务和配额。删除不会确认远端成功或不存在，不会删除、撤销、重传Google视频或将任务换绑新账号。账号页可直接打开相关任务的本机删除确认，再按原入口移除本机账号。排队、执行和未结束批次继续拒绝，必须先安全暂停并结束批次。

## 存储与兼容

SQLite升为schema22，原schema21先备份后追加retained_uploads。完整任务、原上传会话及已有过程记录经Windows当前用户DPAPI加密，密文证据与删除墓碑、原视频账本及任务删除同事务提交；加密并回读校验失败或事务失败均保留原任务。原upload密钥槽不清除，OAuth令牌仍按原账号移除规则清理。证据不通过前端返回、不写日志、不放入交付包。

已知视频继续保留upload_ledger。没有视频ID的上传保留未知额度，沿现有人工确认每日历史基线的流程处理，不凭本机删除释放。来源resource_claims、published_sources及原AI／积分记录保留。平台Origin迁移的隔离副本同时保留并重封装证据；历史schema测试重构真实旧表，不放松结构校验或未来schema拒绝。

## 本轮证据

证据目录：artifacts/blocked-local-removal-20261111。初始工作区干净，release-1.0／1f7ddfed9f00a3a2dcac4ea6bc82b2dd846a5154。ui-red.log实际复现缺少本机删除按钮；core-red.log记录新增能力尚不存在。首轮测试发现旧schema样例残留新表、目标版本断言、过程样例未创建记录及弹窗失败后关闭状态问题，分别修正样例和实现，失败日志继续保留。

最终6116e4a源码对应508核心、102Windows原生／19既有ignored、670完整桌面UI、7本机AI UI及51Node通过，完整UI无失败、跳过或flaky。格式、两个前端构建、Rust check／Clippy和4435项文档检查通过。Windows原生测试使用隔离临时目录和真实DPAPI，未操作用户窗口、真实凭据或上传。717份安装输入逐文件与当前生产字节一致，详见candidate-verification.json；后继仅文档更名和接收，不继承为其他源码通过。

## 用户接收

0.1.13安装版不会因源码修改生效。新包完成验证并更新后，在删除弹窗选择“保留上传记录并删除本机任务”，核对范围、勾选仅本机操作并确认；随后回发布账号移除旧账号。仍属于活动批次时先在资源页结束原批次。真实任务和最终安装由用户操作，本轮不代替用户删除、安装或重启。

[实施记录](../worklog/WORK-20261111-blocked-local-removal.md) / [缺陷](../bugs/BUG-0087-unavailable-channel-and-deletion.md)

## 安装包与正式发布边界

本地安装包：artifacts/packages/2026-11-11T12-24-21-954Z-online-2fe97e73/Video-Publisher_0.1.14_x64_online.exe，280131850字节，SHA256 dac55ddccfd5469aae0f527a49d63b040d2f52068de3817e2740ac142f4724a8，绑定源码6116e4a。实际解包EXE、169份资源及112份内嵌前端校验通过，新0.1.14和原0.1.13更新器接受签名，版本／摘要／签名三类篡改均拒绝。仅更新签名，Windows Authenticode与用户实际安装分开记录。

收尾发现远端dev已推进到a7410bb，含PowerTokens测试分支及新增发布边界；保留该分支，不将本次生产修复覆盖或混入其改动。该分支最新AGENTS明确“必须先由用户测试通过，并明确授权本次正式合并/发布”。因此停止本轮正式分支推送和稳定晋升，先交付本地已校验包。远端VER-0091已用于其他事项，本轮改用VER-0092避免后续冲突。

发现边界前，受限candidate传输在write EOF退出，未取得成功收据，未重试或绕过。随后公开包及候选地址均404；只读服务器回核stableVersion=0.1.13、索引SHA256 3ae50379bacc9f4344a8c85c18c689b727f2a990584205321061ab2e403821ba，candidateExists／releaseExists均false。未执行stable操作，未用root通道写正式环境；server-distribution-readonly.json记录只读结果。一次公开稳定索引读取网络失败另存production-unchanged.json，不冒称该次HTTPS读取成功。

用户暂停并退出软件后可手动安装本地修复包。新包首次打开原工作区会先生成schema升级备份，之后增加加密存档表；较旧程序拒绝schema22，不用回装旧程序直接读取新库。验证原任务本机删除、旧账号移除及新账号保持后，再明确批准本次正式推送／发布。测试通过前不把软件“检查更新”可升级计为已完成。

证据目录由artifacts排除Git，交付后须独立保管。未调用真实Google／AI写入，无平台部署、用户数据修改或关机。
