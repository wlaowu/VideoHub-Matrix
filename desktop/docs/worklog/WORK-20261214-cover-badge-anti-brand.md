# PM-20261214-002 封面角标与素材去标识

2026-12-14 开工，Codex，P0。按《封面左上角标可选与提示词工程》执行频道级继承、双阶段去标识、九款原生渲染与回归。

分支 `feat/monorepo-release-2.0`，HEAD `ec713bf2cf56ed8ce1da24c9ddb432b4617450ce`。开工前查重、登记并记录 583 项脏工作树条目。按 `dirty-before.tsv` 审计变更，`material_cover.rs` 与开工字节仅在 `install_received` 的角标参数存在一处差异。多厂商第二阶段协议和受控续取沿用 PM-20261214-001 的工作树版本。完成条件包括静态门禁、无筛选 Linux Playwright、Windows 原生 Rust 门禁及三主题截图。

## 实施

- 频道策略按剧场与频道保存。手动任务和自动批次创建时冻结各自的策略，资源库显示当前生效值或本批冻结值。旧快照缺省字段按 `AUTO` 解释并保留序列化字节。仅更新标题前缀的旧调用保留此前已保存的角标配置。
- `AUTO` 采用本剧场的 AI 结果，固定角标覆盖 AI 结果，`NONE` 取消左上留白与角标合成。三种策略共用 1920×1080 满幅居中裁切。原生合成在左上 `(36, 32)` 绘制矢量图标、带高光的胶囊以及白色抗锯齿字形。
- 两阶段提示词要求清理标识、硬字幕、播放控件等叠加元素，重构画面并改写剧情钩子。Rust 静默清理违规话题及关键词，为去除后不足三个话题的结果补足安全话题。标题、剧情、封面压字和场景描述出现明确厂商标识或引流内容时拒收。规范化后的原剧名复读也会被拒收。中英内置欢迎语采用规格给定首句。已受理付费请求继续按原提示及原指纹续取，四个旧模板逐一与开工字节校对。
- 离线字形由 `desktop/scripts/generate-cover-badge-masks.mjs` 在 Chromium `156.0.8078.79` 使用仓库已有 Noto Sans SC 与 InterVariable 生成。脚本 SHA-256 为 `4295e3f889c1c65038bd17a58b0862c61df8f5e5c72987c041e91bcca6cb1b0d`。九项产物见 `badge-masks.sha256`，重新生成后逐项一致。

## 字形遮罩 SHA-256

```text
065042b487c78830ee815d9a1c0d7edd6afa98ef9e93c1f15ea02f4133ed97fa  complete_zh.png
9f24ed059c523cdad4df99ecf893cb77f488f5073599082efa0d14432c167204  full.png
672638d95a8d3ceb3fefbe8d95afc0590d1abb020a267c17bc5a30c7f7df5fa1  full_ep.png
b21df27f9eb023077d66dcb1ebea9facea5b13070544a7d8b9b500fb07c4ca1f  hot.png
ad74c2b9ddd3f08a54b9caa253855d260c68a285518700956d4ad37814436d75  new.png
8dd471a6183ac537e01132e6bc6abaf29fb9504beed3311605efc9f93180de6b  new_zh.png
1851521bb149eb844ccfb6f93da4284c925bdbbd2c42d98d36d1e74cafcdca81  ongoing_zh.png
5487ced8366844f5bbbe9da9ea3654acfe09bfa6b5e9f28ba55f3d1671829c9b  top_1.png
dacc4b42244bfc09dea66df1ba51d7b58dfb67a4e057d58b0ba4cbd0751a9053  viral_zh.png
```

## 验证修订

- Rust 早期编译发现测试值借用临时字符串，修正生命周期后执行完整门禁。冻结 JPEG 测试按原字节通过。
- 截图初查发现缺少系统 Emoji 字体会显示缺字框，且窄窗浮层首项可能裁切。改用本地图标并跟随弹层可用空间，保留可访问名称及键盘焦点归还。截图用例明确把保存后的角标控件滚入视口，资源库模拟接入 YouTube 桌面实际 IPC 并等待正常空态。
- 工作台两处历史表单断言跟随现行 Plan B 的 31px，频道策略下拉仍按专项规格验证为 32px。相关测试路径保持，原字节位于 `test-baseline/`。

## 结项

2026-12-14，最终无筛选 Playwright 691 项通过，0 失败、0 跳过。全部静态门禁、Windows 原生 Rust 四项门禁和 Linux 核心 Rust 通过。视觉归档包括 27 张原始 PNG 和 10 张 Windows 原生 JPEG。按 `linux-playwright-final-inputs.sha256`、`linux-rust-inputs.sha256` 与 `windows-rust-inputs.sha256` 核对验收输入，证据位于 `desktop/artifacts/PM-20261214-002/`。

结项复核时，PM-20261214-003 已开始资源库双屏失焦工作，其新版用例路径为 `desktop/tests/ui/resource-summary.spec.ts`。本任务保留该改动并按各自验收快照记录结果。

[台账](../project/tasks.md) · [日报](../project/daily/2026-12/2026-12-14.md) · [VER](../verification/VER-20261214-cover-badge-anti-brand.md)
