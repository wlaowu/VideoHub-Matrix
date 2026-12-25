# VideoBuddy-YouTube 0.1.17 最终 QA 包独立验收

2026-12-08，北京时间。**最终 0.1.17 安装、短窗注册、桌面撤权及 S09 授权与草稿连续性均通过。** 测试只使用隔离安装、会员资料和回环服务。

## 同一最终安装器的实测

安装器 SHA-256 为 `b6b37a7a4ce61e2cfe8a7f21aedf61a6847e4bf7617f737047a7777515b76aa6`。

- 运行该 NSIS 安装器到独立临时目录，退出码 0。实际安装的 EXE 与从同一安装器解包的 EXE 摘要一致，均为 `2d0fb1686ae3b1e7d38f86b8dc46bcf8041dee3478368e1b424e3e10aed2e305`。通过 169 项资源和 112 项内嵌前端自检。原安装位置登记已恢复。
- 运行实际安装程序，在 Windows 150% 下测量 600×540、480×520、900×810 三种 WebView2 客户区。新用户入口水平偏差为 0，注册弹窗垂直偏差最大 0.01 CSS px。默认与最小窗口中，邮箱、验证码及「注册」均在首屏，注册内容区可视高与实际高均为 275 CSS px，滚动位置为 0。长错误提示可见且获得焦点。
- 连接独立平台及真实隔离中转，预建会员在 0.1.17 激活并创建一条草稿。中断会员身份请求后，桌面拒绝新的创建命令，恢复连接后原草稿仍在。管理员删卡后，已登录桌面的首个新建命令被拒，从发起命令到确认工作区锁定约 74 毫秒。退出重开后保存的授权仍被拒。测试未触发已经开始的生成或上传任务。

## S09 授权与草稿连续性

使用两版原安装器解包的 EXE。0.1.16 激活隔离会员并保存「S09 授权连续性草稿」，随后点击窗口关闭按钮正常退出。0.1.17 打开同一桌面资料目录，自动发起原设备签名验证并回到同一工作区。会员编号后缀 `0140f75b`、草稿编号后缀 `1785df0f`、草稿标题和草稿状态一致。平台内设备公钥和卡密修订未变化，本机 DPAPI 凭据文件摘要一致。0.1.17 使用独立 WebView2 资料，恢复期间无需输入卡密或邮箱验证码。

覆盖安装另采用开发的隔离向导证据。该证据以独立测试标识、注册表和互斥量，使用 0.1.17 安装模板和 0.1.16 程序负载，验证默认「请勿卸载」并保留测试设置和工作区。原始 0.1.17 安装器的独立安装见上节，两版程序切换与授权恢复由本节独立验证。

## 证据

- [最终原包安装日志](../../artifacts/auth-center-qa/final-0.1.17-install.log) · [原包解包自检](../../artifacts/auth-center-qa/final-unpacked-installation.json)
- [已安装 WebView2 布局测量](../../artifacts/auth-center-qa/final-0.1.17-native-layout.log) · [最小窗的错误提示](../../artifacts/auth-center-qa/native-evidence-f693092f/native-register-error.png)
- [开发的隔离覆盖安装记录](../../artifacts/windows-cover-qa/20261208-d3d8b1e7/cover-fix-wizard-verification.json)
- [授权与草稿连续性日志](../../artifacts/auth-center-qa/upgrade-continuity-confirmed.log) · [0.1.16 草稿](../../artifacts/auth-center-qa/s09-continuity/0.1.16-draft.png) · [0.1.17 恢复的草稿](../../artifacts/auth-center-qa/s09-continuity/0.1.17-recovered-draft.png)
- [S08 卡密后端及桌面撤权](../../../server/docs/verification/youtube-release2-prd15-card-revocation-20261208.md)
