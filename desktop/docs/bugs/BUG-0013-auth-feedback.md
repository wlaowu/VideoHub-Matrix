# BUG-0013 账号表单原生校验与旧反馈残留

状态：closed。先完成修复登记为 fixed，13:16 最终字节 33 项 UI 全量通过后关闭。关联 PM-20261030-003、[FEAT-0002](../features/FEAT-0002-desktop-ui.md)、[WORK](../worklog/WORK-20261030-105900-desktop-ui.md)。环境：Windows / WebView2 / React。

## 复现与根因

用户输入不含 @ 的邮箱后提交，WebView2 显示自带气泡；一次登录失败后修改字段或切换到注册，旧的“邮箱或密码不正确”仍显示。表单沿用了 HTML 默认提交校验，反馈则读取 usePublisher 的共享 error，输入与模式切换没有显式清理入口。

## 修复与验收

表单使用 noValidate，由应用内字段提示、aria-invalid/aria-describedby 与首个无效字段聚焦提供反馈。无效邮箱、空密码或验证码不发业务 IPC；发送验证码也先校验邮箱。底层账号输入校验保持。usePublisher 提供唯一的 dismissError 写入入口；修改、切页、新操作清除旧反馈，普通反馈 5 秒后收起，新反馈拥有自己的计时器，卸载释放。正在读取账号但失败的初始状态不自动伪装为加载成功。反馈移除时若键盘仍在提示上，焦点回到密码字段。

针对用例为 account.spec.ts 的 account validation / auth feedback 两项；验证字段错误、不触发原生 invalid 气泡、零无效 IPC、切页/编辑清理、新旧计时器及焦点。已有登录失败密码清理与轮询焦点用例保留。证据在 artifacts/ui-auth-refinements/20261030-1300，最终结果由 VER-0010 追加。
