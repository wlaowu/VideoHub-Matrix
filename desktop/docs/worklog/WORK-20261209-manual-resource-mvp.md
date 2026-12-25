# PM-20261209-006 单条手选资源发布验收

2026-12-09，`release2.0`，起始基线 `86c2d8b`，原版对照 `release-1.0@f29709c`。范围为新会员从资源库选择外部视频、建立 AI 任务、准备三素材，再交给现有 Google 发布流程。时光漫剧仅作发布目标。此次使用独立测试夹具和原生公开来源探测。0.1.25 固定 QA 包继续用于既有海报状态验收，当前修订在本地源码，未打包。

## 真实来源的首个失败步骤

0.1.25 现场从资源库选中外部视频 `o9WSwXZo1II`，以时光漫剧为目标建立 AI 草稿，点击下载后报 `source_metadata_failed`，原片 0 字节。原生 Shell 自带的只读验收入口对同一 ID 复现相同错误。独立运行同一原生工具，收到过要求登录验证，亦取得 `This video is not available` 的原始错误。现有分类此前漏掉后一种措辞。此视频只用于排查已发生故障。

另用 Blender 官方 `Caminandes 3: Llamigos` 验证下载器。原版和当前清单中的 `yt-dlp`、FFmpeg 的 SHA-256 一致，本机文件已核实。YouTube 要求登录验证，工具退出码 1。公开授权存档直连被重置，制片方镜像未完整传输。这一素材仅用于验证原生工具。[Blender 原片](https://www.youtube.com/watch?v=SkVqJ1SGeL0) · [存档及 CC BY 3.0 授权](https://commons.wikimedia.org/wiki/File:Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm)

资源库资料含视频及频道 ID、整理标题及可能已清理的简介、海报等展示字段。应用生成内容时使用原片返回的原标题、完整说明、关键词以及发布者身份，下载回执也须匹配已读资料的指纹。资源库资料不足以组成这份源资料或提供可用视频流，目录详情可读时仍必须验证片源。

## 《和親》原草稿如何恢复

- 安装版 0.1.25 已在真实会员工作区创建 `3ebce97e4875431096a2a1199f4645ba`，来源 `IapkEt7fNTs`，模式为 AI 重新生成，发布目标为时光漫剧。16:24:06 的实际下载操作在读取原始资料时返回 `source_metadata_access_required`。原版 `release-1.0@f29709c` 和 0.1.25 都先独立读取原始资料，再由实际下载器在完成合流后提供 `VP_RESULT`，核对视频 ID、原始资料指纹和磁盘文件。这里在独立资料请求就失败，未进入下载命令。
- 同机独立调用曾读取到原片 ID、2270 秒时长和 49 个可用格式，实际下载超时。独立目录留下 74,094,033 字节的 `IapkEt7fNTs.f399.mp4.part`。FFmpeg 只读核对为单路 AV1，容器声明 37 分 50 秒，实际数据只到 7 分 13.2 秒。没有音轨、完整合流文件或任务原生下载回执。独立目录的分段文件不能导入原资源草稿，资源草稿也没有重新选择本地视频的入口。
- 资源来源入口只打开 YouTube 的来源页。原版和 0.1.25 的下载设置提供代理和本机 FFmpeg 等参数，未接入浏览器登录态。随后 16:30:25 的同草稿重试进入实际下载阶段并返回 `download_access_required`。该次操作没有完成下载。独立只读格式探测能选中 `399+251-1`，仅证明探测时可解析格式。失败回执见 `artifacts/youtube-manual-mvp-20261209/native-recovery-IapkEt7fNTs-2026-12-09T08-29-54-806Z.json`。
- 现场原片验收已通过。0.1.25 使用原会员、原草稿和相同网络完成下载与合流。项目经理将视频和音轨读到末尾，核实文件 423,675,948 字节、68,100 帧、37 分 50 秒、1920 × 1080，含立体声音轨。SHA-256 为 `b3ccd423810dcd6b944d594f545ff9a19ed6cb30cdd09b0f119fec42e3d69dac`。流信息见 `artifacts/youtube-manual-mvp-20261209/verified-IapkEt7fNTs-streams.json`。
- 同一草稿的 AI 标题和简介已生成并完成署名核对。随后封面编辑请求因 `2048x1152` 尺寸和 `high` 质量不符合对接接口而返回 `invalid_image_request`，未产出新封面或公开视频。0.1.25 的现场成功与本地重试修订的隔离回归分别记录，修订仍待统一构建。

### 本地下载重试修订

手选资源曾进入下载阶段、原片尚未完成且当前草稿的来源资料有效时，显式重试下载直接复用该草稿的资料。执行前仍核对会员、工作区及资源发布状态。下载完成后验证视频 ID 和指纹，变化仍走原提示和复核。初次下载、批次、资料缺失或无效、待复核的资料变化、已有原片、已人工检查和上传锁不使用该分支。来源权限拒绝一次即停止，草稿留在当前工作区，修订未打包。

隔离回归覆盖新手选 AI 和旧版原文、原文加频道两个源模式。修复前暂停下载后重试会另读 1 次原资料，访问校验失败时下载器调用为 0。修复后三种源模式都是额外预读 0 次、下载 1 次。下载回执变化及权限拒绝仍只调用下载 1 次，资源撤下时预读与下载均为 0。完整核心回归 527 项通过，含单独复跑通过的会员工作区 5 项、发布预检 1 项和上传锁 2 项。日志前缀为 `download-retry-`，其中 `red.log` 为失败复现，`counts.log` 为调用次数，`core-final.log` 为完整回归。

本机 Windows ANSI 代码页为 936，子进程 stderr 默认 GBK。已验证弯撇号字节 `A1 AF` 被按 UTF-8 容错读取时会变成两个替代字符，导致原来只命中通用登录提示。本地原生分类回归确认这种明确的人机验证短语会映射成 `source_metadata_bot_challenge`，普通登录依然走 `source_metadata_access_required`。现场《和親》的保留回执只表明需要登录或人机验证，原始 stderr 未保留，不能进一步认定。见 `windows-source-encoding.json` 和 `download-retry-native.log`。

## 源码修订与隔离证据

- 单条 AI 手选资源从「准备三素材」开始时，下载前使用当前工作区的资源授权检查其发布状态。修复前撤下资源仍会探测并下载，最终在资料校验处才失败。复用已存在的资源准入逻辑，保留本机完整视频及上传检查点恢复，批次入口由独立工作项负责。
- 原片资料缺失缩略图时，只补用同一视频在入库时固定的海报地址。正常读取原片资料、明确选择本地参考图、带图生成等原流程继续生效。复现时模型入口前未读取任何海报，修复后调用同源资源海报下载并导入参考图。
- 原生下载器对 `This video is not available` 的回执按源视频无法读取处理，使用既有面向用户的分类文本。原始 stderr 保留在进程内存中，应用日志继续使用脱敏诊断。
- 会员登录和工作区归属、会员粒度资源读取、三素材结构化输入及 Google 发布预检均有隔离回归覆盖。代码核对确认 YouTube 会员的 AI 请求使用当前会员的模型连接，生成前复核会员及工作区，Google 上传由所选频道 OAuth 权限和原发布预检把关。现场尚待验收 AI 封面及目标频道公开视频。

## 原生业务入口

现有 [WebView2 验收脚本](../../tests/native/desktop-workflow.mjs) 已有回环 CDP 和进程归属检查。脚本自带的账号和服务响应是合成数据。正式复验可沿用启动和连接方式，在合法的真实会员会话中直接调用现有 Tauri 命令，无需操作桌面窗口。先检查 `publisher_snapshot` 的 `workspace_provider`、`workspace_ready` 和所选频道。用 `youtube_access/resource_query` 读取已上架片源，再用 `publisher_automation/manual` 建草稿。先执行 `run_job/download` 核对原片，然后通过 `publisher_publication/apply` 或工作台实际使用的 `run_job/prepare` 生成并核对三素材。任务审批后先执行 `publisher_publish_preflight`，通过后再走原 Google 上传。当前 0.1.25 运行进程未启用 CDP。隔离验收构建使用独立目录，不能继承正在运行安装实例的业务状态。

## 本机复跑

从桌面仓库根目录执行 `node artifacts/youtube-manual-mvp-20261209/native-source.mjs`。来源实测回执在 `artifacts/youtube-manual-mvp-20261209/external-source/`，含现场 ID 的 `native-o9WSwXZo1II-result.json` 和原生 Shell 的 `native-shell-o9WSwXZo1II.json`。

从同一根目录设置 `$env:CARGO_PROFILE_TEST_DEBUG='0'` 后运行 `node scripts/cargo.mjs test --locked -p VideoBuddy-YouTube-core --lib`。两条失败复现保存在 `artifacts/youtube-manual-mvp-20261209/repro-isolated.log`，修订后的定向回归保存在同目录的 `manual-ai-fixed.log`，完整回归 `core-final.log` 通过 526 项。原生资料错误分类 `native-metadata-tests.log` 通过 3 项。完整原生回归 `native-final.log` 107 项通过、19 项忽略，短片参考帧测试一项失败，修改前的原生测试程序与当前程序均可单独复现，见 `native-reference-baseline.log` 和 `native-reference-rerun.log`。源码校验清单见 `source-sha256.json`。项目文档检查仍报 0.1.19 历史记录的 6 条证据身份缺失。
