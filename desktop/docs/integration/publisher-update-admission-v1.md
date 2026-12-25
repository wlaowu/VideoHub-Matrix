# 软件更新准入与频道模板衔接

2026-11-08，PM-20261106-002／FEAT-0014，关联FEAT-0009，0.1.7候选。用户选择客户端原生授权，更新HTTP沿现有静态稳定索引及公开签名安装包。

## 窄IPC和状态

复用publisher_update的status、check、automatic、download、cancel、install操作。status和cancel为本地操作；实际检查、下载及安装先读取平台me并核对当前软件会话与有效业务授权。独立AI Key及模型配置分别管理。

UpdateStatus新增admission、error_code、last_attempted。admission为development、signed_out、license_required、pending、checking、required、allowed、failed；最近成功核验仍使用last_checked，失败尝试独立记录。该状态由共享app-core UpdateGate投射，前端按运行时Schema校验。准入结果在进程内绑定会话范围及授权截止，启动后重新在线核验。

原生每5秒检查是否需要触发30分钟核验，使用Instant判断间隔。前端立即触发首次核验并显示真实下载状态，同一原生操作锁合并重复请求。例行检查期间保留既有成功准入，失败或发现新版立即撤销。业务队列、AI新请求和后台观察器消费同一个准入状态。

注销、授权变化或过期使旧许可失效。进行中的下载与检查定期核对许可，取消及迟到结果按原身份处理。完整文件复用前校验当前授权、候选、大小、SHA256和版本绑定签名。安装另核对最新索引、任务、独立AI、维护锁与备份。

## 模板

模板载入在本地补齐{频道名称}和{频道链接}，通用配置保留变量。预览显式选定频道，单频道配置固定绑定，实际发布沿PublicationInput的真实频道名称及ID展开。主页采用https://www.youtube.com/channel/加真实频道ID。描述总长和标签继续由Rust统一校验。

原HTTP Release字段、签名及安装包约束见[更新操作书](../updates/publisher-online-updates.md)。本轮证据见[VER-0077](../verification/VER-0077-mandatory-updates.md)。
