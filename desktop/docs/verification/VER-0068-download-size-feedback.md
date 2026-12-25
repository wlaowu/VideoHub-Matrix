# VER-0068 下载总大小显示回退修复

2026-11-07，PM-20261104-001 / FEAT-0007，Codex。源码及隔离验证通过，正常后台加载与用户运行复测待验。[缺陷](../bugs/BUG-0073-download-total-regression.md) / [过程](../worklog/WORK-20261107-download-size-feedback.md)。

## 输入与根因

dev，HEAD82409bba40fa176b3a0caecf981f20ce94abf292，已有249份dirty身份与原补丁保留。生产维护文件为crates/desktop-shell/src/native/media/download_feedback.rs，SHA256为c4a14d7c50037fd6a9a3590e4239a5c2310883c683236df0a7f9c54d95077d5f。

锁定下载器的分片总量由除法估算，可产生小数。旧代码用浮点值计算百分比，用整数读取生成指标，导致百分比有值、总量未知。缺字段会覆盖已有总量，节流提前返回可能丢弃唯一一次大小更新。[上游实现](https://github.com/yt-dlp/yt-dlp/blob/f264a6cbd1f630894da0f368df00f8aae50140e0/yt_dlp/downloader/fragment.py#L238-L244)。

## 可复验案例

- 同流先给出4096字节总量，再仅给出已下载2048字节，保留4096并显示50%。原红例得到None。
- 给出526字节接收量与1000.5字节分片估算，保存1001字节并标注估算，显示52%。原红例得到None。
- 先估算、后漏报、再更新估算、取得精确大小，后续估算和零值均不会覆盖有效精确值。
- 两次可见通知之间报告大小，下一次仍能使用该大小，通知总数保持节流。
- 文件名改变、计数回退、上一流完成、估算小于已接收量时，旧大小失效。
- 首次未提供总量以及零、负数、字符串和不安全浮点数保持未知。
- 有效大小修订可采用，精确值失效后可采用新的有效估算。

## 本轮结果

证据归artifacts/download-size-feedback-20261107，需与源码共同外部保管。red.log、red-boundaries.log和red-fractional.log保留原失败。维护原稿、修复稿及380份输入清单与回核结果分别保存。

- node scripts/cargo.mjs test --locked --workspace，447核心及84原生通过，18项真实外部服务按原条件ignored。
- node scripts/cargo.mjs check --locked --workspace --all-targets通过。
- node scripts/cargo.mjs clippy --locked --workspace --all-targets -- -D warnings通过。
- node scripts/cargo.mjs fmt --all --check通过。
- 新增正文Prettier检查通过，check:docs的3616项本地链接通过。

## 运行与发行边界

原开发进程使用no-watch，当前任务安全停止并重开后才能加载修复。20:32测试安装候选不包含本修复，后续从最终验收源码重新打包。当前截图的真实进度事件未采集，协议样例证明了两个能够导致该现象的解析缺陷，实际下载复测单列。本轮没有操作应用窗口、暂停下载或重启后台。
