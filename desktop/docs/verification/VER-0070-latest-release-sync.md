# VER 0070 最新平台部署与完整 Windows 安装包

2026-11-08，PM-20261106-002／FEAT-0014，关联BUG-0074／0075，Codex，P0。远端及WSL最新运行接收完成，首包因安装后界面缺失已撤回，修复包工程验证通过，待用户正常安装启动验收。[WORK](../worklog/WORK-20261107-latest-release-sync.md) / [修复WORK](../worklog/WORK-20261108-package-frontend.md)。

## 当前结论与首包撤回

用户安装首包后发现程序显示构建目录。本记录下文的首包8ae30b2及其169项外置资源自检属于历史证据，不能证明正常启动。该包已标记REJECTED，交付判断撤回。BUG-0075定位为Windows绝对frontendDist被Tauri解释为Url，生成空内嵌界面。相同真实依赖的配置探针已复现退出1，修正后的相对目录退出0。

当前修复包为artifacts/packages/2026-11-07T16-45-58-352Z-offline-2cbc84ea/Video-Publisher_0.1.0_x64_offline_unsigned-test.exe，492343193字节，SHA256为2f054c6c6d46c884a6b2ed6b1e8f871580ea50a7e828e18107e37c286fb43767。实际构建来自674项冻结输入9bbd0455，版本0.1.0、工作区schema21、当前占位应用ID及未签名状态分别保留。

新包实际解出的主程序SHA256为4ccfd5d06aa5890599e26c7da589bad1e01a5f4aed19b34c47f83a3aa4229f53。该EXE在无窗口只读模式确认112项内嵌资源，index摘要112819335ade2aa3794c16d1a72eab7df9a5658b44ddd577f3ee3464599d9ede；169项外置资源与收据逐项匹配。四工具版本均通过，篡改受管文件后检查退出1、恢复后通过。扫描负载无个人配置和数据库。

本轮完整450核心、85原生、36Node及Clippy通过。18项原外部服务条件ignored保留。实际生产web-dist在发行CSP下，用合成IPC验证登录／工作台两种状态，2项通过，脚本／字体／页面资源未出现加载错误。浏览器加载与实际EXE内嵌检查分别记证，用户正常安装后的WebView2启动尚待确认。

证据包括frontend-path-red.log、frontend-path-green.log、frontend-package.log、frontend-package-payload-verification.json、frontend-production-ui.log及frontend-rust-tests.log，均位于artifacts/release-sync-20261107。正常桌面继续由用户掌握。

## 平台源码身份

