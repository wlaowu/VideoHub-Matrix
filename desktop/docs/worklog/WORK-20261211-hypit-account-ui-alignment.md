# 2026-12-11 桌面账号准入与工作台账户 UI 对齐 hypit

[PM-20261211-003](../project/PM-20261211-003-hypit-account-ui-alignment.md)。起点为 `feat/monorepo-release-2.0` 的 `96d41db`（保留工作区已有 `PM-20261211-002` PowerTokens 直连与服务端未提交改动、七份共享契约夹具与四份冻结历史台账字节）。

## 需求与边界

- 用户明确指令：客户端除色系保持皇家蓝主色调外，登录、注册、忘记密码、卡密激活、等待审核及相关账号页面 UI 均需与 `/opt/hypit` 桌面端（`/opt/hypit/apps/drama-desktop`）保持一致。
- 范围：
  - `desktop/apps/web/src/components/{YouTubeLogin.tsx, YouTubeAccountEntry.tsx, YouTubeReviewContacts.tsx, YouTubeWorkspacePage.tsx, WindowTitleBar.tsx, PublisherApp.tsx}`
  - `desktop/apps/web/src/components/ui/primitives/dialog.tsx`
  - `desktop/apps/web/src/styles/{tokens.css, auth.css, account.css}`
  - `desktop/crates/desktop-shell/{tauri.conf.json, src/window.rs}`（登录与准入窗口固定 `480×460` 不可拖拽拉伸与最大化，进入工作台自动恢复可缩放）
  - `desktop/tests/{packaging.test.mjs, ui/youtube-entry-alignment.spec.ts, ui/youtube-code-cooldown.spec.ts, ui/youtube-card-switch.spec.ts, ui/youtube-workspace-pages.spec.ts}`
- 非范围：
  - 不引入 `hypit` 的橙色／翡翠绿配色，全部色彩严格派生自 [tokens.css](../../apps/web/src/styles/tokens.css) 皇家蓝双主题令牌。
  - 不跨仓共享源码或依赖，继续使用桌面自包含 `shadcn/ui` 原语（`primitives/` 外零裸 `<button>`／`<input>`／`<select>`／`<textarea>`／`<dialog>`）。
  - 不改动服务端账号协议、PowerTokens 结算代码及历史 legacy `AuthPage` 分支。

## 完整对照记录（`/opt/hypit/apps/drama-desktop/src/features/account/*`）

1. **窗口与顶栏**（对照 `LoginPage.tsx`、`login.css`、`account.rs`）：
   - 认证与准入态统一 `480×460`（最小 `460×440`），切换登录／注册／找回／准入不再跳变窗口尺寸；`youtube-auth-page` 使用 `30px` 纤薄无边框顶栏（主题切换、最小化、关闭）与顶部居中皇家蓝柔光氛围渐变。
2. **登录、注册与找回密码**（对照 `LoginPage.tsx`）：
   - `308px` 居中表单壳层 + 横向品牌锁定（`BrandLoadingMark` + `VideoBuddy-YouTube` + 副标题；登录态 `44px` 图标且标题 `sr-only`，注册／找回态 `34px` 图标配 `15.5px` 居中标题）。
   - 顶部清晰标签输入（无左侧冗余图标、无星号噪音，登录态 `40px`／注册与找回态 `36px`），密码框内嵌显隐按钮，验证码框内嵌皇家蓝浅底胶囊「获取验证码／`60s`」按钮，底部切换区对齐「还没有账号？创建账号」「已有账号？立即登录」「← 返回登录」。
3. **七态准入、等待审核与卡密激活**（对照 `AccountAccessPage.tsx`、`ReviewContacts.tsx`）：
   - 状态检查中展示 `184×3px` 皇家蓝滑轨进度条与「正在同步账号与授权状态…」。
   - 已审核／已到期／已停用／未通过／已绑定他机／已激活展示顶部「邮箱 · 状态」圆角胶囊与对应状态圆点；可激活三态展示紧凑卡密表单与「激活并进入工作台」。
   - 待审核态展示居中主标题、自动弹出且支持单张放大的「等待审核，扫码联系我们」二维码弹窗，以及底部分隔线邮箱与胶囊操作按钮；离线首读失败展示「无法连接账号服务」与主刷新按钮。
