# VER 0061 Windows安装候选

2026-11-07，PM-20261106-002 / FEAT-0014，Codex，P1，本轮测试候选已生成并完成负载隔离验证，真实安装待用户验收。[WORK](../worklog/WORK-20261107-windows-packaging.md) / [打包入口](../../packaging/README.md)。

## 范围与依据

用户明确软件内更新暂不开发，只关注Windows打包。沿原计划P01–P04实现资源独立、允许清单、固定运行依赖、NSIS安装候选及卸载数据保护。当前保留版本0.1.0、产品Video Publisher和既有开发占位应用ID；正式发行身份、签名和干净机器分别列为后续门槛。

维护原生installation、媒体、Google配置与帮助、本机AI/Codex路径、独立AI启动互斥、main只读安装自检；新增打包脚本、锁定Node清单及NSIS模板。没有调整数据库schema18、业务处理方式、登录兼容标识0.6.0或平台接口。软件内更新没有新增依赖、命令或页面。

## 本轮已执行

- Rust格式和Clippy通过；完整核心403通过，原生75通过、18项按原显式真实服务条件ignored，无失败。18项清单原样记录于rust-tests.log，不继承为本轮真实业务通过。
- Node完整25通过，安装路径拒绝、篡改拒绝、不覆盖已有输出及安装/卸载保护3项专项再次通过。
- 两端TypeScript检查和Vite生产构建通过；保留原大于500kB chunk提示，不因此改动页面或业务模块。
- 首轮Release实际编译通过。第一份探索候选已生成，415,468,921字节，SHA256为643abb484d323efe979b9577056fa9724a98d4304cbfcf9064fc8c4adc9c29b4。它用于解包核验，正式本轮交付采用随后冻结源码的候选及独立收据。
- 第一份候选实际7-Zip解包188文件，安装资源169项共696,272,416字节逐文件SHA全符，未发现publisher-config.json、local-ai-settings.json、SQLite、DPAPI或环境配置路径。
- 解包后程序在中文/空格隔离目录且PATH仅Windows系统目录时，`--verify-installation`实际返回169项通过。Node24.18.0、yt-dlp2026.10.26、FFmpeg7.1、官方Codex0.165.0以包内路径真实执行版本命令均退出0，无账号读取或业务网络请求。篡改包内说明后自检退出1，恢复原字节。
- WebView2离线安装器实际进入负载，214,927,568字节，Windows签名校验Valid、Microsoft Corporation，SHA256为2688308af55753c62fda4e8140024e230c1ffc16b7c091b25889572f38dff6e8。主程序PE导入已检查；包内附带Microsoft VC运行库。

证据归artifacts/windows-packaging-20261107：implementation-baseline.json、rust-check.log、rust-format.log、clippy.log、rust-tests.log、node-tests.log、packaging-tests-final.log、isolated-resource-check.json、isolated-tool-checks.json、extracted-initial-check.json、webview2-signature.json及desktop-pe-imports.txt。第一轮自检脚本将复制后的普通dict按混合大小写读取SYSTEMROOT而失败，修正为实际大写键后通过，程序未初始化。首次Node许可证URL404，改用同版本官方源码LICENSE并记录固定SHA，原失败保留在WORK。

## 安装保护核对

采用Tauri CLI2.12.3官方模板，原字节SHA8ae02c66f8adb4a0d15d97f984fbacd2b44262d8a4d03fefaf6177f67f7008e5。定制移除强制结束进程调用、应用数据删除勾选与删除分支；安装和卸载先取得本产品桌面/独立AI互斥量，并核对旧版AI文件锁，不可确认则退出1618。只删除列入安装器的受管程序资源和快捷方式，用户目录及视频输出保留。

当前用户禁止控制电脑。未启动安装器或卸载器、未关闭当前桌面、未修改用户数据库和授权，也未进行正常WebView2窗口验收。以上保护已完成源码及生成脚本检查，真实安装/覆盖升级/卸载行为由用户在可用环境复验。

## 剩余门槛

