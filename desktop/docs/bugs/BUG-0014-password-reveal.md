# BUG-0014 WebView2 与自定义密码显隐按钮重复

状态：closed。先完成修复登记为 fixed，13:16 定向先失败后通过且最终 33 项全量通过后关闭。关联 PM-20261030-003、[WORK](../worklog/WORK-20261030-105900-desktop-ui.md)、[VER-0010](../verification/VER-0010-reference-desktop-ui.md)。

## 复现与定位

2026-10-30 用户截图显示长密码右侧出现两个眼睛。按 diagnosing-bugs 建立最小反馈回路：在 Edge 中使用真实键盘事件输入合成密码，检查实际账号页面及 user-agent Shadow DOM 的 password-reveal 节点绘制框。修复前定向命令失败，原生节点宽高为 17px，用户症状稳定复现；不是仅数页面自定义按钮。

命令：`npm.cmd run test:ui -- --config artifacts/ui-auth-refinements/20261030-1300/playwright.config.ts --grep "Edge password fields"`。

源码只有一套自定义显隐组件，实际第二套来自 Edge 原生控件；与 [微软说明](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/password-reveal) 一致。直接的 Shadow DOM 节点及几何证据已定位根因，因此不扩展到无关账号后台假设，也不增加日志或读取真实密码。

## 修复与回归

仅在 auth-form 内隐藏 ::-ms-reveal 和 ::-ms-clear，保留应用自己的可访问按钮、密码管理器、粘贴与 autocomplete。两个伪元素分开声明，避免不支持的选择器导致整组失效。未修改系统或浏览器安全设置。

定向用例修复前失败、修复后通过，覆盖浅深主题、100%/125%、长密码键盘输入、按钮显隐、空格键切回隐藏和零登录请求。原生节点仍可由开发工具检查，但不可产生绘制框。修复前证据在 accepted-results，定向通过在 password-fixed-results；最终统一回归在 verified-final-33。没有残留调试日志或运行时探针。
