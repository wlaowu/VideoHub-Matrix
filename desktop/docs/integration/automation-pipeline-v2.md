# 自动批次流水线v2契约

2026-11-07，PM-20261104-001 / FEAT-0007。需求见[计划](../project/PLAN-20261107-automation-pipeline.md)，共同样例见[JSON](../../contracts/fixtures/automation-pipeline-v2.json)，实施见[WORK](../worklog/WORK-20261107-automation-pipeline-implementation.md)。

## 桌面命令与快照

沿用publisher_automation窄IPC。后台声明automation_pipeline_v2后，prepare可携带pipeline_version为2。省略时继续旧路径。新预览只选取资源并保存频道配置，不读取原资料或调用AI。confirm沿用批次id、revision、digest、内容使用与发布设置确认及daily baselines，一次确认后进入既有10秒倒计时。

AutomationBatch.pipeline.version固定2。快照包含配置身份摘要、补选尝试、有限重试和服务器时间依据的最早重试时间。实际候选快照存于同一SQLite批次，轮询回复清空replacements数组，避免重复传输未展示的大量候选。客户端按真实名额及attempts分别呈现任务和补选次数。

新批次每个名额最多2次额外补选。目录读取沿用90秒和1200条候选上限，初始成员与备用池各最多500条。来源预检沿用60秒。各频道累计候选检查上限600秒，等待限流、用户暂停、视频下载、AI和上传分别管理。下载前检查至少512MiB可用空间，实际下载约每秒检查128MiB余量。限流遵守Retry-After，临时错误在同任务上最多额外重试2次。

配置身份涵盖文字/图片模型、连接地址、工具及输出目录。代理修复允许沿原任务重验，凭据由原秘密存储提供并逐次鉴权。连续3条来源要求访问验证时暂停复查，避免把共享访问异常耗尽为补选。人工修改在原任务指纹规则中检查。旧任务和旧上传会话保留原恢复语义，新流程只通过显式版本启用。

## AI输入与平台边界

新PublicationInput增加可选automation_policy，值1用于本次自动终态判断。未提供的历史输入仍沿用原人工检查和恢复。新自动请求提示词版本为8。未决请求使用原输入、原提示词和请求编号，终态后的重试才能建立新请求。

平台继续使用materialModesVersion为1及source_description_v1、source_materials_v1。automation_policy只进入本地草稿指纹，HTTP输入的version和既有JSON结构保持各自版本。自动策略追加到已有instructions字段，平台materialPayload保留该字段。AI需要完成必要署名/事实引用的保留，以及宣传、品牌与无依据授权声明的删除或替换。自动策略拒收review结果，保留失败记录并有限重试。旧格式仍允许review。

本轮不需扩展平台HTTP格式。已直接验证WSL平台现有材料模块及10项文字格式/材料网关测试，并以共同处理样例核对自动指令保留和终态编辑可接收。平台源码及运行镜像未作本轮变更，两者身份和测试分别登记。

## 持久化、恢复和投影

流水线在schema19登记，升级前通过既有机制建立恢复副本。并行选片配置继续叠加schema20，最终接收版本在VER中单独记录。旧批次JSON与旧上传会话不重签。新字段默认缺省，旧摘要算法继续沿原版本；新摘要覆盖pipeline及冻结成员。

候选下载、必需参考图与本地视频校验通过后才受理AI生成。上传前再次校验文件与最终草稿，保存最终内容及指纹。资源自身阻塞可补选，网络、磁盘、共享AI服务故障暂停。未知上传结果继续原会话，禁止释放为新的上传。

新批次30分钟期限只约束未启动清单。已启动任务通过阶段超时、下载停滞恢复和取消约束。目录资格在未下载候选进入队列时使用服务器规则核对，已受理上传继续原检查点；软件授权在调度与AI/上传前复核。

## 接收范围

[VER-0062](../verification/VER-0062-automation-pipeline.md)分别记录工程、隔离界面、实际WebView2加载和真实AI/Google副作用验收。真实发布仍由客户端启动确认冻结具体频道、设置和选取范围。