23:55最新dev为4dacde60985556282d217baaa44b14c07c2e26a0，已推送并与origin/dev回核0／0。后继完整Actions为[42388377368](https://github.com/wlaowu/videobuddy-platform/actions/runs/42388377368)，最终运行接收按此候选接续。发布计费合同providerHead已更新，合同字节24de7e4保持相同。

WSL平台71份增量先提交93bc30d，再合入GitHub的1f2ee77，最终57448d732df807e5d96c16cd5b7b3557e5cde833已推送dev。日常目录及origin/dev再次核对为0／0差异。三处合并冲突保留本地追加的防回归项、运行包维护入口和对应测试，远端原修复保留。

完整Actions为[42384445081](https://github.com/wlaowu/videobuddy-platform/actions/runs/42384445081)。本节开立时check仍在运行，镜像及实际部署结果接续，不能以已推送替代运行接收。

## 第一轮部署拦截与精确维护许可

第一轮check及image均成功。Actions实际1063项Node通过、1项原CodexCLI条件跳过，PostgreSQL、Go、部署、UI和格式门禁通过；镜像烟测通过schema27／29／30／31／32／33的编译网关及目录／鉴权入口。镜像摘要eeea994de71805684bf0ebe697b6cb837e68153667fa83e00090f6ffcc95beef。deploy于23:44被PERSISTENCE_CHANGE_REQUIRES_MIGRATION_RELEASE拒绝，远端保持3374bf2现用镜像。

后续实际新旧镜像逐项比较发现，原72份共享文件比较遗漏了Git换行归一化带来的制品差异。唯一差异为postgresql/027-resource-library.sql，WSL和旧镜像3587字节、SHA324ac29；Git和CI3535字节、SHA706f85d。52处CRLF转为LF后内容逐字节一致。原文件及数据库没有被改写来绕过检查。

接收器新增固定单路径和固定新旧SHA的精确许可，原root私有权限、修订号、旧镜像、完整before/after及有效期检查继续生效。新增成功用例先复现拒绝，修复后完整56项Python维护测试通过。改动、测试和说明共3文件纳入4dacde6，再次走完整Actions。

23:54接收器由62b735e原字节原子替换为792b94e5905cc988308d7f2abddb8fc9f17e0458b0d18e070d5d96f4196e656a，旧文件已保存在服务器私有维护目录。仅为4dacde6及3374bf2准备3小时私有许可，实际错误版本和额外文件差异均拒绝。未执行SQL迁移，应用镜像尚未切换。CI最终实际新镜像仍需再次与许可的完整指纹比较。

远端现用镜像与新源码72份持久化文件一致。23:23只读生产schema37、128表、7账号、41001视频及195频道，AI／资源在途和未结预留均为0。此处记录当时快照，持续采集可增加后续数量。初次只读查询误用postgres数据库，报关系不存在后使用实际videobuddy库重查，未修改数据库。

## 桌面固定输入与回归

最终安装包冻结674份构建输入，目录为artifacts/pkg/311a7e4e。冻结后逐项SHA及与当前维护源码回核均为零差异，原8份网关／下载维护输入同样无漂移。接收的发布计费合同SHA256为24de7e42521095e5fcd81058071c7526ef960406195f22ddbf0bd3d6e30e0984，providerHead对应该平台提交；历史快照保留原字节。

- 完整核心450通过，原生84通过，18项原有真实外部服务条件ignored。35项Node通过。
- Clippy、Rust格式、两端TypeScript及生产构建通过。完整Prettier通过，文档链接本次3666项通过，最终记录更新后继续复验。
- 完整桌面UI首轮608／610通过，零跳过、零flaky。两项分别在main.tsx请求发生ERR_NO_BUFFER_SPACE，实际截图为空白页。相同源码的两个测试文件各重复三次，12／12通过，原断言与超时保持。
- 独立本机AI页面7／7通过。268份相关UI输入均早于完整测试开始时间，生产文件与包内冻结输入一致，结束后回核无漂移。

第一次补验复用了默认输出目录，测试器清理了首轮trace和截图文件。首轮完整JSON、日志及事先读取的两项网络错误信号仍保存，不能宣称原始trace已保全。补验日志和实际结果独立记录。

## 完整安装包

文件为artifacts/packages/2026-11-07T15-18-07-222Z-offline-b8d9c2ea/Video-Publisher_0.1.0_x64_offline_unsigned-test.exe。

| 项目        | 实际结果                                                         |
| ----------- | ---------------------------------------------------------------- |
| 版本／平台  | 0.1.0／Windows x64                                               |
| 字节数      | 487056450，约464.49MiB                                           |
| SHA256      | 8ae30b2bfe7a33bdbe742d2f9b0a11017f29a80ad03f667d5e3b6b68f314fe87 |
| 工作区版本  | schema21                                                         |
| 安装方式    | NSIS当前用户，WebView2离线依赖                                   |
| Windows签名 | NotSigned                                                        |
| 实际安装    | 待用户操作                                                       |

本次为完整应用安装器，继续采用当前产品名、0.1.0及既有开发占位应用ID。签名及实际安装验收状态按事实披露。软件内更新按用户决定暂停。

实际7-Zip解包188文件，169项受管资源SHA与收据全部相符。PE为x64，主程序SHA256为4918a31c820bb2b540707aaf8cdcca188f3346c9f80c35d6a4337bafd559c8c7。资源自检、无开发Node PATH下四工具版本均退出0；篡改受管说明后自检退出1，恢复后重新通过。允许清单未发现个人配置、数据库或环境文件。

内嵌WebView2离线安装器214927568字节，SHA256为2688308af55753c62fda4e8140024e230c1ffc16b7c091b25889572f38dff6e8，Microsoft Corporation签名Valid。

第一次打包装配阶段发生unexpected end of file。相同冻结字节单独bundle成功后，从npm.cmd run package:windows标准入口重新构建本节最终包，退出0。初次具体失败文件未获诊断，未据此改动程序或删除缓存，原失败与重试日志保留。

## 运行与剩余验收

WSL本地更新前已完成实际PostgreSQL备份恢复，schema37、128表、79不可变触发器、身份与运行权限核验通过。备份收据时间为23:33:50，actualPgRestore为true。

Windows通过系统CA严格TLS读取本地和远端capabilities均返回200，protocol5／products1／staging／最低客户端0.1.0。本机Schannel探针因证书无可用吊销检查失败，随后使用系统CA的Node TLS复验通过，未修改系统安全设置或关闭证书验证。

平台Actions最终镜像、实际加载、最终合同及本地镜像接收继续在本记录追加。正常桌面窗口由用户掌握，本轮没有运行安装器、重启用户桌面或执行真实Google发布。发行方／应用ID、Windows签名、精确第三方许可及干净Windows安装／覆盖／卸载仍沿[发行门槛](VER-0061-windows-packaging.md)核对。

证据归artifacts/release-sync-20261107，包含源码及补丁、合并与推送收据、Actions、安装器构建／解包／自检、工程日志、UI完整及补验结果、数据库只读快照、TLS和备份实际恢复记录。大文件、完整源码快照和安装器须外置保管，Git只承载维护源码、合同及文档。

## 2026-11-08 运行最终接收

[完整Actions42388377368](https://github.com/wlaowu/videobuddy-platform/actions/runs/42388377368)已成功完成check／image／deploy，实际源码4dacde60985556282d217baaa44b14c07c2e26a0。1063项Node通过、1项原CodexCLI条件跳过，56项Python及原完整工程门禁通过。check_cards按全业务dev工作流条件跳过，完整check已运行。

远端GHCR摘要sha256:20f5871907c952c0614e3f1d4880d3f3aedf204e46e040cac3dc01d907d046a3，实际镜像ID994d525，00:25部署健康。实际verifyRelease核对440项运行文件，四份计费和合同模块SHA与最终Git源文件相符。合成内存身份直接进入实际dispatcher验证formats1至5和未知版本拒绝，不代表客户授权AI生成通过。构建上下文没有.git，manifest的dirty为null，采用工作流提交、镜像及文件摘要共同证明身份，未将其伪写成false。

生产只读回核schema37、128表、7账号、41001视频及195频道，14类账务表摘要前后完全一致，业务在途与未结预留为0。该数量为实际采样时点，后续采集按既有规则继续。Windows系统CA严格TLS读回release和capabilities，protocol5／products1／staging／最低客户端0.1.0，桌面接收合同仍为24de7e4。

WSL于00:58:11加载同一构建的30213dd镜像，440项运行文件及同一提交验证通过。Docker导入时省略10项旧默认空值／false字段，造成镜像ID和原始Config摘要变化；19层、其他完整配置、创建时间、系统架构及标签逐项相同，image-transfer.json记录精确比较及初次拒绝的修正依据。

本地维护前gateway／资源／积分预留／旧AI租约均为0，更新前后账号及14类账务哈希一致，网络配置和Origin归属核对通过。备份在两侧时点均实际恢复schema37、128表、56571行、79不可变触发器，身份、权限和DML检查通过。local-activation.json记录旧镜像、配置备份、恢复路径及实际HTTPS发布身份。业务数据库未被替换。

最终桌面源码674份与新候选冻结输入回核零漂移，source-inputs收据摘要相符。旧包不可交付，新包2f054c6为当前候选，用户正常安装后的WebView2启动、原生交互及真实发布继续单独验收。

01:02最终Prettier、Rust格式及3700项文档链接检查通过，安装器SHA和NotSigned状态再次回核。源码维护SHA、最终包及合同身份均有本轮记录，实际安装成功尚待用户确认。
