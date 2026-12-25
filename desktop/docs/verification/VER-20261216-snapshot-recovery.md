# PM-20261216-004 · 发布状态恢复验收

[工作记录](../worklog/WORK-20261216-snapshot-recovery.md) · 2026-12-16 · Codex

证据保存在本机 `desktop/artifacts/PM-20261216-004/`。现场事件只摘录时间、阶段、状态与耗时。原日志未记录快照正文，故障机数据未直接读取。

- `incident.log` 记录封面及发布均返回 200、完成后快照连续成功、两次重启账号刷新成功。402 对应另一笔未知结果，未发起新的 AI 请求。
- `red.log` 和 `rust-red.log` 记录修复前的拒收与时限残留。专项 `green2.log` 7 项通过，覆盖历史成功和待核对并存、非法编号、未知字段、暂停与关闭、坏标记保留保护、重试及日志入口。
- `linux.log` 记录格式、检查、Clippy、测试通过，核心 708 项通过。计时测试对比落盘时间，避免浮点 JSON 往返精度差异。
- `contracts.log` 与 `baseline.log` 核对 7 组共享契约及 34 项冻结文件。新字段仅补齐本机 IPC 的读取契约，未改数据库结构、锁文件或请求键。
- `probe2.log` 和 `comparison.log` 以原安装版对应提交 79f3c072 的隔离副本运行合成事务。仅在原测试内导出一次 JobView，旧校验器唯一异常为 `upload_reset_nonce` 未识别。相同记录在新版本通过，远端 ID、完成态和编号不变。
- `build.log`、`node.log`、`winUI.log` 及 `inputs-offline.json` 记录前端构建、两端各 82 个 Node 用例和 Windows 封装输入。904 个源文件逐项比对，前端 120 个文件、独立 AI 前端 113 个文件与 Linux 构建一致。
- `edge.log` 为 Windows Edge 24 项通过。`screens.log` 为 Linux Chrome 模拟的三主题恢复页 12 项通过。430×380 启动页可操作，已发布记录在 760×560、1280×900、2560×1392 可读，见 `gallery.png`。两平台均使用模拟 IPC。
- `batch-verified.log` 离线补验包含资源库上传封面、读取失败时移除过期进度、全局暂停、收尾中禁止退出和空闲解锁。第一次模拟仅暂停任务，模拟桥随后以 running 批次重写后台状态。参照 Rust 全局暂停行为，在专项模拟中分别控制批次暂停和队列收尾，验证仅发送一次暂停并等待后台结束。原规格测试不变。
- `windows.log` 记录 Windows 独立工作树 MSVC 格式、锁定依赖检查、Clippy 和测试通过。原生壳 163 通过，原有 20 个依赖授权或特定环境的用例未执行。核心 712 通过，合计 875 通过，0 失败。两端复核 `windows-tree.sha256` 无漂移。
- `ui.json` 和 `ui.log` 记录隔离网络下无筛选全量 Playwright，854 通过，失败、跳过和不稳定用例均为 0。`docs.log` 和 `format.log` 为最终文档和格式检查。

## 临时恢复包

Windows QA 2.0.0 采用原应用标识和原服务源站。打包命令的终端记录在 NSIS 压缩中断开，原生进程完成了包体和收据。以实际产物重新核验安装器 SHA-256、内嵌前端、资源清单和解包后的主程序。详见 `verification-offline.json`、`self-check-offline.json`、`zip.log` 和 `recovery.sha256`。

`VideoHub-2.0.0-PM004-recovery.zip` 共 295827002 字节。SHA-256 为 `c2333fbc314ef9da860bffb0fb2bcf23562ff4cf385df9134ce5e6eedd8d82cc`。独立解压比对 188 个文件，在 Windows 执行 `--verify-installation` 通过。未签名，自动更新关闭。仅供原机临时恢复，要求已有 WebView2。没有覆盖旧安装、签名、推送或上线。未实测故障机登录、真实扣费、上传、远端公开可见性或干净系统安装。

原机验收需确认原批次第二条显示已发布，第一条保留原请求待核对。若仍无法进入，使用启动页的日志入口取最新脱敏日志。不要删除工作区、重复发布或直接重新生成。
