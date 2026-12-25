# 发布计费接续交接（PM-20261104-009）

2026-11-05。用户最新要求：客户端侧由客户端会话接续开发、合入与验收。本次仅补交接，不改客户端功能代码、不重启客户端、不代写接收签收。

## 先读与当前状态

沿用[FEAT-0011](../features/FEAT-0011-publisher-billing.md)、[计费WORK](../worklog/WORK-20261104-publisher-billing.md)和客户端已经开工的[主工程合并WORK](../worklog/WORK-20261105-final-integration.md)。正常加载与最终字节以接收会话的新记录为准。

主工程F:\video-publisher-desktop；提供副本F:\video-publisher-billing-v2-source-20261104。代码冻结6b0f4f9b1e8af0437a8ef88d1913d77f52c4edfd；04203dc只补验证文档。本次只读快照中，预备清单51项非文档文件已与目标摘要相符，schema11和新命令已在源码出现；不能再按“完全未合入”处理，也不能据此宣布主工程完整检查和正常运行已通过。

不要整目录覆盖或整批cherry-pick：副本包含其他会话的本地素材、任务恢复、删除、logo与登录快照。旧apply-to-desktop.py和pending.patch只作历史预备材料；必须重新核对现场及并发修改，不删除CAS/进程检查后强行执行。

## 平台与合同

本地平台https://127.0.0.1；本次重读/assets/release.json仍为b5be4bedcfed273b7f96ddf0cf7bbb77d76be04c，schema33。交付保持试算，未代填收费数字、未启用真实扣费或付款。保持客户端已有服务地址，不能假定其他地址已部署新版。

[独立OpenAPI](../integration/publisher-billing-v1-openapi.json)来自平台接口描述包0.26.0。本次与平台描述SHA256一致：

```text
6066f9e8e0991971ce034bbee50d6b4a08dc558760bd70111007e9e6fa4a6ee4
```

详细平台交接：/opt/videobuddy-platform/docs/product/publisher-billing-v1/client-handoff.md；Windows可读路径为\\wsl.localhost\Debian\opt\videobuddy-platform\docs\product\publisher-billing-v1\client-handoff.md。该文档含路由、严格响应、源码地图、业务口径、验证边界及回退。只交换HTTP描述，不引用平台运行包或UI。

客户基址/api/v5/products/publisher/billing/；成功响应是protocolVersion=5、profile、requestId、publisherBillingVersion=1和data，不能套用旧productsVersion。错误响应是protocolVersion/profile/requestId/code/error。

全部使用软件会话Authorization: Bearer；models和ai/*额外X-Videobuddy-AI-Key，并核验账号/License。只向可信软件平台/ai/v1托管入口附软件凭据，第三方直连绝不附软件token。

- GET config/wallet/ledger/packages/orders/history/models。
- POST orders/create/get/by-key/payment/refresh。
- POST ai/quote（command）、ai/execute（quoteId+原command）、ai/status（requestId）。

[接入约定](../integration/publisher-billing.md)与OpenAPI规定精确字段，不自行扩展旧严格响应。客户端不指定任意客户账号；平台按软件会话确定钱包范围。

## 已确定口径

四项title/cover/avatar/banner，分别为一次成功文案/一张可用封面/头像/横幅。文案的标题、导语、标签任意非空组合一次同价；封面prompt准备包含在封面价，成功提示词不提前结算；已有素材、手动编辑和恢复原成果不收费。平台确认可用成果收费，未采用或上传失败不退AI积分。

null未配置、0免费，trial不扣分，live必须后台明确发布。赠送优先、长期有效、两业务独立。报价120秒绑定版本/账号/Key/操作/输入；未知沿原号核对，主动新生成新号。批次改价暂停未受理项并重新确认，已预占项保留原价。

套餐基础和赠送分开，人民币分为金额单位，旧订单冻结快照。paymentState与creditState分别展示；未开渠道可看套餐但付款禁用。创建订单前持久化原幂等意图，未知查原单，不能另建。调分有人工赠送/补偿/纠错加减分类；客户明细不含内部备注或管理员信息。

客户端最终计费迁移为schema11，保留9/10，23个业务表。接手时重新核对编号是否仍可用；不重用同号不同结构、不只改user_version冒充迁移。

## 接续动作与验收

1. 按当前主工程dirty字节保存基线，核对已合入内容并保留其他会话变化，继续现有PM/WORK，不另起重复业务。
2. 检查手动/部分文案/封面提示词/头像横幅/批量入口；钱包分类、套餐/订单、改价确认、赠送优先、未知与重开、原协议恢复、第三方不带软件token都要覆盖。
3. 按新合并字节重跑完整工程门禁：format/format:rust、build:web/build:ai、Node、Rust/check/Clippy、两套UI及check:docs。费用提示放在命令行下，保留已认可蓝色控件与UI指引。
4. 由客户端会话按现场安全暂停退出，备份并手动启动Rust（--no-watch），核对实际schema11、两个新命令和已加载UI。日常数据与服务地址保持；不得把隔离WebView2或热更新算作新后台已运行。
5. 在隔离合成环境完成后台发布→取价→预占→结算/释放→两端明细一致；正常Windows TLS/CSP。真实付款/付费模型/Google和用户视觉仍按原授权边界执行，不能自动启用正式收费。
6. 接收会话登记最终版本组合、合并SHA、当前门禁、正常加载、遗漏和回退，之后才能签收；整体未完成项保持进行中。

## 既有验证的适用边界

独立副本artifacts/publisher-billing-20261104保存frozen-source.json、ui-all-frozen.log、rust-frozen.log、docs-final.log、platform-windows.json、native-windows-https.log和native-smoke.json。

冻结代码核心291/原生67/UI335/Node10/AI UI6及构建格式Clippy通过；7项既有环境原生检查中本地HTTPS一项显式通过，其余6项未执行。真实隔离WebView2只验注册及匿名保护，不能当完整登录业务联验。主工程新字节不自动继承通过结论。

平台42门禁含817单测、PG19、schema16～33结构/实际恢复矩阵、同镜像32/33 HTTPS与四类合成成果闭环已验。平台回退只用兼容schema33的镜像，不用旧库覆盖新数据；客户端同样不得用仅支持10的程序打开11数据。当前交接没有代写客户端最终完成或视觉认可。
