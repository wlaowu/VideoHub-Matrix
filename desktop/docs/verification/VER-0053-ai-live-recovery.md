# VER-0053 AI真实调用、失败恢复与自动价目

2026-11-06 17:48，新增真实结果见[VER-0056](VER-0056-task-workflow-audit.md)。最新运行平台对截图同输入仍返回报告不一致，BUG-0062真实生成范围重开。本文件17:04及更早fixed/专项通过历史保留，不能继承为当前真实文字流程已恢复。两次图片与短片下载有独立成功证据，本轮产品源码未修复。

17:10收尾补验。22项Node、维护UI/平台Prettier、Rust格式及2927项文档链接通过，见node-final.log、ui-format-final.log、platform-format-final-v2.log、rust-format-final.log及check-docs-final.log。平台15份维护源码与最终测试副本相符，7份运行文件与候选清单相符且healthy。桌面PID3376的执行SHA54cda5e5d618与成功构建一致，5197当前模块HTTP200并含新状态。身份归final-source-identity.json、final-platform-identity.json及final-runtime-identity.json。平台HEAD被其他会话合并后改变，维护字节仍相同，未将HEAD代替运行身份。

## 2026-11-06 17:04 新增失败样本与成本保护

PM-20261106-003 / BUG-0062，fixed，用户真实生成效果待验。[WORK](../worklog/WORK-20261106-ai-live-recovery.md)和[缺陷](../bugs/BUG-0062-cleanup-validation-and-token-retry.md)分别记录授权、两种实际根因及修正。原有通过记录不继承为当前实际样本恢复。

| 检查                | 结果                                       | 证据目录内文件                                                               |
| ------------------- | ------------------------------------------ | ---------------------------------------------------------------------------- |
| 核心                | 375通过                                    | core-last.log                                                                |
| 原生                | 70通过、13项真实环境测试默认忽略           | native-serial-final.log                                                      |
| 平台相关            | 137通过                                    | platform-related-final-v4.log                                                |
| 真实PostgreSQL      | 隔离库1项通过，覆盖复用、Token及限额       | pg-final-v4.log                                                              |
| 相关UI              | 92通过，原有业务断言保留                   | ../points-reconciliation-pagination-20261106/ui-related-final-v10.log        |
| 类型、Web、Rust检查 | 通过                                       | ../points-reconciliation-pagination-20261106/build-last.log、clippy-last.log |
| 完整平台尝试        | 916通过/22失败，不标全量通过               | platform-full-v2.log                                                         |
| 本机平台加载        | a1ad7bbb35bb，健康且逐文件相符             | switch-local-platform-v7.log                                                 |
| 桌面加载            | PID3376，执行SHA54cda5e5d618与成功构建一致 | native-build-delivery.log、final-runtime-identity.json                       |

证据根为artifacts/generation-failure-20261106。完整平台19项缺Nginx/制品环境、3项为其他资源预算断言，未改断言。相关回归缺Go路径的2项补足后通过。相同时间戳前驱测试先失败再修复通过；原生并行有5秒超时，未改时限，串行通过。中间失败均保留。

本轮唯一授权真实合成调用失败0积分、7023Token，之后没有追加真实AI。新实际模型结果待用户复测。新缓存后继新增Token0、原Token保留，可用后继收费一次；同配置/校验版本24小时3次连续失败阻断，未知原号核对。新版本有独立预算，旧账务保留。[版本4接收及回退](../integration/publisher-cleanup-projection-v1.md)。

已读取合成积分中心深色1280、共享分页深色1280及文案库浅色608截图，只证明浏览器布局。13份维护UI与固定输入SHA一致，187份Rust/契约收尾身份未晚于对应验证。普通窗口点击、Windows缩放和新AI效果仍待用户。本轮只加载本机服务，远端生产未发布。

2026-11-06，PM-20261106-003，关联PM-20261104-009 / FEAT-0011、FEAT-0012。实现与隔离验证完成，完整UI二轮通过，最终后台已重载，用户视觉验收单列。过程见[WORK](../worklog/WORK-20261106-ai-live-recovery.md)。

## 源码与边界

工作树dev，HEAD a4ad30ad4ec08769024e07596709bac16deb2cbc，未提交。证据根为artifacts/ai-live-recovery-20261106-132119，before.json逐文件保留705份输入身份，维护新增边界有before-pricing/before-deleted-task/before-task-scope。final-delivery-identity.json标识22份维护源码，前端固定source-ui-last，Rust包装器使用本项目target。共享导航的14:18增量与WorkspaceAccount禁用保持，没有覆盖其他会话改动。

本轮修复导航操作提示生命周期、文字失败单一反馈及显式重试、来源频道主页别名、自动读取价格和新任务独立请求绑定。用户后续要求取消旧任务影响，新任务草稿按Job ID形成指纹并在发起前事务绑定，读取只认本任务绑定，同任务修改/未知仍核对原请求；删除后新建任务拥有新请求。相同任务的模板调整仍可复用已完成AI结果。已删除任务旧草稿不再作为新任务的回退入口。旧schema请求绕过发布计费的运行分支已移除，现有存储格式可打开，账务按平台记录。

## 真实调用与账务

初期试算实测成功覆盖基础/增强文本、统一v2及800×800头像。统一v3首次真实结果遗漏非www来源主页，保留原失败证据；修复的prompt5与双方主页别名校验通过后，来源名称和链接均替换为真实目标频道，草稿ready并落盘回读。

用户切换正式计费后，真实ai/quote返回403 PUBLISHER_KEY_REQUIRED。只读核对确认当时Key存在、启用、格式正确，未绑定发布账号。用户随后签发并导入专用Key，已核对绑定正确。此前试算成功的结论不能移用于该故障，本轮保留这一实际失败及更正。

