# 0.1.11 新生产域名与稳定分发接收

## 2026-11-10 14:13 最新安装与全仓复核

续接PM-20261109-002／PM-20261106-002。本节为本轮只读复核结果，客户端最新版本通过，平台整仓一致性尚未通过。维护前文档身份与当前分支在[文档基线](../../artifacts/publisher-alignment-recheck-20261110/document-baseline.json)保存。

| 对象           | 当前结果                                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 日常客户端     | PID41676，F:\TEST\Video Publisher\video-publisher-desktop.exe，12:03启动，实际版本0.1.11                                                      |
| 最终安装字节   | 从稳定签名安装包解出EXE，与已安装EXE同为38100480字节、SHA256 46922e743f29aacb65b1a791f137d1e5f9796f1399d44a9bf57d511bd91303ba                 |
| 内嵌与外置资源 | 实际EXE检查112份内嵌前端及169份资源通过，完整安装包与0.1.11版本绑定签名通过                                                                   |
| 客户端源码     | 当前48ca3ea与已发布713份输入零变化，新增一份服务端价目域名配置模板；GitHub dev和release-1.0均48ca3ea                                          |
| 活动配置       | 正式账号源、工作区归属及AI均为videokit.live，DNS为43.152.236.204，工作区schema21；开发偏好仍https://127.0.0.1                                 |
| 数据与模型     | 原10任务、1个Google账号和1频道，文字codex:gpt-6-luna、图片codex-image，钱包920／0冻结／累计80                                                 |
| 实际接口       | me、wallet、formats5和资源discovery能力200，价目首次超时，单项重读200并确认managedAiBase同源及1／5／5／5                                      |
| 平台源码       | 本地及GitHub dev／release-1.0为3750de6，新机1479ce75／90fdc431；1794份服务器归档文件中111份与本地不同，其中47份本地缺失，另有11份本地独有文件 |
| 合同与运行     | 5份共同样例逐字节一致，Publisher OpenAPI路径声明一致；生成的组件时间格式、联合类型及可空表达有差异。五份实际运行JS与服务器源码归档一致        |
| 针对性门禁     | 本轮49项Node通过，零失败、零跳过；Rust／UI业务源码零变化                                                                                      |

最初对比未打包的构建EXE与已安装文件出现3字节差异，属于Tauri安装包类型UNK／NSS标记。最终采用完整签名安装包独立解包，主程序SHA与安装目录完全相同。解包使用官方7-Zip 26.06 Linux独立工具，仅在本轮artifacts中运行，来源、SHA及许可证位置在[安装字节收据](../../artifacts/publisher-alignment-recheck-20261110/installed-payload-match.json)记录。

平台后继变化包括AI调用业务归属、资源配额日期性能和safeExtend校验兼容。Publisher主要请求路径和共同资料样例匹配，已验证的只读接口可用；该结论不覆盖尚未重新执行的付费生成及真实Google上传。初次HTTP超时和Git原生TLS／连接失败保留，后续分别采用原请求单项重读和有界GitHub API读取，不将首轮失败写为整轮通过。

剩余实施项为取得1479ce75完整提交来源，审查并合并后继代码及本地独有发布工具，统一平台本地／GitHub／运行版本后重新固定接口与业务验收。当前未进行平台覆盖或重启、账号／积分变更、付费生成及上传。当前源码的正式默认地址为videokit.live，旧地址在归属迁移和负向测试中保留。

证据见[总收据](../../artifacts/publisher-alignment-recheck-20261110/audit-receipt.json)、[平台逐文件差异](../../artifacts/publisher-alignment-recheck-20261110/platform-source-comparison.json)、[GitHub回读](../../artifacts/publisher-alignment-recheck-20261110/github-current.json)、[当前配置](../../artifacts/publisher-alignment-recheck-20261110/local-state-current.json)、[价目重读](../../artifacts/publisher-alignment-recheck-20261110/api-config-retry.json)和[49项Node](../../artifacts/publisher-alignment-recheck-20261110/node-tests.log)。外部证据仍需单独保管。

2026-11-10 13:39：BUG-0084价目地址范围已修复并定向关闭。新域名精确入口保留原代理鉴权，价目真实GET从同源检查退出2变为退出0，实际日常窗口错误框消失、显示1／5／5／5及价格自动更新，余额920保持。[原生截图](../../artifacts/publisher-billing-origin-fix-20261110/native-price-visible.jpg) / [修复后接口](../../artifacts/publisher-billing-origin-fix-20261110/billing-config-after.json) / [服务回核](../../artifacts/publisher-billing-origin-fix-20261110/server-post.json)。下文12:39阻断为修复前历史；全仓部署身份及实际付费生成仍未验，不由该修复替代。

