# 安装版账号连接与系统时钟核验

2026-11-08，PM-20261106-002／FEAT-0014／BUG-0077，Codex，P1，已完成。用户校准对方电脑时间后确认恢复。

## 来源与范围

工程dev／301f41672f6532c3c141ea2ea32d7ef0ff06adc9，执行前clean，原始1192文件摘要及补丁保存在artifacts/platform-proxy-20261108。最终维护源码及文档身份为该目录diagnostic-source-sha256.json、diagnostic-source.patch。实际对象为另一台电脑的0.1.5安装版。开发机运行信息仅用于网络对照。

本轮源码新增原生无凭据探针，复用PlatformHttp读取公开能力、匿名授权入口及空字段登录接口。真实账号、密码和令牌均无需提供。

## 证据与结果

| 核验                            | 结果                                                     |
| ------------------------------- | -------------------------------------------------------- |
| 对方浏览器公开能力              | 用户返回v5 JSON，入口可达                                |
| 对方curl空登录                  | SEC_E_CERT_EXPIRED／0x80090328，HTTP000                  |
| 对方系统时间                    | 2026-11-08 10:24:35 +08:00，UTC02:24:35                  |
| 远端实际UTC                     | 约2026-11-08 10:24，系统时钟相差约8小时                  |
| 服务器叶证书                    | UTC2026-11-08 08:45:18至2026-11-15 00:45:17有效，YE1签发 |
| 相同证书链按对方UTC验证         | error9，certificate is not yet valid，退出2              |
| 相同证书链按实际UTC10:25:43验证 | OK，退出0                                                |
| 开发机真实原生直连              | 公开能力200、匿名me401、空登录400                        |
| 开发机真实原生显式代理          | 公开能力200、匿名me401、空登录400                        |
| 用户校时后接收                  | 回复“可以了”，登录恢复按用户反馈验收                     |

时间回放使用OpenSSL verify的attime参数，CA、完整链和verify_ip相同。叶证书SHA256为DBC8A1C01C78904763A21A9C844FA2DFB7CE7AF181261F68716D06C0F680441D，证书及回放保存在certificate-chain.txt和certificate-time-replay.log。系统时钟早于叶证书起点足以触发此次时间校验失败。

原生探针使用VIDEO_PUBLISHER_ACCOUNT_PROBE_ORIGIN及VIDEO_PUBLISHER_ACCOUNT_PROBE_PROXY显式指定对照环境，通过本项目Cargo包装器执行remote_account_connectivity_probe。两次执行各通过1项。该测试带外部环境条件，按ignored显式执行，常规测试覆盖另行保留。

## 失败修正与验收边界

首轮探针误用/products/publisher/login，401与400断言不符。读取真实登录入口后修正为/products/publisher/auth/login，原失败保留native-direct.log，两个成功对照分别保留native-direct-correct-route.log与native-explicit-proxy.log。首次SSH筛选命令的PowerShell引号错误随后修正，只读筛选正常完成。

本轮Rust格式检查、维护文档Prettier、文档链接及Git空白检查通过。用户确认覆盖登录恢复，校时后的curl具体HTTP值未单独提供。本轮源码变化仅为诊断测试，应用网络业务代码、UI及版本发布属于各自原验收范围。

证书链校验会检查各节点的时间有效性，Windows时间设置及同步由用户在报错电脑执行。相关行为参考[Microsoft证书校验说明](https://learn.microsoft.com/en-us/windows/win32/secauthn/manually-validating-schannel-credentials)及[Windows日期时间设置](https://support.microsoft.com/zh-cn/windows/experience/personalization/set-time-date-and-time-zone-settings-in-windows)。

[WORK](../worklog/WORK-20261108-platform-proxy.md) / [BUG](../bugs/BUG-0077-platform-system-proxy.md)
