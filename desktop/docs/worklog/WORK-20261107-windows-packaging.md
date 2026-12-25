# Windows打包实施记录

2026-11-07，PM-20261106-002 / FEAT-0014，Codex，P1，进行中。[计划](../project/PLAN-20261107-publisher-packaging-updates.md)。

## 需求与范围

用户最新要求软件内更新暂不开发，只关注打包。本轮实现独立Windows x64应用资源、固定工具运行时、NSIS当前用户测试安装候选、允许清单及可复验构建。软件内更新P05–P07按用户要求暂停，正式签名、公开分发与远程发布另行接续。当前运行窗口保留，用户真实发布和视觉由本人验收。

## 基线与归属

dev/82409bba40fa176b3a0caecf981f20ce94abf292，开工144项Git状态；逐文件SHA、状态和维护前原稿见artifacts/windows-packaging-20261107/implementation-baseline.json及before。其他会话UI与自动批次改动保留。维护范围为原生资源定位、工具与打包脚本/配置、对应测试及本工作项文档，不修改业务策略、数据库schema、队列或平台仓。

## 可观察完成条件

通过固定入口构建可脱离开发工程的安装候选；明确版本、输入清单与制品SHA；安装负载不含个人配置/授权/数据库；下载与独立AI依赖从安装目录解析；候选离线依赖及升级/卸载数据保护有明确边界。源码检查、独立资源自检、实际安装和干净机器验收分别记录。用户禁止控制电脑，当前应用不停止、不重载，不以隔离自检声称完成真实安装验收。

## 开工核对

当前bundle.active=false，两条构建入口均no-bundle，版本0.1.0，开发应用ID仍为占位值。首轮内部测试候选保留现有产品和数据身份，不暗中迁移开发账号；暂不提升业务版本绕过平台最低版本。正式发行前仍须冻结发行方身份及签名。媒体、Google帮助/发行配置、独立AI页面及Codex存在源码绝对路径；Node目前来自PATH，需固定到包内。根publisher-config.json仅核对存在及大小，内容不进入本轮装配或记录。

## 13:29 实施与首轮验证

安装资源定位、固定Node24.18.0（官方发布SHA及许可证SHA）、媒体/Codex/控制页/帮助、安装版可选配置位置已实现。新增只读--verify-installation入口、受管安装负载清单和源码前后身份检查。NSIS模板从CLI2.12.3原样取得后仅定制进程保护、数据保留及独立AI快捷方式；旧独立AI文件锁与新互斥量均核对。

完整Rust核心403/原生75通过、18项原显式真实服务ignored，Clippy/格式通过；Node25及3项打包专项通过。第一次Release2分17秒，首个离线候选415468921字节已生成；169项资源SHA、解包自检、隔离四工具版本和篡改拒绝通过。初次Node LICENSE URL404后改官方源码同版本并固定148eacf7863ef4329224a29398623077200a27194aa075569faf4a0a85566ca5；PowerShell多命令尾部exit曾掩盖该失败，实际逐项日志和后续真实构建核对未继承成功声明。只读自检脚本的环境变量dict大小写已更正。

最终候选采用新source-inputs前后SHA收据，应用主程序已重新构建，离线压缩进行中。打包入口支持完整离线及联网依赖两种变体，联网变体本轮尚未构建。未触碰现有窗口或用户任务；真实安装和正式分发门槛见[VER-0061](../verification/VER-0061-windows-packaging.md)。

## 2026-11-07 14:09 本轮测试安装候选交付

本轮打包源码和离线测试安装候选已完成，状态为待用户安装验收；软件内更新继续按用户要求暂停。最终版本0.1.0、Windows x64、NSIS当前用户、WebView2离线依赖，zlib压缩。最终文件为artifacts/packages/2026-11-07T06-02-44Z-offline-lint-fixed/Video-Publisher_0.1.0_x64_offline_unsigned-test.exe，486,956,105字节（约464.40MiB），SHA256为6e90020d3941f6f9d1f6682c966d5bf917cb6a92192435436f19e8746d45bf40。发行身份仍为既有开发占位值，Windows签名NotSigned，属于本机测试候选。

最终receipt.json、source-inputs.json及SHA256SUMS.txt对应660份固定源码和112份前端文件。源码快照为artifacts/pkg/27c99347，逐文件回核零差异；最终安装器实际解包188文件，169项受管资源SHA全部相符，中文/空格隔离路径验证和系统PATH限制场景见首轮，最终解包程序再次在无开发Node PATH下自检、四工具版本和篡改拒绝全部通过。PE为0x8664，主程序SHA256为12a911ec1025c1fe6c94fe98b3c5785d9130ef25e245b1bb4b8ef4a916127420。没有个人配置、用户数据库或DPAPI路径进入允许清单。最终自检只读取安装负载，不初始化应用或任务。

最终固定输入的Clippy通过，完整核心404、原生75通过，18项原有真实服务条件ignored。Node完整25通过。真实NSIS互斥量专项占用退出1618、空闲及释放后重建退出0；旧AI文件占用专项最终退出1618、空闲退出0。初版CreateFileW使用零访问权限不能实际检查共享冲突，原失败保留后改为GENERIC_READ，真实错误32已复验；安装结束后先释放保护锁，再允许完成页启动软件。

并行会话在构建期间变动4项UI，首次严格前后SHA正确拒绝候选，改为显式源码快照。首个长路径快照触发MSVC FileTracker FTK1011，改为artifacts/pkg短路径后通过。快照初次复验缺少仅测试使用的settings.json与local-ai-control.mjs，补入独立测试输入并登记SHA；其内容未进入安装负载。随后候选包含19项并行Rust增量，旧测试不继承，按实际新输入重跑404/75。Clippy发现automation/pipeline.rs测试模块后还有生产项目，仅将完整测试模块移到末尾，断言及生产文本不变，原工作区和专属快照分别保存前后SHA。最终候选采用这一明确修订重新构建。

完整format:check仍有5份开工前已存在且字节未变的文档格式问题；最终快照Rust格式检查仍报告10个并行Rust文件，单独保留为未通过。维护的打包脚本、原生资源模块、测试和文档分别检查。安装候选不等于正式发行通过，正式前仍须完成这些格式收口、签名/发行身份、精确第三方许可履约和干净Windows安装/升级/卸载及真实业务验收。联网依赖变体代码存在，本轮未构建或验收。

证据为accepted-payload-verification.json、accepted-clippy.log、accepted-rust-tests.log、accepted-rust-format.log、node-tests-final.log、nsis-guard-harness.json、legacy-ai-guard-check.json、lint-order-amendment.json、global-format-existing-files.json及package-accepted-offline.log。artifact目录、安装包、源码快照和源输入收据需独立保管，Git不承载这些大文件。当前软件窗口、任务、数据库、授权和服务器保持由各自运行及工作项管理，本轮没有运行真实安装/卸载。
