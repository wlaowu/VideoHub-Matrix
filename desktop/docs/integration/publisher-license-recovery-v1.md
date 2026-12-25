# Publisher 原授权设备恢复 v1

2026-11-18，PM-20261118-001／FEAT-0016／BUG-0089。提供方videobuddy-platform，使用方video-publisher-desktop。独立新增HTTP合同，旧products v1登录、me和License激活严格结构不改。实际源码、合同摘要与部署组合见[本轮验收](../verification/VER-0094-license-self-recovery.md)。

提供方0.31.0固定[OpenAPI快照](publisher-license-recovery-v1-0.31.0-20261118-openapi.json)及[摘要清单](publisher-license-recovery-v1.snapshot.json)由b19aba7逐字节接收，旧快照不改写。共同样例经TS、Rust及提供方schema实际验证；源码接收不代替已部署声明。

## 接口与身份

| 方法与路径（前缀 `/api/v5/products/publisher/license`） | 身份与用途                                                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| GET `/status`                                           | 原Publisher Bearer，只读返回accountId、sessionId、reason、expiresAt、recoveryAvailable                          |
| POST `/recovery/code`                                   | 软件账号email/password及Rust读取的installationId/platform/appVersion；核验原有效Publisher文件授权后发专用验证码 |
| POST `/recovery/confirm`                                | 相同身份和安装、revision、UUID operationId及6位code；原子迁移后返回确认结果，不签发新License                    |

成功信封为protocolVersion=5、productsVersion=1、recoveryVersion=1、profile、requestId、data。错误仍沿products v1错误信封。发送返回revision、原expiresAt、delivery及retryAfterSeconds。确认返回accountId、productId=publisher、status（restored/already_restored）及原expiresAt。长期授权expiresAt为null，不伪造新期限。

状态reason区分available、operator、registered、expired、suspended、revoked、device_mismatch、unmanaged。旧平台404准确提示未开放，不能猜测到期或伪造恢复。未有文件绑定的管理授权不借此变成文件授权。

恢复无需已有Bearer，覆盖旧设备会话占用名额、无法在新电脑登录的情况。验证码用途固定为publisher_license_recovery，哈希额外绑定授权修订和目标安装，不能用于注册、重设密码、其他账号或其他设备。冷却、有效期、尝试上限沿原邮件规则；没有新增收费、次数套餐或换机时限。

## 原子性与客户端接续

确认重新核对账号密码状态、原文件归属/状态、业务期限及绑定修订，消费验证码、比较更新安装标识、撤销其他Publisher安装的会话并记录客户审计。原License ID、首次激活、期限、钱包、历史及其他产品保持。操作号幂等回读必须仍匹配当前绑定；后来已换机的旧收据不能抢回授权。

Rust安装标识不暴露为可任选的IPC输入。桌面IPC为platform_license_status、platform_recovery_code、platform_recovery_confirm，逐项同步Tauri权限。TypeScript和Rust独立校验运行时数据、版本、环境、归属和会话代次。共同合成样例为contracts/fixtures/license-recovery-v1.json；不将平台可执行契约或UI作为桌面依赖。

事务完成后通过原登录或刷新入口取得本机会话。后续网络/本机保存失败不回滚已完成迁移，明确提示正常登录或刷新即可。响应未知保留本次表单与操作号；密码、验证码和授权文件内容不写本地恢复记录。登录页及账号页复用同一恢复弹框，明确旧设备失效和原期限保持。

## 验证边界

专项覆盖旧设备占位、当前设备状态、短/长期原授权、用途/账号/设备隔离、验证码错误耗尽、SMTP未确认、暂停/过期/撤销、修订漂移、审计失败回滚、后续换机围栏及同编号重复。真实PostgreSQL以独立合成库及两个进程验证，只迁移一次，其他Publisher会话失效，原期限不变。

客户端覆盖严格IPC、原生安装身份、失效会话、错误/未知/部分成功、浅深主题、短窗滚动、忙态关闭锁及焦点归还。工程通过、正式服务部署、签名包可下载、稳定索引晋升和用户本人恢复分别记录。不向真实账号自动发送验证码，不代收验证码或控制用户安装。

2026-11-19 00:24，计划工程及0.1.16稳定发布范围已完成；新合同、真实生产和签名更新对齐，用户本人恢复单列。[当前接收](../verification/VER-0094-license-self-recovery.md)。