2026-11-10 12:39补验：指定账号续期及日常0.1.11安装接收完成，但全面对齐未通过。新机价目仍返回旧IP AI地址，见[BUG-0084](../bugs/BUG-0084-production-billing-origin.md)；运行平台1479ce75与本地／GitHub3750de6也不同。下文01:46／11:25为当时历史结果，不能沿用为当前整体发布结论。用户明确本轮不增加积分、不执行付费生成，只处理指定账号。

## 日常安装及当前核查

| 项目           | 本轮实际结果                                                                            |
| -------------- | --------------------------------------------------------------------------------------- |
| 指定账号授权   | 原值比较、事务唯一更新及回读，2026-12-10 11:46:20北京时间；非授权字段guard一致          |
| 日常安装       | 用户安全关闭后在F:\TEST\Video Publisher原目录升级0.1.11，正式数据先备份；用户已重新登录 |
| 安装资源与签名 | 实际EXE验证169项资源、112项内嵌前端及0.1.11版本绑定签名通过                             |
| 活动地址       | 正式偏好和owner为videokit.live，AI为videokit.live/ai/v1；WSL开发127.0.0.1不改           |
| 本机接续       | 原10条任务ID相同、Google账号与频道各1个、应用绑定1条，原工作区保留                      |
| 真实接口       | 同账号安装会话读取me、wallet、formats4／5、资源discovery均200，后者ready=true           |
| 钱包           | 安装会话HTTP与服务器SQL同为920可用、0冻结、累计80、版本135；本轮无扣费                  |
| 价目           | HTTP200但managedAiBase为旧IP，客户端拒绝；发布阻断，尚未修复                            |
| 新机运行       | 1479ce75／90fdc431，平台、PG和Nginx healthy；证书两个timer active/enabled               |
| 仓库与部署     | 本地WSL及GitHub dev／release-1.0仍3750de6；新机保存后继手动发布收据，不能称整仓一致     |
| 更新通道       | 严格TLS解析新IP，稳定仍0.1.11／33a60918；实际安装EXE验签通过                            |

证据：[续期](../../artifacts/publisher-account-access-20261110/renewal-apply.json)、[安装前红例](../../artifacts/publisher-account-access-20261110/installed-target-before.json)、[安装后地址](../../artifacts/publisher-account-access-20261110/installed-target-after.json)、[资源核对](../../artifacts/publisher-account-access-20261110/installation-result.json)、[真实签名](../../artifacts/publisher-account-access-20261110/installed-updater-verification.json)、[工作区接续](../../artifacts/publisher-account-access-20261110/workspace-alignment.json)、[实际接口](../../artifacts/publisher-account-access-20261110/installed-api-readonly.json)、[新机只读](../../artifacts/publisher-account-access-20261110/server-alignment-current.json)。大型证据需单独保管。

连接检测只证明模型可见与频道可访问。真实付费文字／图片、上传、首次Google授权、系统缩放和最终用户视觉仍单列未验；原生取景曾显示与磁盘不同的保存位置且存在索引失效，需在可确认目标窗口复核，不把失效操作或滞后截图视为一致。下一步按BUG-0084接收平台来源并修复公开源，再重跑真实GET和窗口核查。过程见[WORK](../worklog/WORK-20261110-publisher-0111-release.md)。

2026-11-10 01:46，PM-20261109-002／PM-20261106-002，关联FEAT-0014／0016。新机平台部署、客户端源码及稳定分发工程接收完成；用户实际安装、有效账号的正向付费业务与其他工具逐一接收待验。

## 源码、运行与制品

| 对象     | 固定身份与结果                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------- |
| 平台     | 本地WSL与GitHub release-1.0均3750de658ab9b4165a2263cc0391121495ab1f2f；新服务器运行同提交               |
| 镜像     | sha256:df62a7624672bd2acdd9cf189ac13075150592d5e7fc507301be4197ea04e37f                                 |
| 客户端   | dev／3a3c211c4af193ef5ab1cffae0f5e686963e1afa已推送；713份生产输入及504份界面输入与固定副本一致         |
| 安装包   | 0.1.11，280090183字节，SHA256 a6f2ea15296cefbbecfc8798293de12d13be29d813157254d2764c0ef1c15436          |
| 稳定索引 | 2026-11-10 01:46:02通过CAS晋升；SHA256 33a60918672b2b2f9cec2c3a2f5f1b9edc63610cafe8a729021ed1200faf092e |

客户端新的账号与更新默认源为https://videokit.live。旧生产偏好先备份，核验在线会话及同一账号ID后才接续原工作区、任务与加密Google凭据；已有独立目标不覆盖，其他账号不复制，WSL与自定义开发连接不替换。工作区schema保持21，无本轮数据升级。

## 实际门禁与界面

