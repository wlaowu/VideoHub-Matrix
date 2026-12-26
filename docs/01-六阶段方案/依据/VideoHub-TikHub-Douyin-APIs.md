# VideoHub 第一阶段 · 抖音 TikHub 接口清单

2026-12-26 · 方案 B。工作站直连下列业务接口，Matrix 服务端合并请求、核准费用、登记归属和对账。首版由服务端配置一把采集专用 API Key，所有工作站共用。每笔按工作站和原单记录，账号统一限流与计费。联调用模拟 Key。方法、路径和表列单价已与 12 月 24 日的 OpenAPI 和价格快照核对。普通单条作品详情和主页列表首屏已有样本，四种发现流程仍待联调。

首版共 10 个核心接口（8 个发现接口、2 个共用目录接口），另有 6 个可选接口和 1 个备用接口。沿用原编号方便对照，原 01、11、13、14 已移除。接口数按不同 API 路径统计，费用按实际计费请求统计。 关键词与指定博主共用统一搜索，另设热门、相似推荐两个入口。

## 首版建议

编号 | 用途 | 官方文档 | 方法与路径 | 美元/次 | 调用条件与验证重点
---|---|---|---|---:|---
02 | 方式一 | [关键词搜视频 V5](https://docs.tikhub.io/501036597e0) | `POST /api/v1/douyin/search/fetch_video_search_v5` | 0.010 | 题材发现，保存作品 ID、uid 与 sec_uid。每页 10 条，最多 200 页，按下表续读
03 | 方式二 | [抖音号精确查询](https://docs.tikhub.io/232379586e0) | `GET /api/v1/douyin/web/handler_user_profile_v2` | 0.001 | 使用 unique_id，保留前导零。@ 本身不能区分抖音号和昵称
04 | 方式二 | [昵称搜索 V2](https://docs.tikhub.io/370212785e0) | `POST /api/v1/douyin/search/fetch_user_search_v2` | 0.001 | 返回候选供确认，不自动合并同名作者
05 | 方式二 | [主页链接查作者](https://docs.tikhub.io/186826151e0) | `GET /api/v1/douyin/web/handler_user_profile` | 0.001 | 标准主页先在本地提取 sec_user_id。缺少可靠 UID 映射或需展示资料时才查，跨入口复用
06 | 方式二 | [视频分享链接查作品](https://docs.tikhub.io/186826220e0) | `GET /api/v1/douyin/app/v3/fetch_one_video_by_share_url` | 0.001 | 通过作品定位发布者。实测短链接和作者字段是否齐全
07 | 方式三 | [按 UID 找相似达人](https://docs.tikhub.io/443673040e0) | `POST /api/v1/douyin/index/fetch_daren_similar_users` | 0.001 | 按 user_id 传入抖音 UID，只查一层，核对小博主覆盖及返回的身份标识
08 | 方式三 | [按作品找相关推荐](https://docs.tikhub.io/202773358e0) | `GET /api/v1/douyin/web/fetch_related_posts` | 0.001 | 用 aweme_id 获取关联视频，按发布者去重
09 | 方式四 | [查询视频热榜](https://docs.tikhub.io/252393853e0) | `POST /api/v1/douyin/billboard/fetch_hot_total_video_list` | 0.001 | sub_type 选 1002、1003、1004。tags 可空。每榜每页分别计费。已知作者的新正片更新本剧证据，不额外查主页
10 | 目录共用 | [App V3 主页作品列表（主用）](https://docs.tikhub.io/186826223e0) | `GET /api/v1/douyin/app/v3/fetch_user_post_videos` | 0.001 | 用 sec_user_id 读取，首屏 max_cursor=0、count=20、sort_type=0、channel=normal。初筛、建目录和增量共用，续页用本接口返回的 max_cursor
12 | 目录共用 | [普通合集作品](https://docs.tikhub.io/186826228e0) | `GET /api/v1/douyin/app/v3/fetch_video_mix_post_list` | 0.001 | 已知 mix_id 时按需调用。合集位置与剧情集号分开，不凭合集证明整剧完结

## 按条件补充

编号 | 用途 | 官方文档 | 方法与路径 | 美元/次 | 调用条件与验证重点
---|---|---|---|---:|---
15 | 可选 | [主页链接解析](https://docs.tikhub.io/186826167e0) | `GET /api/v1/douyin/web/get_sec_user_id` | 0.001 | 本地无法解析的分享主页，验证支持链接类型
16 | 可选 | [按 UID 补账号资料](https://docs.tikhub.io/244469113e0) | `GET /api/v1/douyin/web/fetch_user_profile_by_uid` | 0.001 | 只有 UID 且无可靠映射时按需查询。返回能否补齐 sec_uid 待测，不足时保留候选
17 | 可选 | [榜单垂类标签](https://docs.tikhub.io/256258481e0) | `GET /api/v1/douyin/billboard/fetch_content_tag` | 0.001 | 需要按平台分类 ID 过滤时获取并缓存
18 | 可选 | [抖音 UID 查星图 ID](https://docs.tikhub.io/489299441e0) | `GET /api/v1/douyin/xingtu_v2/get_xingtu_kolid_by_uid` | 0.002 | 只在启用星图推荐时查询，未入驻的博主跳过星图
19 | 可选 | [星图内容相似推荐](https://docs.tikhub.io/417585628e0) | `POST /api/v1/douyin/xingtu_v2/get_recommend_for_star_authors` | 0.001 | 有星图 ID 才可调用。公开价表与文档标价 0.002 不一致，按实际账单核实
20 | 可选 | [普通单条作品详情](https://docs.tikhub.io/186826219e0) | `GET /api/v1/douyin/app/v3/fetch_one_video` | 0.001 | 列表缺必要字段时按需抽样。已获许可且确认地址过期时可按下文单条核对，实际地址可用性待测
21 | 备用 | [Web 主页作品列表](https://docs.tikhub.io/186826143e0) | `GET /api/v1/douyin/web/fetch_user_post_videos` | 0.001 | 仅用于 10 的首屏服务故障，使用同一 sec_user_id，max_cursor=0、count=20、filter_type=0

**主页列表选型（已确认）**　默认只调用 App V3。Web 不与主接口并发查询，切换条件和分页恢复见[第一阶段方案](VideoHub-Phase1.md)。[同一博主首屏对照](VideoHub-TikHub-App-Web-94871878180-20261224.md)中 App V3 返回了更新的作品。样本只核对了地址字段，未测试实际下载。

## 请求与返回数据

| 环节 | 服务端与客户端约定 |
|---|---|
| 标识 | UID、sec_uid、作品 ID、普通合集 ID、抖音号均保留原文。接口返回长整数时先无损读取，再转文本。禁止先转为浮点数。按矩阵、平台和可靠标识合并，映射冲突不能按昵称归并。 |
| 搜索 02 | 首次 offset 为 0、page 为 1，search_id 和 backtrace 为空字符串。续页原样传回 data.pagination 中的 offset、search_id、backtrace，page 加 1。has_more 为 0 时结束。 |
| 主页与普通合集 | 按原接口和原参数保存进度。10 的 max_cursor 按接口要求发送整数，21 按字符串发送，12 使用独立的 cursor。保留游标原值，不跨接口复用。 |
| 异常页 | 尚有下一页却没有有效进展、重复游标或出现循环时停止，保留上次成功位置并标「未读完」。只在原请求已核对、确认游标失效且预算允许时从首页重查。重查不复用失效分页记录，不重下已验证分集。 |
| 作品类型 | 按有效的平台剧标识及值判断。不能凭 series_paid_info 字段存在或缺失决定是否排除。普通作品、结构化短剧、信息冲突分开记录。 |
| 预检与计时 | 先读已有目录。判定满 15 天不额外调用接口，也不把每个候选都送入 20。热榜等已有数据可更新本剧，不推进博主 60 天增量时间。 |

**备用与费用。** 仅 App V3 首屏服务故障且确认未发出或未计费时，才允许预算内切到 Web。402、429、权限受限和执行或扣费不明均不能触发切换。服务端合并同一矩阵下相同账号、接口、查询参数和分页位置的在途请求，重启、换机、新轮次不能绕过待核对状态。

**媒体地址补取。** 真正准备下载且已核实下载权时才处理地址。只有确认过期、未有未决费用且预算允许时，同一分集下载任务最多自动用 20 补取一次。权限拒绝不自动补取。新地址未返回或不可用则保留该条异常，不轮询、不整页重刷。补取按单独的 API 请求记录，既不占用也不重置单集文件传输的 3 次重试。缓存链接用于找回原响应，不延长视频地址有效期。

## 账号管理与限流（已确认）

余额管理独立于发现和采集。服务端统一调用[账号信息接口](https://docs.tikhub.io/186826050e0) `GET /api/v1/tikhub/user/get_user_info` 检查余额及密钥状态。该管理接口单独统计，抖音采集计 10 个核心接口、6 个可选接口和 1 个备用接口。

| 调用场景 | 公开单价（美元/次） | 公开限速（次/秒） | 调度方式 |
|---|---:|---:|---|
| 账号信息 | 0 | 1 | 每个账号默认每 10 分钟检查一次，各工作站共享状态 |
| 关键词搜视频 V5（02） | 0.010 | 5 | 手动与自动搜索统一排队 |
| App V3 主页列表（10） | 0.001 | 10 | 使用付费余额，同一轮同一页合并请求，保留已读页和游标 |
| Web 主页列表（21） | 0.001 | 10 | 可使用赠送额度，备用请求单独计费 |

以上按 12 月 24 日公开快照整理。全部 17 条接口的限速和赠额标记见[验收清单](VideoHub-验收清单-20261225.xlsx)的「接口快照」。按账号和具体接口同时限速，各工作站共享。运行时以实际套餐、接口约束及账单为准。

[主页作品列表文档](https://docs.tikhub.io/186826223e0)说明，响应提供的有效 `cache_url` 可在 24 小时内免费查看该次结果。重新调用原接口可能再次计费。超时未收到该链接时，不能假定可从缓存恢复。[每日用量](https://docs.tikhub.io/186826051e0)只供汇总参考。异常处理依据[官方状态码说明](https://docs.tikhub.io/4579297m0)，具体规则见[第一阶段方案](VideoHub-Phase1.md)中的「TikHub 接口异常与费用管理」。

## 验证边界

四种发现方式只收录普通博主公开发布的作品和普通合集。按[第一阶段](VideoHub-Phase1.md)核对普通作品、平台剧及矩阵黑名单。平台结构化短剧不论免费或付费均排除，类型不明时该作品待核实，其余可执行作品继续。

- 先验证搜索和推荐返回的作者标识能否接上主页查询。普通合集需要 mix_id，主页作品缺这个字段时只保留候选，不能宣称已读完所有合集。
- 批量文本解析、可识别链接的本地提取和水印抽检不另收 TikHub 费用，确需接口补查时单独记账。水印分为未检查、抽检未见、发现、存疑，不能代替授权核验。
- 验证主页和普通合集中的作品地址是否可用。已排除原画接口。初筛复用博主和作品目录，不调用评论接口，不要求 TikHub 证明每部剧已完结或集数齐全。
- 下载前核对下载许可。客户端在本地分析剧情和分集，个别缺集按对故事的实际影响判断。上传 R2 前核验成片和发布授权，详见[第一阶段方案](VideoHub-Phase1.md)。
- [TikHub 公开价目表](https://api.tikhub.io/api/v1/tikhub/user/get_all_endpoints_info) · 按公开单价估算，暂不计折扣。