4. **工作台账号与积分中心**（对照 `AccountPage.tsx`、`CenterHeader.tsx`、`CreditsPage.tsx`、`presentation.css`）：
   - 「账号与授权」采用单层无重复身份主头部（头像徽标、邮箱、在线状态胶囊、`账号与授权` 标签与刷新状态按钮）+ 双行双栏 Bento 布局：首行左「发布授权」（皇家蓝授权横幅 + 激活时间／授权有效期／可用积分／工作区指标砖）+ 右「积分账户」（大字号余额 + 跳转积分中心）；次行左「设备与登录」（会话卡片列表、本机标签、退出其他设备与「使用规则」弹窗）+ 右「账号安全」（修改密码弹窗与退出登录底栏）。
   - 「积分中心」采用左余额概览（支持跳转账号与授权）+ 右四宫格实时指标（可用人民币、积分汇率、模型 Key、授权有效期），下方「积分明细」支持游标分页、失败保留当前页重试以及单笔流水变动明细弹窗。

## 失败与修正

1. 首轮 Playwright 回归发现未配置服务态同时在 `<h1>` 与 `<Notice title>` 渲染「未配置授权服务」，触发 `getByText` strict mode 冲突且视觉重复；移除 `Notice` 重复标题后重跑通过。
2. 首轮截图人工检视发现 `DialogContent` 开启 `showCloseButton` 时关闭按钮未加绝对定位而落入流式底部，且「账号与授权」顶部存在双头部叠放；为 `dialog.tsx` 补齐 `absolute top-5 right-5` 与二维码网格焦点轮廓内边距，并将账号页合并为与 `hypit` 一致的单层身份主头部，复跑截图确认 `1280×900` 单屏完整容纳全部四张 Bento 卡片。
3. 用户实机点击「获取验证码」反馈仍弹出浏览器原生 `请填写此字段。` 校验气泡：定位原 `YouTubeLogin.tsx` 调用了 `emailInput.current?.reportValidity()` 且 `YouTubeLogin`／`YouTubeAccountEntry`／`YouTubeWorkspacePage`／`LicenseRecoveryDialog`／`LicenseImport` 五处 `<form>` 缺少 `noValidate`。现已移除全部 `reportValidity()` 调用与裸 `title` 属性，为全仓所有 `<form>` 补齐 `noValidate` + `onInvalidCapture` 拦截，统一改为 `shadcn/ui` 的 `Alert`（`Notice`）、`Input` `aria-invalid` 警示环与 `Tooltip`，并微调 `480×460` 下带错误条时的纵向间距，新增原生气泡零触发回归用例与截图复核。
4. 用户上传「灵幕」（`hypit`）原机截图与卡密页对比反馈，指出内嵌双边框卡片与多余光影噪点视觉差距大：
   - 彻底移除准入与卡密页内嵌的双层框（`.yt-auth-console`／`.yt-auth-chamber`）、顶部 `24×24px` 网格背景噪点、品牌徽标外层投影灰雾、输入框内凹阴影及主按钮发光重影，完全还原「灵幕」的 `#fcfcfd -> #f3f5f8` 纯净哑光瓷白（浅色）／`#0b0f17 -> #080a0f` 黑曜石（深色）与中性炭黑字阶（`#222933`／`#5c6675`、`#cbd2de` 1px 利落边线、`<= 10%` 皇家蓝克制点缀）。
   - 卡密激活／到期／停用页 1:1 对齐 `hypit/AccountAccessPage.tsx`：移除冗余大标题与断行说明文字，采用与登录页同宽的 `308px` 无框居中布局（品牌锁定 -> 居中状态胶囊 `● email · 审核已通过` -> `40px` 纯白平底「授权卡密」输入框 -> `40px` 哑光皇家蓝「激活并进入工作台」按钮 -> 底部「刷新状态 · 切换账号」），并修复点击「刷新状态」后 `cardInvalid` 红框残留问题。
   - 待审核二维码弹窗、设备规则弹窗、积分说明与流水详情弹窗保持 `.yt-studio-dialog` 分层页眉／底栏、`176px` 居中卡片与无裁切焦点光晕；工作台「账号与授权」与「积分中心」同步收敛为同款中性瓷白／黑曜石哑光表面、`34px` 紧凑控件比例、`30×30px` 方形分页器及三层指标卡。
