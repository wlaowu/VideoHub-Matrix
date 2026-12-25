# PM-20261221-004 · 上传核验、付费请求与封面短句验收

2026-12-21，本地回归通过。[台账](../project/tasks.md) [WORK](../worklog/WORK-20261221-publish-recovery.md)

## 验证范围

- 上传回执先于视频详情时仅重复查询。按操作顺序核对原视频、封面和发布设置调用次数。覆盖未同步、延迟成功、频道不符、拒绝、暂停、迟到回调、持续不可见和后续成员独立完成。
- 模拟 HTML 502、超时、回执重开、旧编号、双击和取消。检查原键、上游编号、请求次数、手工结清、只读核对、已接收封面重装和本地文件缺失。对重复执行的合成英文短句样例断言文案只提交一次，同时验证数字无据、品牌、单词数和超长拦截。
- 界面模拟桥以三类异常同屏为样例。覆盖浅色、蓝色高对比、深色，2560×1392 采用 1x，1280×900 与 760×560 采用 2x。证据在 `desktop/artifacts/PM-20261221-004/`，含 focus-final 与 edge-results。

## 门禁

- static-final.log 记录 `npm run check:contracts` 七组一致、`npm --prefix desktop test` 88 项和 `npm --prefix desktop run build` 两应用构建。Vite 的依赖指令警告未阻断构建。
- 34 项历史输入按 84ffb3ca023c0331fa09741c9678739f8765bbb7 核对。32 项字节相同。desktop/Cargo.lock 和 desktop/crates/desktop-shell/Cargo.toml 已随先前版本从 0.1.26 调整为 2.0.14，仅在比较流替换该版本行后逐字节核验，两项另与 PM-20261221-003 的 input.sha256 独立比对。首次未计入壳清单版本行导致检查失败，保留 static.log。本轮未修改清单、锁或夹具。
- Linux 使用 `node desktop/scripts/cargo.mjs` 执行 fmt、check、Clippy 和 test。除格式外均带 `--locked`，仅排除 Windows 壳，Clippy 拒绝警告。linux-final.log 记录 807 项通过。
- Windows 原生独立工作树通过 win.sha256 比对 1087 项输入。运行 format:rust:check、check:rust、lint:rust、test:rust，编译、Clippy、测试均使用 `--locked`。windows-final.log 记录核心 811 项和原生壳 194 项通过。20 项按需启用的测试与 PM-20261221-002 清单一致，未启用。
- 首轮无筛选 Playwright 913 项通过。新增摘要专项后 Chrome 17 项通过，本机 AI 页面另 8 项通过。Windows Edge 17 项通过。最终无筛选 `npm --prefix desktop run test:ui` 共 914 项通过，失败、跳过、偶发重试均为 0。详见 ui-final.json。
- `npm --prefix desktop run check:docs` 与 `npm --prefix desktop run format:check` 通过。历史材料的外部缺件和待登记提示按原状保留，未作为本次证据。

## 未覆盖范围

没有当日故障机日志，无法确认截图中上游 HTTP 状态、是否实际计费、具体英文短句或视频在 Studio 的处理结果。没有调用真实 AI、上传视频、操作历史任务，也未操作生产服务、打包或发布。模拟桥及系统浏览器验证不替代已安装客户端的 WebView2 实机验收。
