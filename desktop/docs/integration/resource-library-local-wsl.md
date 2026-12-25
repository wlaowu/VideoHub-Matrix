# 资源库本地WSL运行验收（2026-11-03）

2026-11-03，PM-20261101-001 / FEAT-0006 / Codex / P1，分页缓存与平台同步开发及命令行收尾完成，状态待验收。API0.23.0和本地WSL镜像98a33d5d已接入，正常进程实际重启复用及60.501秒核验已留证。最终平台34步CI/702 Node/PG11、桌面179核心/55原生/222固定UI及只读真实HTTPS探针通过。按用户最新指令，本轮收尾使用命令行；正常窗口最后人工视觉、控制台与网络复核保留未验。 当前采用及未验边界见[分页缓存接收](resource-library-cache.md)。原排除目录缓存/定期核验条款按已批准新计划取代，热门榜等原扩展范围继续按原决定管理。

PM-20261101-001 / FEAT-0006，本地对接完成。需求见[FEAT-0006](../features/FEAT-0006-resource-library.md)，合同见[资源库合同](resource-library.md)，逐项证据见[RL覆盖表](resource-library-coverage.json)，过程见[WORK](../worklog/WORK-20261101-resource-library.md)，验收见[VER-0025](../verification/VER-0025-resource-library.md)。用户本轮明确要求和本地WSL打通，授权了本地应用切换和数据库维护。

## 实际运行身份

| 对象                 | 本轮实际身份                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 本地客户入口         | https://127.0.0.1，staging，publisher v5，API描述0.22.0                                                               |
| 平台镜像             | sha256:21d7f66c75fe95c24646be2cddae50791e1b9ca2c614179f987f126b4330a47d                                               |
| 运行基线源码         | 601fc80dbf7139f9d9d6898cda7defd3539df9f2，本轮资源增量单独以payload及文件摘要标识                                     |
| 镜像内运行清单SHA256 | 8a8b977e1c9bed20aeb980e99df7f013d3e354df9630ecd32af04da8ac2bc592                                                      |
| 日常数据库           | state-20261101，真实owner迁移030，schema30/storage1/import ready                                                      |
| 正常桌面             | npm.cmd run dev，PID41332，正常开发实例；EXE SHA256为C6BD2BCD1A25F6EA9429E2C0F0B63F39634C78963C1CD9B418CCBC65A85BE8C5 |
| 当前软件账号         | 原先准备的本地临时普通publisher，现有v5授权与DPAPI流程                                                                |

运行镜像以当时实际f7dcb724和匹配的601fc80源码快照为基础，三方合并50项资源增量，保留4个工具文件的较新运行改动。sourceCommit标签表示基线提交，本轮修改字节由镜像ID、payload摘要和冻结源码清单共同证明。两个源码仓均为dirty工作区，提交身份另行追溯至各自before和最终增量清单。

## 用户窗口实际结果

正常窗口已重新启动，使用本地临时publisher登录。全局首屏显示3条真实资源及封面，默认最近上架。中文搜索返回1条，播放量排序为383、20、0，重置回到3条。详情包含完整描述、频道资料、语言、时长、来源发布时间、首次入库、资料更新和可见截止，历史上架显示未记录。Esc关闭抽屉后焦点回到原详情按钮。浅深主题稳定画面已观察，最终恢复浅色默认列表。失焦撤显后，内容区重新获得焦点时重新读取成功。

当前后台保留31,175条视频，7天条件下当前可见3条。030迁移前后视频ID/首次入库/审核状态指纹相同，历史上架仍未知。首次入库时间由created_at保留，迁移没有生成新的上架时点。页面到期所用服务器时间、expiresAt和validUntil已由真实Rust接口严格解析，globalReady=true。精确到期、迟到响应、后台恢复及第6天发布/重上架边界沿原单元、PG、独立HTTPS和Windows隔离用例留证。

## 本轮验证

