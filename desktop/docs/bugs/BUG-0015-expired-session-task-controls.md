# BUG-0015 登录失效后活动任务失去暂停入口

状态：closed（先修复、Rust/界面定向及真实 WebView2 复验后关闭）；优先级 P1；PM-20261030-001；发现日期 2026-10-30；执行人 Codex。

## 2026-10-30 修复与复验

快照新增不含账号/任务内容的 background_work.tasks / branding，由 Rust 真实队列及频道执行状态计算，身份隐藏后仍返回。React 关闭保护使用该状态；登录页提供暂停后台任务/停止频道图片生成、请求失败重试，并等后台真正停止才解除关闭锁。账号资料页也使用同一状态显示控制，退出或重登前不能把隐藏内容当作执行结束。

新增 Rust 回归先以缺少后台忙态失败，修复后覆盖下载/排队与频道生成中的 SESSION_EXPIRED/401、内容隐藏、停止完成和同账号重登；两个 UI 回归覆盖停止失败/重试与关闭保护。真实 WebView2 中用隔离账号、模拟 HTTP 的文案/频道生成复验，直接调用原生 close 事件均被阻止，停止后 HTTP 连接取消、空闲关闭和包装器退出成功。证据 `artifacts/native-desktop/86ca10f7d47f455ebfe1a8925baac4a2/fix-result.json`；详见 [VER-0013](../verification/VER-0013-audit-fixes.md)。没有真实 Google 上传或用户任务中断实验，E-02 门槛保留。

## 复现与影响

登录后启动下载，在任务执行中刷新账号，平台返回 SESSION_EXPIRED/401。真实 Rust 核心隔离实验确认：账号变为未登录，snapshot 返回 active=null，但下载仍在执行，退出账号仍返回 workspace_busy；直接调用 pause 能取消下载。当前 React 随未登录快照切到 AuthPage，该页没有暂停按钮。忙态关闭判断又依赖被隐藏的 active，合成浏览器实验显示点击关闭会直接发出 window.close。

用户无法从登录页完成“先暂停再退出/重新登录”，并可能在活动步骤中关闭窗口。没有声称发生实际文件损坏或重复上传；本次没有真实网络下载、失效账号或原生关闭实验。

原版 `desktop/ui/account.js` 保留 platform-pause，未登录时仍能调用；`bridge.py:50` 对 pause 放行；main.py 使用 confirm_close=True 提醒任务会中断，关闭事件调用 bridge._shutdown 请求暂停。新版后台 pause 仍无需登录，迁移遗漏在 UI/关闭状态传播；原版也并非绝对禁止忙时关闭。

## 定位与证据

- `crates/app-core/src/publisher/platform_account.rs` 的 refresh_locked 清理无效会话；`desktop.rs:185` 的 snapshot 在未就绪时隐藏活动状态，`desktop.rs:661` 的 pause 可正常停止。
- `apps/web/src/components/PublisherApp.tsx` 的 signedIn 分支及 blocked 计算；`AuthPage.tsx` 无任务控制；`AccountPanel.tsx` 的暂停按钮只存在于已登录页面。
- `artifacts/migration/audit-20261030-1316/probe-summary.json`：worker_still_busy=true、snapshot_active=null、backend_pause_cancels=true；原版未登录 pause_available=true。
- 同目录 `ui-result.json`：新版未登录暂停按钮 0 个、关闭命令 1 次。该实验断言当前错误行为以固定证据，不是修复通过测试。

## 恢复与验收

原审计要求：在不暴露历史任务内容和账号凭据的前提下，传递独立后台忙态及取消入口，覆盖下载/上传/频道生成中的失效与恢复。审计当时仅登记；本次修复及实际完成范围见上节 VER-0013，真实 Google 上传仍归 E-02。原依据见 [VER-0012](../verification/VER-0012-independent-business-audit.md) / [A-01](../verification/migration-remaining-gates.md)。
