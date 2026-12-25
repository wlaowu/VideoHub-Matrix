# BUG-0084 新域名价目仍返回旧服务地址

2026-11-10，13:24 open，13:33 fixed，13:39定向验收后closed，P1，PM-20261109-002／PM-20261106-002。仅关闭新域名价目地址兼容范围，实际付费生成和全仓部署身份继续独立验收。

## 13:39 修复与真实接收

域名入口已有内部IP Host映射，内部网关配置保留其原身份；本轮在同一域名适配边界增加精确billing/config响应的公开AI地址映射。使用[维护模板](../../packaging/distribution/publisher-billing-domain.conf.template)，仅将该字段从固定且已核对的内部AI源改为videokit.live；价格、版本、专用Key要求、鉴权及限流仍由原平台处理。不会采用任意请求Host，桌面同源校验保持。新域名未登录实际GET仍401／SESSION_EXPIRED。

新机原配置已受限备份，原配置／客户代理／当前镜像／模板SHA完整比较后原子写入；nginx -t及平滑reload成功。平台镜像90fdc431及启动时间03:18:33Z保持，三服务healthy，没有重启应用、覆盖其他后继功能或操作旧机。部署收据为[apply](../../artifacts/publisher-billing-origin-fix-20261110/apply.json)，回核为[server-post](../../artifacts/publisher-billing-origin-fix-20261110/server-post.json)。

同一安装会话、同一路径红绿：修复前HTTP200／managedOriginMatches=false／退出2；修复后HTTP200／true／退出0。文案1积分、封面／头像／横幅各5积分，正式价目版本保持。见[修复前](../../artifacts/publisher-billing-origin-fix-20261110/billing-config-before.json)及[修复后](../../artifacts/publisher-billing-origin-fix-20261110/billing-config-after.json)。

真实日常0.1.11窗口已显示四项价目、“正式计费”和“价格自动更新”，错误框消失，余额920不变。[原生可见截图](../../artifacts/publisher-billing-origin-fix-20261110/native-price-visible.jpg)／[原生状态](../../artifacts/publisher-billing-origin-fix-20261110/native-billing-after.json)。此前几何不可用的点击未计为成功，恢复前台后以真实图像和新UIA核对。不需要重装客户端或导入新Key。

只读扩展检查存在真实网络超时，失败记录保留，未计为全量通过；formats4／5和资源能力已分别取得200，但不据此宣称生成完成。未增加积分、生成、付款或上传。平台1479ce75与本地／GitHub3750de6的整仓身份差异仍待接收，本修复未覆盖该范围。下文保留修复前事实及初始关闭条件。

## 实际复现

日常安装已从0.1.10安全升级为0.1.11，账号源为`https://videokit.live`，同账号工作区AI地址为`https://videokit.live/ai/v1`。积分中心钱包可以读取，价目区持续提示“发布积分响应不兼容，已保留原请求编号，请升级或联系管理员”。

使用指定账号已保存会话，仅在内存解密并执行GET。`/api/v5/products/publisher/billing/config`返回200及正式报价，但`managedAiBase`为`https://43.128.202.6/ai/v1`。没有输出或保存凭据，没有创建会话、报价或生成。

核查入口为[安装会话只读脚本](../../artifacts/publisher-account-access-20261110/read-installed-api.py)，命令`python artifacts/publisher-account-access-20261110/read-installed-api.py --config-only`。仅适用于本机指定账号；实际执行退出2，[完整只读响应](../../artifacts/publisher-account-access-20261110/installed-api-readonly.json)及[单项红例](../../artifacts/publisher-account-access-20261110/installed-api-config-red.json)中的`managedOriginMatches=false`可重复检出此问题，不能将200视为通过。

## 原因与影响

客户端`crates/app-core/src/publisher/billing.rs`的`tariff`要求受管AI地址与当前账号源一致，正常执行归属保护。平台`services/business/ip-customer.mjs`将`configuration.adminOrigin`传给客户网关，`scripts/customer-debug/gateway.mjs`据此重写价目AI地址。新域名HTTP入口可达不能证明该字段已经切换。

运行平台为1479ce75／90fdc431，本地WSL及GitHub dev、release-1.0仍3750de6。新机手动发布收据记录基线3750de6及后继1479ce75，不能为修复此问题直接回退其他发布。账号及发布计费HTTP文件SHA与本地一致，也不能推广为整个镜像一致。

模型可见不覆盖此问题。正式生成报价前读取价目，因此文字、封面、头像和横幅的受管计费入口仍可能被阻止。formats4／5、钱包和资源能力成功不等于生成成功。

## 修复与关闭条件

先接收当前平台源码及维护边界，保留后继功能，再明确客户公开源与内部账号源／管理源的区别，使用经过校验的当前公开域名产生价目AI地址。不得任意信任客户端Host，也不应放宽桌面同源校验或仅重导Key。

覆盖新域名、保留的WSL开发源、内部源和异常来源，经过真实网关重新执行GET检查，要求200及`managedOriginMatches=true`；实际安装窗口价目必须成功。发布阻断结论和其他未验范围见[VER-0088](../verification/VER-0088-publisher-0111-release.md)。用户本轮不增加积分、不付费生成、不上传；钱包保持920可用、0冻结、累计消费80、版本135，不调整账务来通过验证。
