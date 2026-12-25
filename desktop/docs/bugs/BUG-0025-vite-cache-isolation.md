# BUG-0025 多前端共用 Vite 缓存导致页面空白

状态：closed（本地浏览器回归范围）；P1；2026-11-02；PM-20261030-003。先fixed，原完整164项与并发AI6项通过后关闭。

桌面开发、桌面UI隔离服务和本机AI共用根node_modules/.vite，另一服务优化依赖后，桌面请求旧哈希的@tauri-apps_api_core/window/app.js得到504 Outdated Optimize Dep，主文档空白。完整首轮前9项失败后中止自有测试树；ui-complete.log保留。独立headless访问5201复现三个模块504；不是账号或字体错误。

两份Vite配置改为publisher-web-dev / publisher-web-test / publisher-local-ai独立缓存，两个Playwright桌面入口设置VIDEO_PUBLISHER_UI_TEST=1。缓存仍在本项目node_modules，不清用户/其他项目缓存，不改端口冲突策略，原断言全部保留。

修复后ui-complete-2.log完整164项通过，同时ai-ui-concurrent.log的6项通过。后续视觉改动有独立回归，不继承为相同字节。详细结果见[VER-0026](../verification/VER-0026-ui-fonts.md)。
