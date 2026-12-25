# 发布清理确定性组装与Token重试保护

2026-11-06，PM-20261106-003 / PM-20261104-009。提供方为本机WSL的videobuddy-platform，使用方为本项目。双方独立维护源码、依赖和验收，不导出平台运行实现到桌面。

## 协商与兼容

新增GET `/api/v5/products/publisher/billing/formats?version=4`，声明version4、cleanupProjectionVersion1及retryPolicy的failedAttempts3/windowSeconds86400。默认formats和显式version1/2/3保持原响应形状。未知和重复参数继续拒绝。

新prompt6仍使用source_cleanup_v3结果结构，输入JSON包含cleanupProjectionVersion1。新请求先核对version4能力，不支持时在报价和生成前停止。已有prompt3/4/5冻结输入与原请求编号保留，显式重新生成才使用新版本。

平台请求边界为新版本派生结构化输出Schema。开启导语时body最少1字符，原来的发布规则继续检查UTF8字节、公开标签、来源报告与关键词。Codex转接器按官方协议将该Schema放入turn/start.outputSchema。结构约束之外仍保留内容和身份校验。[官方App Server协议](https://learn.chatgpt.com/docs/app-server)及[结构化输出说明](https://developers.openai.com/api/docs/guides/structured-outputs)。

## 成果与成本

未增强的标题/正文和后台关键词从原文、有效片段及报告组装，原始网关响应保留。可证明的上下文名称替换先规范，再验证成品，增强字段继续要求实际有效内容。

明确失败的显式后继允许在严格账号、Key、任务、输入与期限边界内重用已有有效原结果。新缓存记录保留前驱关联并记0新增Token，原记录的Token用量不变。平台只对通过可用性校验的后继结算一次，已释放的旧失败请求不补扣。

失败预算按账号与相同输入/配置/校验版本计算。首期24小时内3次连续失败后返回PUBLISHER_AI_RETRY_LIMIT，不发上游请求。新建任务和更换Key不重置同版本预算，成功结果及原失败均保留。未知请求使用原号核对，显式前驱和输入指纹规则继续生效。校验版本升级获得新预算，避免旧协议失败永久阻止修复后的首次请求。

报价阶段前置拒绝不会创建冻结。已取得报价但提交时达到限额的请求保存独立失败回执，chargedCredits0/resultAvailablefalse，客户端可确认终态并保留原有草稿。

## 本机运行接收

运行更新只涉及本机WSL，未提交、推送或发布到远端。以实际镜像e4f26d9799ec为父层，首个有效增量610d977fe496只变更6个运行模块与新的制品清单。后继2cc3e2cf1fa6补充校验版本预算，最终a1ad7bbb35bb补充同时间戳前驱选择，保留父层其他全部字节及现有挂载。最终镜像完整ID为sha256:a1ad7bbb35bb0cd5b90d35d056c8cfa194a3231ef205f5e35e3dcde2419813a5。

每个新候选有独立清单，完整verifyRelease通过后加载。失败候选未重写旧清单；缺少Compose环境及清单未更新的启动失败已保留，自动恢复原镜像后纠正。切换时AI活动数为0，只重建platform容器，Nginx、PostgreSQL镜像和业务挂载经前后核对。

平台维护源码位于 `/opt/videobuddy-platform`，开工HEAD为1bb7649765adda6991ed545c6a4ac2307885fc39，收尾期间其他会话合入后为09385d7025d16cba7999dad8c323291ef4a3323b。两者均另有dirty增量，候选运行身份由逐文件清单确定。桌面dev的HEAD a4ad30ad4ec08769024e07596709bac16deb2cbc加本轮维护字节。维护清单、原稿、候选身份、PG和加载证据归 `artifacts/generation-failure-20261106` 及平台 `artifacts/publisher-generation-20261106`，交接时需外部保管。

实际桌面PID3376、可执行SHA256为54cda5e5d6182bf3d6295bfe1669f30b39a6e571e58621053d52ebfa52768302。已核对prompt6、非空导语要求、具体错误文案及version4协商字节，前端开发服务返回当前模块。没有用前端热更新代替Rust加载证明。用户实机操作和新增真实AI结果仍由用户验收。
