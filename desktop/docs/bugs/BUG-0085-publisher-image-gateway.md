# BUG-0085 频道图片调用被账号网关限制

2026-11-11，源码／隔离及网关配置范围closed。101原生、51Node、Web／Rust／Clippy和完整498核心／668UI通过，真实原请求图片结果及客户端新包加载待用户接收。[VER-0089](../verification/VER-0089-account-and-automation-recovery.md)。

2026-11-10，PM-20261110-002，Codex，P1，fixed，网关运行接收通过，客户端完整回归进行中，用户真实生成待验。

用户生成头像与横幅时看到“平台返回格式不兼容”。新域名的Publisher计费报价及执行路径落入普通账号适配，继承32KiB请求限制及20秒等待。实际日志同时存在187535字节报价413和execute的upstream timeout。原生解析非JSON时统一映射格式错误，遮蔽实际原因。

无凭据187533字节探测复现413／text/html，原生实际HTTP测试也复现413被误报协议错误。修复限定两条精确路由，报价与执行允许14MiB，执行复用已有660秒图片适配。原鉴权、Host／Origin、头过滤、价目映射和其他账号路径沿原适配。原生按413、429、5xx及真正的成功响应格式错误分别表达，保留原号语义。

远端配置先核对主机、四份配置SHA、镜像及启动身份，在锁内备份并比较后原子替换，nginx -t与平滑reload通过。相同探测回读401／application/json；镜像未重启，备份与收据位于远端 `ci-deploy/publisher-billing-gateway-4e5313da4b33416c9563dc415c0490b3`。维护模板保存在 `packaging/distribution/publisher-billing-domain.conf.template`。

这组探测证明受限体积可到达原认证入口。真实账号原请求的图片结果和实际积分由用户接收，不能由无凭据探测替代。[WORK](../worklog/WORK-20261110-branding-gateway-and-topic-limit.md)。
