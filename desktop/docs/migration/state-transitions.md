# 原业务状态与恢复对应

2026-10-31 19:45：当前补充：AI调用前核验Key及实时软件License，生成提交前及结果提交再校验会话；pending/received指纹变化拒绝替换编号，相同输入继续，终态再生成关联前继。频道received原图经SHA256校验本地导出，不读AI凭据或生成；历史platform/布局字段保留且不启用旧通道。见VER-0022。 [本轮验证](../verification/VER-0022-v060-sync.md)。

2026-10-31 18:54 最新授权口径：新的 AI 调用要求 API Key＋软件 License 同时满足，历史 platform 数据的回读兼容不授权免 Key 新请求。横幅手机安全区/手机修复已取消，普通输出和 received 缓存恢复仍保留；见 [FEAT-0005](../features/FEAT-0005-source-v060-delta.md)。

2026-10-31 版本边界：下表是旧冻结来源的迁移状态；新 V0.6.0 的平台请求 failed/supersedes、频道图片 received/原图缓存及本地排版修订尚未全部接入。新来源不能仅按 pending/complete 两态解释，兼容与实施范围见 [VER-0020](../verification/VER-0020-source-v060-audit.md) / [FEAT-0005](../features/FEAT-0005-source-v060-delta.md)。

PM-20261030-001；按冻结来源 `platform_account.py`、`worker.py`、`youtube.py`、`providers.py`、`channel_branding.py` 和独立本机 AI 源码核对。入口/新实现/用例由 [矩阵](business-matrix.json) 维护，本文解释状态含义，不新增流程。

独立审计补充：会话失效不等于后台任务已结束。审计发现的登录页暂停遗漏已修复，当前快照通过不含内容的 background_work 保留停止/关闭保护，见 [BUG-0015](../bugs/BUG-0015-expired-session-task-controls.md)；后台取消/恢复语义与页面可达性分别验证。历史 local 的安全转换及兼容复核另见 [BUG-0008](../bugs/BUG-0008-historical-provider-selection.md)。

| 对象             | 触发及状态变化                                                                  | 持久化与恢复条件                                                                                                                 | 新实现                                                        |
| ---------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 平台会话         | 未登录 → 登录回复校验 → 工作区就绪；有本地记录的重开先验证服务端                | 验证前不显示历史任务/凭据；产品、账号、协议或权限不符合则不得启动业务；忙时不切换                                                | `publisher/platform_account`、`publisher/desktop`             |
| 历史认领         | 未认领 → 明确确认 → pending 归属预留 → SQLite/凭据导入 → done                   | 原文件只读；归属与内容指纹锁定；中断后同账号同指纹继续，另一账号拒绝；目标非空不覆盖；历史 running/queued/waiting 转 paused      | `platform_account/legacy`、`store`                            |
| 素材任务         | 添加 → draft；演示为 ready 且不可执行外部操作                                   | 本地导入按工作区路径/来源去重；频道扫描按目标频道及远端库存去重；添加不启动执行                                                  | `materials`、`rules`、`store`                                 |
| 单次/批次执行    | 全部预检通过 → 全批 queued → 串行 running → ready（准备）或 done（发布）        | 每批 1—50；任一预检失败全批不入队；固定任务/工作区身份，不从切换后的页面取状态                                                   | `queue`、`execution`                                          |
| 暂停与重开       | 活动任务收到取消后 paused；未开始队列任务直接 paused；其他失败 error            | 保留 action/stage、文件、请求编号、上传检查点；重开 busy 状态转可检查的 paused，队列不自动启动；继续使用原 action                | `queue`、`execution`、`store`                                 |
| 四步准备         | download → reference → text → cover → ready                                     | 按原顺序复用已存在视频、参考图、完整文案、封面；单步明确生成可重做；完成准备不自动上传                                           | `execution`、`ai`、原生 `media`                               |
| AI 请求          | 请求指纹/编号 pending → 返回校验且结果成功保存 → complete                       | 超时/暂停保留编号；迟到结果必须仍匹配当前指纹/编号；未知结果不声称完成；本机/API 通道不自动替换                                  | `ai`、`legacy_json`、原生 `ai`                                |
| Google 授权      | 开始 PKCE/state → 等待回调 → 校验交换令牌 → 读取频道 → 保存账号                 | 重开沿用有效请求；取消/超时后迟到令牌不提交；无频道先引导创建且不保存令牌；最多 50 账号；默认改变不重绑旧任务                    | `google/authorization`、`google_pool`、原生 `google/callback` |
| 上传创建         | 发布条件确认 → creating → 保存私享续传会话 → uploading                          | 上传前固定账号/频道；创建结果不明保留待核对标记，禁止盲目新建；会话/令牌由 DPAPI 保存                                            | `google/upload`、`store`                                      |
| 续传与后处理     | uploading → uploaded（视频 ID）→ thumbnail → processing → publishing → complete | 8 MiB 分块，服务端偏移权威；封面失败不继续最终发布；每 15 秒查处理，超过 600 秒暂停等待，保持已上传结果；最终可见性回读后才 done | `google/upload`、`execution`                                  |
| 上传恢复         | 核对视频/会话 → 同账号/频道一次性核对票据 → 绑定或符合条件的重置                | 绑定前再次核对；过期票据、错误频道/账号、重复视频拒绝；旧会话重置必须满足原人工确认及服务端核对条件                              | `google/upload`、`UploadRecovery`                             |
| 限额/失效        | 单账号上传限额暂停该账号上传队列；项目配额暂停全部上传队列                      | 不自动换号；单账号授权失效不删除其他账号；上传绑定后的任务保持编辑锁                                                             | `queue`、`google_pool`                                        |
| 频道草稿         | running → ready / paused / error；请求独立 pending/complete                     | 同一草稿复用已完成图片；待定请求配置改变拒绝新发；头像更换使旧横幅需更新；仅保存预览，不自动应用频道                             | `branding`、`BrandingPanel`                                   |
| 状态同步         | 默认关闭；显式开启后按白名单报告；关闭发远端清除                                | 清除成功/失败按真实回复显示，失败不能说已清除；关闭状态不占用后台业务锁                                                          | `status`、`monitors`                                          |
| 本机 AI 控制会话 | 一次性启动票据 → Cookie 会话；变更需要 CSRF；过期后拒绝                         | 启动票据 30 分钟、控制会话 12 小时；旋转本机 Key 不换订阅账号；撤销结果不明明确保留未知状态                                      | `local_ai/sessions`、`provider`、原生 `local_ai/http`         |
| 本机 AI 图片缓存 | 持久化 started → 实际图片且协议完成 → encrypted completed                       | 同请求指纹复用；started 重开是未知，不自动再生成；24 小时缓存期及清理失败不丢已完成付费结果；原订阅适配仅横版                    | `local_ai/images`、`codex`、原生 `local_ai/codex`             |

错误提示、默认值、网络顺序及请求指纹按共同样例和对应测试验证；该表不能替代 [实际验收](../verification/VER-0007-equivalence-audit.md)。真实外部门槛见 [恢复入口](../verification/migration-remaining-gates.md)。
