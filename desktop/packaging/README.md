# Windows 打包

VideoHub 默认构建无签名、关闭更新的 QA 安装包。只有显式传入 `--release` 才会构建正式候选。开发入口为 `npm.cmd run dev`。

## 构建入口

在 Windows x64 原生工作树的 `desktop` 目录执行以下命令。

```powershell
npm.cmd ci
npm.cmd run package:windows
```

默认 QA 完整包包含 WebView2 离线安装器。需要较小的联网依赖包时使用`npm.cmd run package:windows -- --online`，该包包含WebView2引导器，缺运行时的电脑安装时需要网络。

## 本地 QA 安装包

`npm.cmd run package:windows -- --qa --online` 生成显示名称为 **VideoHub** 的 NSIS 安装器。安装标识为 `io.github.wlaowu.videobuddy-youtube`，安装器文件名含 `-QA`，使用 `SHA256SUMS.txt` 验证包体。QA 构建会清除更新公钥和签名变量，且要求实际程序报告更新关闭。

打包前设置 `VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN` 可固定授权服务地址。本机隔离联调在启动进程时将同名环境变量设为 `http://127.0.0.1:8230/`。QA 收据记录实际程序的安装标识和更新状态。

QA 与正式候选均采用按文件独立的 zlib 压缩。保持相同压缩参数有助于下次更新复用工具文件。

两者均为完整应用安装器。活动任务和独立本机 AI 占用通过本产品的进程锁核对。

输出位于`artifacts/packages/<本轮时间及随机标识>/`，含安装器、SHA256SUMS.txt、receipt.json、source-inputs.json、资源清单和独立前端快照。入口先按逐文件SHA冻结源码到`artifacts/pkg/<本轮标识>/`，再使用该快照自己的Cargo目标构建；短路径避免MSVC文件跟踪器的路径上限，实际快照位置写入收据。开发工作区后续变化不会混入候选。冻结时摘要变化或冻结目录在构建中被改写会拒绝交付。node_modules仅作为构建依赖共享，个人数据和程序资源不会通过链接装配。并发打包由独立锁拒绝，异常中断留下的锁需先核对记录PID确已退出再处理。

## 正式候选

仅在获准签名的 Windows x64 环境构建。两种正式模式默认使用 `--online`，均不能与 `--qa` 同用。首次安装缺少 WebView2 时，内嵌引导器需要访问微软服务。离线安装显式选择 `--offline`。同一版本仅选择一种制品上传。

- `npm.cmd run package:windows -- --release` 执行 Windows Authenticode 和 Tauri 更新双签名。需要 Windows SDK、可信的 `signtool.exe` 和下表所有变量。缺少证书或时间戳服务时构建失败。
- `npm.cmd run package:windows -- --release --updater-only` 只执行 Tauri 更新签名，忽略下表中的证书指纹和时间戳地址，其余四项仍然必填。Windows 可能提示未知发布者。首次安装前通过可信渠道核对安装文件的 SHA-256。更新公钥随客户端内置，后续版本须沿用同一密钥对。

由受控环境为本次打包进程提供下列变量，凭据禁止写入源码、命令参数、日志、配置文件或交付目录。

