# 来源宣传语境替换 v3

共同事项PUBLISHER-SOURCE-REPLACEMENT-V3-20261106，桌面PM-20261105-001 / FEAT-0012，平台PLAN-0014。提供方为本地WSL /opt/videobuddy-platform，使用方为本工程，Codex分别执行两端工作与接收，不冒充外部签收。客户Origin继续https://127.0.0.1，profile为staging。

采用[0.29.0 OpenAPI](publisher-billing-v1-0.29.0-openapi.json)及[34共同样例](../../contracts/fixtures/source-cleanup-v3.json)。新source_cleanup_v3使用title/asset及copyOptions，输入沿v2，targetChannel与targetChannelId在报价前必查。格式能力使用formats?version=3，默认v1与显式v2分别沿[旧合同](publisher-source-cleanup-v2.md)。

结果仍为content和report。report.version必须为3，findings支持removed/replaced/review/retained。仅replaced必须包含replacement，其值限定当前任务目标名称、规范主页或有效的频道话题，不能任意改写身份。片段须存在、唯一且互不重叠，报告须对应最终字段。关闭增强时采用精确删除/替换，关键词只能按报告保留/清理/替换。

正文和标签总量、Token回执、价格版本和积分仍沿原规则。有效但待核对的成果显示实际账务，核对状态不代表免计费。新prompt4独立指纹，旧prompt3未决请求继续原号，显式再生成才发新请求。

OpenAPI SHA256为ebc25a3f0c8d2cb56da66c1fe481d60efc6eab25c5da4cd27b78966851224486，共同样例SHA256为81065f104eb2c5244e3110818b313edc1fc59e7feefd5cf18c32dd6d728be239，两仓字节相同。

本机实际运行从e53dbbd813bb更新为2465055fdff2，保留此前资源/AI修复，仅覆盖本轮6份运行文件并重建清单。平台数据库沿schema33，桌面沿schema16。实际镜像SHA、源码、候选HTTP/PG、前后备份、严格HTTPS及正常桌面接收见[VER-0051](../verification/VER-0051-source-channel-replacement.md)。
