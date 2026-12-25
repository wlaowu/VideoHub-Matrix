# 发布素材两模式合同接收

2026-11-06，PM-20261105-001 / FEAT-0012。提供方为本地WSL videobuddy-platform，使用方为Windows Video Publisher。共同事项为发布素材两模式，前序为publisher-source-cleanup-v3和publisher-cleanup-projection-v1。

## 合同

2026-11-07接收补充。[当前OpenAPI](publisher-billing-v1-material-modes-20261107-openapi.json)逐字节复制自平台当前类型导出，SHA见[快照清单](publisher-openapi-snapshots.json)。新增普通Node门禁同时核对历次快照字节、formats1至5和两模式声明。旧0.28／0.29快照保留历史身份。最终远端运行接收沿PM-20261107-001合并完成后核验，当前源码合同结论与运行接收分别登记。

formats?version=5声明materialModesVersion1、textReferenceImages为true，以及source_description_v1和source_materials_v1。旧1至4保持。文字生成仍采用title/asset计费，海报cover/asset独立计费。

沿用格式返回edits、title、description、cover_prompt，后三者为null。原简介由程序切为带分隔符的稳定s0、s1等片段，模型只引用ID和remove/replace/review动作，最大200条，未知/重复ID及非法替换拒绝。空edits逐字保留原文，纯宣传可清空，含糊署名进入人工判断。

生成格式共同携带原名称、原简介、实际图片bytes与SHA，返回新名称、简介及封面创意。标题100字、正文5000字节和公开标签数量沿实际发布规则检查。图片参考文字调用进入Responses多模态内容，海报调用进入图像编辑接口。

公共样例为contracts/material-modes-v1.json，对应平台contracts/fixtures/material-modes-v1.json。OpenAPI、类型源和生成lib已在平台同步，固定身份见本轮证据清单。正文、密钥及完整用户资料不进入本合同文档。

## 接收与运行

本地初始父镜像78543b6d8af541949ed9a2c43b99295cab9286be9810f4f76242aa1276d0f5ce，四文件受限覆盖候选ec6c7509dfa76ba3dc0971d539f7c4c491fadac47cfbf09acad5dae6549963ba，同镜像7项隔离测试及真实两模式调用通过。

并行平台维护随后更新本地镜像。21:32重新核对e25f2dced02d188980b88fdc7ade21e97c9d9bbf310c3d8f4fa75e4f7c18f28e为healthy，http、ai、materials-v1及生成合同lib四文件SHA与候选一致，保留对方维护增量。实际接收身份见platform-runtime-recheck.json，不能仅凭提交标签推定包含本轮代码。

此记录只签收本地运行和相应文件组合。平台正式发行、远程生产及另一仓验收由其实际维护记录决定。[本轮验证](../verification/VER-0057-publication-material-modes.md)。

## 22:16 最终运行身份

并行维护再次更新本地镜像为8049cabd1775798b672421bc2cd5990fc0134adcf63dbe88c7de50ccb094e363，healthy。最终四文件逐项SHA与已验证候选相同，见platform-runtime-delivery.json。桌面普通后台已加载最终Rust恢复修复，工作区schema17，平台6笔10积分只读核对与限额0缓存复测已完成。前述镜像保留为各阶段事实。

## 2026-11-13 话题预算校验修正

共同事项 PM-20261113-001／BUG-0086。HTTP Schema、formats 及冻结输入不变。平台将编辑后的标题、正文映射为与 Rust 相同的校验视图：总量超过60才按标题到正文、Unicode字母／数字／下划线、半角或全角井号、不区分大小写去重并保留前60个完整标签；未超限保持原字节。正文非标签内容、原结果及片段报告不改写，最终客户端仍校验实际成品。

新增合成样例 `contracts/material-topic-budget-v1.json`（平台同名 fixtures），SHA256 `8f1bd961c1e4a34af23a10b1bd79034c1cc7f43c7fd2c1bb0c3f3b48297184a8`。保留原合同样例的历史字节。标题100字符、正文5000字节、非法字符、未知片段及生成字段要求仍拒绝。

已有终态失败不自动改账或复活。用户明确重试的后继请求仅在同账号、Key、任务、完整输入及未过期成功上游缓存均匹配并通过当前校验时复用；旧失败与Token保留，新别名Token为0，成功成果按当前报价结算一次。缓存缺失／失效／内容改变继续沿原生成与失败预算。

源码验证与实际平台部署、客户端包接收见[VER-0093](../verification/VER-0093-material-topic-budget.md)，尚未通过项不能视为已上线。

## 2026-11-13 15:06 双端运行接收

平台d6dbe3b与客户端0.1.15已共同接收标签预算样例，HTTP合同不变。原缓存75话题的实际校验器回放VALID，原结果和释放账务保留；新旧签名更新器和完整HTTPS通过，稳定更新已放行。完整门禁、原会话和备份恢复分别见[VER-0093](../verification/VER-0093-material-topic-budget.md)。
