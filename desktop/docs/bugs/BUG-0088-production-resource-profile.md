# 平台正式环境迁移与资源库预期不一致

2026-11-11，PM-20261109-002，P1，closed（源码、工程及实际production读取范围）。定向91项、完整回归与运行接收通过，0.1.13稳定发布完成；用户安装和真实业务分别验收。

## 依据与范围

Publisher已上传的0.1.12候选固定读取staging资源合同。另一会话经用户授权将同一videokit.live平台迁为production，本轮用户明确授权两会话同步并统一联验。平台提供方事项VBX-20261111-001，主记录位于平台仓docs/design/desktop-production-single-origin-20261111.md。该环境变更替代本轮最初保持staging的假设；旧测试通过继续保留，不作为新环境接收。

资源读取严格比较持久化resource_profile。直接切服务端会被按错误环境拒绝，不能通过同时接受任意profile或按失败自动回落处理。账号及账务原解析器已支持两种合法profile，不需变更HTTP版本。

## 修复

- 0.1.13在启动并恢复原Origin后，将精确https://videokit.live的已知staging资源配置迁为production，原子保存后再使用。
- 账号、会话令牌、安装身份、工作区目录与任务检查点不改；启动仍必须联网验证会话和权限。
- 显式改为本机或其他Origin时恢复该连接的默认staging预期；已有其他Origin的配置及未知未来值不被迁移覆盖。
- 资源成功响应继续严格比较预期profile和协议，旧环境、错误账号或迟到范围均拒绝，不建立错误回退。
- 0.1.12候选已上传但未稳定放行，不改字节或重签，后继使用0.1.13。

实现位于platform_account、relocation及所属资源库和迁移测试。定向91项通过，包括精确Origin、端口隔离、已保存会话和工作区保留、WSL／其他Origin、不降级接受错误环境、production目录成功及显式换源。

## 接收边界

502核心、101原生／19既有ignored、668桌面UI、7独立AI UI、51Node及714生产输入通过；真实production原会话12项GET和已配置Key模型200／3项、实际457运行文件与959秒观察通过，0.1.13稳定索引与新旧更新验签已接收，见[VER-0090](../verification/VER-0090-publisher-0112-alignment.md)。本轮未操作用户窗口、调用付费AI或执行YouTube上传，用户正常安装与真实业务分别验收。
