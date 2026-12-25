# 来源接口与兼容基线

2026-10-31 19:45：当前授权合同：AI沿原/v1 API并携带其Key，软件License固定GET /api/v5/products/publisher/me只携带软件令牌；两者均满足才生成。只读账务/订单仍按软件会话，不附AI Key，不假定外部Key调用自动归入平台账务。未增加session-only生成/lookup或服务端归账合同；当前证据见VER-0022。 [本轮验证](../verification/VER-0022-v060-sync.md)。

17:56 当前范围：用户暂不考虑 FEAT-0003，其新平台合同改造已暂停；继续本地发行方配置与既有接口，不开展本项跨仓实现或部署。下方新要求记录保留追溯，不作为当前迁移前提。

2026-10-30 新增用户变更：[FEAT-0003](../features/FEAT-0003-remote-google-authorization.md) 要求远端发行方配置与逐次校验，需单独的共同接口/样例及两侧部署验收，当前尚未实施或签收。下列来源合同继续作为原业务迁移依据，不将新接口假记为既有能力。

状态：迁移中，未完成新实现联验。关联 [FEAT-0001](../features/FEAT-0001-business-migration.md)。

- 平台：/api/v5，protocolVersion=5、productsVersion=1，产品 publisher；2026-10-30 真实账号连接、Rust 客户端及文案/视频封面结果见 [VER-0011](../verification/VER-0011-server-configuration.md)，邮件、Google、频道草稿及全业务仍未整体验收。
- AI：/v1/models、/capabilities、/responses、/images/edits、/images/generations，原有幂等编号和模型能力边界。
- Google：官方 OAuth 与 YouTube Data API；准确频道/账号、私享续传、处理与可见性核验。
- 本机 AI：/local 控制页端点与 /v1 数据端点分别保留原认证、来源和请求限制。接口能力差异按原源码追踪。

原平台共享账号后续事项只作来源背景，不自动继续其部署、计费或授权任务。当前没有双方新版本签收；外部真实联验必须单独留证。

48 个原桌面入口逐项对应新 IPC 命令和 UI，见 [接口/迁移矩阵](../migration/business-matrix.json)；原主题设置命令 `save_settings` 保留，业务设置为 `publisher_save_services`，不能混写。真实联验所需环境、授权和完成证据见 [门槛表](../verification/migration-remaining-gates.md)。

审计修复后的 publisher_snapshot 新增严格校验字段 background_work={tasks:boolean,branding:boolean}，仅表达本进程是否仍有需等待/可取消的执行，不包含任务 ID、账号或内容。即使 workspace_ready=false 仍返回，关闭保护及取消入口使用这一状态；active/jobs/settings 继续按身份隐藏。前后端须一起更新并重启后台，不能把旧后台配合新 UI 热更新当作此合同已加载。见 [VER-0013](../verification/VER-0013-audit-fixes.md)。
