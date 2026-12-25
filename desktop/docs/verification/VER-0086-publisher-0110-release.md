# VER-0086 Publisher 0.1.10打包与软件更新

2026-11-09，PM-20261106-002／FEAT-0014，关联FEAT-0007、FEAT-0016和BUG-0083，Codex，P1，工程发布完成、用户安装与真实业务待验。

本轮采用用户要求的最新批次恢复及UI源码，版本递增0.1.10。输入身份、工程门禁、签名制品、完整HTTPS及稳定索引分别接收，实际Windows安装由用户执行。

证据归artifacts/publisher-release-0110-20261109。此前[VER-0083](VER-0083-update-access-polish.md)和[VER-0084](VER-0084-automation-continuation.md)作为功能来源，本轮以实际冻结字节重新接收完整门禁及安装制品。

[WORK](../worklog/WORK-20261109-publisher-0110-release.md)

## 固定字节与工程接收

采用dev提交26da234a4690661ffa28a3f4032fe029de6bb068。打包在artifacts/pkg/a040d3c0独立快照完成，713份生产输入和510份UI／测试输入分别与实际提交、工作区及隔离副本核对。新客户端的HTTP契约文件与已发布0.1.9源码ad35b339逐字节相同。

| 检查                                 | 本轮实际结果                                 |
| ------------------------------------ | -------------------------------------------- |
| 格式、双前端构建、Rust check与Clippy | 通过                                         |
| Node脚本及契约                       | 49通过                                       |
| 完整核心                             | 486通过                                      |
| 完整原生                             | 100通过，19项原ignored保留                   |
| 独立AI控制页UI                       | 7通过                                        |
| 完整桌面UI                           | 独立转换缓存657通过，0失败／0跳过／0重试通过 |
| 版本绑定签名                         | 新旧真实EXE通过，版本篡改及无效签名拒绝      |

首轮并行原生用例的进程退出5秒断言失败，isolated复查1.58秒通过，完整单线程核心与原生分别527.37秒及108.87秒通过。未修改断言或生产进程逻辑。首轮UI共享转换缓存出现分片重叠，旧分片只作为诊断保留，改为独立PWTEST_CACHE_DIR完整重跑。

## 安装候选

联网包位于artifacts/packages/2026-11-09T14-32-46-507Z-online-57053ae0/Video-Publisher_0.1.10_x64_online.exe，共280079396字节，SHA256为8f8a123e3d7096723aca9140531f845b646a6d8641e4adea03ea4cf289c9d737。实际EXE内嵌资源、外置资源和更新签名在receipt.json及update-verification.json登记。

manifest SHA256为17ca6b432ebc0ce811d60375475831da42cbc6b1265255854404c78f688afb11。候选接收、完整HTTPS、CAS稳定晋升和实际用户安装分别以随后收据接收。

## 云端与运行边界

GitHub Actions 42636027921在runner启动前因付款／消费额度拒绝，job没有执行步骤。采用操作书已有本地受控入口，云端失败及注释保存在actions-status.json和actions-annotations.json。

当前平台与更新源为43.128.202.6。独立平台发布会话的远端切换仍按其暂停状态保留。本轮Windows Authenticode尚未配置，用户实际安装、连续发布和最终视觉分别待用户验收。

## 23:33:51 真实HTTPS与稳定发布接收

controlled-candidate.json、server-https-receipt.json、https-receipt.json和stable-receipt.json分别保存受限接收器、服务器完整HTTPS、Windows完整HTTPS及CAS回读。两处完整下载均为280079396字节、SHA256 8f8a123e3d7096723aca9140531f845b646a6d8641e4adea03ea4cf289c9d737；Windows读取采用4并发真实HTTPS范围响应并复核整包，新旧真实EXE都接受版本绑定签名。

实际旧稳定索引SHA256为d2277d5e316341b915cdcd39a410af04a4eacc41f42c871b29776d03b2a40b39，当前0.1.10索引SHA256为17ca6b432ebc0ce811d60375475831da42cbc6b1265255854404c78f688afb11。软件更新源https://43.128.202.6/publisher/desktop/updates/stable/latest.json返回与候选完全一致的原字节。temporary-transfer-cleanup.json确认本轮草稿和临时tag处置。

公开能力接口HTTP200、protocolVersion 5、productsVersion 1、profile staging及最低客户端0.1.0已实际读取。完整门禁与713份生产／510份UI输入在gate-receipt.json和candidate-verification.json绑定，原生19项ignored及首轮失败保留。实际安装与用户业务继续按上节边界验收。

Windows首次直连范围读取发生超时，原日志及零字节输出保留。通过既有127.0.0.1:7891代理完成后续整包读取，耗时1207863毫秒，TLS验证保持开启。该代理仅在发布校验工具进程中显式采用；用户系统及应用设置沿现场值。服务器本轮79.196秒完整HTTPS证明按相同URL、大小和摘要复用，新旧客户端的更新签名验证由Windows原生EXE完成。
