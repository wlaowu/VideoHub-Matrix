# 资源目录分页缓存接入

PM-20261101-001 / FEAT-0006，2026-11-03，Codex。续接[实施计划](../project/PLAN-20261103-resource-library-cache.md)，双方采用RESOURCE-LIBRARY-CACHE-20261103 / API0.23.0 / resourceCacheVersion=1。平台及桌面命令行技术接收完成，最后人工窗口复核待验，分层证据见文末接收记录。

## 平台权威与采用字节

平台独立契约位于WSL Debian的 /opt/videobuddy-platform/docs/integration/resource-library-cache-v1.md，沿PLAN-0010管理。桌面保留自己的解析、SQLite和交互实现。15项OpenAPI及manifest在artifacts/resource-library-cache-20261103/platform-api-0.23.0逐文件校验，resource-library-v1-openapi.json的SHA256为`329df738d71520878408208a6520f9d54cd032f2e4ea09cf201c03fb86bbe2f7`。共同[合成样例](../../contracts/fixtures/resource-library-cache-v1.json)的SHA256为`b55724ced2d325f24783b8c15e46514c771f9426920c0cfdca96bbce16b2cdb4`，两端独立验证，生产读取使用实际平台数据。

## HTTP与IPC

新增GET /api/v5/products/publisher/resource-library/catalog/pages和/catalog/check，固定20条。沿全局完整查询，check另外传namespace、pageVersion和observedIds。当前页20个加打开详情1个，去重后最多21个合法视频ID。成功200 JSON，HTTP private, no-cache和Vary Authorization。旧五条读取路径、独立DTO和no-store继续按原合同。

响应resourceCacheVersion、namespace、pageVersion、catalogVersion、serverTime、freshForMs、maxStaleAgeMs、authorizationValidUntil、validUntil分别校验。目录计数和大统计均保持字符串精度。check无页面data，changed只决定更新提示，unavailableIds和visibleItems精确覆盖展示ID。排序移出或查询排除仍按全局可见性核验。

沿publisher_resource_query扩展可选cache参数，action为load/check/reload，detailId可选。ResourceQuery原四种类型保留，详情/精确查询/频道继续原按需读取。publisher_resource_cancel和publisher_resource_open_source不扩成任意转发。冷会话先capabilities和publisher/me，之后每次check自身重新鉴权；同进程有效Load可直接复用已验证页。来源仍经即时精确查询核验。

## 缓存与生命周期

Tauri将本产品app_cache_dir注入app-core，固定resource-library/v1/catalog.sqlite。原生隔离构建强制使用自己的验收root。缓存键包含Origin、profile、产品、账号、格式及完整编码查询，只有页面元数据进入SQLite。100页或20MiB有效载荷先到者淘汰，按LRU清理闲置24小时页，磁盘物理留存与可展示期限分开。

内容pageVersion和contentAt保留到主动reload成功。成功check更新独立verified元数据和checkedAt，不把新版本号写到旧页面内容。进程内Instant计算fresh及展示截止并扣除请求耗时，React再扣IPC耗时。展示上界为最近核验300秒、资源期限和授权期限的最早值，后台也执行撤显计时。磁盘读取不恢复Instant授权，重启先在线鉴权和check。

页面可见且联网时约60秒检查，单查询只保留一个在途任务，前台60秒内Load复用、过期立即检查。普通变化提示用户载入，保留筛选、滚动和详情。主动采纳同时替换页面/顺序/total，详情重新按需读取。不可见先撤显和关闭对应详情，再单独重读完整页面，数量等待期间明确显示正在更新。

网络/超时/429/暂时5xx允许期限内旧页，失败不续期。Retry-After作为跨查询冷却依据，其他临时失败默认15秒后再试。401/403、明确关闭、版本或合同不兼容撤下受保护内容。取消/会话范围/在途代次和已不可见ID阻止迟到回填。SQLite事务失败保留旧磁盘记录，在线结果仍可显示并提示缓存写入异常。损坏和未来格式保留原文件并停用该磁盘缓存，在线读取继续。

## 兼容与验收边界

旧平台明确缺少新路径时沿旧全局查询，并显示平台缓存同步能力尚未启用。正式0.23.0与本地HTTPS/正常WebView2签收分开。原0.21/0.22及首版通过记录保留，本次只取代原排除分页目录缓存/定时核验的条款。热门榜、媒体文件缓存、收藏、下载、任务创建、AI和Google M08按原范围管理。

## 2026-11-03 分页缓存最终技术接收

2026-11-03，PM-20261101-001 / FEAT-0006 / Codex / P1，分页缓存与平台同步开发及命令行收尾完成，状态待验收。API0.23.0和本地WSL镜像98a33d5d已接入，正常进程实际重启复用及60.501秒核验已留证。最终平台34步CI/702 Node/PG11、桌面179核心/55原生/222固定UI及只读真实HTTPS探针通过。按用户最新指令，本轮收尾使用命令行；正常窗口最后人工视觉、控制台与网络复核保留未验。

### 运行身份

