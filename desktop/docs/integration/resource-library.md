# 资源库只读接入合同

2026-11-03，PM-20261101-001 / FEAT-0006 / Codex / P1，分页缓存与平台同步开发及命令行收尾完成，状态待验收。API0.23.0和本地WSL镜像98a33d5d已接入，正常进程实际重启复用及60.501秒核验已留证。最终平台34步CI/702 Node/PG11、桌面179核心/55原生/222固定UI及只读真实HTTPS探针通过。按用户最新指令，本轮收尾使用命令行；正常窗口最后人工视觉、控制台与网络复核保留未验。 当前采用及未验边界见[分页缓存接收](resource-library-cache.md)。原排除目录缓存/定期核验条款按已批准新计划取代，热门榜等原扩展范围继续按原决定管理。

## 本地运行接收更新（2026-11-03）

2026-11-03：PM-20261101-001 / FEAT-0006 / Codex / P1，本地WSL资源库对接及首版技术验收完成。实际入口https://127.0.0.1、schema30和固定镜像21d7f66c已运行，普通publisher全局及旧接口、Rust/DPAPI和正常桌面加载3条资源通过。平台34步完整CI、693 Node、PG11、同镜像及真实29/30备份恢复通过，桌面215 UI、162核心/55原生通过。当前使用已准备的本地临时publisher账号。 完整身份、恢复边界与本轮证据见[本地运行记录](resource-library-local-wsl.md)。

以下原记录保留其切换前事实，原“日常未切换/待运行验收”已由本次本地接收取代。

2026-11-03本地源码对齐阶段的记录：用户已授权修改WSL平台仓，双方采用RESOURCE-CATALOG-20261103 / API导出0.22.0。新增全局路径、真实上架、首次入库、失效时间及服务器时间已在本地合同实现；下文“尚无全局合同”的旧结论仅代表原交接阶段。日常入口仍未迁移/切换，不代表已部署。当前完整接收状态见[平台依赖](resource-library-platform-gaps.md)与[VER-0025](../verification/VER-0025-resource-library.md)。

## 0.22.0 合同及切换前采用记录

平台源码：WSL Debian `/opt/videobuddy-platform`，dev / HEAD `1bb7649765adda6991ed545c6a4ac2307885fc39`，dirty逐文件身份在平台artifacts/resource-catalog-desktop-20261103，不以HEAD冒充运行版本。15项API描述及manifest已逐项校验后保存至桌面artifacts/resource-library-integration-20261103/platform-api-0.22.0；原0.21.0不覆盖。

resource-library-v1-openapi.json SHA256为`cc6c2044299496a852b4b87ddaef20533c05a83b59e7df0cb98852f268c4a0df`；products-v1-openapi.json仍为`bb10a065a76c6beb164c5b0e900683736236475186f20812471faee6a8b18012`。共同合成JSON由两仓分别解析，通过JSON语义一致检查；不共享可执行SDK、组件或运行时校验实现。

全局GET继续使用原参数白名单、四排序及20条默认页，旧四GET保持原信封。新全局视频在旧字段上增加`catalogPublishedAt: UTC|null`、`firstIngestedAt: UTC`、`expiresAt: UTC`；外层增加`serverTime: UTC`和`validUntil: UTC`。到期严格为首次入库+604800000毫秒，当前页validUntil为最早到期时间，空页等于serverTime。未知历史上架不伪造；全局有效会话需publisher业务授权，无调试Key。

Rust校验完整键、7天关系、时间顺序和页内最早期限，扣除传输耗时后产生本地IPC的`validForMs`；它不是HTTP字段。前端再保守扣除IPC耗时，以performance.now计时，不使用Windows墙钟决定权限。达到保守期限立即撤显受保护快照/详情并取消旧请求；以接收时刻加服务器完整时间差形成较晚安全重验点，再读取真实总数。迟到响应不展示，连续期限失效仅允许一次追加核验，普通网络失败不增加自动请求，不形成目录轮询。

后台/失焦时清除当前受保护画面并取消请求，回到前台创建新读取代次，重新鉴权和查询。来源视频打开亦经精确全局查询核对期限，不能靠旧详情响应跨过到期。旧接口单独解析，不被新元数据字段污染。

平台已提供真实schema29→30迁移、新建库与schema16–30实际备份恢复一致性，以及独立HTTPS普通账号到期前后证据。日常库只读预览为31,172条保留记录、旧30天/新7天均3条当前可见、预计撤显0条；不等于实际迁移或部署。正式切换仍须备份、迁移、候选运行与目标账号验收。

2026-11-03完整性复核：本地当前采用0.22.0；下文0.21.0是冻结交接来源。展示按服务器首次入库严格7天，后台保留。源码、隔离与运行验收分别追溯至[完整性复核](resource-library-audit.md)、[交付依赖](resource-library-platform-gaps.md)和[覆盖清单](resource-library-coverage.json)；不新增未获批准的缓存/同步协议。

PM-20261101-001 / [FEAT-0006](../features/FEAT-0006-resource-library.md)。本记录只管理桌面采用的合同及平台交付依赖，不代表平台签收。

## 历史来源与版本（0.21.0）

交接 ZIP：`E:\videobuddy-desktop\docs\videobuddy-resource-library-handoff-20261101.zip`，SHA256 `14634e3b64f8606818c5d8001eafd8fd61df99e92319a1662babddaff251b6ac`。24 项清单、23 个本地链接和 173 个 API 引用已核对。

| 来源                             | 版本   | SHA256                                                           |
| -------------------------------- | ------ | ---------------------------------------------------------------- |
| products-v1-openapi.json         | 0.21.0 | bb10a065a76c6beb164c5b0e900683736236475186f20812471faee6a8b18012 |
| resource-library-v1-openapi.json | 0.21.0 | ea7683e280fd8805566fcfe2a9e757ed8dc307bdb4b4f2ca2aeb359169929298 |