5. 用户真机对比 `hypit` 与客服二维码弹层反馈细节质感仍有差距（`media_1796996318401_a0e07480.png`）：
   - **Portal 弹窗脱离抗锯齿与令牌作用域**：`DialogPortal` 挂载于 `document.body`（位于 `.youtube-auth-page` 与 `.yt-center-page` 之外），此前 `:root` 未开启 `-webkit-font-smoothing: antialiased` 且 `'Segoe UI'` 排在 `'PingFang SC'`／`'Microsoft YaHei UI'` 之前；现已在 `tokens.css` 全局补齐平滑抗锯齿与中文优先回退栈，并在 `dialog.yt-studio-dialog` 自包含浅深双主题令牌。
   - **无边框窗口双圆角接缝与浅灰遮罩发灰**：Windows 11 DWM 已对 `480×460` 无边框窗口硬件裁剪圆角，`.youtube-auth-page` 现对齐 `hypit` `.lm-auth-page` 设为 `border-radius: 0` 消除四角双边线与全屏遮罩接缝；遮罩由 `28%` 灰白水泥感加深至 `48%`（深色 `72%`）深炭黑毛玻璃，增强弹窗悬浮层次。
   - **客服二维码单层卡片、非正方形图片零空隙与自动聚焦去噪**：移除二维码图片强制 `aspect-ratio: 1` 导致的横竖长图上下大片空白，移除内层嵌套框（零框套框），统一为单层 `#f8f9fc`／`#151a25` 柔和卡片自适应包裹 `1:1` 二维码与任意比例截图；通过 `onOpenAutoFocus` 将自动打开焦点落于 `<dialog>` 容器，消除首次自动弹出时卡片外圈突兀蓝框（保留键盘 `Tab` `:focus-visible` 高亮）。
   - **品牌锁定与工作台题头精修**：品牌黑曜石圆角底块补齐 `1px` 内高光切边，副标题 `「视频创作与发布」` 做 `-0.42em` 悬挂引号光学校正与 `V` 左缘齐平；工作台「账号与授权」题头将 `账号与授权` 转为眉标、消除与「账号服务已连接」的双胶囊并排拥挤，并修正深色模式 `.yt-center-page` 卡片／舞台／子砖块正序光影层级。
6. 用户真机反馈登录／准入窗口仍可上下拖拽拉伸长度（`media_1796997535520_0dba6bd0.jpg`）：
   - 在 `crates/desktop-shell/tauri.conf.json` 与 `crates/desktop-shell/src/window.rs` 中将初始窗口及 `WindowMode::Auth` 锁定为固定 `480×460`（`minWidth = maxWidth = 480`、`minHeight = maxHeight = 460`、`resizable = false`、`maximizable = false`、`shadow = true`），彻底禁止边缘拖拽调整宽高与系统最大化；切换至 `WindowMode::Workspace` 时先清除 `max_size` 再恢复 `1280×900`、`resizable = true` 与 `maximizable = true`，并在 `tests/packaging.test.mjs` 增补契约断言。

## 验证与文件 SHA-256 清单