formal-billing-receipts.json保留3次成功回执。文案1积分、头像5积分及任务隔离后的文案1积分，均为live、succeeded、resultAvailable=true，共7积分。结果为隔离合成故事，使用当时用户当前加密Key与软件会话，未覆盖用户素材。头像800×800、157485字节，已实际解码及查看图像。文案报告包含名称及非www来源主页的对应替换。未进行真实Google上传或付款。

## 工程验证

- 最终374项核心测试通过。新用例覆盖任务间相同来源隔离、已删除任务不锁新任务、同任务未知输入变更保护、模板结果复用、旧schema采用当前计费、报价自动刷新、受理前拒绝与受理后未知。
- 70项原生测试串行通过，13项显式真实环境测试默认忽略。真实模型另由用户授权的opt-in入口执行。首次并行原生运行出现5秒进程时限失败，原日志保留，串行完整重跑通过，没有修改时限或跳过用例。
- Web/AI构建、22项Node、7项独立AI界面通过。Rust check与Clippy通过，格式及文档检查在最终记录中补记。
- 固定前端第一轮完整UI尚在收尾，其中新增无回执用例夹具重复打开已打开的详情，导致该用例超时。修正为预装无回执再进入详情后，59项专项全部通过，完整二轮483项通过，ui-all-final.log保留最终结果，未删除断言。
- 原始导航红例expected0/received1，重复反馈红例expected1/received2，以及主页别名2项红例均保留。测试夹具失败和产品失败分开记录。

## 本地平台接收

提供方源码为/opt/videobuddy-platform，仅cleanup-v3主页身份校验改变，合同形状保持v3。维护记录为该仓docs/design/publisher-source-homepage-alias-20261106.md。源挂载54项、候选61项、实际PG通过，前后备份均实际恢复并核对schema33/123表、身份、权限及业务DML。

本地运行镜像为sha256:e4f26d9799ec551cbdda30e739daa619ed32f4e8ff352d160637c50e78cef329，父镜像为sha256:2465055fdff2f07bc49ff994ae3164b0207cce9410423133a33d86790765b0f9。实际cleanup-v3源码SHA256为1d872fcd3c495e547d62a16fc2dc9da716bba3fd6295659c73dac0f1ca28130c。只重建本地platform服务，应用挂载和其他组件保持原归属，verifyRelease通过，未远程部署。

## 普通桌面加载与限制

用户明确安全停止并关闭窗口后，npm.cmd run dev重新编译并运行。14:42:30正常PID11516启动，路径F:/video-publisher-desktop/target/debug/video-publisher-desktop.exe，SHA256为827d35e75461297d587420c8038143bcc176804799803b45392d431a28cc46d9，Vite仅回环5197。实际进程、构建日志、原生真实生成和磁盘读回分别验证。

电脑控制工具因无法可靠确认浏览器当前URL停止，随后未用其他电脑工具绕过。普通桌面本轮视觉交互未验，浏览器截图不能代替该项。用户已导入专用Key，本轮未代签发Key或调整积分。正确服务端入口位于视频发布/积分与流水的客户积分抽屉底部，先前入口说明遗漏层级已纠正。

## 后续验收

完整UI二轮483项通过。随后其他会话更新积分分页和文案素材库，保留新字节并补验Web构建及64项专项，source-merged与merged-source-identity.json独立记录，不将483项旧冻结验证转给并行新增功能。维护源码Prettier、Rust格式与文档链接通过。用户可在新版桌面新任务上直接执行文字清理和图片生成，用户素材质量与普通WebView2视觉由实际操作验收，故障时保留原请求与就地反馈。

## 2026-11-06 14:58 最后复用边界

补验发现自动批次已准备好的草稿接手时会被任务作用域重建，已新增先红后绿用例并优先复用同任务绑定的相同输入/配置。当前374核心、check及Clippy通过，不产生第二次生成。用户再次明确安全停止关闭窗口，最终重载由dev-delivery.log及runtime-delivery.json核对，首轮PID11516已退出。

## 最终交付结果

最终374核心、70原生串行、check/Clippy和格式检查通过。483项完整界面二轮通过，随后并行共享UI合并字节的64项专项及Web构建通过，独立AI构建/7项UI与22项Node通过。文档检查通过。完整回归字节、并行合并补验字节和当前维护字节分别冻结；64项并行补验包含本轮自动价格与失败恢复，不代替其他工作项全量验收。

正常最终PID45612，启动2026-11-06T14:58:50.5210180+08:00，执行文件SHA256为d1e1058b3328f48dd3d340ac3513f21f83572d29252849e8d915d142721bdced，通过npm.cmd run dev运行，回环5197。当前专用Key只读再核对仍为启用且绑定正确。真实生成3次，共结算7积分，素材与回执已保存。最后复用修正没有新增付费调用。

用户提供的现有任务未由本轮删除，旧任务影响通过作用域和运行分支修复；普通原生窗口视觉仍待用户验收，电脑工具URL限制已记录。

15:01最初核对发现共享测试变化，随后SourceCleanupTask、AI清理失败分类及平台业务错误文案也出现并行增量。concurrent-test-drift.json保存当时差异，后续cargo check通过。未覆盖这些增量，也不将本轮旧字节结果转给它们。当前正常编译交付版本仍由runtime-delivery与final-delivery-identity标识，用户后续并行改动由对应工作项接续加载。22份已验证维护字节已从可核对原件重建到verified-full，保持完整源码副本以便追溯。

最终verified-full完整副本使用本项目Cargo包装器与固定target重跑核心374项通过，core-frozen-delivery.log保留对应结果。正常开发Vite在并行文案库更新后记录过Tauri异步回调缺失警告，未将运行控制台标为全量无异常；当前普通UI视觉和并行新增功能继续由相应验收范围核对。
