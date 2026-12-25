# BUG-0061 文字处理结果在生成期间无法关闭

当前状态 fixed，源码及隔离验证通过，普通桌面窗口实际点击待用户复测。

2026-11-06 15:52，PM-20261106-003，Codex，P1，open。

## 用户现象与范围

AI文字处理正在执行时仍可打开“文字处理结果”，但顶部关闭、底部关闭和Esc均无法退出。该弹层只读，用户要求运行期间可以关闭。原生成需要继续，关闭结果不应调用取消、重新生成或结算。

复用现有弹框、任务状态及焦点返回，保留确认类弹框的忙态契约。实施过程与证据见[WORK](../worklog/WORK-20261106-ai-live-recovery.md)，本轮源码及dirty身份保存在 `artifacts/cleanup-result-close-20261106-1552`。下一步隔离真实入口复现。

## 复现与最小修复

从任务详情点击重新生成并确认，延迟真实publicationCopy调用链的apply响应，再打开文字处理结果。分别覆盖成功和失败返回下的底部关闭、顶部关闭和Esc。固定副本执行 `node scripts/test-ui.mjs --config playwright.audit.config.ts source-cleanup.spec.ts --grep 'read-only cleanup result'`，red.log六项全部失败，按钮为disabled，Esc后仍有一个结果dialog。

按入口忙态误绑定、关闭后立即重开、遮罩拦截三个假设核对。SourceCleanupTask的只读结果直接传入生成busy，公共ConfirmationDialog据此禁用关闭及拦截Esc。仅将该只读实例busy设为false；原生成仍由同一state.perform持有。确认类弹窗与公共控件没有修改。

修复后green.log六项通过。每项核对关闭后焦点返回原入口、请求仍在途、主导航仍处于原前台忙态，重新打开结果后仍能关闭，全程apply计数为1、cancel计数为0，释放后正常成功或保留具体失败。额外核对Tab/Shift+Tab循环、浅色1280×900、深色760×560、减少动态、无横向溢出及pageerror。截图已读取检查。

Web类型与构建、22项Node通过，保留既有大chunk提示；74项相关UI回归进行中。普通窗口实际点击未验。开发端口归属核对为本工程Vite，转换源码的只读busy=false单独留证，不能代替实际窗口检查。

## 2026-11-06 16:03 本轮验收

fixed。`regression.log`记录74项相关UI全部通过，覆盖任务详情、资源自动/手动流程、导航保护、只读结果、失败重试和并行按钮提示。`green.log`六项针对性通过，`red.log`保留同入口六项失败。`web-build.log`类型及构建通过，`node-tests.log`22项Node通过。维护源码与固定副本逐字节一致；`tested-source.json`记录1183份固定输入，`own-source.patch`记录相对本轮before的净补丁。其他会话后续字节分开验证。

修复只涉及SourceCleanupTask只读实例的一个busy参数及回归，本轮公共ConfirmationDialog、Rust、账务和任务调度保持现有实现。真实AI请求由隔离样例替代，收费及真实生成不纳入本轮验证。当前开发服务200及转换源码busy=false见dev-source-receipt.json，原生WebView2实际点击单列待验。