- 裸原生交互标签与原生校验扫描：`primitives/` 外裸交互标签 `0` 处，全仓缺少 `noValidate` 的 `<form>` `0` 处，`reportValidity()` 调用 `0` 处。
- `npm run format:check`、`npm run check:docs`、`npm run build:web`、`npm run build:ai`、`npm run test`（58/58）、仓根 `npm run check:contracts`（7/7）全部通过。
- Playwright UI 回归：隔离端口 `5201` 下桌面认证／准入／验证码／卡密／工作台与授权恢复全套 `65/65` 通过，本机 AI 控制页 `7/7` 通过；浅深双主题与空字段 `shadcn/ui` 校验截图逐张人工复核通过。
- Windows 原生 `cargo check/clippy/test` 与 WebView2 `480×460` 真机窗口视觉留在 Windows 原生工作树单列复验。

| 文件                                                | SHA-256                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------ |
| `apps/web/src/components/PublisherApp.tsx`          | `2aabc7d036ae285437da03c718b8e10132c888f71e28c27208d9ee4544571ded` |
| `apps/web/src/components/WindowTitleBar.tsx`        | `9045b9f0750aead0049e5ba4fb09240fbdd02d2a3e3683270affcd9bc813a5a3` |
| `apps/web/src/components/YouTubeLogin.tsx`          | `31889ca8aa93d43ca3f3cf86b6d6ccdf042f0991a919aeaceb884d23b417f6a7` |
| `apps/web/src/components/YouTubeAccountEntry.tsx`   | `101a0cf44bbcbb21a30c4e05e6a9724d285c280b57634127c44f11d2db6e23d4` |
| `apps/web/src/components/YouTubeReviewContacts.tsx` | `eecdad067673267319b2208b6e15394ef8262ecc6868a437dcbf58285418a963` |
| `apps/web/src/components/YouTubeWorkspacePage.tsx`  | `b62e3b8ca25abfa930cd386d4a9f77ebedd9f44967eb0cb76c0a523d84022c1f` |
| `apps/web/src/components/LicenseRecoveryDialog.tsx` | `0e6df479ffbc2b682d6535a7ad469315ebe9759478693d65a9bd39e82ca21723` |
| `apps/web/src/components/LicenseImport.tsx`         | `a5fb4a73f025349e99cd51619503a6e67eee575a03ce4d97c1c426b31599bfd9` |
| `apps/web/src/components/ui/primitives/dialog.tsx`  | `42eb1b729b804efba809bd67a92b4df91a548c2c0003e16deeab6d5602533476` |
| `apps/web/src/styles/tokens.css`                    | `1d4d3ba3b2d8399be0f8a54fca1557a30261766f1f9c4c570f19a87d3ef164c9` |
| `apps/web/src/styles/auth.css`                      | `90f5be3f3060ed2095c75456fdfd004538959e0b4f5595ddb39ffcf07c407cc9` |
| `apps/web/src/styles/account.css`                   | `9b4b41f9ceed786339f1552c7f9afe23578328500e742fc420348a7369e0b542` |
| `crates/desktop-shell/tauri.conf.json`              | `49fdadfb155c66e59db092c672064b51b7d8e7af5dbe308b8e4da361373bf837` |
| `crates/desktop-shell/src/window.rs`                | `0005ac71faf1367ee7037e59c4b9544ba34e730d2565df9cf104256b9191eb29` |
| `tests/packaging.test.mjs`                          | `35da7770563f7eb87725b6220bfdb2a028108832bfca18ff5a4e83935039e195` |
| `tests/ui/youtube-entry-alignment.spec.ts`          | `efa3b6026689ea0e9131786158003b47d56d1a15262f54a7a56a8851132242b5` |
| `tests/ui/youtube-code-cooldown.spec.ts`            | `d45f1781727bf1c963ff9cb53a314ca2261ffe199255dd6dc0f6adaa8d71fb46` |
| `tests/ui/youtube-card-switch.spec.ts`              | `c14247700602a4e804b28d05c382d2e0ed7e5b010f11eef1d49f0a7e90bc3a86` |
| `tests/ui/youtube-workspace-pages.spec.ts`          | `eaedfa36284823566a37e3f3d16f967fc2570f3c07a8310e9660578bb92a0270` |