1. 最终候选已生成并完成本轮负载核验，具体版本、SHA及范围见下方本轮交付；普通安装验收继续执行。
2. 当前用户及干净Windows10/11安装、WebView2实际启动、覆盖安装、用户数据保留和卸载验收。
3. 正式发行方身份、Windows签名和全部依赖许可；FFmpeg精确二进制对应完整源码与构建脚本履约是公开分发门槛。
4. Google M08和真实发布保持原用户安排，不由安装资源自检代替。
5. 软件内更新P05–P07按用户明确要求暂停，后续恢复需另行接续。

## 2026-11-07 14:09 本轮测试安装候选交付

本轮打包源码和离线测试安装候选已完成，状态为待用户安装验收；软件内更新继续按用户要求暂停。最终版本0.1.0、Windows x64、NSIS当前用户、WebView2离线依赖，zlib压缩。最终文件为artifacts/packages/2026-11-07T06-02-44Z-offline-lint-fixed/Video-Publisher_0.1.0_x64_offline_unsigned-test.exe，486,956,105字节（约464.40MiB），SHA256为6e90020d3941f6f9d1f6682c966d5bf917cb6a92192435436f19e8746d45bf40。发行身份仍为既有开发占位值，Windows签名NotSigned，属于本机测试候选。

最终receipt.json、source-inputs.json及SHA256SUMS.txt对应660份固定源码和112份前端文件。源码快照为artifacts/pkg/27c99347，逐文件回核零差异；最终安装器实际解包188文件，169项受管资源SHA全部相符，中文/空格隔离路径验证和系统PATH限制场景见首轮，最终解包程序再次在无开发Node PATH下自检、四工具版本和篡改拒绝全部通过。PE为0x8664，主程序SHA256为12a911ec1025c1fe6c94fe98b3c5785d9130ef25e245b1bb4b8ef4a916127420。没有个人配置、用户数据库或DPAPI路径进入允许清单。最终自检只读取安装负载，不初始化应用或任务。

最终固定输入的Clippy通过，完整核心404、原生75通过，18项原有真实服务条件ignored。Node完整25通过。真实NSIS互斥量专项占用退出1618、空闲及释放后重建退出0；旧AI文件占用专项最终退出1618、空闲退出0。初版CreateFileW使用零访问权限不能实际检查共享冲突，原失败保留后改为GENERIC_READ，真实错误32已复验；安装结束后先释放保护锁，再允许完成页启动软件。

并行会话在构建期间变动4项UI，首次严格前后SHA正确拒绝候选，改为显式源码快照。首个长路径快照触发MSVC FileTracker FTK1011，改为artifacts/pkg短路径后通过。快照初次复验缺少仅测试使用的settings.json与local-ai-control.mjs，补入独立测试输入并登记SHA；其内容未进入安装负载。随后候选包含19项并行Rust增量，旧测试不继承，按实际新输入重跑404/75。Clippy发现automation/pipeline.rs测试模块后还有生产项目，仅将完整测试模块移到末尾，断言及生产文本不变，原工作区和专属快照分别保存前后SHA。最终候选采用这一明确修订重新构建。

完整format:check仍有5份开工前已存在且字节未变的文档格式问题；最终快照Rust格式检查仍报告10个并行Rust文件，单独保留为未通过。维护的打包脚本、原生资源模块、测试和文档分别检查。安装候选不等于正式发行通过，正式前仍须完成这些格式收口、签名/发行身份、精确第三方许可履约和干净Windows安装/升级/卸载及真实业务验收。联网依赖变体代码存在，本轮未构建或验收。

证据为accepted-payload-verification.json、accepted-clippy.log、accepted-rust-tests.log、accepted-rust-format.log、node-tests-final.log、nsis-guard-harness.json、legacy-ai-guard-check.json、lint-order-amendment.json、global-format-existing-files.json及package-accepted-offline.log。artifact目录、安装包、源码快照和源输入收据需独立保管，Git不承载这些大文件。当前软件窗口、任务、数据库、授权和服务器保持由各自运行及工作项管理，本轮没有运行真实安装/卸载。