| 变量                                             | 用途                                                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN`               | 真实公网 HTTPS 域名源站，可含端口，不含凭据、路径、查询或片段。打包时仅做本地格式校验，需另行验收 DNS、TLS 和服务可用性。 |
| `VIDEOBUDDY_YOUTUBE_UPDATE_PUBKEY`               | VideoHub 专用 Tauri 公钥文件的完整 Base64 文本，解码为两行 minisign 公钥。须与服务器 `YOUTUBE_UPDATE_PUBKEY` 相同。       |
| `VIDEOBUDDY_YOUTUBE_CERT_THUMBPRINT`             | 当前 Windows 用户个人证书库中可用于代码签名的证书指纹，40 位十六进制，无空格。                                            |
| `VIDEOBUDDY_YOUTUBE_TIMESTAMP_URL`               | 证书提供方的 HTTPS RFC 3161 时间戳地址。                                                                                  |
| `VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY`          | 与公钥匹配的加密 Tauri 私钥内容，仅供更新签名。                                                                           |
| `VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY_PASSWORD` | 上述私钥的解密密码。                                                                                                      |

编译时只向 Rust 注入源站和更新公钥。正式包沿用安装版的数据目录与进程锁，实际程序须报告正式标识和更新启用。客户端从同一源站请求 `GET /api/desktop/v1/updates/latest`，下载路径为 `/downloads/desktop/{version}/{sha256}.exe`。插件由 Rust 注册。旧 Publisher 的 `release.json`、签名脚本、密钥库和发布流程保持隔离，外部传入的 `TAURI_SIGNING_*` 不作为本通道的凭据。

双签名模式先对 NSIS 安装器进行 SHA-256 Authenticode 签名、时间戳和验证。两种模式都用 Tauri CLI `signer sign --app-version` 对最终文件签名。本地复核文件摘要、ED 预哈希签名、可信注释签名及版本。只有全部通过后，才会出现 `artifacts/packages/<本轮标识>/upload/`。

**只上传该目录中的 EXE 和同名 JSON，缺一不可。** JSON 仅含 `product`（`videohub`）、`identifier`（`io.github.wlaowu.videobuddy-youtube`）、`version`、`sha256`、`size`（字节，最大 768 MiB）、`signature`（完整 Tauri 签名）、`schema_min`（0）及 `schema_max`（冻结源码中工作区的实际版本）。服务端独立验签。禁止重新签名或改写任一文件后混用旧配对。打包脚本不会上传、发布或更改已安装版本。

正式候选文件名使用 `VideoHub_<版本>_x64_ws0-<工作区版本>-setup.exe`。Tauri 签名同时绑定文件名和版本，构建端与管理台服务端均核对配套 JSON 中的工作区兼容范围。旧测试签名需重新生成。

## 更新下载与恢复

客户端与服务器继续使用同一份签名安装器。旧客户端首次过渡下载完整包。服务端提供[同源分块索引](../../server/docs/release.md)，新版从应用更新目录读取最近的哈希命名安装包。校验旧包 SHA-256 后复用相同字节，按需下载主程序、工具或其他资源变化的范围。无需安装独立更新服务或修改已安装文件。

- 查版、下载、续传和重启前复核按当前工作区服务代理、环境和系统路由选择网络。登录前不使用已退出账号的配置。保存代理后下一次请求生效，当前下载可取消后续传。
- 进度分母为本次需要下载的安装器字节，不计本地复制或索引。中断后按同一目标 SHA-256 的分片长度续传。完整缓存和重建结果都核对长度、摘要与 Tauri 签名。安装前再次核验和备份。
- 没有基线、旧服务端返回 404 或可节省的字节不足时走完整包。索引、基线或分段异常时显示完整包大小。选择“下载完整包”会重新查版并对同一目标发起不带 Range 的请求。签名不通过禁止安装。
- 验收应比较两个不同版本的压缩包和重建结果，检查 206 的范围、断线续传、取消、完整包回退、旧客户端升级、首次安装缺失 WebView2 和离线运行时安装。

## 版本与离线验证

安装包读取 `package.json` 的版本，与 `crates/desktop-shell/Cargo.toml` 核对后显式写入 Tauri 打包配置。升级时同步 npm 和 Cargo 锁文件及开发用 Tauri 配置，保留业务登录兼容标识。通过项目包装器运行 Cargo 检查。

在没有正式凭据的环境运行 `node --test tests/packaging.test.mjs tests/package-release.test.mjs tests/updates.test.mjs tests/candidate-ui-gate.test.mjs`。测试仅使用临时密钥和模拟工具，不执行真实打包、证书签名或网络请求。

## 安装与数据

- NSIS 安装到当前 Windows 用户，默认程序目录为 `%LOCALAPPDATA%\Programs\io.github.wlaowu.videobuddy-youtube`。卸载注册项用同一应用 ID。桌面和开始菜单显示 `VideoHub`，开始菜单另有独立本机 AI 入口。
- 安装版数据和缓存位于 `%LOCALAPPDATA%\io.github.wlaowu.videobuddy-youtube`。开发版使用 `%LOCALAPPDATA%\io.github.wlaowu.videobuddy-youtube.dev`。默认媒体输出位于用户的 `Videos\VideoBuddy-YouTube`。
- 首次启动以卡密开通或恢复本机授权。设备凭据按平台地址使用 `VideoBuddy-YouTube.Product.Device.v1` DPAPI 命名空间。任务工作区按平台和会员编号确定归属，启动恢复重新核验当前授权。
- 安装/卸载检测本产品桌面及独立AI互斥量，运行时退出安装程序，不强杀进程。任务应先在软件内安全暂停并正常退出。
- 卸载仅移除受管应用文件、快捷方式和注册项，保留软件会话、数据库、DPAPI、缓存及媒体输出。没有删除用户数据的附加勾选项。
- 安装负载按显式允许清单装配，不包括根publisher-config.json、local-ai-settings.json、数据库、实际任务、令牌和个人Key。Google账号与应用仍通过现有设置独立配置。
- 安装版的可选发行OAuth配置位于本Windows用户应用数据根目录；`--configure-google <文件>`仅转换该配置，不覆盖账号自身的冻结绑定。本机AI启动设置位于用户数据目录`local-ai/local-ai-settings.json`。开发版继续沿用原工程配置位置。
- 安装版在在线验证本机授权成功后，把设备签名种子单独加密保存到 `%LOCALAPPDATA%\io.github.wlaowu.videobuddy-youtube.device`，开发版使用独立的 `.dev.device`。卸载保留设备信息。主凭据缺失时须重新登录，受保护的副本与核验通过的升级快照只用于找回设备身份，不恢复历史登录会话。请勿索取、复制或上传凭据文件。
- 已经无法证明原设备身份时，新版管理台可按[恢复说明](../../server/README.md)核准当前登录。旧版保留先由管理员解绑再输入原卡密的流程。
- 2.0.0 如果卡在旧启动错误页，正常退出再用已验证签名的独立安装包原目录覆盖升级。无需卸载或手动删除数据。2.0.1 可以在新版发布后查版升级。
- 2.0.3 可在原 Windows 用户、原安装目录覆盖修复。遇到旧版卸载提示登记变化，请选择覆盖安装，保留工作区。仅允许本地盘等价扩展路径，修复一项缺失的路径登记须有另外两项一致的记录、版本与程序文件。不同目录、错误命令、卸载版本不符时停止。
- 2.0.2 起检出本机凭据损坏时先重试读取。仍失败可选“恢复本机授权”，确认并重新登录。程序在原目录保留损坏密文。多个可用升级快照的设备身份不一致时不会按时间猜测。文件被占用、无权限或凭据版本不兼容时先解决原因再重试。
- 恢复码仅用于已核验身份的管理员操作。管理台提示模型密钥轮换待确认时，核查后台补偿结果，无需重复换绑。
- 安装和卸载只清理安装目录中摘要匹配已核验 2.0.0 的 `VideoBuddy-YouTube.exe`。若旧程序被占用请暂停任务并正常退出，确认无独立本机 AI 后重试。未知同名文件保留。
- 程序资源只从安装目录resources读取，缺失或SHA不符即失败。Node仅供原下载器和官方Codex启动器使用；不提供Node业务后台。

`VideoHub.exe --verify-installation`只读校验安装资源，不打开窗口、不读取用户凭据、不调用服务、不启动队列，可用于解包验收。它仅证明资源完整性，不替代WebView2实际交互、干净Windows安装、Google和真实发布验收。

## 发行边界

正式分发仍需冻结产品发行方和应用ID、核对所选签名模式、完成精确FFmpeg二进制的完整对应源码/构建脚本履约、全部依赖许可核对，以及干净Windows安装/升级/卸载和真实服务验收。见[第三方材料](THIRD-PARTY-NOTICES.txt)。不得通过关闭Windows安全保护解决签名或信任问题。

NSIS 模板来自 Tauri CLI 2.12.3，来源及原始 SHA 见 [upstream.json](nsis/upstream.json)。升级 Tauri 时重新核对模板中的安装身份、进程保护和保留用户数据的行为。
