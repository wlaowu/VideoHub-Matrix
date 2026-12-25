# 自动选片配置与冻结证据v1

2026-11-07，PM-20261104-001 / FEAT-0007。Publisher本地IPC扩展，能力标记automation_selection_policy_v1。[计划](../project/PLAN-20261107-automation-selection-policy.md) / [共同样例](../../contracts/fixtures/automation-selection-v1.json) / [验收](../verification/VER-0063-automation-selection-policy.md)。

## 配置与时长

沿原publisher_automation入口。AutomationConfig增加可选selection_defaults，频道增加可空selection_override。省略全局规则时生效为热度60%／新片40%、时长不限；频道省略或null均继承完整全局规则，独立规则内空时长表示该边界不限。

规则包含hot_percent、min_duration_seconds和max_duration_seconds。热度百分比为0至100整数，新片为100减热度。显式时长为60至86400整分钟秒数，界面以1至1440整数分钟输入，范围包含边界。Zod与Rust分别校验，保存失败保留草稿和旧设置。

目录durationSeconds在候选阶段按频道筛选。任一边界启用时跳过未知和0时长，两边不限时沿原资格。目录minDuration/maxDuration按共享外包范围粗筛，本地按频道精筛。

## 历史剧时间口径

2026-12-17 起，新版 YouTube 客户端在资源请求中带上 `X-VideoHub-Catalog-Lease: rolling-v1`。支持该能力的服务端对已上架、来源可用、频道未隐藏的合规片源取消入库天数限制，读取仍须通过账号和设备授权。目录保留真实的首次入库时间，展示租期为服务端响应时间起五分钟，不能凭旧快照续期。旧版客户端继续使用首次入库加七天的兼容窗口，新版也能读取旧服务端。

算法 2 热度池不限制上架时间或原始发布时间的历史跨度。上架时间缺失时核对首次入库时间，拒绝未来日期。按原始发布时间判断近七天新片，保留纯新片要求、混合策略的热度补位和近七天增长统计。

准备阶段交替读取近七天飙升、原片最新和总播放三个来源。每个来源最多 36 页，每页 20 条。排除本剧场已使用的来源，最多保留 1800 条去重候选。目标和替补充足时提前结束，满 30 秒后只按剩余目标检查是否足够，90 秒后不再发起新一页请求。达到读取上限且仍有缺额才提示。最终分配前重读历史和每日名额，继续执行来源防重及原有单频道核验上限。

## 冻结与兼容

新批次algorithm为2，selection_config冻结完整原配置，零条入选也能回读规则。成员selection包含version为1、policy、inherited、phase、duration_seconds、source_lane，及可选catalog_published_at、first_ingested_at。读取较早缺日期字段记录时兼容省略。

phase为0至99，lane为计划策略，source_lane为实际采用的策略。新片不足由热度补足时两者可不同。digest包含selection_config和成员证据，后续设置由新批次采用。

旧algorithm1批次沿原digest和模5游标恢复。schema20在automation_cursors增加selection_position与selection_percent，旧position继续服务旧路径。新名额在任务事务中推进相位一次，替补沿原槽位及推进记录，更新实际资源的时长、时间和来源策略证据。

前端在能力声明后提供编辑。旧配置兼容默认，非法记录和未来算法按原错误机制处理。本地规则和游标归Publisher，平台HTTP字段沿现有资源合同。
