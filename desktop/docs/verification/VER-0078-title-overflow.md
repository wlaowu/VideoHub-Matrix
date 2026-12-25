# 超长标题、单条失败续跑与人工采用验收

2026-11-08，PM-20261105-001／FEAT-0012，关联PM-20261104-001／FEAT-0007及FEAT-0009，Codex，P1，源码、针对性回归及0.1.8签名候选通过，实际安装及稳定放行待验收。

## 输入和源码身份

用户提供标题含固定开头101字及删字后文字确认失效两处截图，要求自动截断并使单条问题留待处理、后续任务继续。dev执行基线HEAD为13f8688719d4c83fdf9b536df734ba24913188e7。1218份文件摘要、dirty清单及完整补丁归artifacts/title-overflow-20261108/baseline-*。此前0.1.7源码和其他会话0.1.6增量分别保管，本轮递增为0.1.8。

## 规则和对应证据

| 范围         | 已实施规则                                                                               | 验证                                                          |
| ------------ | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 新文案准备   | 先组合并预留固定开头，超限时移出完整话题、清理空白，仍超限则保留99字符及省略号           | title_prefix专项覆盖100／101边界、emoji、前缀、话题及重复组合 |
| 原资料与说明 | 原始标题保留，移出话题进入说明末尾；重复准备保留已移动标签                               | 原始资料及再次组合断言                                        |
| 单条失败     | publication_validation、publish_validation和text_approval_required留待处理，继续后续成员 | 真实调度两个成员，首条Attention、后条Done，仅后条创建上传会话 |
| 临时失败     | 沿原任务最多重试2次，耗尽后保留错误并继续下一成员                                        | source_metadata_timeout连续3次，重试计数2、无换片，后条Done   |
| 共享阻塞     | 授权、配置、环境、额度仍按现有范围暂停或延后                                             | 完整核心及原生默认回归                                        |
| 人工采用     | 保存后重新读取草稿版本及指纹，再显式采用                                                 | 旧revision1红例、新revision7绿例，调用记录无AI apply          |
| 上传预检     | 稳定错误text_approval_required，直接定位素材核对区域                                     | DOM焦点、保留输入及原上传检查回归                             |

手动直接保存仍验证完整标题100字符，避免保存时静默改写用户输入。编辑后的成品须显式采用。未决AI结果继续沿原请求恢复，上传冻结规则沿既有入口执行。

## 回归结果

- 最终Rust为477核心、100原生通过，19个需外部条件或诊断入口的既有ignored单列。证据为rust-delivery.log。
- 相关165项UI在509份固定前端输入、回环5230和独立Vite缓存下通过，覆盖文案、前缀、上传预检、自动批次、手动AI和导航。证据为ui-related.log及ui-probe-sha256.json。
- Web及独立AI最终0.1.8构建通过，49项Node通过。check、Clippy、Prettier及Rust格式通过，保留现有大chunk提示。
- 新人工采用核心用例证明短标题编辑后原确认失效、旧版本拒绝、新版本可采用且AI调用总数保持1。证据为manual-core.log，随后纳入完整477项。
- 单条和临时重试续跑均通过，原共享故障暂停、源访问替补及未知上传恢复包含于完整回归。

## 原失败与修正

title-red.log复现组合标题109字拒绝，pipeline-red.log复现单条文案错误使整批Paused。manual-adoption-red.log在同一固定副本还原原组件，复现保存后仍提交旧revision1，应采用revision7。修复后原断言通过，并纳入165项UI。

新增两成员测试首轮误用不存在的字段，编译失败保留boundaries.log及continue-next.log，按实际模型删除错误测试字段后通过。测试适配器仅调整隔离端口、缓存和输出目录，运行工作目录固定在副本，依赖通过开发专用junction复用。

## 候选和运行边界

签名联网候选按项目现有入口独立冻结构建，最终EXE、内嵌前端、源码输入及版本绑定更新签名接续本文。当前正常客户端及用户任务的实际加载、Windows安装、WebView2和稳定通道放行分别验收。恢复入口为升级后继续原批次，手工编辑任务在内容与封面显式采用成品后再上传。

### 22:51 候选接收

0.1.8联网候选归artifacts/packages/2026-11-08T14-44-08-753Z-online-11aba81a/Video-Publisher_0.1.8_x64_online.exe，280079879字节，SHA256为bad4527acdd7b4eb6fecc277b8946d390ff195ecb27760ce4443aa0fceeb110f。

冻结目录artifacts/pkg/06aa47f0，713份生产输入与当前源码逐文件相符。真实EXE内嵌112份前端通过，实际EXE的--verify-update返回verified=true、signedVersion=true和0.1.8。509份UI输入与当前源码零漂移，最终逐文件摘要、补丁及差异归source-receipt.json和final-*。

原组件再现红例独立保存manual-adoption-red-results中的截图与trace，恢复当前组件后2项新交互原样通过，归manual-adoption-final-green.log及独立绿色结果目录。原165项回归结果保留。最终文档检查3946项通过。

Windows Authenticode发行信任材料沿原工作项待配置。当前候选具备版本绑定更新签名，Windows实际安装、原账号任务恢复、WebView2及稳定晋升由对应接收继续。

[WORK](../worklog/WORK-20261108-title-overflow.md) / [BUG-0082](../bugs/BUG-0082-title-overflow-batch-blocking.md)
