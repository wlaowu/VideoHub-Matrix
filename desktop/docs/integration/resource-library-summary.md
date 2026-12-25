# 资源库数量概览合同

RESOURCE-SUMMARY-20261105 / summary版本1，2026-11-05。用户已授权桌面与平台共同实施。采用独立的[公开API描述](resource-summary-v1-openapi.json)和[共同JSON样例](../../contracts/fixtures/resource-summary-v1.json)，不共享可执行校验包。

## 接口与口径

GET `/api/v5/products/publisher/resource-library/summary`，无查询参数，普通publisher会话及发布业务授权。沿协议5、resourceLibraryVersion1及HTTP no-store，不访问管理接口。平台聚合当前客户可见的已上架、可访问、频道可见且未过期的视频，与全局目录规则相同，不受桌面筛选、页码或榜单影响。

data包含version1、timezone=Asia/Shanghai、asOf、todayStart、weekStart、validUntil和counts。时间为UTC字符串。今日边界为北京时间当日零点，近7天为统计时点之前7×24小时，均依据平台上架时间，窗口端点包含。

counts的total、today、week、liveAction、animation、novel、unknownListing为规范十进制字符串，保留20位精度。前三类数量之和为总量；未知上架仅计入总量/分类，并在界面说明未计入新增。当前素材是三种视频业务类型，不额外统计视频封面为独立图片素材。

## 生命周期与兼容

统计快照最多有效60秒，受北京时间午夜和最早资源到期约束。Rust/React分别验证日期边界、分类总和、嵌套计数和期限。Rust在回传IPC时增加扣除传输耗时的validForMs，前端再次保守扣除IPC耗时；沿单调计时和原ResourceReader取消、身份、迟到响应及授权规则，不依赖Windows墙钟延长期限。

刷新资源同时刷新概览；页面可见且在线、剩余有效期至少20秒时提前10秒续取，短期限沿到期重读，筛选和翻页不改变概览。首次及过期重读显示骨架，刷新保留原有效期内的数字和统计时点；到期撤显不取消已发出的续取。安全等待期间若离线则结束忙态，恢复在线后重读。普通刷新失败保留原快照至原有效期，失败、未知和真实0分别表达。旧平台返回ROUTE_NOT_FOUND或RESOURCE_SUMMARY_UNSUPPORTED时概览提示待更新，其他资源可继续浏览；401/403仍按原规则撤显受保护内容。旧Rust未声明resource_summary_v1时不发送未知IPC查询。

## 源码和接收边界

平台实现位于WSL /opt/videobuddy-platform，dev/1bb7649765adda6991ed545c6a4ac2307885fc39及本轮dirty清单；Windows较旧平台副本未修改。平台公开服务、网关白名单、合同及SQLite/PostgreSQL验证分别由本轮证据记录。桌面独立Rust、Zod及UI负责接收，不读取平台数据库。

平台源码与隔离HTTP/真实PostgreSQL验证不代表现有服务器已更新，本轮没有提交、推送、迁移或部署，也未重启正常桌面。平台运行版本加载新接口并安全重开桌面后，用户验真实数量及视觉。具体日志、源码摘要和未验项见[VER-0025](../verification/VER-0025-resource-library.md)的数量概览节。

## 2026-11-05 22:10 统计接口本机运行接入完成

当前本机WSL staging已接入summary v1，镜像398eebc811c8/固定输入f1b5643f53a00494da717ee734947220bd7819d747bd3b6f1800fa802ab32d4c，保留9df0基线的AI修复与前端/Go；无提交推送或远端更新。正常桌面经原会话/Rust IPC读取成功，今日新增1014、近7天新增4779、可用总量4782；真人短剧4539、漫剧/动画194、小说推文49，未知上架3。平台同镜像与PostgreSQL验证、实际切换和接收分别归[WORK](../worklog/WORK-20261101-resource-library.md)。

旧平台兼容补充以[BUG-0049](../bugs/BUG-0049-summary-admission-invalidates-catalog.md)为准：仅summary精确路径、协议/环境及DEBUG_ACCESS_REQUIRED的401/403归类为统计入口未开放；其他真实身份/业务拒绝仍执行原撤显。当前接口已开放，原已打开页面通过重试统计或刷新资源重读。

### 实际联验组合

| 层       | 2026-11-05 22:09实际身份                                                                                                                                                                                     | 接收结果                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| 提供方   | 本机WSL staging，镜像398eebc811c83286010e8fe05a49b4b9f7c6fc222f54a1429de41c81c1a1c54c，schema33；父提交b649cd45加固定dirty源码清单f1b5643f53a00494da717ee734947220bd7819d747bd3b6f1800fa802ab32d4c，无新提交 | 普通publisher会话summary v1成功，原目录同总量                                               |
| 使用方   | 正常桌面15372，EXE SHA256 F0A25D486597A17C56006F95EA977BB136BE1DD5C5D372241D965D294A5B40CE；原5197 Vite界面、原Rust IPC及独立校验                                                                            | 正常进入资源库并重试/刷新后，六项DOM与API逐项相等；目录20封面解码/可见，5条即时任务身份不变 |
| 共同契约 | GET /api/v5/products/publisher/resource-library/summary；两仓共同JSON SHA256 8f95b27be57d394b8983a1c3b9be046f2d93613d01767b83ab79f2de273f34e3                                                                | 独立OpenAPI路径与响应schema相等；Node1、Rust2、平台同镜像和PG验证分别留证                   |

接收证据为artifacts/resource-summary-deploy-20261105/native-ui-acceptance.json及native-summary-panel.png；固定源码、实际加载身份和最终逐文件摘要另在同目录保管。数量为统计时点快照，并非永久库存承诺；未知上架3条仍保留，未伪造新增时间。该组合仅证明本机接入，审美及真实Windows系统缩放由用户验收。
