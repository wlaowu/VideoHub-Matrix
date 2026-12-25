# 发布统一文字清理 v2 合同与接收

共同事项 PUBLISHER-SOURCE-CLEANUP-V2-20261106，PM-20261105-001 / FEAT-0012。平台提供方 /opt/videobuddy-platform，桌面使用方 F:\video-publisher-desktop，执行人为 Codex。服务环境为本机 WSL staging，客户 Origin 为 https://127.0.0.1。当前接收状态见[VER-0050](../verification/VER-0050-unified-source-cleanup.md)。

## 采用合同

平台业务合同包 0.28.0，协议5、publisherBillingVersion 1。采用[该版 OpenAPI](publisher-billing-v1-0.28.0-openapi.json)与[共同样例](../../contracts/fixtures/source-cleanup-v2.json)。实际 SHA256 见 artifacts/unified-source-cleanup-20261106/contract-receipt.json。

GET /api/v5/products/publisher/billing/formats 默认及 version=1 返回原四项格式和 data.version=1。只有 version=2 返回 data.version=2 与新 source_cleanup_v2。未知、重复或额外查询参数拒绝。能力读取复用现有 publisher Bearer，报价及生成同时需要原专用 Key 与 License。

source_cleanup_v2 仅允许 operation=title、phase=asset、responses 输入，必须携带 copyOptions。结构化 input 包含 title、description、keywords、sourceId、resourceId、来源和目标身份、facts、genre、rewriteTitle/writeIntro/suggestTags 和 tagTarget，增强开关须与 copyOptions 一致。已知空 description 合法，unknown 不当成空串。

结果包含 content 和 report。content 必须提供 title、body、hashtags、keywords，report 包含 needs_review 与 findings。报告字段限定 title/body/hashtags/keywords，动作限定 removed/review/retained，片段须存在于对应原字段，review 必须伴随 needs_review。增强关闭时标题与正文等于原文删除报告片段后的内容。关闭标签增强拒绝新 AI 标签，后台关键词只能保留原词且删除须有依据。

模型返回的视频内容由桌面本地组合固定说明及规则标签，使用任务实际频道变量。普通清理允许空 body，开启剧情导语要求至少 30 字 facts 且返回有效正文。标签、5000 UTF-8 字节和 100 字标题由两端校验，后台关键词预算由桌面原整理流程预览确认。

## 费用、用量与恢复

使用原报价、执行及状态端点，保留 requestId、价格版本、幂等结算和未知语义。成功但待人工核对的成果显示实际账务。无效成果由平台按原失败规则处理，未知不能自动换号。用量只采纳输入/输出/总 Token，未返回保持 null，零值保留。

经典文案、publication、旧简介清理和频道文字格式分别沿旧合同。API 0.27.0 文件及旧共同样例保留原字节。桌面实际构建仍为 0.1.0，登录兼容标识沿既有实现，未修改版本绕过平台检查。

## 本机运行与回退

候选从实际运行镜像出发，只覆盖本次提供方文件、编译合同和包版本，完整镜像文件清单再次校验。双方主仓保持 dirty，无本轮提交或推送。候选与实际运行分别记录镜像 ID、父修订和补丁 SHA，不能用平台主仓 HEAD 代表正在运行的资源修复字节。

平台切换前完成同镜像合成 HTTP、真实 PostgreSQL 临时库、实际备份及 scratch restore。只更新当前项目的 platform 服务，数据库、入口及其他服务沿原 Compose 配置。失败恢复本次切换前的私有配置和原应用镜像。桌面保持 --no-watch，空闲后正常退出，再从原开发入口启动并核对 schema15、能力及程序字节。

真实视频发布与最终视觉由用户验收，工程侧合成结果不计为真实发布通过。

## 2026-11-06 02:52 本机接收

提供方和使用方均由Codex执行，分别按本仓证据接收，不冒充外部人员签收。源合同0.28.0与18共同样例逐字节相同。新平台镜像e53dbbd813bb已替换实际父镜像5191c2e1092e，仅更新platform。25项同镜像HTTP、1组真实PG、前后备份实际恢复通过。实际HTTPS公开能力200、无会话格式入口401及错误主机名拒绝通过，认证协商由同镜像合成会话验证。真实用户收费请求另验。

桌面正常重开PID22976，schema15、新配置和原6任务字节保持已核对。详细镜像、合同及EXE的完整SHA256、失败记录、最终源码清单与用户待验事项见VER-0050。
