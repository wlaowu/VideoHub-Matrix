# VER-0043 主工程接收与实际加载

2026-11-05，PM-20261104-009及关联PM-007/008/003，工程门禁与正常加载通过，真实业务及人工视觉待用户验收。主工程源码接收、完整工程回归、真实计费/缓存读取、后续Rust修复重载及Windows图标均已留证。

## 接收身份

主工程为F:\video-publisher-desktop，dev，HEAD a4ad30ad4ec08769024e07596709bac16deb2cbc。dirty逐文件摘要及补丁归artifacts/final-integration-20261105/before与merged。提供副本冻结6b0f4f9，61项预备清单逐项重核后实际写入49项，10项已一致，tasks和今日日报2份文档保留现场增量。没有整目录覆盖。

本仓采用API描述0.26.0，publisherBillingVersion1。OpenAPI SHA256为6066f9e8e0991971ce034bbee50d6b4a08dc558760bd70111007e9e6fa4a6ee4，与平台交接一致。本地WSL运行b5be4bed，HTTPS正常，试算publisher-trial-v1，四项价格保持未配置。

## 首轮主工程验证（12:07固定输入）

| 范围                    | 实际结果                                           | 证据文件                                               |
| ----------------------- | -------------------------------------------------- | ------------------------------------------------------ |
| Web与本机AI构建         | 均通过，保留既有大包提示                           | build-web.log、build-ai.log                            |
| Node                    | 10项通过                                           | node-tests.log                                         |
| Rust格式、check与Clippy | 均通过                                             | rust-format.log、rust-check.log、rust-clippy.log       |
| 核心与原生              | 291项、67项通过，7项显式外部检查单列               | rust-tests.log                                         |
| 完整桌面UI              | 固定合并副本337项通过                              | ui-full.log、ui-merged                                 |
| 本机AI UI               | 固定合并副本7项通过                                | ai-ui.log                                              |
| 本地平台TLS             | 正常系统信任，两种传输均通过                       | local-https.log                                        |
| 真实资源读取和缓存      | 旧接口、全局、四排序、三个精选榜、重启在线核验通过 | local-resource-live.log                                |
| 请求量                  | 可用缓存再加载0请求，检查1请求                     | local-resource-live.log                                |
| 正常WebView2计费读取    | 新IPC的tariff及view均通过类型化响应校验，身份保持  | billing-live.json                                      |
| 真实工作区迁移          | 9迁至11，原7条任务全部保留，三个计费表存在         | migration-live.json                                    |
| Windows资源和运行图标   | EXE五尺寸及运行窗口32px均与当前ICO逐像素一致       | native-icon-resource.json、native-icon-comparison.json |

大型证据位于本机artifacts/final-integration-20261105，Git外保管。正常运行EXE SHA256为9F9F35098E51F8350C992E2E1217A9BBBBB29418B2F73C55D1FD77487EB897EF，PID39444，创建于11:54:30。运行窗口句柄1705574。图标初次大图句柄为空，改为读取Windows实际小图句柄后完成32px一致性验证。

## 留验与后续

任务删除/目录导入由PM-007在独立native-verification身份继续验证，原上传恢复由PM-008使用原任务及账号继续验证。两者的后续通过只按其实际证据接收，不预填结果。

用户本轮同意真实AI费用及仅不公开发布，具体任务与目标仍沿原任务确认和当前会话协调执行。实际付费启用及真实支付未包含在这次试算接收。价格保持平台现值，未代填收费数。

人工视觉认可保留用户决定，当前已完成的资源/缓存、本地磁盘和图标技术验收分别登记，整个项目尚不以会话结束宣布完成。过程见[WORK](../worklog/WORK-20261105-final-integration.md)。

12:18增量。后续认证四文件独立冻结为ui-final，最新341项完整回归正在运行，原337项保持原输入。正常前端API至Rust的真实AI检查返回unconfigured，当前账号未保存文字/图片共用API Key，ai-live-health.json记录实际结果；真实生成需用户完成服务连接配置后继续，不能计作AI生成通过。

## 12:31 最新合并验证

最新ui-final固定391份输入，完整341项UI全部通过，当前根目录与其UI逻辑零差异，测试缓存与端口两处配置适配单列。build-web-latest.log再次通过，独立AI7项对应未变化的页面字节。

后续空视频资料提示、受限本地视频探测及真实目录/删除原生回归已进入当前源码。完整rust-final-workspace.log为核心292、原生68通过，7项外部检查保留；Rust格式、check和Clippy对应latest日志。

中途原生全量一次为67通过/1失败，失败是既有进程回归5秒计时。原断言保留，专项连续四次1.58至1.78秒通过，默认并行原生68项及完整工作区292/68复跑通过。原失败与复验分别保管，原因尚未最终确定，不把一次复跑视为生产修复。

正常运行计费命令及Windows图标已按9F9F3509实际EXE验证。上述后续上传提示及本地视频限制尚需所属运行会话安全重载，不能把测试二进制当作正常后台更新。真实AI仍待Key，原上传的上游空资料状态及目录选择器人工接管分别沿PM-008/007等待明确输入。

12:34字节核对。341项最终UI对应391份固定输入，当前UI逻辑及计费接收文件零差异。最终Rust测试前的432份apps/contracts/crates/tests维护文件在通过后零变化，post-rust-input-check.json留证。format-current.log为整仓格式通过，docs-final-check.log为2159项本地链接通过。

## 12:48 最终默认后台接收

原普通实例无后台工作，经正常关闭保护退出后，从既有源码快捷入口重新编译默认后台。新PID34924，创建12:47:37，EXE SHA256为F18401576481BFB41D7E41498352C486C3E6DCEAD4BC204994D127BE61F0B06F。正常窗口399530，五种EXE图标及32px运行图标与当前ICO一致，正常5197新认证模块200及CSP通过。

后续Google空资料提示、本地视频受限探测及计费标记均存在于实际运行EXE，补齐上一阶段重载留验。schema11与原7任务保留再次通过。normal-runtime-final.json、normal-runtime-code-markers.json、normal-ui-final.json及最新native-icon-resource.json为本次证据。旧9F9F3509图标资源回执保存在native-icon-before-final-restart.json，历史记录保持原输入。

用户明确正式发布选择公开，原任务public与正式流程一致，测试不公开衔接待办由该澄清取代。真实业务和人工测试已移交用户，本轮工程接收完成。未将AI未配置状态计作生成成功，未推定Google最终发布、封面、24小时清理或人工视觉通过。
