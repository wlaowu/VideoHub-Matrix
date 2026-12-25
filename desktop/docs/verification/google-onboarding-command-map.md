# Google 接入接口对应

关联 [FEAT-0004](../features/FEAT-0004-google-onboarding.md)、[VER-0018](VER-0018-google-onboarding.md)和[源案例对应](google-onboarding-case-map.md)。本表对照交接包04接口文档与当前源码，不要求保留Python桥接封装；不代表真实Google验收全部通过。

## 调用边界

前端通过 [publisherApi](../../apps/web/src/api/publisher.ts) 调用Tauri，使用 [contracts/publisher.ts](../../contracts/publisher.ts) 校验未知返回值。[google_commands.rs](../../crates/desktop-shell/src/google_commands.rs) 和 [publisher_commands.rs](../../crates/desktop-shell/src/publisher_commands.rs) 只做适配，工作区、忙态和业务规则由 [PublisherDesktop](../../crates/app-core/src/publisher/desktop.rs) 等核心模块校验。命令均已进入build.rs、main.rs及主窗口能力声明；Node工程检查覆盖声明一致性。

源桥接的true/false/ok封装映射为Rust Result；Rust单元结果在IPC为null。文件选择取消保留false，认领目录选择取消为null。错误分为安全业务提示和内部诊断，前端不接收secret、refresh_token或授权URL。

| 源入口                              | 当前Tauri命令及前端参数                    | 成功返回            | 保留的条件与副作用                                                              |
| ----------------------------------- | ------------------------------------------ | ------------------- | ------------------------------------------------------------------------------- |
| snapshot()                          | publisher_snapshot，无参数                 | PublisherSnapshot   | 未就绪不泄露旧库；空闲时轮询下载接回，有副作用；不自动重开OAuth                 |
| save_google_client(id,secret)       | save_google_client：clientId/clientSecret  | null                | 空闲且无授权；格式检查、保存并选中应用；不添加账号，不覆盖旧固定凭据            |
| configure_google()                  | configure_google，无参数                   | boolean             | 原生选择，读取时限制32769字节后校验32KB；取消false，不改原配置                  |
| select_google_application(id)       | select_google_application：clientId        | null                | 必须属于当前工作区且可解密；不改旧任务或账号绑定                                |
| open_google_step(step,project)      | open_google_step：step/project             | null                | account/project/api/branding/audience/clients白名单；项目ID校验；只打开官方入口 |
| start_google_setup(project)         | start_google_setup：project                | GoogleSetupStatus   | 空闲且无授权；15分钟新下载接回，返回request_id                                  |
| cancel_google_setup()               | cancel_google_setup：request，可空         | GoogleSetupStatus   | 本向导传所属request；旧request不取消新接回；不删下载或已存应用                  |
| open_google_guide()                 | open_google_guide，无参数                  | null                | 打开源码随附离线HTML，不包含真实配置                                            |
| connect_google(account,application) | connect_google：account/application        | AuthorizationStatus | 新增显式应用；重授权固定原应用；返回本次attempt，同请求重试幂等                 |
| reopen_google()                     | reopen_google_authorization，无参数        | null                | 本人触发；仅waiting且未过期；不创建新attempt                                    |
| cancel_google()                     | cancel_google_authorization：attempt，可空 | boolean             | 本向导传所属attempt；旧取消不影响新请求；已有账号保留                           |
| refresh_channels()                  | refresh_channels，无参数                   | Channel数组         | 空闲且无授权；逐账号失败隔离，使用各自固定应用                                  |
| select_channel(channel,account)     | select_channel：channel/account            | null                | 必须属于已连接的精确账号和频道；仅影响之后新增的任务                            |
| disconnect_google(revoke,account)   | disconnect_google：revoke/account          | 安全业务提示字符串  | 清本机令牌；只有显式revoke才尝试远端撤销；如实显示未知结果                      |
| remove_google(account)              | remove_google：account                     | null                | 未完成上传绑定禁止移除；持久化移除意图、清凭据与关联，应用库保留                |
| rename_google(account,label)        | rename_google：account/label               | null                | 备注1—60字，不改变Cloud应用名称或Google身份                                     |
| open_youtube()                      | open_youtube：id=null                      | null                | 取消当前授权并打开创建频道页；已有任务提供id时保留原视频Studio入口              |

M07继续使用claim_legacy：confirmed，返回ClaimResult；新增claim_legacy_folder：confirmed，返回ClaimResult或选择取消的null。目录只由原生选择器提供，前端不传任意路径。源身份、原Windows加密域、只读快照、归属锁及备份恢复由核心和原生测试核对。

## DTO 位置及状态

源桥接将Google应用列表与授权状态放在settings中；目标已有快照结构将google_applications、google_authorization和google_setup置于快照顶层，selected_google_application仍在settings中。这是已验证的契约位置调整，不改变归属、请求身份或成功含义。

应用列表只有client_id、label、updated_at。Google授权状态包含waiting、phase、expires_at、attempt_id、result及failure；result只用connected/error/cancelled并携带所属attempt。成功还须在账号池找到相同account_id、connected状态和非空频道，旧成功或旧账号数量不能完成新向导。

failure仅有stage（callback/token_exchange/channels/save_account）及kind（network/service/validation/local）。源分开的google_auth_failure在目标合入本次授权DTO，不输出原始异常、HTTP正文或含query的URL。

接回状态为idle/waiting/received/complete/error/cancelled/timeout/ambiguous，含request_id与成功后关联的attempt_id。complete只表示配置已经交给授权流程，不代表账号已连接。request、attempt为目标新增的作用域取消参数，避免迟到界面操作影响新请求。

## 兼容与取舍

导入仅提取installed.client_id/client_secret，Google端点固定，不采用JSON中的任意auth_uri/token_uri/redirect_uris。运行时loopback、state和PKCE继续由原生协议创建。

交接要求“不读开始前已有JSON”，目标对基线已有文件名即使元数据变化也不读内容；这比源接收器允许元数据变化后读取更严格，按交接验收条件实施。单应用明确选择、旧账号固定应用、成功回池和已购UI骨架约束均保留。

17个源接口在本表逐项对应，M07两个目标入口单列。实际测试阶段、字节清单、真实Google和干净环境剩余项以VER-0018为准。
