# 独立授权与自动流程持续恢复验收

2026-11-11，PM-20261110-002／PM-20261106-002，Codex。客户端源码与隔离业务验证已接收，远端图片网关配置已接收，安装版加载及用户真实业务待验收。

## 源码与范围

本轮工作位于 `release-1.0`，基线HEAD为 `48ca3ea06779ffb5e70061b99622d62742e64feb`。开工七份已有dirty文档的身份与补丁单独保留，未把HEAD当作本轮修改后的源码证明。最终714份生产输入和118份测试输入逐文件SHA256见[源码清单](../../artifacts/account-access-refinement-20261110/accepted-inputs.json)，该清单SHA256为 `227796093798eab788b6451bec738441b361c5e661f30fb0125305dc82ce707a`。

UI在独立固定副本运行，387份相关输入与当前工程逐字节一致。使用独立Vite／Playwright缓存、回环端口与合成身份。没有操作用户日常窗口、修改用户任务或执行付费生成／YouTube上传。

| 需求               | 实现与接收                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| 自动流程持续恢复   | v3整批运行在共享服务临时失败后保留原任务并持续退避，常规间隔最高60秒，遵守更长Retry-After，恢复后自动接续 |
| 派发前断网         | 平台权限读取及Google频道核验临时断网保持待开始清单，30秒后自动重检，等待可暂停                            |
| 隐藏次数与预算限制 | Rust及TS共同接受v3饱和到255的重试记录，共享服务故障不消耗候选来源检查预算                                 |
| 单条失败           | 文字校验、明确的成果失败和未知AI结果保留在对应成员，其余可执行成员继续；未知请求保留原编号                |
| 暂停与历史规则     | 原v2有限恢复、用户暂停／结束后仅重试所选、真实权限／配额／磁盘等恢复条件按各自规则处理                    |
| 话题超限           | 自动准备按标题、正文、独立标签顺序保留前60个完整标签，超限时统一去重，正文与来源快照分别保留              |
| 失效Google配置     | 允许取消已选失效频道并改选新账号，保存和重开回读通过                                                      |
| 混选删除           | 列出锁定项与原因，只提交可删除子集及重新预检令牌，默认保留文件；待核对上传走原恢复入口                    |
| 独立授权UI         | 横向品牌头、紧凑授权事实、优先License导入、折叠登录资料及固定底部操作，浅深600×660完整可达                |
| 图片服务入口       | 计费quote／execute精确路径14MiB，execute复用660秒适配；原生分别表达413、429、5xx与真正格式错误            |

## 红例与修正

- 连续5次服务故障原实现暂停，第三次重试记录还会被Rust／TS的上限2拒绝。修复后同一批两条任务自动完成，任务总数2，下载及创建上传会话各2次。[原失败](../../artifacts/account-access-refinement-20261110/automation-red.log) / [核心回归](../../artifacts/account-access-refinement-20261110/core-accepted.log)。
- Google派发前断网把成员标成Attention。正常确认入口的红例保留，修复后保持Running／Pending、无账号封锁、未创建任务和上传会话，人工暂停能结束等待。[红例](../../artifacts/account-access-refinement-20261110/dispatch-red.log)。
- 合成共享服务故障116ms被计入候选检查预算。新增失败断言后分开累计，修复后该类耗时为0，其他来源检查继续累计。[预算红例](../../artifacts/account-access-refinement-20261110/budget-red.log)。
- 65个话题原入口直接校验失败，修复覆盖沿用、重生成、跨字段去重和幂等。[标签红例](../../artifacts/account-access-refinement-20261110/topics-red.log)。
- 无凭据187533字节quote实际得到413 HTML，原生又误报协议不兼容。网关修复后得到401 JSON，证明原认证入口正常接收该体积。实际付费图片结果仍由原请求验收。[运行收据](../../artifacts/account-access-refinement-20261110/gateway-apply.json) / [原生红例](../../artifacts/account-access-refinement-20261110/native-red.log)。

