# BUG-0045 资源分页标注与实际卡片数不一致

PM-20261101-001 / FEAT-0006，2026-11-05，Codex，P1，closed（源码与隔离浏览器范围）。用户明确反馈实际卡片数量与第21–40项不一致；fixed后的定向与固定完整前端91项相关回归通过，原生人工视觉由用户验收。

公共分页原文案只按page、固定pageSize和服务端total计算理论范围，资源目录实际渲染items在短页、撤显或资料变化时可少于20。确认权威总数的原协议与查询页码保持；页脚不能用理论20项代表实际显示数，也不能根据本地剩余条数重算服务器total。

分别核对理论范围、前端可见项过滤及查询页码。隔离固定副本保留原分页分支，总数3829、第二页实际1张时仍写第21–40项，pagination-red-3829-2.log稳定复现数量不符。首轮隔离副本漏复制品牌SVG导致加载失败，补齐原资产后才形成有效复现，原失败保留。

Pagination新增可选itemCount，仅用于展示实际数量；资源目录传visibleItems.length，完整榜单传实际items.length。文案为本页显示N项，共T项，保留服务端页数和导航。其他调用者未传该字段时沿原范围文案。满页20、第二页20、尾页9及页码断言继续保留，计数与可见卡片共同验证。

针对性结果、固定副本与产物归artifacts/resource-flow-fixes-20261105。最终状态沿[WORK](../worklog/WORK-20261101-resource-library.md)和[VER-0025](../verification/VER-0025-resource-library.md)，同轮来源流程合并记录另见[VER-0045](../verification/VER-0045-source-metadata-modes.md)。