| 验证           | 本轮结果及证据                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| 最终平台完整CI | 34个步骤全部通过，693 Node、Go、合同/边界、部署链、全部浏览器门禁；平台ci-results.json                     |
| 平台资源UI     | resource-ui的355项检查通过，其他资源/公共控件门禁分别有完整日志                                            |
| 独立PostgreSQL | 11项，显式受限角色、真实历史schema16–30迁移与备份恢复                                                      |
| 最终同镜像     | 私有无宿主端口网络，角色/完整业务流程/新全局目录/备份恢复通过；日常入口身份前后一致                        |
| 日常备份恢复   | 原29、兼容应用下29、升级后30均完成真实pg_restore，104表/54不可变触发器、身份/结构/权限与可回滚DML通过      |
| 真实客户接口   | 普通publisher，四排序、组合筛选、真实total/第二页、旧详情与频道、no-store、重复query400；live-catalog.json |
| 原生真实HTTP   | 显式1项，现有TLS与DPAPI重开，channelCount=3/globalReady=true；native-local-resource-module.log             |
| 桌面完整UI     | 新冻结718项输入，1280×900/减少动态下215通过，desktop-ui.log                                                |
| 桌面核心/原生  | 162/55串行通过，5个外部条件用例默认忽略，真实本地资源用例单独显式执行                                      |
| 构建/静态检查  | 本轮Web类型/构建、Rust构建/check/Clippy/rustfmt通过，最终格式与文档检查另存收口日志                        |
| 正常WebView2   | native-ui.json，当前开发进程真实登录、加载、图片、详情、搜索、排序、Esc与主题检查                          |

实际平台证据保留于WSL /opt/videobuddy-platform/artifacts/resource-wsl-connect-20261103，非敏感关键收据已复制到桌面artifacts/resource-wsl-connect-20261103/platform。真实数据库备份和连接配置备份保留在原私有state的backups目录。大型证据和固定源码副本需外部保管。

## 失败、修正与边界

最初镜像构建将本地sha256 ID误解为远程镜像名，改用已核实本地标签后构建通过。首个schema30同镜像被旧支持清单拒绝，补齐显式30支持并保留完整身份/网络守卫。第二个同镜像发现非法/重复query误报401 DEBUG_ACCESS_REQUIRED，新增网关红灯后修复为400 RESOURCE_INPUT_INVALID及零上游转发，重新完整执行CI并构建最终镜像。原失败目录和日志保留。

桌面首次并行Rust回归54原生通过、1项进程退出计时失败。原断言保持，完整串行162/55通过，两个日志分别保存。主平台工作区的流程测试曾有重复const extra语法错误，移除第二份相同块后23项定向及构建/合同通过，候选实际运行快照没有该重复。

桌面配置当前没有平台地址UI/IPC入口。本次在正常退出与进程关闭后，保留私有备份、检查原字节、同目录临时写入/同步/原子替换并读回，只将origin设为本地地址。后续正常登录仍走现有软件账号流程。当前账号的本地工作区任务数为0。

正常窗口控制台没有单独提取，自动化冻结UI、原生运输测试和实际接口结果分别记录。系统DPI及1100宽度历史失败的进一步视觉验收仍归PM-20261030-003。RL22/23/26归后续P4，RL34/35为本轮排除扩展，Google M08继续暂停。

预览辅助脚本复用live-preview.log时覆盖了本阶段先前的schema29预览文件，现文件代表迁移后只读观察。迁移前数量在WORK留有记录，真实schema29备份/恢复收据及迁移前后指纹完整保留。只读预览输出中的migrated/deployed=false描述该预览操作本身，当前运行状态以activation-phases和schema30恢复收据为准。

## 恢复与继续开发

正常启动沿用npm.cmd run dev及桌面快捷方式。维护时先核对本节的实际image ID、state挂载及database_metadata，再运行原wsl-control工具。当前schema30的兼容运行基线为本节21d7f66c镜像，数据恢复使用明确的新目标及已验证备份。任何新业务写入后的恢复按当时schema和身份处理，不能套用升级前镜像。配置备份位于私有state/backups/resource-catalog-configuration-20261103，桌面原配置备份位于本产品LOCALAPPDATA/maintenance/resource-local-20261103。

平台主工作区的全仓Prettier命令因另一个阶段的私有artifacts目录权限中止。枚举Git管理源码后，发现docs/integration/resource-library-client-20261101.md与packages/ui/src/components/ui/Tooltip.tsx两项格式告警，两项SHA256均与本轮开工基线一致。它们登记为主工作区既有留项，本轮维护文件的格式检查及最终发布候选34步完整CI内的全量格式门禁分别通过，证据见canonical-preexisting-format.json和canonical-owned-format-check.log。
