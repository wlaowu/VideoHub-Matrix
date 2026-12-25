# BUG-0022 API 未知结果在输入变化后被当作新生成

状态：closed（源码与隔离恢复验证）；2026-10-31；P1；PM-20261030-001 / FEAT-0005；见 [细节复核](../verification/VER-0023-details-audit.md) / [WORK](../worklog/WORK-20261031-details-audit.md)。源码修复及本轮针对性验证通过，最终集成/实际装载由同步批次继续核对。

以下为修复前复现记录，最新修复结果见末尾。

API Key 通道第一次生成返回 `AI_GATEWAY_OUTCOME_UNKNOWN` 后，请求仍为 pending。当前 [generation_key](../../crates/app-core/src/publisher/ai.rs) 在指纹变化时直接替换 key；[任务详情](../../apps/web/src/components/JobEditor.tsx) 的“继续”先保存草稿再按旧 action 执行，因此修改剧情、模型或服务地址后继续，可能向上游发送新编号，旧未知请求仍可能完成。

隔离复现使用真实 Workspace::edit、ServiceConfiguration::save 和 AiPacking::generate_text，网关替身只返回未知结果、记录调用编号，无真实网络/费用。相同输入对照的两次调用保持同编号；改剧情、改模型、改地址及重开后改剧情四组均发生第二次调用且换新编号，丢失本次旧 pending 身份。开工快照与审计期间最新核心均复现；`artifacts/details-audit-20261031-1902/unknown-request-probe.log` / unknown-current.log 和 probe 源码保留。探针退出 1 是确认缺口，不是工程门禁失败。

来源 API 分支也有这个边界，不能误写成“来源已防护而目标漏搬”；它是在当前明确使用 API Key 后必须补齐的未知恢复细节。旧同输入重试及 complete 后主动再生成的通过记录仍成立，但没有覆盖本场景。

收口补验：构造合法旧 platform pending 请求且没有 platform_ai_requests 回执，显式保存 API 地址/Key 后继续，最新核心仍发出一次新编号调用，见 unknown-current-final.log。新增的“未结束历史回执”拦截只在回执存在时适用；网络结果未知时可能本来就未收到回执，不能以此视为该恢复分支已覆盖。

修复需在 pending/unknown 指纹变化时阻止不相容重发并保留编号/旧记录，允许恢复原输入后继续；明确终态后再生成才建立新请求。不能把旧 key 套到新 payload，也不能仅改提示而仍发新调用。文本与封面、服务/模型变化、暂停/重开、旧 platform 配置转换均需覆盖；已完成结果的主动再生成保持原语义。本轮只审计登记，未修改实现，待原同步任务修复及针对性验证后更新状态。

19:32 补修复验：并行同步实现已加入 pending/received 指纹变化拒绝。相同6组探针重新执行通过：原输入对照保持编号，4组不相容输入不发第二次生成且编号不变；恢复原输入后均能按旧编号继续。无回执旧platform pending转API也保持旧号、零生成。日志 unknown-current-after-fix.log / unknown-restoration-after-fix.log，原红灯原样保留。本审计没有写生产修复，后续整体原生/加载验收仍单列，不将源码fixed称为用户运行窗口已生效。

## 2026-10-31 19:45 同步收口

先修复为fixed，再按当前通过的针对性/合并证据关闭上述范围。pending/received指纹变化返回明确错误，保留旧编号且不发送生成；恢复原输入同号继续，终态再生成建立supersedes。核心edit/save剧情/模型/地址/重开四组与Windows原SQLite封面改变/拒绝/恢复分支通过。旧platform未知回执不能切API重发。 原审计红灯、冻结来源和历史通过不改写；运行窗口及真实外部服务未验。证据及最终字节见 [VER-0022](../verification/VER-0022-v060-sync.md)。
