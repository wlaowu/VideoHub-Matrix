# 发布 AI 文字格式与参考图接入

2026-11-05，PM-20261105-002 / FEAT-0013，平台沿 PLAN-0014。源码、共同样例、同镜像联验及本地WSL运行接收已通过。

新增 `GET /api/v5/products/publisher/billing/formats`，复用软件账号会话，返回协议5、publisherBillingVersion=1和data.version=1、textFormats。桌面在报价前核对新格式能力；旧平台明确提示不支持。已有未决请求沿原输入、原提示词版本和原编号恢复，不重新协商成另一种格式。

| 格式            | 用途与约束                                 | 输出                                                                                             |
| --------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| classic         | 原文案/封面创意，旧合同不变                | 原字段及校验保持                                                                                 |
| publication     | 标题、剧情导语、标签增强                   | 普通剧情导语仍必须非空                                                                           |
| source_cleanup  | 原简介去宣传；operation=title、phase=asset | title/body/hashtags，body允许空，hashtags为空数组                                                |
| channel_profile | 频道名称与介绍；同属文字计价               | channelOptions.names=true时3个不同候选，false时空names；description有效，名称80字/介绍1000字上限 |

新文字能力沿既有文字报价和成功成果结算，不将频道草稿自动发布到真实频道。API Key和License同时核验，第三方AI地址不附软件会话。

本次采用候选 [API 0.27.0 OpenAPI](publisher-billing-v1-0.27.0-openapi.json)，SHA256：`91571b96e3fce150facbd0daf49ddf810e2dfa6394074eaea2b854e4c6a5c7a3`。此前0.26.0描述保持在原文件供追溯。[共同样例](../../contracts/fixtures/ai-text-formats-v1.json)与平台导出字节一致，SHA256：`a62555b48bb228c274e91c0486ef3ef6143cbccd8bf883b95cffd08cd34d8fe8`。

真实参考图联验发现客户网关对ai/quote仍使用32KiB通用限额，约186KB头像报价被413拒绝。候选只将该路径与ai/execute同限为14MiB；ai/status、订单保持原32KiB，业务层图片本体10MiB校验不变。新增实际代理测试保留修复前失败，覆盖大图报价/执行、身份头转发、控制台凭据剥离及超限不转发。

基线为实际WSL镜像c82b291c61db及源码3ba14ef3abf644c56d4a81fc083160cc700d9290，schema33无迁移。新增后续资源汇总源码不冒充已部署增量；隔离候选保留实际运行字节。2026-11-05用户明确允许隔离本地快照提交、同镜像验证和本地WSL更新，不改主分支、不推送。候选镜像、部署前后恢复及实际合同响应以[本轮验收](../verification/VER-0047-manual-ai-workflow.md)最终记录为准，未完成前不宣称已接收。

[原计费接入](publisher-billing.md) / [工作记录](../worklog/WORK-20261105-manual-ai-workflow.md)

2026-11-05 18:36：API0.27.0已由本地b649cd4/9df0b277835c实际承载，source_cleanup/channel_profile及带图报价均通过真实原生调用。44CI/19PG/同镜像HTTPS和前后备份恢复通过；部署与候选对应，既有账务和schema33保持。接收证据见VER-0047最终记录。
