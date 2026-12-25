# BUG-0021 新来源历史工作区字段与状态无法认领

状态：closed（受控历史认领与隔离原生范围）；2026-10-31；优先级 P1；PM-20261030-001；关联 [FEAT-0005](../features/FEAT-0005-source-v060-delta.md) / [VER-0020](../verification/VER-0020-source-v060-audit.md)。

用户要求核查 V0.6.0 新来源是否完整迁移。来源新增业务会保存合法的 `text_provider=platform`、AI 请求 received/failed 状态、任务 `platform_ai_requests`、横幅 `banner_safe_layout`/`banner_local_revision`。当前 [历史认领](../../crates/app-core/src/publisher/platform_account/legacy.rs) 的 149/229 行直接将源数据解析为目标 Job/ServiceSettings，[目标模型](../../crates/app-core/src/publisher/model.rs) 不支持这些值。

复现使用 artifacts 下独立小程序，直接调用当前核心导出的 ServiceSettings、BrandingDraft、GenerationRequest、Job 的真实 serde 解析入口，分别输入以上五类最小合成数据。五组均因未知字段或枚举值被拒绝，结果保存于 `artifacts/source-audit-20261031-1718/model-probe-results.json`，同目录保留源码。没有读取或修改真实用户历史工作区；本轮证明的是认领所用模型拒绝，不冒充已执行五次真实原生认领。

影响：存在这些字段/状态的正常新版工作区无法完成当前认领；旧 Google 应用库合成认领通过不能代表完整 V0.6.0 业务数据兼容。失败不会因此证明源数据损坏，也不能通过删除字段、原始数据重置或一概忽略未知字段绕开。

修复要求：依据源版本及已知字段显式转换，连同相应业务语义保存原请求、回执、图片缓存和横幅修订；保留归属/指纹/备份/原件/中断恢复规则。覆盖 API 与 platform、新旧横幅、pending/received/failed/complete、平台调用回执、其他账号拒绝及中断重开。功能和模型补齐后先 fixed，针对性及必要原生验证完成再 closed。本轮只登记，未修改业务模型。

2026-10-31 18:44修复进展：模型已按明确V0.6字段/状态转换，不忽略未知Job字段；真实claim正反例通过，覆盖四态/回执/缓存/本地修订及重开。原生DPAPI认领与回读正在本轮完整测试中，待最终字节证据后闭环；见[VER-0022](../verification/VER-0022-v060-sync.md)。

## 2026-10-31 19:45 同步收口

先修复为fixed，再按当前通过的针对性/合并证据关闭上述范围。真实SQLite认领、DPAPI重加密、四态/回执/缓存/前继/旧布局保留、原件不变、外账号/未来字段拒绝及重开已通过140核心/45原生合并验证。真实用户数据认领未执行。 原审计红灯、冻结来源和历史通过不改写；运行窗口及真实外部服务未验。证据及最终字节见 [VER-0022](../verification/VER-0022-v060-sync.md)。
