# 2026-12-11 桌面账号与工作台准入验收

[PM-20261211-002](../project/PM-20261211-002-desktop-account.md) · [WORK](../worklog/WORK-20261211-desktop-account.md)。分支 `feat/monorepo-release-2.0`，基线 `119d604`，验收字节清单位于 `/tmp/vb-desktop-account/source-sha256.txt`。

| 验收范围                                                                                    | 结果                                                                    |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 仓根 `npm run check:contracts`                                                              | 7 组夹具逐字节一致                                                      |
| 仓根 `npm run test:server`                                                                  | 218 项通过，0 失败、0 跳过                                              |
| Linux `check:docs`、`format:check`、`build:web`、`build:ai`                                 | 全部通过                                                                |
| Linux `npm --prefix desktop test`                                                           | 58 项通过，0 失败、0 跳过                                               |
| Linux Playwright                                                                            | 19 项账号专项、2 项资源库专项通过。Web 原语目录外裸交互标签 0 个        |
| Windows 原生磁盘 `npm.cmd run check:rust`、`npm.cmd run lint:rust`、`npm.cmd run test:rust` | 全部通过，Shell 119 项、核心 531 项通过，0 失败。保留原有 20 项显式忽略 |

浏览器用例通过模拟 IPC 验证操作和轮询。Windows 测试使用真实 DPAPI、Ed25519 以及本地 HTTP 夹具验证设备签名、401 清理、重启恢复、绑卡换机、模型和资源读取及积分回执。实际 WebView2 窗口、真实邮箱和外部模型服务另验。本轮处于本地开发验证阶段。

另跑既有账号与侧栏回归 52 项。Linux Chrome 上 51 项通过，密码原生显示控件用例依赖 Edge 的浏览器内部节点，转到 Windows Edge 后通过。

## 2026-12-11 PowerTokens 直连续接

基于 `96d41db`。桌面变更字节清单为本地 `artifacts/powertokens-qa/source-sha256.txt`。本轮浏览器在独立回环端口 5297 使用模拟 IPC。

| 验收范围                                                    | 结果                                                                                   |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Linux `check:docs`、`format:check`、`build:web`、`build:ai` | 通过。构建保留 Radix 的 `use client` 指令提示                                          |
| Linux `npm --prefix desktop test`                           | 58 通过                                                                                |
| Linux Playwright                                            | 20 项账号和工作台、22 项资源总览通过。覆盖 50 条流水的整页、游标重试、回翻和余额不可用 |
| 四棵前端源码的原语目录外裸交互标签                          | 0 个                                                                                   |
| 仓根 `npm run check:contracts`                              | 7 组夹具逐字节一致                                                                     |
| Linux `rustfmt --edition 2024 --check`                      | 两份变更的原生文件通过                                                                 |
| Windows 原生 `check:rust`、`lint:rust`、`test:rust`         | Shell 119 项、核心 531 项通过，保留原有 20 项显式忽略                                  |
| 仓根服务端构建、边界与全量测试                              | 151 项通过，含开户、授权同步、充值退款、归档和真实 HTTPS 测试夹具                      |
| Windows `PrepareOnly` 与 0006 开发库迁移                    | debug 增量编译通过，Windows 访问服务端和 Vite 均为 HTTP 200，保留数据指纹一致          |

Windows 桌面快捷方式已拉起新版 WebView2 窗口。管理台超管登录、充值单、邮件和待审二维码设置接口通过本地检查，旧账本与转发接口返回 404，`888888` 本地验证码仍可使用。

工作台原生归属验证使用包含会员编号和到期时间的轻量状态。完整状态最多等待余额 1.5 秒，超时后回显积分暂不可用。本地开发配置未填 PowerTokens 集成凭据，开户、模型凭据和结算通过 HTTPS 测试夹具验证。

## PowerTokens 正式对接细节

服务端构建、边界检查与 154 项测试通过。隔离 HTTPS 夹具覆盖停用时的空到期时间、授权同步权限拒绝，以及启用回执 `active: false` 时拒发 Key。7 组共享契约逐字节一致。

桌面文档、格式、两个前端构建、58 项 Node 测试及 21 项 Playwright 专项通过。四棵前端源码树在原语目录外的裸交互标签均为 0。Windows 原生检查和 Clippy 通过，Rust 共 653 项通过、20 项沿用既有忽略。新增用例覆盖断流保留请求号、授权错误映射及模型探测失败后重拉 Key。

本地启动器使用临时文件验证了 `0600` 校验、权限冲突、内容变化与修改时间变化。Windows 桌面凭据和本地开发凭据副本核对一致。真实上游结果由后续业务验收确认。

`PrepareOnly` 已通过并重新编译 Windows 原生开发版。Windows 访问 `:8230` 健康检查、管理台及 `:5197` 均返回 200。源码字节清单和门禁日志保存在本机启动器目录的 `logs/` 下。
