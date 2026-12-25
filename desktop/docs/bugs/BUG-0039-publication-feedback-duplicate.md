# BUG-0039 发布文案操作错误重复展示

PM-20261030-003 / FEAT-0002，关联 FEAT-0009，Codex，P1。2026-11-04，closed（源码及隔离UI范围）。真实Windows视觉仍待人工验收。

## 复现与范围

用户截图显示点击应用频道文案配置后，缺说明模板错误在文案工具区及任务底部重复。隔离真实前端调用链对 publisher_publication/apply 注入与 Rust 一致的 publication_not_configured 错误，单次请求产生2条同文案alert，预期1条。首次失败及截图位于 artifacts/publication-feedback-20261104/before-ui.log 和 before-results，复核请求数为1，diagnosis-ui.log再次复现。

区分局部与页面双重反馈、重复提交及轮询重写三个假设。请求计数1排除重复提交；局部catch和通用perform各自保存同一错误，两个消费位置稳定显示同一文案。轮询未调用apply，重复来自反馈归属。

## 修复设计与过程

usePublisher.perform 接受可选错误报告回调，默认沿原页面反馈。文案应用/重新生成传入局部报告器，原失败结果、busy、刷新与代次保护继续保留。文案应用、预览和取消的局部错误使用既有ConfirmationDialog显示一次，可通过知道了、Esc及关闭按钮关闭，原内容保留并可再次操作。

首轮17项为16通过/1焦点归还失败，错误去重已通过。请求期间触发按钮禁用导致弹框自动记录到非操作按钮，现为该场景显式保留触发按钮，并在操作结束后展示通知。ConfirmationDialog增加可选returnFocus，原调用继续默认焦点归还。异步错误样例验证知道了/关闭/Esc、焦点循环和归还、轮询不重开、再次失败、成功重试及配置跳转。

第二套17项有1项暗色布局初始打开动作超时，原因未确认，保留原失败；同字节定向重复3次通过。后续兼容72项全部通过，独立于重复计数。用户追加红色提醒后采用error/error-bg主题与CircleAlert，浅深18项文案/详情回归通过，已查看两张红色弹框截图。当前和固定副本Web类型/构建、Node9、维护源码格式与文档检查通过。

compatibility-identity.json对应72项输入，final-identity.json对应红色18项输入，maintained-files.json与6份维护源码/用例一致，净补丁和所有失败/成功日志分别保留。当前根目录存在后续登录及任务指标并行字节，parallel-differences.json单列，旧兼容结果不代替其验收。

## 追溯与完成标准

沿[WORK](../worklog/WORK-20261104-three-module-ui.md)，代码在dev，HEAD a4ad30ad4ec08769024e07596709bac16deb2cbc，实际dirty字节以本批SHA和净补丁为准。当前本机证据位于artifacts/publication-feedback-20261104，交接需单独保管。

完成标准为单次操作仅1个通知弹框、默认错误调用仍保留原反馈、Tab/Shift+Tab/Esc/关闭与触发焦点正确、失败保留草稿及可重试、关闭后轮询不重复弹出，构建/类型与相关UI通过。Windows原生和实际缩放按实际检查分别记录。
