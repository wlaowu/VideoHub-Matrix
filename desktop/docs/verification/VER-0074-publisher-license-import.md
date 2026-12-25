# Publisher License 导入与双端接收

2026-11-08，PM-20261108-001／FEAT-0016，Codex，P1。实际用户文件激活与Windows安装由用户执行，本轮采用合成签发、真实HTTP/PostgreSQL和只读安装制品验证。

## 源码与合同

客户端0.1.5增加账号与授权页的LIC选择和明确激活操作，服务端增加Publisher v5文件激活及schema38绑定。首次生效、原文件重复核对、撤销/到期/错归属和失败回滚分别验证。原管理员开通、登录、积分及旧v4产品兼容继续保留。

共同合同为[文件激活v1](../integration/publisher-license-v1.md)。固定端点 `POST /api/v5/products/publisher/license/activate`，Bearer仍由Rust持有，protocolVersion5／productsVersion1／licenseVersion1。产品限定videobuddy-publisher，设备策略沿Publisher安装身份，原文件不保存在桌面。

平台源码起点d9226caa5b5f277f463c1069a4ed51cf2437e1e4，新增实现提交bb7457c。桌面起点2f0be78934cca3023e4532d60adda104266567b6，实际打包704项输入单独冻结。最终提交及运行接收追加在本记录。

## 本轮工程证据

- 完整620项桌面UI通过，覆盖账号、资源库、任务、上传恢复、计费和更新。追加资源库激活门禁的专项复验独立记录。
- 核心460项、原生99项通过，既有18项真实外部条件ignored保留。42项Node、Web和AI构建、Clippy及格式通过。最终后台安全加载由用户正常安装完成。
- 平台1071定义固定整轮1067通过、3项预览缺少部署清单失败、1项原条件跳过。补齐同字节副本的实际部署构建后原6项预览全部通过。首轮失败日志保留，完整Actions另行接收。
- 31项真实PostgreSQL集成、schema16至38实际恢复矩阵、57项部署Python检查通过。历史37断言保持，调用显式固定37目标，新38迁移、回滚、双连接及旧授权保全独立覆盖。

固定副本清单、首次失败、修正和日志保存在 `artifacts/license-import-20261108/`。源码字节核对与包内输入分别登记，后续变化不继承上述验证。

## 安装制品

本轮完整包为 `artifacts/packages/2026-11-08T06-43-01-006Z-offline-a8385dfe/Video-Publisher_0.1.5_x64_offline.exe`，SHA256为 `6ed5a54a96f41bbc327c8d89df2aa3140810402be4c16dfd9659b43ea6ec81aa`。

实际EXE的112项内嵌前端、169项外置资源、704项源码输入零漂移与5项版本绑定签名/篡改拒绝通过。Tauri更新签名已启用，Windows Authenticode为NotSigned。实际安装、WebView2文件选择与用户文件激活分别待用户验收。

## 15:00 运行与更新接续快照

平台已提交推送bb7457c，完整GitHub Actions正在接收。远端当前仍为schema37，计划先部署兼容应用，通过实际备份恢复和所有者迁移升级到38，再更新客户端候选及稳定更新源。稳定源原为HTTP204，本段不作为部署和发布成功证据。

用户已明确要求两端及软件更新全部同步，沿该授权执行并逐层追加收据。软件窗口、用户文件、开发数据迁移和真实授权由用户自行操作。

下一步核对Actions、实际远端版本和数据库保全，接收签名安装制品与HTTPS回读，再记录用户安装和激活入口。[需求](../features/FEAT-0016-publisher-license-import.md) / [WORK](../worklog/WORK-20261108-publisher-license-import.md)。

## 15:45 远端接收与升级

