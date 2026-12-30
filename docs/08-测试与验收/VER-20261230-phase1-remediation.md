# 第一阶段两个回执缺口修复与复验

2026-12-30 · PM-20261230-006 · 基线 `89d5231` · 对应 [第一阶段校准报告](VER-20261230-phase1-calibration.md)

本次只处理校准中确认的两个缺口，没有扩大业务范围，没有调用真实供应商、真实付费接口或生产数据。

## 修复一 · 未知单价成功回执

对应 [01-02.05](../07-开发任务/index.html#lists/01-02.05)、[01-05.07](../07-开发任务/index.html#lists/01-05.07)。

服务端原本可以返回 `billing=ESTIMATED` 和 `estimatedUsdMicros=null`。桌面端的两条确认路径仍要求金额必须是十进制字符串，导致服务端已采纳而本机没有完成。

已调整以下入口。

- `desktop/crates/desktop-daemon/src/collection/report.rs`
- `desktop/crates/desktop-daemon/src/pairing/business/orders/receipts.rs`

现在的规则是，`billing=ESTIMATED` 可以搭配 `estimatedUsdMicros=null`。未知金额继续保持未知，不会写成零。`CHARGED` 和有值的 `ESTIMATED` 仍要求规范的非负十进制字符串，缺字段、错误类型和其他账单状态继续拒绝。

## 修复二 · 采集回执 1 MiB 入口

对应 [01-02.06](../07-开发任务/index.html#lists/01-02.06)。

业务层已经限制回执 JSON 不超过 1 MiB，但 Nest/Express 默认 JSON 解析器在业务校验之前按 100 KiB 拒绝了请求。

已调整 `server/apps/backend/src/matrix/http.ts`。

- 仅 `/api/account/v1/collection/receipts` 使用 1 MiB JSON 解析上限。
- 其他路由继续保持 100 KiB 默认上限。
- 领域层仍再次检查 1 MiB 和条数上限。

## 实际验证

### 服务端

- `npm run build:server` 通过。
- `node server/scripts/matrix-collection.orders.mjs` 通过。
- 精确构造 1,048,576 字节回执时，请求进入 Matrix 业务校验并返回 `INVALID_INPUT`，没有被传输层提前截断。
- 精确构造 1,048,577 字节回执时返回 413。
- 原有 A4-02、A4-05/07、A4-03/06、A4-04、A4-07/08、A4-10、A4-09 回归均通过。

### Windows 桌面端

在 Windows 本地临时源码目录运行 `cargo fmt --check` 和真实 Rust 测试。

- 新增未知单价回执测试通过。
- 完整 `collection` 测试共 66 项，65 项通过。
- 失败的 1 项是既有归档作品路径测试，因临时 Windows 测试目录没有该历史路径而失败，与本次回执修改无关。

新增测试为 `scenarios::receipts::estimated_ack_with_unknown_price_completes_and_preserves_unknown`，验证本机在未知金额时完成回执、保留未知值并提交本地状态。

## 当前状态和剩余边界

两个实现缺口已经修复并通过隔离复验。清单仍保留“部分完成”，因为以下内容尚未完成。

- 重启后查单和补报的未知金额组合验证。
- 反向代理、真实多字节目录和正式安装环境的 1 MiB 验证。
- 正式 TikHub 样本、真实计费和长时间运行验证。
- 第一阶段正式 T01–T20 验收仍未通过。

本次没有修改正式验收表，也没有将隔离工程测试标记为业务正式验收。
