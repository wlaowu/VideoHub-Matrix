# Publisher 双端接口审查对照

2026-11-07，PM-20261106-002，Codex。[主验收及问题](../verification/VER-0067-publisher-release-audit.md) / [WORK](../worklog/WORK-20261107-publisher-release-audit.md)。

## 21:11 修复后的运行接收

当前开发入口保持本地WSL。原工作区、软件会话、Google授权和设置没有执行平台迁移。20:36:53正常后台30416加载schema21；本地平台和nginx健康，Windows严格HTTPS读取首页与能力接口200。以下原审查矩阵保留18:35至19:08的历史对象，最新接收以本节和[修复WORK](../worklog/WORK-20261107-publisher-release-fixes.md)为准。

| 对象               | 最新接收结果                                                                                                                       | 保留边界                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 当前合同导出       | 接收独立素材模式快照，SHA为d21f80926724a82b0a8663748eff202c20e42b2aa6432394d64211a00cdbd95b；五份历史／当前快照纳入Node逐字节检查  | 历史导出保持原字节                                   |
| 远端运行           | 镜像3374bf2b5187af18139ace9c981a9028e46717693ebb27bd9925bc59b0b727ce健康，HTTP、AI、materials-v1、生成合同lib四份SHA与受验源码相同 | 真实客户重新登录和付费执行待验                       |
| 远端formats        | 实际加载dispatcher的合成只读身份实验接受1至5、拒绝6；V5返回两种新格式及真实图片参考声明                                            | 该实验不读数据库，不使用真实客户会话或Key            |
| 本地AI／账本       | 两模式文字、海报、混合／纯宣传及已知空简介验证通过；九笔成功实际结算17积分，每笔一次settle                                         | 授权总上限20积分；不推定远端账号已验                 |
| 本地资源／下载     | 软件授权下目录读取及完整应用下载通过，任务与文件可回读                                                                             | 上传继续沿隔离网关范围                               |
| 正常运行与后续增量 | 正常后台保持本地平台及AI地址，schema21与quick_check通过                                                                            | 20:55下载反馈和21:08网关状态增量晚于冻结版，单列接收 |

证据归artifacts/release-fixes-20261107中的remote-runtime-files.log、remote-formats-delivery.json、real-ledger-readback-delivery.json、dev-runtime-readback.json、live-download-fixed-v2.log和delivery-source-drift.json。运行镜像不包含原始OpenAPI导出，导出由源码接收清单单独保护。

## 对象和边界

客户端为18:35固定的schema20源码，平台为同次固定1721文件源码及schema37。所有API前缀为/api/v5，billing子表使用/products/publisher/billing。实际目标为https://43.128.202.6，本地https://127.0.0.1用于已授权真实AI验收。

源码相符依据类型源、生成lib、运行时输入／响应校验、共同样例和隔离请求。远端列只写实际采集结果。实际dispatcher实验使用合成内存鉴权对象，不等同通过真实客户登录的HTTPS业务联验。

## 页面到能力的主路径

| 入口             | IPC／核心与适配                                         | HTTP／外部能力                                                                                                    | 权威结果                                       |
| ---------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 登录、注册、找回 | platform IPC→DesktopAccount→PlatformHttp                | /auth/verification-codes、/auth/register、/auth/password-reset、/products/publisher/auth/login、/me、/auth/logout | 软件账号／session，DPAPI及账号归属             |
| 服务连接         | 配置保存／检测→DesktopAccount／AiPacking→平台／模型适配 | billing/models、formats及既有AI端点                                                                               | 已存配置、实际能力响应；检测和生成分别计状态   |
| 积分中心         | publisher_billing→billing_command／billing_session      | config、wallet、ledger、packages、orders、history                                                                 | 平台钱包／回执；consent为本地可用性与已存版本  |
| 资源库           | resource_query→resource_cache／resources→PlatformHttp   | resource-library查询／详情／榜单／频道／catalog                                                                   | 平台资源快照、本地缓存租约与来源占用           |
| 手动／自动素材   | publication／prepare IPC→Execution／AiPacking→平台计费  | ai/quote→ai/execute→ai/status                                                                                     | 本地冻结资料／请求ID／成品；平台账本及模型结果 |
| 自动批次         | automation IPC→核心批次／队列                           | 复用资源、授权、模型与下载接口                                                                                    | 批次与成员／来源占用／每日账本同一工作区事务   |
| 发布频道         | Google IPC→Google／应用库→原生loopback／Google HTTP     | 官方OAuth、channels、resumable upload、thumbnail、video settings／readback                                        | 真实账号／频道绑定、原上传会话和视频ID         |
| 设置／文件／退出 | settings／文件／后台IPC→Workspace／Execution→原生适配   | 本地持久化、受控目录与进程                                                                                        | 原子保存、workspace owner、真实后台状态        |

## 发布计费v1逐路由对照

