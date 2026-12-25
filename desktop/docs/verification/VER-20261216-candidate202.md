# PM-20261216-009 · VideoHub 2.0.2 更新签名候选

2026-12-16，Codex。[工作记录](../worklog/WORK-20261216-candidate202.md)。脱敏验证结果见本地 `desktop/artifacts/PM-20261216-009/`。承接 [008 双端全量门禁](VER-20261216-release202.md)。

## Windows 交付物

- 路径 `F:\VideoHub-Releases\2.0.2\upload\`。安装器 `VideoHub_2.0.2_x64_ws0-24-setup.exe` 与同名 JSON 成对使用。576755623 字节，SHA-256 为 `8725b5020a87f4d6e8adc52298ad10e3d3ea39657b50b455c3e638c7e91ea95a`。工作区版本 0 至 24。安装器使用 Tauri 更新签名，未使用 Windows Authenticode，可能显示未知发布者。
- 按已验输入核验 905 项冻结文件。Windows 和 Linux 主前端 120 文件、独立 AI 前端 113 文件逐字节一致。核验解包资源 176 项、主程序名 VideoHub.exe、版本 2.0.2、正式源站、公钥、更新启用、WebView2 原件与微软签名。见 `build.log`、`verification-offline.json`、`check-windows.json`、`self-check-offline.json`。
- 2.0.0、2.0.1 和 2.0.2 实际程序只读校验新包，全部通过。隔离 PostgreSQL 与回环站点演练草稿、发布、查版、分段下载、完整下载摘要与撤回。篡改版本或工作区上限均被拒绝。见 `cross-version.log`、`rehearsal.log`。这不是在生产站点发布。
- 未执行干净 Windows 上的实际安装、覆盖升级、卸载、真实账号换绑。公开发行前仍需核对精确 FFmpeg 对应源码、构建脚本及第三方许可。卡在旧启动页的客户端无法依赖新版查版界面，内测时须先备份并正常退出，再用已核对摘要的安装包覆盖安装。

## 生产服务端

北京时间 21:49:00 至 21:49:05 切换应用。备份 `videohub-20261216T134901Z.dump`。新镜像 `videohub-server:2.0.0-20261216214732`。保留原镜像和配置备份。未迁移数据库，网关与 PostgreSQL 容器未重启。应用、静态文件和策略复核通过。公开健康和就绪接口 200，未登录版本管理接口 401。切换后授权待同步和待轮换数量均为零，未人为制造真实换绑。见 `slimship.log`、`activation.log`、`accept.log`、`inspect.log`。

## 管理台草稿

21:51 上传返回 200。管理台回读和生产只读核查确认 2.0.2 草稿唯一，SHA-256、长度、工作区上下限 0 和 24 均相符。发布时间和撤回时间均为空。发布策略 revision 仍为 0，没有当前版本，公开查版返回 204。未公开推送。见 `portal.log`、`final-check.log`、`delivered-sha.log`。
