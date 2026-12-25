# PM-20261214-009 yt-dlp 403 选流热修验收

2026-12-14，分支 `feat/monorepo-release-2.0`，HEAD `84ffb3ca023c0331fa09741c9678739f8765bbb7`。原始证据位于 `desktop/artifacts/PM-20261214-009/`。

## 选流回归

- `DownloadOptions::from_settings` 使用 `res:1080`。固定版本 `yt-dlp.exe` 以 `--simulate --load-info-json` 选择 `preference: 0` 的 1080p VP9 HLS 流。候选集含同为 1080p、`preference: -10` 的 AVC1/MP4 直连流。
- 在 160 kbps 西语配音轨与 128 kbps 英语原音轨同时存在时，选流保留 `language_preference: 10` 的 Original。原生用例保留横屏、竖屏的短边上限和 720p 回退断言。
- 同一合成样例的旧参数对照也选中 HLS 和 Original。固定二进制的 verbose 输出在两组参数下均把 `ie_pref` 排在编码字段前。现场 `JOB-FXF2` 的 403 归因和实际续传结果仍需现场证据。对照见 `windows-yt-dlp-ab.log` 及两份 `yt-dlp-*-sort.log`。

## 门禁

Linux 执行 `format:check`、`check:docs` 与 `check:contracts`。Windows 在独立 NTFS 验证副本以 MSVC 工具链执行 `format:rust:check`、`check:rust`、`lint:rust` 和 `test:rust`，Cargo 编译、Clippy 与测试使用 `--locked`。657 个 Windows 输入路径与工作树逐一核对 SHA-256。

Linux 三项命令退出码均为 0，7 组共享契约逐字节一致。Windows 原生四项全部通过，核心 640 项与原生壳 133 项通过，0 失败，原生壳保留 20 项既有 ignored。日志与退出码见 `format.log`、`docs.log`、`contracts.log`、`windows-gates.log` 及对应的退出码文件。

[台账](../project/tasks.md) · [WORK](../worklog/WORK-20261214-ytdlp-403-hotfix.md) · [日报](../project/daily/2026-12/2026-12-14.md)
