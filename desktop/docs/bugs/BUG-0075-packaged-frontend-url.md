# BUG 0075 安装后启动显示构建目录

2026-11-08，PM-20261106-002／FEAT-0014，Codex，P0，fixed，修复包工程验证通过，待用户正常安装启动验收。用户实际安装到F:\TEST\Video Publisher后启动显示打包目录，旧安装包撤回交付。[WORK](../worklog/WORK-20261108-package-frontend.md)。

## 原因与复现

package-windows.mjs将frontendDist写为Windows盘符绝对路径。Tauri的FrontendDist先反序列化Url，再尝试Directory，因此F盘路径被解释为f协议外部URL。codegen对Url生成空内嵌资源，custom-protocol特征已启用仍无法补救。

使用旧候选实际tauri.package.json及相同Tauri依赖构建无窗口Rust探针，解析为外部f URL并退出1，精确复现。用户安装后的主程序与旧包同为30417920字节；此前169项外置资源自检没有检查内嵌网页，交付结论过早。

## 修复与验收

将前端位置编码为相对桌面crate的目录，防止盘符被当成协议。补足实际编译前端检查、完整资源检查及打包自动门禁，重建并解包验证。修复源码、工程验证和用户正常启动分别登记，不以外置资源SHA替代实际网页加载。

原包保持原字节，增加REJECTED.json明确撤回，后继包使用独立时间目录。界面控制按用户要求继续由本人掌握。

## 本轮证据

相同真实Tauri解析器对原配置退出1，对修正配置输出Directory并退出0。新EXE的只读检查确认112项内嵌网页资源，解包后的169项外置资源SHA全部相符。标准打包入口在复制可交付安装器前运行该EXE检查，正常发行启动也拒绝缺少内嵌网页的程序。

完整450核心、85原生、36项Node通过，18项原真实服务条件ignored保留，Clippy通过。新生产web-dist在发行CSP下，以合成IPC分别加载登录和工作台，2项通过，页面脚本、字体及资源没有加载失败。该浏览器验证与EXE内嵌验证分别留证，正常Windows安装、WebView2窗口交互继续待用户确认。[VER-0070](../verification/VER-0070-latest-release-sync.md)记录安装器SHA与完整边界。
