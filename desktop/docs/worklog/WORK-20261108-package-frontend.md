# 安装包前端未嵌入修复

2026-11-08，沿PM-20261106-002／FEAT-0014，关联BUG-0075，Codex，P0，源码与工程验证完成，待用户正常安装启动验收。

## 用户报告与范围

用户已实际安装至F:\TEST\Video Publisher，启动后显示打包目录。旧候选8ae30b2已标记不可交付，原资源验证及首轮交付事实保留，正常启动验收缺失。优先修复打包配置、编译前端自检和构建门禁，重新生成完整包。原用户任务、授权与账号数据保持原归属。

## 基线与可复现依据

根工程dev／82409bba40fa176b3a0caecf981f20ce94abf292保留共享改动。五份拟维护输入SHA及原件存于artifacts/release-sync-20261107/frontend-input-before.json及frontend-before。旧包、安装程序和构建记录对应同一674份冻结源码；旧主程序30417920字节，custom-protocol确已启用。

实际Tauri2.12.2／utils2.10.1的FrontendDist优先选择Url。无窗口Rust探针解析旧tauri.package.json，输出frontend interpreted as external URL及f盘路径，退出1。日志frontend-path-red.log为精确红例。第一次探针创建在重复相对目录而未找到bin，修正到明确冻结目录后按本项目Cargo包装器运行，未调整依赖或断言。

## 完成条件

相对路径经实际Tauri解析为Directory；实际编译程序能够证明index及关联前端资源已嵌入；缺失前端的构建被自动拒绝。新的完整安装包、外置及内嵌资源、自检、源码身份及相关工程回归全部对应。用户负责正常安装启动和最终界面验收。

平台4dacde6已通过完整Actions并部署，服务器440项运行文件、formats1至5、严格TLS及14类账务哈希保全已核对。WSL同镜像同步单独沿发布WORK接续，客户端缺陷修复不重做平台数据合并。

## 00:58 修复包接收

维护package-resources.mjs、package-windows.mjs、main.rs、native/installation.rs及packaging.test.mjs。相对路径使用显式./并统一正斜杠，按桌面crate解析。生成同一份Tauri Context供检查和正常窗口启动，检查命令在创建窗口及读取用户数据前返回。正式构建以实际EXE的112项内嵌资源检查作为出包门禁。

标准入口从674份输入冻结至artifacts/pkg/9bbd0455，00:49:53构建成功。新安装器492343193字节，SHA256为2f054c6c6d46c884a6b2ed6b1e8f871580ea50a7e828e18107e37c286fb43767。解包程序检查112项内嵌及169项外置资源，四工具版本、篡改拒绝与恢复自检通过，未发现个人配置或数据库。原包8ae30b2撤回，原字节和REJECTED.json保留。

完整450核心、85原生、36Node通过，18项原外部条件ignored保留，Clippy通过。实际Tauri探针对新配置输出Directory。生产前端在原发行CSP下通过登录和工作台两个合成IPC加载案例，脚本／字体无加载错误。浏览器保持无窗口隔离运行，用户正常桌面和安装器均由本人操作。

已把新包链接交给用户，正常安装后的窗口启动尚待本人确认。旧包缺少实际启动验收却已交付的判断已明确更正。[BUG-0075](../bugs/BUG-0075-packaged-frontend-url.md)为fixed、待原生安装验收。

01:02完整Prettier、Rust格式及3700项文档链接检查通过。当前674项构建输入对新包快照零漂移，收据与安装器SHA再次相符，Windows签名状态NotSigned。逐文件维护SHA和最终回核存于frontend-current-source-comparison.json，实际签名及包摘要存于frontend-signature.json。本轮工程修复完成，正常安装启动结果由用户接收。