- 492项核心、100项原生、49项Node、664项完整桌面UI、7项独立AI UI通过；19项既有外部条件ignored保留原边界。
- 格式、Rust格式、Web及AI类型检查／构建、Rust check／Clippy和文档检查通过。664项UI来自独立源码副本及独立转换缓存，零跳过、零重试不稳定、零失败。
- 安装器内嵌112份前端文件及资源、版本绑定签名通过。新服务器严格TLS读取完整280090183字节通过；Windows按真实HTTPS读取完整包，经发行版EXE及独立调试EXE分别验签通过。
- 稳定索引发布前核对当时旧索引摘要，受控接收器进行CAS，发布后逐字节回读并再次原生验签。域名实际解析43.152.236.204，未使用Actions构建。
- 真实隔离WebView2检查更新页600×660、浅深主题、无横向溢出、账号往返、键盘焦点，以及真实Rust窗口auth→auth-expanded→workspace→auth-expanded转换。账号／更新状态为合成夹具，窗口与事件IPC仍走原生；不将此计为真实授权或安装完成。
- 登录式一体背景、64px Logo、400px正文与48px主按钮已人工查看截图。[浅色原生截图](../../artifacts/publisher-release-0111-20261110/native-update-light.png)／[深色原生截图](../../artifacts/publisher-release-0111-20261110/native-update-dark.png)。

## 新服务器与数据

实际运行的platform、postgres、nginx均healthy。新机原有数据库独立保留，videobuddy schema共129表；资源库45303条视频、235个活动频道，最新入库及扫描时间晚于本轮激活。原受控接收器执行备份与持久化一致性检查，沿用新机镜像数据，没有从旧机覆盖后续数据。

新机Nginx域名更新路由、Docker版本兼容及更新接收endpoint完成接收。更新配置原有公钥保持，endpoint切换videokit.live并保留原配置备份。证书继续使用有效域名证书，续期timer active／enabled，续期及证书管理service Result=success。旧服务器不在本轮操作范围。

## 明确未通过范围与恢复入口

1. 旧0.1.10及以前安装版的更新源绑定旧IP。本轮没有修改旧服务器，因此首次切换应正常安全退出后安装[新域名0.1.11安装包](https://videokit.live/publisher/desktop/releases/0.1.11/a6f2ea15296cefbbecfc8798293de12d13be29d813157254d2764c0ef1c15436/Video-Publisher_0.1.11_x64_online.exe)。保留安装目录和用户数据，不卸载清数据；正常登录同一账号后按归属规则接续。之后的更新使用新域名。
2. 用户日常PID31612、F:\TEST\Video Publisher仍保持运行，未替用户关闭、升级或重启。实际安装、正常授权业务、系统125%缩放及用户视觉接收待验；Windows Authenticode仍未配置。
3. 原联验账号实际登录和账号ID核对通过，但发布授权已于11月6日到期，canStart=false，正向模型测试在授权处失败，未生成或扣分。等待已有有效测试身份，不修改授权或积分来绕过验证。新服务实际原生能力200、me未登录401、非法登录400通过；其他工具的现有Key和模型调用不计为已实测。
4. 旧稳定索引0.1.9指向旧IP，留作历史证据，不能将其直接恢复作为新域名回退。回退须核对新机状态及受控清单，不自动回连旧服务器。

GHCR无write:packages权限、最初完整单资产curl55、首轮UI副本遗漏Tauri配置导致0测试、原生夹具与不可写Tauri桥的适配失败均保留过程。最终采用临时私有分片传输，接收器验证完整包后清理本轮草稿及标签；未放宽生产CSP、IPC权限、来源或签名校验。

证据保存在[0.1.11验收目录](../../artifacts/publisher-release-0111-20261110)，其中gate-receipt、server-https-receipt、https-receipt、stable-receipt、post-deploy-check和native-layout-report分别记录工程、分发、运行及原生边界。大型字节和真实业务输入不入Git，需按项目要求另行备份。过程见[WORK](../worklog/WORK-20261110-publisher-0111-release.md)，平台过程见[VER-0085](VER-0085-platform-local-release.md)。

## 11:25 用户授权续期后的补验

用户明确要求原联验账号继续加时间，本轮仅将新机该账号Publisher到期时间延长至北京时间2026-12-10 11:17，原数据、Key、积分和管理员权限保持；旧授权失败保留为历史。续期原值比较、事务唯一更新、前后非授权字段guard及私有收据完成。随后实际Rust登录、文字／图片模型检测、配置加密保存与重开刷新通过1项，canStart=true且无管理员豁免。

正式计费配置与钱包真实HTTP200，但该专用测试账号可用积分0。本次尚未生成素材、消耗积分或上传；已询问是否增加20测试积分，在单独确认前不改钱包。此前“授权到期等待有效身份”由本节替代，真实付费素材闭环仍不计为通过。证据与后续操作见[11:25 WORK](../worklog/WORK-20261110-publisher-0111-release.md)。
