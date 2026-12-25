# VideoBuddy-YouTube 桌面入口居中独立验收

2026-12-08，北京时间，关联 PM-20261208-001。入口、授权恢复和激活弹窗的居中修正通过。短窗注册主按钮 P2 已在共享源码修复并通过回归，交项目经理打包。

修复已在固定 0.1.17 原包实装后复验通过。[最终安装包验收](VER-20261208-youtube-final-0117.md)

## 源码验证

- 现有启动与授权回归 19 项通过。独立矩阵覆盖浅色 100%、深色 150%，以及 600×540、480×520、900×810 和额外的 480×432 CSS 视口。独立矩阵 16 项通过，480×432 仅为浏览器压力尺寸。
- 延迟启动快照可见品牌与状态，冷启动入口和已保存授权入口均水平居中。恢复失败后重试可操作，等待期间按钮禁用。各入口和操作控件水平中心误差最大 0.01 CSS px。
- 卡密激活和注册弹窗水平、垂直居中。验证了 Tab 正反循环、Esc 关闭和焦点归还。短视口中实际滚动至注册按钮后，操作区可达。
- 前一候选 `33067a51` 在 480×520 的卡密入口偏左 117 CSS px。新候选同一场景偏差为 0。

## 固定 Windows 制品

安装包 SHA-256 为 `d805feb4c8ef2a380a39692edb5e5d767fdf8fee746ba7aa2c920b11f1f5577d`，包内主程序 SHA-256 为 `0757da566cbdcf584daedbf44e80f121904a956e461a1c3381b8919f8e48a313`。独立运行 `--verify-installation` 通过 169 项资源、112 项前端文件。涉及页面、样式、弹窗及窗口配置的 8 个源码文件均与候选源码清单一致。

直接运行从候选 NSIS 解包的固定主程序与配套文件。实际 WebView2 在 Windows 150% 缩放下验证 600×540、480×520 和 900×810 客户区。新用户首屏、卡密激活和注册弹窗分别测量，横向中心误差为 0，弹窗垂直中心最大误差 0.01 CSS px。通过回环夹具完成签名激活、模拟注册并进入工作台。

新候选构建随包前端的已保存授权恢复矩阵另有 8 项通过，使用 Edge 与隔离 IPC 响应，入口最大水平偏差 0.01 CSS px。本轮未重跑 NSIS 安装流程。实际 WebView2 的已保存授权恢复在重新启动时未完成测量，后续重试检测到前一版桌面实例占用同一产品单实例，保留原进程。全程只使用隔离资料和回环服务。

## P2 短窗口注册主按钮

从「卡密开通或恢复」进入注册态。原候选的 `dialog .dialog-content` 在 600×540 默认窗口为 311 CSS px 高，在 480×520 最小窗口为 291 CSS px 高，表单内容高 459 CSS px。注册按钮原来位于滚动区首屏之外。前一候选也复现。

已将提交按钮接至 `.youtube-registration-dialog .dialog-actions button[type=submit]`，使用原表单验证和提交。邮箱、发送验证码和验证码保留在可滚动内容区。错误出现时转入该提示，输入值保留。

| 修复后构建           | 内容可视高／实际高 | 注册按钮纵坐标       |
| -------------------- | ------------------ | -------------------- |
| 600×540              | 275／275 CSS px    | 437.05–477.05 CSS px |
| 480×520              | 275／275 CSS px    | 427.05–467.05 CSS px |
| 480×432 浏览器压力窗 | 203／275 CSS px    | 347–387 CSS px       |

默认窗和最小窗的邮箱、验证码和注册按钮均无需滚动；长验证码错误在最小窗完整显示，处于 103–149.19 CSS px。新增 4 项注册回归全部通过，覆盖深浅主题、回车提交、保留输入、错误回焦和重试成功。相关回归首跑 31 项通过、1 项启动用例并行超时，串行复跑该用例通过。TypeScript 与生产前端构建通过。

## 证据

- [独立源码矩阵日志](../../artifacts/auth-center-qa/source-measured.log) · [源码矩阵脚本](../../artifacts/auth-center-qa/matrix.spec.ts)
- [新候选随包前端恢复矩阵](../../artifacts/auth-center-qa/packaged-web.log) · [前一候选对照日志](../../artifacts/auth-center-qa/previous-package.log)
- [固定主程序 WebView2 实测日志](../../artifacts/auth-center-qa/native-measured.log) · [安装自检](../../artifacts/auth-center-qa/native-installation.json) · [原生测试脚本](../../artifacts/auth-center-qa/native.mjs)
- [最小窗口的首屏](../../artifacts/auth-center-qa/native-evidence-1e8e9cae/native-fresh.png) · [最小窗口的激活弹窗](../../artifacts/auth-center-qa/native-evidence-1e8e9cae/native-activate.png) · [最小窗口的注册首屏](../../artifacts/auth-center-qa/native-evidence-1e8e9cae/native-register.png)
- [修复前的默认窗失败复现](../../artifacts/auth-center-qa/registration-baseline.log) · [修复后构建的布局测量](../../artifacts/auth-center-qa/registration-measure-fixed.log) · [界面回归](../../artifacts/auth-center-qa/registration-confirmed.log) · [串行复跑](../../artifacts/auth-center-qa/registration-serial.log)
- [修复后最小窗错误态](../../artifacts/auth-center-qa/registration-fix-suite/youtube-entry-alignment-Yo-252d3-le-at-480x520-in-light-mode/registration-error.png) · [前端构建日志](../../artifacts/auth-center-qa/registration-fix-build.log) · [修复文件摘要](../../artifacts/auth-center-qa/registration-fix.sha256.txt)
