# 本地 WSL 平台联调

2026-11-02，用户明确后续服务端以本地WSL代码和环境为准，入口https://127.0.0.1，并选择尚无本地测试账号时先完成免登录联调。关联[计划L01～L08](../project/PLAN-20261102-system-ui.md)与[VER-0026](../verification/VER-0026-ui-fonts.md)。

本轮仅桌面仓修改，未修改平台仓/数据库/管理账号，未操作远端。Windows映射的/mnt/f/video-publisher-desktop是桌面同一目录，不是WSL服务端仓。

公开capabilities返回200：protocolVersion5、productsVersion1、profile staging、publisher/transcription、最低客户端0.1.0、creditsMode not-enabled。账号me和旧channels匿名返回401 SESSION_EXPIRED；全局videos匿名返回401 DEBUG_ACCESS_REQUIRED。后者说明当前客户路由仍有额外开发门禁，不能把它当作密码错误、空目录或目录读取通过，也不索取调试Key绕过。

Node使用正常系统CA读取成功；原Rust仅WebPKI根无法信任本机开发CA。reqwest0.12.28改用rustls-tls-native-roots，保持证书链/有效期/主机名校验、禁止重定向和超时。未安装证书、未改系统安全配置，也未使用danger_accept_invalid_certs或-k。Cargo.lock保留新增依赖的准确版本与checksum：rustls-native-certs0.8.5、schannel0.1.30、openssl-probe0.2.1，以及非Windows目标所需security-framework条目；许可/来源以各crate manifest和锁文件为准。

实际Rust测试local_wsl_https_uses_system_trust_for_both_platform_transports显式运行通过：账号/资源两条真实传输读取capabilities200、匿名me401。测试默认ignore，因为它依赖用户WSL服务，不应让普通离线单元测试依赖外部环境；该测试本轮已实际执行，不把ignore计作通过。

原失败local-wsl-rust-red.log保留；首次加系统根后，样例误把/api/v5前缀重复传给资源适配层，401失败保留，改用真实接口要求的/capabilities后同样断言通过，见local-wsl-rust-green-2.log。未放宽200或401断言。

此轮未切换正在使用的桌面账号配置：原configure接口要求先退出当前账号，且用户已中止Windows输入。未复制远端会话，不修改存量账号/任务。后续准备好本地普通软件测试账号后，通过原平台配置能力接到本地、登录并验证权限/恢复；全局目录还需要平台提供正式客户合同及入口，不操作管理API。无需恢复Google M08。

2026-11-03 账号准备更新：用户现已明确授权创建本地普通临时账号，publisher七天权限及本地真实HTTPS登录/me/退出验证通过；已释放验证会话设备名额。实际桌面仍在旧远端账号中，未切换连接，不转发旧会话或配置。临时密码仅私有保存及聊天交付；新账号不含管理权限或运营豁免。此更新只解除“没有本地账号”的前提，不代表桌面L04–L07或全局目录验收通过，过程见[WORK](../worklog/WORK-20261102-ui-fonts.md)。
