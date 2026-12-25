# 2026-12-11 桌面账号与工作台准入

[PM-20261211-002](../project/PM-20261211-002-desktop-account.md)。起点为 `feat/monorepo-release-2.0` 的干净 `119d604`。

按服务端账号 API 接入邮箱登录和设备准入，参照 hypit 的业务流程与状态变化，沿用本项目现有窗口、皇家蓝主题与 shadcn/ui。桌面工作区内验证资源库、计费、会话撤销及无网络退出。Linux 运行前端和服务端回归，Windows 独立本机磁盘工作树运行 Rust 门禁。

原生层通过 DPAPI 保存设备密钥与会话，401 只清除发起请求时的会话。设备验证、模型探测、资源库和积分均使用现行协议。二维码版本及积分流水保留 PG 64 位整数精度。工作台授权失效后改变本地会话范围，恢复时按已验证账号打开原工作区。

浏览器侧覆盖三种邮箱入口、2 秒待审和 10 秒续期轮询、窗口聚焦刷新、二维码弹窗、激活与换卡、账号页改密和设备退出。服务端业务、共享夹具和冻结文档按 Git 基线核对。

Windows 首轮全量测试因独立工作树缺少媒体工具、官方 Codex 工具和 AI 前端构建产物失败。按仓库清单验证缓存工具的 SHA256 并构建 AI 前端后重跑。Clippy 基线的停用更新入口无引用，清理无调用函数，数据迁移辅助代码保留在测试范围内。自动更新继续关闭。

[最终验收](../verification/VER-20261211-desktop-account.md)

## 2026-12-11 PowerTokens 直连与积分续接

起点为 `feat/monorepo-release-2.0` 的 `96d41db`。桌面起始无编辑，工作区服务端已有 8 处编辑，分别在 `MailSettingsPage.tsx`、`dev-unified.mjs`、`account/auth.ts`、`mail-settings.ts`、`youtube/context.ts`、`service.ts`、`account-http.pg.mjs` 和 `settings-web.pg.mjs`。保留这批编辑、七组共享夹具和冻结台账，在项目总览更新当前入口。

原生模型授权接收 PowerTokens 个人 Key 和 HTTPS 或回环 HTTP 地址，经现有模型连接直接访问。签名状态和会话撤销规则继续沿用。积分中心从账号 `status` 读取金额与汇率，从 `POST /api/account/v1/entries` 读取分页流水。按 `259386e` 保留 `next_cursor` 及定点十进制字符串，原始微元整数不进入 JavaScript。浏览器模拟覆盖加载、余额降级、分页失败保留、重试和返回上一页。

首轮 Node 回归复现旧积分校验拒绝小数，浏览器回归复现旧页面调用已移除账本 IPC。接入新协议后复验。Windows 首轮全量测试缺少固定版本的 Codex 工具，按工具清单验证归档 SHA-256 后在原生工作树补齐并重跑。构建、验收命令和源码字节记录见 [验收](../verification/VER-20261211-desktop-account.md)。

## PowerTokens 正式对接细节

按正式对接说明补齐上游请求号、断流诊断、`license_inactive` 反馈及托管 Key 刷新。生成前的模型目录探测在缺 Key 或收到 401、403 时最多重拉一次，仍按已验证的工作区归属保存模型配置。已提交生成的请求处理继续沿用原流程。

授权同步允许停用卡密使用空到期时间，将 `license_not_allowed` 映射为可操作的管理提示。回执 `active: false` 时模型接口拒绝交付个人 Key。本地启动器校验 `power-token` 的属主和 `0600` 权限，通过文件内容和修改时间检测是否需要重启本地服务。凭据校验与回归都在本机执行。
