# ADR-0002 Google 发行方配置与执行资格由平台管理

状态：已暂停的推荐方案，未实施。2026-10-30 17:56 用户要求暂不考虑本项，继续既有本地配置和权限流程；本方案未替代 ADR-0001 的当前执行方式。以下保留原取舍，恢复须有用户新的继续指令。关联 [FEAT-0003](../features/FEAT-0003-remote-google-authorization.md)。

推荐由平台保管发行方密钥，客户端通过受控接口完成执行资格校验与令牌交换/刷新，保留官方浏览器、PKCE、本机任务与上传恢复。仅远端下发完整配置仍将密钥交给客户端；选择受控接口会增加平台依赖及用户令牌经过平台的处理责任，需要共同合同和独立部署验收。

Google 将桌面应用视为不能保密的公开客户端；公开 client_id 仍需参与授权，软件使用资格必须由平台独立判定，不能依赖隐藏 OAuth 配置。[Google 桌面 OAuth 文档](https://developers.google.com/identity/protocols/oauth2/native-app)。本次没有决定将整个流程改成 Web 应用回调，不能直接把现有桌面凭据当作 Web 应用凭据；Web 流程有单独的客户端类型和回调要求。[Google Web OAuth 文档](https://developers.google.com/identity/protocols/oauth2/web-server)。

ADR-0001 的来源协议不变仍用于等价迁移；本项是用户新增的跨仓合同变更，待新版本实施后仅替代发行方配置及执行校验相应部分，不删除历史依据。
