# 远端资源新增停滞核查

2026-11-09，PM-20261109-001，关联FEAT-0006及PM-20261106-004，Codex，P1，核查子范围已完成，服务端本地修复已推送，Actions部署受外部计费限制阻断。用户反馈近几天频道没有新增，今天视频新增为零。实际聚合回读复现零新增，定位现有调度顺序造成频道发现饥饿与旧混合同步阻塞。

## 范围与完成条件

读取最近几天的采集、首次入库及上架计数，核对北京时间边界、最后成功与失败原因。当前阶段采用只读服务器与数据库检查，账号、密钥、Cookie、请求正文和用户素材不写入证据。涉及恢复既有调度时先核验原配置与维护记录，频道人工暂停及既定采集预算按实际归属处理。

完成条件为明确零新增发生在哪一段，给出可重复核对的命令、实际时间、范围和恢复入口。若修复运行故障，原失败、修复与回读结果分别记录。跨仓代码及远端部署接收沿原规则维护。

## 开工身份

桌面dev，HEAD c26a0714aab9a26295603a2ae97a75949eae8b5e，实际1229份输入SHA归artifacts/resource-ingestion-20261109/desktop-baseline.json，保留其他会话改动。远端15:13只读初检平台、nginx、PostgreSQL均healthy，平台运行约14小时。采集健康尚待业务回读，容器健康不代替新增链路验收。

采用diagnosing-bugs技能。首次PowerShell拼接SQL引号解析失败，未执行服务器查询；改为Python结构参数和标准输入传SQL，避免跨shell转义。原public表名筛选为空，继续从实际schema与表结构建立诊断查询。

## 15:23 真实失败与定位

实际业务schema为videobuddy，共129表。远端平台镜像47b2bd6b114ff2abf481e317f1c9a05989dcd4c8d00776c7830945d02261ebb1，启动于北京时间2026-11-09 00:47:08。WSL源码HEAD为5ffe33efe9f5500cea1d2c1e20edf04d9df857d7，service.mjs SHA为27184a715307e03f8b4748781c646cfc335db521cff3ae7a4fd2fa043fc6fe38，automation.mjs SHA为f781dac1867aef8bedcadccc0a2e1f21381db9af53de43e03a7f0db9e6f80110。远端实际加载文件逐项一致。

只读命令为python artifacts/resource-ingestion-20261109/symptom-check.py。15:15实际执行返回exit1，今日首次入库0、上架0，原输出保留在symptom-first.log和remote-symptom.json。以下时间采用北京时间。

| 事实         | 实际结果                                                                             |
| ------------ | ------------------------------------------------------------------------------------ |
| 11月7日      | 首次入库2162、上架34304、增加频道0；上架包含已登记的历史批量发布                     |
| 11月8日      | 首次入库787、上架564、增加频道0                                                      |
| 11月9日15:15 | 首次入库0、上架0、增加频道0                                                          |
| 最后新增频道 | 11月6日20:14:14                                                                      |
| 最后新增视频 | 11月8日19:47:37                                                                      |
| 最后上架     | 11月8日16:05:28                                                                      |
| 频道状态     | 195条全部active                                                                      |
| 全局开关     | enabled及autoDiscovery均true；独立automation-control为false／revision0               |
| 等待任务     | 131条sync，全部cursor.phase为popular、params缺少lane，错误RESOURCE_DISCOVERY_RESERVE |
| 自动发现任务 | 11月7日20:06:18创建，queued、attempts0、无租约，持续未领取                           |

按技能要求先公开配额、任务恢复和上游失败三种假设，再对照只读配置、账本、任务与真实调度代码。当前搜索预算100、发现预留20，当前配额日用量80，发现用量0，数据用量188／5000。实现按America/Los_Angeles结算请求配额，15:00仍属11月8日配额日，下一次重置为北京时间11月9日16:00。资源“今日新增”采用北京时间，两个日期边界分别表达。

work()优先级将没有lane的sync排在discovery之前。旧sync已进入popular阶段，配额预留使其每次等待60秒，131条任务每秒轮转形成持续可领取集合。发现任务占不到执行机会，因此预留的20次搜索也无法由发现消费。schedule()又以该频道已有活动sync为条件保留原任务，最新视频同步被原热门回补断点占用。

最近终态上游错误仅有两条同步来源不可访问和两条刷新来源不可访问。实际worker仍持续更新等待任务，现有直接证据指向上述调度阻塞。普通刷新容器或增加dataBudget不能解决该选择顺序。

## 最小隔离复现

scheduler-repro.mjs在远端运行环境导入实际ResourceLibrary.prototype.work，截获原方法使用的选择SQL，在内存SQLite放入61条预留等待sync及1条queued发现任务，以每秒一次、60秒重试模拟300次调度。该实验不连接生产数据库、不请求上游。

