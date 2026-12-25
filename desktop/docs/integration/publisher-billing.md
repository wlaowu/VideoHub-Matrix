# 发布计价接口接入

2026-11-07，PM-20261106-003／BUG-0074新增Publisher计费入口的有界容量等待，沿同一请求编号、报价和积分预留。等待状态使用既有queued枚举，接口字段及冻结OpenAPI字节保持。提供方维护记录为WSL平台docs/design/publisher-capacity-wait-20261107.md；桌面接收证据见[VER-0069](../verification/VER-0069-publisher-gateway-busy.md)。源码验证与本地／远端运行接收分别登记。

共同事项为 PM-20261104-009 / FEAT-0011，对应平台 PLAN-0014。提供方 videobuddy-platform，使用方 video-publisher-desktop，各仓独立实现及验证；没有远程部署或第三方签收。本次用户明确授权同时实施两仓。

客户命名空间 `/api/v5/products/publisher/billing/`，协议5 + publisherBillingVersion1。HTTP描述为 [OpenAPI](publisher-billing-v1-openapi.json)，来自平台API描述包0.26.0；不导入平台运行包或UI。

本机仅向当前软件账号的可信平台 `/ai/v1` 连接附软件身份，并通过固定的新计价路径发送API Key；第三方地址保持原有API Key直连，永不附软件会话。正式计费需发布专用Key及License。价目120秒报价，服务端金额权威，赠送优先；成功可用成果结算，未知保留原编号，失败释放。旧已受理请求由schema11迁移保留原协议，不静默重新报价。

后台四项可为空或0（未配置与免费分开），首次保持试算。客户端价格确认只确认某一版本；改价暂停后续新请求，已受理的继续原价。原充值编号先本机持久化，创建失败不另建订单；付款与到账分开，渠道未开时套餐可看、付款禁用。

保持当前服务地址。本地平台升级不会自动升级现有远程服务；旧服务未提供新命名空间时显示明确不可用，不能猜测为免费或向其他地址转送软件令牌。真实付费、支付/退款、Google及用户原任务均未用于验证。

联验与真实加载的最终版本组合、证据和未验证边界在 [WORK](../worklog/WORK-20261104-publisher-billing.md)更新，当前进行中。