实际入口https://127.0.0.1，staging，schema30/storage1，应用镜像`sha256:98a33d5d14780941a3e97860afb79c11a4299baa9e7e30d3acbe8d278559c44a`，payload清单SHA256为`3ad7347c211361fa75d2f386a1d5a44cdeacc4fa9454aff6e29d74c0082cca38`。候选以实际21d7f66c镜像对应601fc80源码为基线，按本次增量三方合并，保留此前本地客户接线、UI及证书配置。平台主仓HEAD为1bb7649765adda6991ed545c6a4ac2307885fc39，桌面HEAD为a4ad30ad4ec08769024e07596709bac16deb2cbc，均为dirty，逐文件摘要和补丁为验收身份依据。

正常桌面通过npm开发入口重建，旧进程41332安全退出时当前工作区0任务。首轮新进程47152实际加载3条目录并写入本产品SQLite，随后真实关闭和重开到50760。首个内容时间为18:02:35.919北京时间，重开进程始于18:05:22，在线核验为18:06:09.740，内容时间和pageVersion保留。下一次核验18:07:10.241，相隔60.501秒，内容时间继续保持。记录为cache-first-normal-load、cache-restart-verified和cache-minute-check三份JSON，均只保存摘要、时间和计数。

### 本轮验证

| 范围            | 实际结果与证据                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 平台固定候选    | 34步全部通过，702 Node、Go、合同/边界、部署与全部浏览器门禁；平台ci-results.json和ci-node.log                                    |
| PostgreSQL      | 11项通过，独立受限角色，页面/total/版本、精确到期和直接写入变化；ci-postgresql.json                                              |
| 同镜像          | schema16–30实际恢复矩阵、104表/54触发器、角色/流程及cache-v1 TLS新旧路径6组通过；same-image-green                                |
| 切换前日常备份  | 实际pg_restore通过，schema30、104表/54触发器、身份/结构/权限/DML验证；pre-switch-backup-restore.log                              |
| 实际本地切换    | 三服务健康，schema30，首次入库/审核指纹保持；platform-activation-phases.json与platform/live-final.json                           |
| 完整桌面UI      | 固定728项输入，1280×900/减少动态，222项通过；desktop-ui-final.log及desktop-ui-final-check.json，当前前端/合同/相关测试摘要仍匹配 |
| 资源UI专项      | 新旧共35项包含6项缓存交互，已纳入222全量；普通更新等待采纳、详情保持、确认下架先撤显再更新真实数量、后台300秒撤显                |
| 核心/原生单元   | 本轮最终179核心、55原生通过，5个真实外部默认忽略；closeout-rust-all.log                                                          |
| 真实原生HTTPS   | 显式1项通过，当前普通publisher会话只读使用，四排序/旧列表详情/新缓存/持久化重开；native-local-readonly.log                       |
| 请求量          | 冷缓存3请求，有效缓存再次Load为0，check为1，隔离存储重开先在线capabilities/me/check共3次，并保留原内容时间                       |
| 真实Windows隔离 | 10项通过，实际WebView2、Tauri/Rust、DPAPI及显式旧平台降级；native-isolated-check.json，对应先前该构建字节                        |
| 工程门禁        | Web/AI类型与构建、Node6、AI UI6、Rust check/Clippy/rustfmt及格式/文档检查分别留证；final-desktop-gates.json与closeout-gates.json |

真实只读探针显式启用当前桌面会话读取，以本产品固定DPAPI目的解密，在独立内存授权状态和临时缓存中验证。正常授权文件与配置前后SHA相同，额外设备登录为false，远端logout为false，明文凭据不写磁盘。探针重新实例化账户存储证明原生缓存恢复，前述50760真实进程重开另有独立证据。

### 失败、修正和保留边界

首轮新增接口、Zod扩展、workspace版本遗漏及旧UI分流错误的原失败保留。平台完整CI第一次发现交接测试固定五路径，已显式加入两条新路径并保留旧私有字段隔离。后一次完整CI末尾5项格式告警已修正，原未采用的0.23.0首稿单独保存，最终正式0.23.0稳定字节重新冻结，第三轮完整34步通过。没有删除断言或跳过门禁。

原生全量曾在并行Google专属应用变化后出现中断恢复夹具不匹配，保留失败；该会话修正其夹具后本轮最终55项通过。首次外加登录探针被PRODUCT_DEVICE_LIMIT拒绝，保留live-catalog.log。本次改为显式只读会话探针并已通过，原409不再作为接口依赖。正常账号的单设备策略继续执行。

上轮最终界面操作被物理Esc停止。用户随后明确本轮收尾不使用Computer Use，当前保留最后人工视觉、正常窗口控制台及网络异常检查为未验，现有Windows隔离、实际加载/重启/计时和CLI证据分别记录。业务源码和本地运行接线已交付，PM缓存范围保持待验收。历史首版及原失败记录保持原日期和身份。

### 留档与恢复

桌面源码增量和全工作区SHA见本轮source-delta.json、final-files.json、final-source与source-increment.zip，平台对应文件归platform及平台仓同名artifacts目录。共享文件保留其他会话内容并标注归属，当前阶段before、closeout-before和全部冻结输入分别保留。大型证据位于artifacts，交接时外部保管。

本次镜像更新沿schema30完成。兼容回退基线为21d7f66c，私有原始配置备份位于本地state/backups/resource-cache-configuration-20261103。恢复操作先核对当前镜像、schema和配置后续修改，按项目wsl-control维护入口执行，保留数据库业务记录。新缓存协议未启用时客户端会明确降级。提交、推送、远端部署和安装器不属于本次交付。