- 原查询连续选择sync300次，discovery0次，反馈循环按预期返回exit1。
- 只在隔离查询把RESOURCE_DISCOVERY_RESERVE等待任务排到发现后，发现领取1次，sync299次。
- 两组使用相同任务、时钟与原查询，变更仅为排序；原日志在scheduler-repro.log。

这证明优先级饥饿可重复发生。隔离排序对照用于定位，尚未形成完整生产修复或部署。服务端后续修复需同时处理预留等待公平调度、旧任务按实际phase识别优先级，以及最新同步与热门回补的独立推进；覆盖预算、熔断、断点、取消、旧任务及PostgreSQL并发。现有automation-control关闭值涉及审核策略，保留原值，不能用修改该开关替代当前模式的兼容修复。

本轮完成只读诊断和隔离复现。正式采集仍停留在原调度状态，后续按平台仓维护与发布流程修复，再用原symptom-check及真实新任务回读核验恢复。桌面产品源码、本机进程、平台配置、真实任务和预算未在本轮改变。

## 18:00 用户授权后的本地修复

用户明确授权本地修复、验证、GitHub推送及Actions部署。接续平台 dev 的干净 HEAD 5ffe33efe9f5500cea1d2c1e20edf04d9df857d7，平台逐文件身份1743份保存于平台 artifacts/resource-scheduler-recovery-20261109/baseline.json，设计与过程归平台 docs/design/resource-scheduler-recovery-20261109.md。

新增7项真实 ResourceLibrary 调度回归先复现6项失败，修复后7项通过。资源库241项Node回归、隔离PostgreSQL33项（包含schema27/28双进程最新任务去重及旧断点保留）通过。原300轮调度实验重跑发现1次、sync299次。6组资源管理台浏览器回归通过。完整Node、Go、格式、合同及部署检查继续运行。

恢复实现保留独立自动审核开关false、原任务身份、预算与失败冷却。旧热门phase按真实阶段降低排序，发现预留等待在发现后；最新扫描可建立独立latest任务，完成标记在租约保护事务提交并采用单调扫描窗口。运行时尚未换入该修复。

GitHub平台最新失败运行42585955639在领取runner前被Billing & plans付款或额度限制拒绝。已告知用户处理账户限制。继续本地门禁和推送，Actions实际检查、构建、部署与远端回读分别登记。初次隔离PostgreSQL实验因既有配置合同只允许Unix socket而拒绝TCP配置，未改合同，改为无网络、临时内存数据的自有PostgreSQL容器通过原启动器执行。

## 18:26 本地交付、GitHub接收与部署阻断

服务端dev提交并正常快进推送8aaa2f3296de6c6d96008b3aa58da2f7512c57b0，远端GitHub引用已回读一致。5份生产／测试文件的Git提交字节与最终固定源码输入逐项一致。维护范围为1份生产服务、PostgreSQL测试启动器、3份针对性测试、平台README及设计记录；工作树干净。

最终服务文件SHA256为930c15ce971bab1b74c6a63adc8d7b5975974e2eb9d9dc29c930c54c5323d521。原复现300轮已能领取发现1次。补验发现统计让位可与过低的预留等待优先级形成空转，因此最终等待排在发现后、统计前，并新增失败用例后修复。最终9项针对性用例、1082项完整Node中的1081通过、33项PostgreSQL、10项真实HTTPS部署集成、31组Actions管理台浏览器命令、Go、构建、合同、边界、部署事务和格式均通过。唯一条件跳过为实际Codex CLI消费网关SSE，不计入通过，具体入口未配置。原中途候选的记录保留，最终以平台artifacts中的final前缀日志及final-input.json为准。

验证摘要及日志SHA已接收至artifacts/resource-ingestion-20261109/verification-receipt.json；浏览器31组逐条结果为final-browser-results.json。完整固定源码及日志归平台artifacts/resource-scheduler-recovery-20261109。桌面文档身份检查通过，桌面产品代码未在本次维护。

[Actions运行42600615414](https://github.com/wlaowu/videobuddy-platform/actions/runs/42600615414)已实际触发并结束为failure。check尚未启动runner，GitHub注释为recent account payments have failed or spending limit needs to be increased。image与deploy均skipped，不能记为上线。完整回执归github-after-push.json，已同步用户在Billing & plans解除限制后重跑本次工作流。

部署后只读文件回读仍为旧服务SHA27184a715307e03f8b4748781c646cfc335db521cff3ae7a4fd2fa043fc6fe38，证明远端尚未加载修复。18:04配额重置后的统计为入库2310、上架2116、频道新增0；该推进发生在旧版，未算作修复验收。

当前PM状态为受阻。解除条件为GitHub账户恢复Actions runner分配，重跑上述提交的完整检查、镜像与deploy成功，再核对远端文件身份、原发现任务领取及新频道／新视频实际回读。已有修复、推送和本地验收完成。用户要求的Actions部署及真实恢复仍待上述外部条件。