首轮完整UI666通过／2项短窗失败，失败为当前登录折叠标题未完整进入可视区。去掉独立授权中的重复身份标签后26项专项通过，固定副本完整668项重跑通过。中间一次副本运行期间发生文件更新，该轮78通过／1失败只保留过程，不用于最终接收。测试编译的私有字段访问和Google私有方法访问失败已改为正常公开业务入口，Clippy的未处理读取量已补实际断言。

## 最终检查

| 检查     | 本轮结果                                                                          |
| -------- | --------------------------------------------------------------------------------- |
| 核心     | 498通过，0失败／0忽略，包含5次故障、Google派发断网、预算及既有暂停／恢复案例      |
| 原生     | 101通过，0失败，19项既有外部条件ignored单列                                       |
| 桌面UI   | 固定副本完整668通过，包含失效频道切换、混选删除、切页持续执行、键盘与浅深宽窄布局 |
| Node契约 | 51通过，新增3／5／255计数接受、非法计数及旧v2拒绝案例                             |
| 工程     | Web构建、Rust check及Clippy通过，Web保留既有大块提示                              |
| 收尾     | Prettier、rustfmt、文档链接及最终字节复核通过，详见00:30接收                      |

[UI日志](../../artifacts/account-access-refinement-20261110/ui-all-final2.log) / [原生日志](../../artifacts/account-access-refinement-20261110/native-accepted.log) / [契约日志](../../artifacts/account-access-refinement-20261110/node-accepted.log)。

人工查看[浅色600窗口](../../artifacts/account-access-refinement-20261110/ui-all-final2/account-access-refinement--e53f4--the-admission-window-light/account-light-600.png)及[深色600窗口](../../artifacts/account-access-refinement-20261110/ui-all-final2/account-access-refinement--d7319-s-the-admission-window-dark/account-dark-600.png)，授权导入、当前登录摘要和底部切换／退出完整可见。浏览器模拟不计作日常安装版的WebView2加载证据。

## 运行与恢复边界

远端操作号为 `4e5313da4b33416c9563dc415c0490b3`，2026-11-10 22:00:35北京时间，备份位于目标机 `/var/lib/videobuddy/ci-deploy/publisher-billing-gateway-4e5313da4b33416c9563dc415c0490b3`。精确配置经比较、原子替换、nginx语法检查和平滑reload接收，原平台镜像90fdc431及启动身份回读一致。回退须先比较当前配置与收据SHA，再恢复该备份并重新校验。

客户端当前版本字段为0.1.11，本轮修改尚未进入新安装包或稳定更新索引。正常应用后台要在任务安全暂停、退出后由后继打包接收并重开核对。已暂停的原批次仍通过“继续原批次”恢复整批，人工选择重试继续遵守仅运行所选成员的决定。发布完成前不能将本轮源码修复称为用户安装版已生效。

旧Google账号若仍绑定待核对上传，先沿原视频结果核对入口完成绑定处理再删除。新账号可以独立选用，混选的其他任务可以先删除。用户真实图片生成、持续网络恢复、原视频状态及最终视觉分别待验。

证据位于Git排除的artifacts，需另行保管。过程见[缺陷WORK](../worklog/WORK-20261110-branding-gateway-and-topic-limit.md)及[UI WORK](../worklog/WORK-20261110-update-access-layout.md)。

## 00:30 收尾门禁接收

Prettier、rustfmt和文档检查通过，最终4365条文档链接及登记身份核对通过。714生产／118测试输入二次回读一致，387份UI副本输入零漂移。两份既有CRLF源码按仓库 `* -text` 策略保留换行，默认Git差异检查把新增行尾CR报为尾空白，临时使用 `git -c core.whitespace=cr-at-eol diff --check` 核对通过，没有写入Git配置或改写既有整文件换行。

源码及隔离验收收尾完成，实际测试计数、输入身份和日志摘要汇总于[接收收据](../../artifacts/account-access-refinement-20261110/accepted-receipt.json)。客户端新包、日常运行加载及真实业务仍按上节接续。
