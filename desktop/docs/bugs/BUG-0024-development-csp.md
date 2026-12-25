# BUG-0024 开发页面图片 CSP 未实际拦截

状态：closed（Windows WebView2 隔离复验通过）。2026-11-01；P1；PM-20261101-001 / FEAT-0006。先 fixed，再以原失败断言通过关闭。

资源库真实 WebView2 隔离验收中，指定图片域正常显示，但未允许域的 Image 请求没有触发预期的 img-src 拒绝事件。失败记录 `artifacts/native-desktop/0e095053f4a6471b82b2da5aeff01d46/failure.json`，断言 false !== true 保留。不能仅凭 tauri.conf.json 中存在 devCsp 就宣称开发页面已受保护。

修复：[Vite 开发入口](../../apps/web/vite.config.ts) 对开发响应明确返回与 Tauri devCsp 同源的 Content-Security-Policy。独立 UI 测试端口只替换回环连接端口；图片来源不扩张。生产 CSP 和普通 HTTP/TLS 约束不降低。

复验：[原生资源库样例](../../tests/native/resource-library.mjs) 保留原拦截断言，校验允许图片域、拒绝其他域、图片请求无 Bearer/Cookie，并回归页面操作和会话重开。2026-11-01 本轮 7 项全部通过，证据 `artifacts/native-desktop/9008c6300f584e1f99741c95e8324eef/result.json`；原失败记录保留。范围和后续联验见 [VER-0025](../verification/VER-0025-resource-library.md)。
