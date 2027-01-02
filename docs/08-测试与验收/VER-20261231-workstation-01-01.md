# 01-01 工作站生命周期最终隔离复验

2026-12-31 · 01-01 · 使用隔离 PostgreSQL、Redis、Temporal 和临时工作站身份。

## 复验范围

- 工作站首次登记、审批和自动认证
- SSE 事件流、双站变更通知和断线补查
- 策略变更和拒绝时不推进版本
- A→B→A 转派及旧分配拒绝
- 禁用、解禁、解绑和旧挑战失效
- 会话过期和撤权
- 同出口限流、Redis 中断安全拒绝和恢复
- 离线保留、恢复后重新核权和业务身份保护
- 根应用重启后恢复同一会话

## 实际结果

使用项目现有 `server/scripts/matrix-workstation.postgres.mjs`，通过临时 Temporal 转发器连接隔离 Temporal 容器，完整生命周期输出全部通过。

- 双站 SSE、提交后双方可见、策略变化、断流补查通过
- 禁用断流、解禁、解绑、重申请、旧挑战失效、过期会话通过
- 原设备服务、未绑定不分配、同名不继承、事务回滚、离线保留通过
- 根应用重启后按原申请及登录号恢复同一会话通过

因此 01-01.06 和 01-01.08 的代码与隔离验收条件已满足。

## 仍未完成

01-01.09 和 01-01.10 仍需要正式 Windows 安装包、`matrix-install.json`、升级和重装接管验证。当前没有将它们标记为已完成。

## 2027-01-01 · PM-20261231-01-01 · 01-01.11 / 01-01.12 复验

客户端只显示当前别名，不增加历史列表。服务端保留名称快照，管理台在事件记录中核对改名前后的名称。

- 桌面端：`npm --prefix desktop test` 通过 122 项。旧快照可缺少 `firstBoundAtUnknown`，字符串和空值仍拒绝；仅明确标记未知且没有首次加入时间时显示“历史时间未知”。
- 客户端界面：`npm run build:desktop:web` 后执行 `node --test desktop/tests/station-profile.browser.mjs`。Chromium 配合模拟 IPC 验证首次命名、非法输入、重名留稿、过期版本、断线禁改与恢复保存。
- 服务端：`node server/scripts/matrix-station-profile.test.mjs` 通过 30 项，覆盖新绑定与历史未知的响应、同钥重绑、改名审计及原单、执行和转派快照。
- 管理台：在独立副本用仓内工具链构建后执行 `node server/scripts/matrix-workstation.postgres.mjs --profile --profile-browser`。构建时指定本地固定 API 地址，启动时使用随机回环端口，两次验证登录均命中各自隔离 API。重名、过期表单和成功重命名分别返回 409、409、200；原机读回、历史事件、320 和 1366 像素宽度检查通过。

仅使用隔离 PostgreSQL、Redis、Temporal 和模拟数据源。以上不替代 Windows 安装升级、正式环境或最终业务验收。
