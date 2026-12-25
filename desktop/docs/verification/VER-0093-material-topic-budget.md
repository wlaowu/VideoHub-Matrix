# VER-0093 素材话题预算双端修复

2026-11-13，PM-20261113-001／BUG-0086，源码、完整隔离、production运行及0.1.15稳定分发范围已完成；实际Windows安装和用户业务待验。

生产只读回放已定位75个标签提前被平台拒绝；隔离整理到60个后通过原校验。下列为本轮实际字节及验证，平台部署和稳定更新已按本文运行证据接收。

[过程与授权](../worklog/WORK-20261113-material-topic-budget.md)。用户安装及真实发布由用户执行。

## 源码与隔离进展

共享样例SHA256 `8f1bd961c1e4a34af23a10b1bd79034c1cc7f43c7fd2c1bb0c3f3b48297184a8`，双端相同。覆盖75／70话题、60个以内原字节、全角／大小写／中文／Unicode小写、空说明与幂等，两模式复用。非法字符、101字标题、5001字节正文、缺失生成字段及片段拒绝保留。

平台两模式与旧清理／预算／缓存30项通过，发布分支／路径9项通过。客户端最终510核心、102原生／19既有外部联验ignored、51Node、671完整UI（零失败、零跳过、零flaky）及7独立AI UI通过。格式、Web／独立AI构建、Rust check／Clippy与4447项文档链接通过。

## 固定身份与候选

- Publisher源码：`d6a5581271999210aa9c5fa3076129b880886e78`，GitHub release-1.0已回读，实际版本0.1.15。
- 平台源码：`d6dbe3be75e58b3022c658e8806c60129824b71a`，GitHub release-1.0已回读。该生产修复沿旧生产祖先，未接收dev中其他产品待正式测试的增量。
- 三份API及六份共同样例逐字节相同，HTTP合同未改。新增标签预算样例由两端实际实现共同执行。
- 包目录：`artifacts/packages/2026-11-13T05-28-12-131Z-online-1a33e1eb`，280131306字节，SHA256 `c742fd870cedb5aa810bdd3002bc0bf4320dedaea99a7df629ed977c87f4bd3a`。
- 冻结718生产输入、169实际安装资源、112内嵌前端均核对；新0.1.15和旧0.1.13更新器原生验签通过。篡改版本、摘要及签名均被拒绝。
- 14:15服务器原受限接收器接受同一候选，元数据SHA256 `47c4b113499cb6cbc4d4112be13d0b42bb2691e950eb0338fcb99862d678c9f0`。本机单连接读取超时保留原失败，14:37:58 Windows完整HTTPS分段读取和两代验签通过；14:57稳定索引已放行0.1.15。

## 环境失败与恢复

平台首轮axe-core官方下载超时、第二轮隔离Nginx符号链接拒绝、第三轮第49项npm审查ETIMEDOUT分别保留。补齐同SHA测试依赖、使用实际Nginx文件及显式构建网络后，16项更新安全用例和官方生产依赖审查（零漏洞）通过，第四轮全部50项重新执行通过（含官方生产依赖零漏洞）；业务集1137通过／1项既有skip，后续兼容集137通过、零skip。没有修改断言、跳过门禁或伪造审查结果。

SSH大文件链路丢包导致Windows write EOF和WSL停滞，原候选与稳定索引均保全。仅停止本次两个残留接收进程，临时改用用户同一私有GitHub仓库draft资产传输；服务器整包SHA后仍由原接收器完成签名及不可变候选校验。正式接收后，两份私有GitHub草稿、约1.09 GB本次服务器暂存及本次WSL临时凭据已按归属清理，收据、正式制品、备份及有效镜像归档保留。

## 验收边界

所有证据位于忽略目录`artifacts/topic-budget-hotfix-20261113`，原失败回放位于`artifacts/ai-validation-diagnosis-20261113`；需随本机独立保管。原请求、原AI结果和已释放预留保持，未发起付费AI或YouTube操作。用户实际Windows安装、原任务重试及干净机器验收单列，Windows Authenticode尚未配置。

## 生产运行与稳定更新接收

- 发布操作号：`2dfa40c0666e4525bc42e6a488660cf8`，原release-local publish入口实际核对GitHub release-1.0、源码／50门禁／归档及前序镜像CAS后激活，validationSource=local。
- 镜像：`sha256:c02f704ff2c693fd3b2b0b9d2460cd43c860ca55e2d8ce3d5777d8570be59274`；归档403110628字节，SHA256 `f16273d20f74e90728c7f10d7a1f14aaf8b86fe20b53fb973edcc8aa9509afc3`。8个schema同镜像预检为隔离合成验证，不冒充生产数据验收。
- 实际运行457文件均通过verifyRelease。原文件SHA `1c3ca7a86e8b62ef7df7f4fceecfd6520b7db174bb791d88be466624ec8758bb`；发布工具trim末换行后的SHA `23cf7c0729b172a35ac73c2f4c3cec25c4775ff1d1d3b142c3e9a9df067be9ef`，与冻结清单一致，未改写文件。相同容器观察944秒，最终健康、零重启及failingStreak=0。
- 本次切换备份57820239字节，SHA256 `fbf210ff5136da0c18ed9700eb924a6fec8178b48bf3c682456d6eb454130e42`。在相同PG镜像的network=none、无持久挂载隔离容器中实际恢复，129表逐项行数、schema38、数据身份及79个非内部触发器核对通过。临时容器已删除，生产库写入为零。
- 原会话12项只读接口、原Key三个模型、API production及公开运行版本通过；凭据字节保持，generation/upload/billing writes均为零。持久库和密文身份沿用原staging标识，未借API切production重写历史密文。
- 原失败缓存仍有75标签／70唯一标签，新实际校验器只读回放VALID。旧请求仍invalid，预留released、charged=0；未修改原账务，未进行真实付费生成。
- 稳定索引SHA256 `47c4b113499cb6cbc4d4112be13d0b42bb2691e950eb0338fcb99862d678c9f0`，与已验收候选字节相同；Windows268段完整HTTPS合计280131306字节，最终SHA `c742fd870cedb5aa810bdd3002bc0bf4320dedaea99a7df629ed977c87f4bd3a`；新0.1.15及旧0.1.13原生更新器对实际稳定元数据和已下载整包均验签通过。

## 用户接收与恢复

软件内“应用设置 → 关于 → 检查更新”已可取得0.1.15，手动包见[下载入口](https://videokit.live/publisher/desktop/releases/0.1.15/c742fd870cedb5aa810bdd3002bc0bf4320dedaea99a7df629ed977c87f4bd3a/Video-Publisher_0.1.15_x64_online.exe)。安全暂停、保存草稿后按提示重启安装，原正式数据保留。旧失败任务需明确重做文字准备；有效同归属缓存可由显式supersedes恢复，未知结果仍先核对原编号。缓存过期、输入变化或其他无效字段沿既有处理规则，未承诺所有旧失败自动改写成功。

Windows实际安装、用户原任务及付费AI／YouTube由用户验收；19项原外部联验仍单列。云端Actions未执行，本轮采用完整本地受控流程；Windows Authenticode未配置，更新签名已通过。源码提交之后的收尾提交仅更新文档，718生产输入不变。
