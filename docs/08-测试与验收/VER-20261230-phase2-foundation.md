# 第二阶段基础实现与隔离验收记录

- 批次：PM-20261230-008
- 日期：2026-12-30
- 基线：`develop`，实施前工作树含其他已授权 UI/文档改动，本批只写桌面核心和阶段文档
- 范围：02-01 分剧补集与完结判断、02-02 视频合成与独立质检
- 安全边界：未使用正式 TikHub、R2、YouTube、Google 或 PowerTokens 凭据，未上传真实素材，使用 Docker 合成样片和隔离 SQLite

## 1. 代码交付

### 02-01

- `desktop/crates/app-core/src/drama.rs`
  - 同博主分组，跨博主隔离。
  - 推荐词强线索、标题弱线索候选。
  - 中英文集号解析、作品 ID 去重、跨批补集。
  - 缺集与结局未知分开，按最新原发布时间计算 15 天边界。
  - 稳定剧 ID 和版本摘要，固定分集清单只允许可交付分组。
- `desktop/crates/app-core/src/collection/page.rs`
  - 目录保留 `suggestWords`。
- `desktop/crates/app-core/src/collection/catalog.rs`
  - 目录确认后从同一博主全部持久化作品重建 `drama_groups`。
  - 增加 `drama_downloads` 版本化下载记录。
  - 提供 `drama_groups`、`record_drama_download`、`can_deliver_drama` 公共入口。
  - 补集产生新版本时阻断旧版本交付，旧记录不删除。

### 02-02

- `desktop/crates/app-core/src/media.rs`
  - FFprobe JSON 和进程边界。
  - 轨道、画幅、时长、采样率、声道、编码、时间戳、硬字幕和水印标记。
  - 兼容输入使用 concat stream copy，差异输入选择局部重编码计划。
  - 输入摘要、输出摘要、独立质检报告和 SQLite 任务状态。
  - 断电恢复不消耗重做次数，真实失败最多自动重做一次，第二次失败暂停当前剧。

## 2. 自动化测试

### Rust 核心库

```text
CARGO_TARGET_DIR='C:\Users\yangsuo\vhm-desktop-check-target2' \
cargo.exe test --manifest-path 'C:\Users\yangsuo\vhm-desktop-check2\Cargo.toml' \
  --locked -p videohub-matrix-core
```

结果：24 项单元测试、3 个集成测试、9 个重连测试、13 个模拟测试全部通过。

新增/覆盖的关键场景：

- 推荐词和标题线索分级。
- 跨博主同名隔离。
- 缺集、结局未知和 15 天完结边界。
- 作品 ID 重复和跨批补集。
- FFprobe 轨道解析。
- 兼容素材 stream copy，异画幅/异采样率选择局部重编码。
- 同时长错序在有分集标记时被独立质检拒绝。
- 时间戳错误、缺少输出、音频布局和画幅变化。
- 断电不消耗重做次数，第二次真实失败暂停本剧。

### 桌面后台库

```text
cargo.exe test --manifest-path 'C:\Users\yangsuo\vhm-desktop-check2\Cargo.toml' \
  --locked -p videohub-matrix-daemon --lib
```

结果：14 项通过。

### 根仓 `npm run test:collection`

结果：契约检查、Prisma Client 生成和服务端构建通过。根仓桌面子命令在 WSL 环境因没有 Linux `cargo` 可执行程序而停止（`spawn cargo ENOENT`）。这不是 Rust 代码失败。Windows 本地临时源码树的 `cargo.exe` 验证已覆盖核心库和桌面后台库。

### Docker 媒体验证

镜像：`jrottenberg/ffmpeg:7.1-ubuntu`

- 生成 2 个 640×360、48kHz、AAC/H.264、各 1 秒的隔离分集。
- 生成 1 个 320×240、44.1kHz 的不兼容分集。
- 兼容分集使用 `-f concat -c copy` 生成约 2 秒成片。
- FFprobe 读取到兼容和不兼容样片的画幅、采样率、编码和时长差异。

## 3. 未完成或待正式验证

以下项目没有伪造为已通过：

- Windows 原生安装目录中的 FFmpeg/FFprobe 路径和权限。
- 获授权正式样片的首尾、接缝、音画同步和水印归因。
- 长视频、多分集压力、磁盘满、进程强杀后真实输出恢复。
- 桌面 IPC 页面将固定分集清单展示和任务按钮接入真实界面。
- TikHub 真实分页、换机恢复和真实授权目录联调。
- 02-03 及后续阶段的入库、AI 创作和发布链路。

## 4. 验收结论

02-01 和 02-02 的领域实现、隔离测试、异常策略和文档交付完成。第二阶段可标记为“代码已实现、隔离验证通过、正式媒体验收待验证”。在取得正式授权样片和 Windows 原生运行证据前，不应把第二阶段标为生产验收通过，也不应跳过媒体验收直接宣称第三阶段成片流程已打通。
