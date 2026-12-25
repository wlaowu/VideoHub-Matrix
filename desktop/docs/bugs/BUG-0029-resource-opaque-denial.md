# BUG-0029 资源入口拒绝未立即清除受保护画面

PM-20261101-001 / FEAT-0006，2026-11-03，P1，closed（本次桌面源码/隔离及Windows原生范围；目标平台联合验收另记）。

复核交接 PLAN 第9/11节和 RL04/RL16 时发现：无 JSON Content-Type 或坏 JSON 的401/403在原生传输层先报格式错误；即使传输层保留状态，核心仍先校验错误信封。前端按普通读取失败保留同范围旧卡片/详情。有效错误信封的 DEBUG_ACCESS_REQUIRED 也不能继续保留旧授权画面，但不能误报密码错误或注销软件会话。

修复：401/403状态在无信封、坏JSON、过大或中断正文时仍保留；核心使用专门的资源拒绝分类。已知模块入口故障保留准确的服务未就绪提示，同时清除卡片/抽屉/来源操作。只有已确认 SESSION_EXPIRED 或业务授权拒绝更新既有账号状态。429重试仍最多一次并遵守预算，最终状态交回核心分类，保留关联信息。

429补充：即使网关替换了合法信封中的错误码，仍按HTTP429提示限流。原测试加入PROXY_RATE_LIMITED后先复现resource_unavailable分类错误，红灯为red-rate-code.log；修复后不依赖上游错误码拼写，重试次数与预算保持。

补齐资源错误诊断：固定路由模板、HTTP状态、稳定本地码、单次读取耗时、可知条目数及分开的网关/业务请求编号。标识限制长度与字符集，不记录正文、搜索词、资源ID、完整URL或凭据；兼容解析错误与网络错误同样有安全上下文。

失败证据：artifacts/resource-library-audit-20261103/red-core.log、red-native.log、red-ui-retry.log（预期抽屉消失，实际仍1个）。首次UI命令未使用项目代理绕过包装器，端口检查失败另存red-ui.log；改用scripts/test-ui.mjs后实际复现，未改断言。

验证入口：核心platform_account/tests/resource_library.rs的opaque_resource_denials / opaque_resource_rate_limit / resource_protocol_failure；原生native/resources/tests.rs的opaque_denial / opaque_rate_limit；tests/ui/resource-library.spec.ts“无协议拒绝访问”；Windows原生tests/native/resource-library.mjs的真实403撤显与显式恢复。最终结果见[VER-0025](../verification/VER-0025-resource-library.md)。

修复后162核心/55原生单元、资源29、完整215及Windows10通过。Windows真实403清除卡片/抽屉，主导航/软件登录仍在，显式成功重试恢复。原始失败不删除。