平台完整[Actions 42456779536](https://github.com/wlaowu/videobuddy-platform/actions/runs/42456779536)的check、image及deploy全部成功。实际运行bb7457c1d2e8fc439c48710b64da185aa3b8c0cf，镜像ID为sha256:74f970adb3dcd84e1244c1691cb969fd5c81d38af3defde7ccc4c8c1849df0fe，443项运行文件逐项校验通过。

维护前真实备份恢复验证schema37／128表／91487行通过。正式停止本平台写入后冻结128表／91490行，通过既有所有者CLI升级37至38，129表中的原表行数及数据摘要一致。metadata的schema字段按升级单独核对，新增绑定表为空，未激活用户文件。服务于维护约43秒后恢复healthy。

schema38再次完整备份并实际pg_restore恢复，129表／91490行／79不可变触发器、结构、部署身份和受限DML权限全部通过。升级备份摘要1861e9a38fa3c283efd00a4330e8125e91a712ecfd8df8a9850a1746e53e643e，升级后恢复备份摘要f3832463525a268f707a6635db1bf0a9711c75cb88f08beb6bda5334664bd58b。

真实HTTPS能力接口200，新激活端点的匿名请求返回401／SESSION_EXPIRED，协议5和products1正确。成功激活仍采用隔离签发样例验证，真实用户文件交用户操作。OpenAPI 1.1.0的SHA256为11ffcfce97f649cd0776bb9b3eb6d1ef00d151e2104a6fdb7a49776c9920c233，远端可执行products合同与提供方提交一致，SHA256为79c4dcec651ace26babe11fde8cf9881aa2bfd2613e35a4d5c8142a08b6b1616。

平台最新提交完整本地整轮1070通过、0失败、1项原条件跳过。客户端10项License／更新专项通过，完整核心460、原生99及18项既有ignored已按最终代码复验。客户端[Actions 42456880746](https://github.com/wlaowu/video-publisher-desktop/actions/runs/42456880746)对应5cf68cafdd5ef76bf87628ae098281eaa2f56ec8，云端工程门禁进行中。完整包704项输入与该提交逐项一致，零漂移。

本机候选上传约18MiB后因传输慢主动结束，远端暂存已清理，正式候选及稳定索引均未改动。交付改用云端同提交生成的签名候选，完成后再接收更新源。证据保存在本轮remote-final.json、migration-progress.log、remote-backup.json、package-source-alignment.json及相关GitHub运行。

## 云端工程门禁与制品接收

客户端42456880746的工程门禁全部成功，包含621项完整UI、460核心、99原生及42项Node，18项既有外部条件ignored保留。门禁用时78分53秒，后续构建触及90分钟作业时限，原作业取消，发布未执行。

[恢复构建42462725672](https://github.com/wlaowu/video-publisher-desktop/actions/runs/42462725672)已成功。恢复工作流b7a03ed验证原门禁及应用/测试零变更后签出5cf68cafdd5ef76bf87628ae098281eaa2f56ec8，重新构建、签名和发布。15项实际守卫案例验证来源、成功门禁和源码边界。恢复步骤复用原回归证据，未将跳过重跑记为新增通过。后续普通作业时限调整至120分钟。

联网包为 `artifacts/license-import-20261108/ci-candidate/Video-Publisher_0.1.5_x64_online.exe`，280104255字节，SHA256为502ed3f6ee6d2e6d30fe3644310988ba7f7fa8d0704d9f4f4d193a208e223b45。704项实际源码输入与本地已验完整包逐项一致，源码HEAD均为5cf68ca。下载云端归档及真实HTTPS全部包体后分别调用实际EXE验签，版本、正式应用身份、大小、摘要和版本绑定签名全部通过。

候选已于16:51上传，manifest摘要748db8b2730c3638ad07c2fae84a34d34b9c49c63ab03b119edb14edfba325cc。16:54再次核对远端bb7457c、443运行文件、schema38、新激活认证入口及合同摘要一致。稳定索引原为204，后续晋升按本次用户明确的软件更新同步授权执行。Windows实际安装与用户文件激活继续由用户验收。

## 17:00 稳定更新与交付结论

首次稳定晋升42465022667因工作流缺少npm ci而在加载fflate依赖时失败，尚未调用远端接收器。提交0f6cefcf2f77a28aba04d435c438c8f9373c10de补齐锁文件依赖安装和普通候选120分钟时限，同一已验证候选重试。[稳定晋升42465154270](https://github.com/wlaowu/video-publisher-desktop/actions/runs/42465154270)全部成功。

17:00实际稳定入口返回HTTP200和0.1.5，索引字节SHA256为748db8b2730c3638ad07c2fae84a34d34b9c49c63ab03b119edb14edfba325cc，与候选一致。用该索引及从公网完整读取的280104255字节安装器，再次通过真实EXE验证产品、版本、大小、SHA256及版本绑定签名。收据见本轮stable-final.json、https-verification.json、ci-candidate-receipt.json及Actions日志。此前失败和修正证据持续保留。

工程侧源码、隔离验证、远端运行、数据库和稳定更新交付完成。实际Windows安装升级、文件选择及用户真实Publisher LIC激活待用户验收。Windows Authenticode仍为NotSigned，更新版本绑定签名已通过。当前用户继续使用正式版独立数据。

用户可从登录页“软件更新”或“应用设置 → 关于”检查0.1.5。安装后在“账号与授权”选择平台签发的Publisher LIC，点击“导入并激活”，核对权限、到期时间及资源库。失败保留原文件，重复导入核对原结果。首次安装也可使用[已验证联网安装包](https://43.128.202.6/publisher/desktop/releases/0.1.5/502ed3f6ee6d2e6d30fe3644310988ba7f7fa8d0704d9f4f4d193a208e223b45/Video-Publisher_0.1.5_x64_online.exe)，已有完整离线包继续保存在本机本轮目录。