| 方法与子路径        | 客户端处理                                        | 固定平台合同／实现                                        | 运行接收                                         |
| ------------------- | ------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------ |
| GET config          | 分辨null／免费／trial／live，价目origin与版本校验 | 可执行schema与OpenAPI生成相符                             | 本地真实报价版本与回执一致，远端最终版本待接收   |
| GET wallet          | 精确金额／来源字段校验，局部加载                  | 软件会话决定publisher账户                                 | 本地账本3笔7分核对通过，远端有效身份业务查询待验 |
| GET ledger          | category／cursor／limit／from／to，20条游标与去重 | 严格查询、日期与客户归属                                  | 本地／隔离通过，远端最终数据待验                 |
| GET packages        | 独立加载，真实上下架／付款能力                    | 可执行套餐schema                                          | 合成套餐／下架覆盖；真实付款未执行               |
| GET orders          | 游标列表，付款／到账分开                          | 客户会话与原单身份                                        | 隔离恢复覆盖                                     |
| GET history         | 请求／计价／结算／未知usage分开                   | 业务生成记录与账本对应                                    | 本地真实3笔可追溯                                |
| GET models          | 文字／图片能力分别校验                            | 发布专用Key及模型可见性                                   | 本地真实文字／图片成功；远端最终Key绑定待验      |
| GET formats         | 各文字格式按版本协商，两模式使用version5          | 当前源接受1～5，V5两格式和图像参考能力                    | 本地V5接受；18:41旧远端V5为INPUT_INVALID／400    |
| POST orders/create  | 原幂等意图先持久化，未知原号恢复                  | 旧幂等订单优先于新价校验                                  | 隔离创建超时／重复／改价覆盖                     |
| POST orders/get     | 原订单ID恢复                                      | 客户归属与原价快照                                        | 隔离通过                                         |
| POST orders/by-key  | 创建未知后按原编号查询                            | 稳定幂等编号                                              | 隔离通过                                         |
| POST orders/payment | 付款入口与忙态关闭／迟到隔离                      | 支付能力单独校验                                          | 隔离通过，真实付款待单独授权                     |
| POST orders/refresh | 付款与积分到账分别回读                            | 账本幂等入账                                              | 隔离通过                                         |
| POST ai/quote       | 模式、operation／phase、资料摘要／价目绑定        | 正式绑定Key、License、报价及积分规则                      | 本地3次实价与账本一致                            |
| POST ai/execute     | 原requestId恢复、取消／失败／重试与部分成果       | 文字看图走Responses，海报参考走图像适配；预占／结算／释放 | 本地两模式真实成功，远端旧格式不匹配             |
| POST ai/status      | 未知结果原号查询，成功复用                        | 请求归属、结果／usage／结算状态                           | 本地成果复用及隔离未知恢复通过                   |

publisher_billing的consent动作只读取本地工作区可用性和确认版本，不新增HTTP路由。旧view／tariff保留兼容，积分中心主读路径采用独立动作。账号会话及generation在发送前后验证，工作区缺失时允许会话级查询；生成继续校验业务授权和绑定Key。

## 横切合同检查

| 维度       | 已检查约束与结果                                                                                                  |
| ---------- | ----------------------------------------------------------------------------------------------------------------- |
| 方法／路径 | 当前平台OpenAPI16条customer路径与http.mjs16分支相符，前端复用类型化IPC，技术适配只负责传输                        |
| 鉴权       | 软件Bearer token决定账号；AI额外使用x-videobuddy-ai-key；License请求只发送软件token；Google凭据留原生应用库       |
| 版本／空值 | protocol5／products1／staging；two modes的materialModesVersion1和formats5；null价格／未知统计／空简介保持各自含义 |
| 运行时校验 | Rust校验命令和响应，TS经Zod；平台可执行schema／生成lib／OpenAPI检查通过；实际旧远端生成库存在差异                 |
| 错误       | 401／失效会话、业务停用、Key缺失／归属、余额不足、改价／过期报价、未知结果分别处理，原请求编号保留                |
| 分页／缓存 | 列表游标去重／重复游标终止、筛选重置；资源租约过期撤显、频道按需取、失去访问权限清除旧展示                        |
| 超时／取消 | 原生HTTP取消与截止时间、倒计时后端权威、下载／上传检查点、后台暂停与重开覆盖                                      |
| 幂等／事务 | quote／execute／status原编号；订单创建意图持久化；资源占用／成员与每日名额事务；上传原会话／视频ID防重            |
| 来源对应   | URL／来源ID／剧名／简介／海报／目标账号／真实频道写入冻结资料，模板及标题前缀本地组合一次                         |
| 上传完成   | 完整传输及视频ID后核对所属频道、封面和最终可见性，YouTube后台转码不占本地队列，遵循既有决定                       |

## 文档与运行差异

三份AI共同样例逐字节一致。当前平台OpenAPI在本轮生成检查通过。桌面0.29.0历史快照缺formats4／5及新textFormat，当前本地接收由publisher-material-modes-v1.md承接。后续增加版本化导出和当前指针时保留历史SHA。

远端最初capabilities返回200仅证明协议和publisher产品声明，不能推定models／formats／计费能力全部匹配。18:59后的平台切换由FEAT-0015维护，最终组合须重取运行文件、容器／镜像、schema和真实有效身份响应。[平台切换记录](../verification/VER-0064-platform-business-merge.md)。

证据归artifacts/release-audit-20261107中的baseline、runtime-files、runtime-format-compatibility、database-metadata、billing-route-inventory及各门禁日志。此对照记录桌面接收侧检查，平台自身验收与部署签收由对应仓库维护。
