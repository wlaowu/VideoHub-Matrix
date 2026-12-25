# VER-0081 Publisher 0.1.9发布接收

2026-11-09，PM-20261106-002／FEAT-0014，关联FEAT-0004、FEAT-0007，Codex，P1，本机工程、签名候选及本地受控稳定发布接收完成，云端Actions计费状态和用户实机验收单列。

## 接收范围

原登录加载UI恢复、发布账号池容量3、上传连接恢复取消两次上限和已审查的匿名连接诊断测试，采用固定提交执行完整Actions、签名候选与稳定更新。独立资源采集核查由对应WORK接续。执行基线、授权、平台事实及证据目录见[发布WORK](../worklog/WORK-20261109-publisher-019-release.md)。

## 当前证据

本机481核心、100原生与19既有条件ignored分别记录，Rust check／Clippy、Web构建和49项Node通过。上传恢复原失败和五项专项归[VER-0082](VER-0082-unlimited-upload-retry.md)，相关UI和完整Actions、真实HTTPS包及稳定索引继续接收。

## 16:02 固定源码与本机候选接收

客户端源码ad35b339fa8fe5e4a059f42c97e35e9d911f1ba3已推送dev。481核心、100原生、49Node、Web／AI构建、Rust check／Clippy、格式和4048项文档检查通过，19项原生外部条件ignored独立记录。647项完整UI分四组162／170／154／161全部通过，509份固定输入与当前源码零漂移，ui-test-list及ui-coverage-list保存完整用例身份。此前相关92项中1项浏览器ERR_NO_BUFFER_SPACE、独立复跑通过的记录保留。

本机联网签名包为artifacts/packages/2026-11-09T07-30-49-714Z-online-c6c4b33f/Video-Publisher_0.1.9_x64_online.exe，共280080091字节，SHA256为5196e0a70fa2dd1be0f5eab593e7b49099ec55b6c9b33c6ca9f0abd355af611e。713份生产输入与提交逐项一致，112份真实EXE内嵌资源完整，版本绑定签名通过，版本／摘要／签名三项篡改均由真实EXE拒绝。证据归artifacts/publisher-release-019-20261109/local-candidate-receipt.json及原包收据。

远端复核仍为5ffe33e，443份文件零漂移、schema38、容器healthy及8项HTTPS匿名检查通过。发布前稳定索引仍0.1.8，SHA256为0e7dc6c4aa7e1e2aa92f90ec6e596c6b5b6b31a0afc5d7c2938ecd2499d3723d。

## Actions阻塞与恢复

候选运行42579687493在启动前被GitHub账号计费限制拒绝，job步骤为空，annotation明确近期支付失败或需要提高消费额度，原始API记录留存。用户处理Billing & plans后重跑该固定源码运行，按Actions实际候选完成包体与HTTPS验签，再以当时稳定索引摘要CAS晋升并回读。0.1.9当前状态为本机签名候选，软件内稳定通道待发布。

## 实机边界

最终文档4066项与全工程Prettier检查通过。完整UI实际执行条目与647项采集清单逐项核对，缺失0、重复0，ui-complete-receipt.json保管对应收据。

源码、云端门禁、实际包体、签名与稳定索引分别记录。用户安装、真实WebView2、Windows Authenticode及实际业务网络恢复按各自事实验收。

## 2026-11-09 18:11:34 0.1.9稳定更新接收

用户要求继续发布并取消关机。Actions attempt2仍受GitHub计费条件阻止启动，本轮采用操作书已有的本地受控发布入口。生产源码ad35b339fa8fe5e4a059f42c97e35e9d911f1ba3，713份生产输入及509份UI输入重新逐项一致，481核心、100原生／19原ignored、49Node、647完整UI证据对应同一源码。112份真实EXE内嵌资源和版本绑定签名通过。

| 接收对象     | 本轮实际结果                                                                       |
| ------------ | ---------------------------------------------------------------------------------- |
| 签名联网包   | Video-Publisher_0.1.9_x64_online.exe，280080091字节                                |
| 安装包SHA256 | 5196e0a70fa2dd1be0f5eab593e7b49099ec55b6c9b33c6ca9f0abd355af611e                   |
| 真实HTTPS    | 服务器全包回读及Windows完整分段回读均通过大小与SHA256                              |
| 原生校验     | 当前候选及既有更新验证器通过；稳定索引包体验签通过                                 |
| 上个稳定索引 | 0e7dc6c4aa7e1e2aa92f90ec6e596c6b5b6b31a0afc5d7c2938ecd2499d3723d                   |
| 当前稳定索引 | d2277d5e316341b915cdcd39a410af04a4eacc41f42c871b29776d03b2a40b39，与候选逐字节一致 |
| 稳定版本     | 0.1.9，CAS受限接收器收据通过                                                       |
| Actions      | 42579687493 attempt2在启动前因Billing失败，云端测试未执行                          |

本轮[联网安装包](https://43.128.202.6/publisher/desktop/releases/0.1.9/5196e0a70fa2dd1be0f5eab593e7b49099ec55b6c9b33c6ca9f0abd355af611e/Video-Publisher_0.1.9_x64_online.exe)已进入软件更新稳定通道。版本、包体和索引接收归artifacts/publisher-release-019-20261109/resume-candidate-verification.json、resume-https-staged-candidate.json、resume-server-https-receipt.json、resume-https-receipt.json及resume-stable-receipt.json。临时GitHub草稿中转已清理，受控接收器继续执行原有全部制品校验。实际安装、Windows Authenticode和真实用户网络恢复沿既有边界接收。
