# PM-20261220-001 · 片源网络诊断

2026-12-20，feat/monorepo-release-2.0，ff7d8d7f 与本次本地输入。[工作记录](../worklog/WORK-20261220-source-network.md) · [产品行为](../integration/automation-pipeline-v3.md)。证据仅保存在 desktop/artifacts/PM-20261220-001/。

## 验收边界

- 在应用设置的网络与代理区，保存或放弃修改后打开「网络诊断」。打开不发起联网探测。最近一次请求限本工作区，按已保存的应用代理匹配。代理软件在相同地址上更换节点无法靠此匹配识别，旧记录需按时间判断。
- 点「开始检测」才联网。两站各自判断路径，连接超时 5 秒，请求超时 8 秒，单站总等待上限 12 秒。并发只允许一组，不跟随重定向。ipinfo.io 只接收至多 16 KiB 的响应正文，校验地址及可选的国家和网络组织。YouTube 仅将 HTTP 204 计作连通。两站都不获取视频内容。
- 在同一弹窗中再次成功获取检测站 IP 时才比较。失败清除旧展示，关闭后不保留对照。网站连通、检测站出口、浏览器播放、下载器获取具体片源各有独立结论。手动选择两种播放情况不发起请求，不读取浏览器数据。
- 暂无故障机上的同片试播、真实出口和授权下载复验。未操作生产环境、调用付费接口、上传、签名、打包或发布。现有安装版 2.0.11 未包含本次代码。

## 专项回归

- core-red.log、core-green.log 验证权限拒绝、配置切换、隐藏片源、只读行为和人机验证与超时的区分。win-red.log、win-green.log 覆盖固定目标、响应码和地址校验。proxy-red.log、proxy-green.log 记录本地回环代理返回 407 的误分类和修正。repeat-1.log 与 repeat-2.log 各 5 项通过。
- uired.log、uigreen.log、focus.log、focused.log 记录从入口缺失到两次专项 14 项通过。界面使用模拟桥，检查未保存代理、打开零探测、手动检测次数、部分失败、路径差异、错误脱敏、重新检测、键盘关闭、焦点恢复、浏览器对照与关闭后迟到结果。预检和验证入口还覆盖已选片源保留与批次操作隔离。

## 最终输入与门禁

- input.sha256 共 1,074 个文件，Windows 原生隔离工作树和 Linux 输入一致。与 PM-20261219-011 比较有 26 个源码、测试及权限相关文件变化。before.sha256 记录开工前 148 项，integrity.log 复核范围外文件未改。未增加依赖或改动版本、锁文件、服务端及共享夹具。
- 仓根 `npm run check:contracts` 七组逐字节一致。baseline.log 对照 84ffb3ca 的 34 项原件，32 项未变，Cargo.lock 与 desktop-shell/Cargo.toml 匹配 2.0.11 发行清单，相对历史基准只有原有版本差异。
- linux.log 使用 `node desktop/scripts/cargo.mjs`，fmt 检查及排除 Windows 壳的工作区 check、Clippy 和 test 通过，776 项通过，0 失败，0 忽略。编译、Clippy 和测试均使用 `--locked`，Clippy 拒绝警告。
- Windows MSVC 执行桌面 npm 的 format:rust:check、check:rust、lint:rust、test:rust，编译、Clippy 和测试均使用 `--locked`。win-static.log、win-full.log 和 rust-report 记录核心 780 项，原生壳 184 项通过，0 失败。20 项原有真实账号、网络或付费等需单独启用的用例保持忽略。代理实验使用本机回环监听，未测试真实公网或 PAC 分流。
- web-final.log 记录 `npm --prefix desktop run build` 两个前端构建和 `npm --prefix desktop test` 88 项通过。edge.log 记录 Windows Edge 下 14 项界面专项通过，edge-shots 保留三主题的模拟响应截图。未将 Edge 模拟桥结果作为实机 WebView2 联网验收。
- 首次无筛选回归完成 675 项后进程退出 143，first-full.log 无完整报告，未计入通过数。
- 第二次进程在完成 230 项后同样退出 143，保留 second-full.log。将回归命令与终端会话分离后重新完整执行。Linux 在隔离网络内运行无筛选 `npm --prefix desktop run test:ui`，9 个 worker，full.json 和 full.log 记录 890 项通过，0 失败、0 跳过、0 不稳定。keyboard.log 另有三主题 760×560 @2x 键盘实验 3 项通过，覆盖展开、Tab、Shift+Tab、关闭和焦点归还。
- screenshots 保存 Linux Chrome 的 33 张截图，含 760×560、1280×900、2560×1392 三主题诊断、窄屏展开对照、5 档视口的 @2x 预检弹窗及 2 档 @2x 恢复界面。连同 Windows Edge 的 12 张截图共 45 张，shots.sha256 记录摘要。地址和网络组织均为测试数据。
- `npm --prefix desktop run check:docs` 和 `npm --prefix desktop run format:check` 见 docs-final.log。历史证据中本机不可用的 229 处引用与待登记的 8 项不计入本次验收。
