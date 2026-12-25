# PM-20261214-008 任务流水线实测前收口验收

2026-12-14，分支 `feat/monorepo-release-2.0`，HEAD `84ffb3ca023c0331fa09741c9678739f8765bbb7`。证据目录为 `desktop/artifacts/PM-20261214-008/`。

## Linux 门禁

| 命令                                      | 结果                       | 证据                                 |
| ----------------------------------------- | -------------------------- | ------------------------------------ |
| `npm run check:contracts`                 | 7 组共享契约逐字节一致     | `contracts.log`                      |
| `npm --prefix desktop run format:check`   | 通过                       | `format-final.log`                   |
| `npm --prefix desktop run check:docs`     | 当前维护链接 0 错误        | `docs-final.log`                     |
| `npm --prefix desktop run build`          | Web 和本机 AI 构建通过     | `build.log`                          |
| `npm --prefix desktop test`               | 65 项通过，0 失败，0 跳过  | `node-test.log`                      |
| 无筛选 `npm --prefix desktop run test:ui` | 743 项通过，0 失败，0 跳过 | `ui-full.log`、`ui-full-result.json` |

## Windows 原生门禁

验证副本位于 Windows NTFS，使用 `x86_64-pc-windows-msvc`、Rust 1.98.1 和 Node 24.18.0。格式检查、Cargo `check`、Clippy 和测试的命令与退出状态见 `windows-gates.log`、`windows-gates-exit.txt`。编译、Clippy 和测试使用 `--locked`。639 项原生验证输入的摘要在副本与工作树之间复核。

四项门禁均通过，最终退出码为 0。核心 640 项与原生壳 133 项通过，0 失败。原生壳按既有条件保留 20 项 ignored。

## 功能及既有保护

- A.1–A.3。预览回显真实频道、剧场、前缀、角标、额度、可见性与儿童内容设置。保留原片名、时长、序号、入选依据及筛片汇总。YouTube 首次启动和继续均直入运行，工作台进入资源库时自动展开已有预览。非 YouTube 工作区的旧确认与倒计时有兼容回归。
- B.1–B.3。原视频官方缩略图的签名、分片和文件格式变化通过稳定比对。源资料内容变化仍触发复核。原海报可读与不可读两路都验证了视觉文字和纯文生图组合。繁中及英文模板分别验证厂商禁用词、角标安全区和纯文生图措辞。参考图模式继续使用原始提示词字节和计费指纹。
- B.4–B.5。自动任务续跑的阶段选择按照本地视频、已审文案和可用封面核对。空字节或超 2 MB 的封面进入恢复。手动任务删除或归档后可从原片源重建，已上传及自动批次的历史占位继续防重。
- C.1–C.3。固定版 yt-dlp 实测选择原音轨、同分辨率优先 H.264、无 1080p H.264 时保留 1080p VP9。缩略图权限 403 在整批暂停后保留已上传视频。Windows 工作线程以原生系统调用维持工作期间的系统唤醒。

四层 22 项筛片准入、地区限制零成本替补、连续三次风控暂停、上传核验后 24 小时磁盘回收的源码复核见 `precheck-audit.md`。7 组共享契约、Cargo 与 npm 清单和锁文件的开工字节复核共 56 项通过，83 个 UI 规格文件路径与开工清单相同。

## 截图复核

18 张全量 Playwright 原始截图覆盖柔和浅色、暖石浅色、曜石深色，中英剧场及 `2560×1392 @1x`、`1280×900 @2x`、`760×560 @2x`。另有 6 张窄窗滚动补图，验证候选行与一键启动按钮可以同时完整查看。暖石浅色以截图测试的 CSS 变量覆盖呈现。

截图、物理像素与文件摘要见 `screenshots/`、`screenshots-dimensions.tsv` 和 `screenshots.sha256`。逐组检查单层边界、固定字阶、长文折行、页脚可达及旧文案撤除，记录见 `visual-review.md`。

[台账](../project/tasks.md) · [WORK](../worklog/WORK-20261214-task-pipeline-pretest.md) · [日报](../project/daily/2026-12/2026-12-14.md)