原始字节保存在 `artifacts/resource-library-20261101/handoff/api`，大型证据需另行保管。旧合同不包含全局列表或 `catalogPublishedAt`。截至2026-11-01，桌面按获批提案隔离实现；2026-11-03已由上文0.22.0本地合同取代，原0.21.0不覆盖。11月2日修订包SHA256为`eba0d0fb794ebe12ed8eb7743847dd774b537ed4ca9ee69b579043ec709ced2f`，27摘要/28链接/173引用通过。共同合成样例见 [resource-library.json](../../contracts/fixtures/resource-library.json)，严禁把它作为生产兜底数据。

## HTTP 和 IPC

每个查询先 `GET /api/v5/capabilities`（无 Bearer），再以当前 publisher 软件会话读取 `/api/v5/products/publisher/me`，最后读取资源接口。版本门禁传入 Rust 实际构建版本 `0.1.0`；既有登录迁移标识 `0.6.0` 保留。低版本明确失败，不伪造版本号。

| IPC 查询类型 | 路径（统一加 /api/v5）                             | 响应                                    |
| ------------ | -------------------------------------------------- | --------------------------------------- |
| videos       | /products/publisher/resource-library/videos        | 新独立全局分页，包含 catalogPublishedAt |
| video        | /products/publisher/resource-library/videos/{id}   | 旧合同单项数组，不读 data.video         |
| channels     | /products/publisher/resource-library/channels      | 频道搜索分页，仅更多筛选需要时读取      |
| channel      | /products/publisher/resource-library/channels/{id} | 旧合同单项数组，仅详情需要时读取        |

列表参数：`page/pageSize=20/q/genre/channelId/videoId/publishedAfter/publishedBefore/minDuration/maxDuration/minViews/sort`。四种排序为 `listed/newest/views/duration`，默认 listed。`total` 必须来自服务端；末页变化最多纠正一次，不遍历频道构造全局结果，不重排当前页。

成功信封单独验证 `protocolVersion=5/profile/resourceLibraryVersion=1/data.items/page/pageSize/total`，不套用账号解析器。`catalogPublishedAt` 必须存在，允许 null；统计为最多 20 位十进制字符串或 null。两个 UTC 时间按本地时区显示；筛选日期使用本地当日开始/结束转换 UTC。精确契约及范围见 [TS](../../contracts/resource-library.ts) 和 [Rust](../../crates/app-core/src/publisher/resource_library.rs)。

三个 IPC 为 `publisher_resource_query`、`publisher_resource_cancel`、`publisher_resource_open_source`。没有任意 URL、方法或请求头参数。打开来源先核对同一资源，再由核心构造规范 YouTube URL；仅原生层执行系统打开。

## 身份、并发与隐私

复用 DesktopAccount 的唯一软件会话、工作区和 DPAPI。`session_scope` 为不含秘密的摘要，绑定 Origin、产品、账号、服务端会话、令牌指纹、本机登录代次和预期 profile。同账号即使收到相同服务端会话，重新登录也产生新范围；切换范围立即隐藏旧列表及抽屉。

`account-preferences.json` 增加 `resource_profile`，缺失默认为 `staging`，与该配置的 Origin 一起使用。生产切换必须显式维护该配置并安全重启；没有错误回落或自动选择候选域名。原应用地址保持不变。该非秘密字段不建立第二套授权。

资源网络等待不持有全局桌面锁、不占媒体忙态。每次 GET 12 秒、查询总预算 25 秒、并发最多 2、启动间隔 500ms；临时网络或通用 5xx 最多重试一次，429 遵守 Retry-After，等待超过预算直接提示。取消令牌独立，注册前取消也有效，活动请求的取消身份保留到退出。

严格 TLS、不跟随重定向，校验 JSON Content-Type、单响应上限 8MiB；401/403即使正文不兼容仍清除受保护画面，普通入口拒绝不冒充软件会话过期，见[BUG-0029](../bugs/BUG-0029-resource-opaque-denial.md)。错误诊断只记录固定路由模板、HTTP状态、稳定码、耗时、已知条目数及分开的安全网关/业务请求编号，不记录query、正文、资源ID或凭据。仅编译期 `test/native-verification` 的隔离验收允许 `http://127.0.0.1` 合成服务；普通启动始终要求 HTTPS，没有用户可开关的跳过证书选项。

目录不写数据库或磁盘缓存，不设置轮询。进入、刷新、合法筛选变化和回前台按需查询。同范围刷新失败保留画面并标识；权限拒绝清空。前端仅合并同范围在途请求，完成后移除。图片使用匿名、无 Referrer 请求；开发/生产 CSP 只增加 `i.ytimg.com`、`yt3.ggpht.com`、`yt3.googleusercontent.com` 三个 HTTPS 图片域。描述按纯文本显示。

## 平台恢复入口

本地0.22.0 OpenAPI/摘要、源码快照、共同样例及独立数据库/HTTPS验证已交付。下一步为候选同镜像与完整发布CI、日常库备份实际恢复/030迁移/服务切换，再由普通publisher与正常桌面当前加载字节联合验证全局搜索、分页、可见性、上架排序及来源打开。

用户已授权修改平台源码，原“仅桌面、不跨仓”的限制由此扩展；日常数据库迁移、服务切换和远端部署仍未执行，不索取调试Key。运行门槛按 [VER-0025](../verification/VER-0025-resource-library.md) 单列；RL22/23/26仍属后续P4，RL34/35本次不实施，Google M08继续暂缓。
