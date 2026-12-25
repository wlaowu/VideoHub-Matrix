# BUG-0030 添加第二套Google应用时误要求旧发行配置

2026-11-03，PM-20261031-002 / FEAT-0004 / Codex / P1，closed，源码与隔离/原生存储范围完成针对性验证。

两个账号完整链路样例复现。全新工作区导入应用A并完成首个账号授权，随后保存应用B，原migrate_applications仅检查旧google_account_client槽，误把已保存的现代凭据代次认作缺失，向默认发行配置回退。在客户应用模式中默认配置为空，正常第二账号流程报google_legacy_client_missing。

原始失败在本轮artifacts/google-flow目录的account-flow-second.log，随后修复见account-flow-fourth.log。开工和实际输入身份由[WORK](../worklog/WORK-20261031-google-onboarding.md)记录。

修复改为先通过存储层核对和迁移现代代次、固定版本及历史记录，仅明确缺少旧绑定时读取默认发行配置。其他错误继续按原错误返回。两个独立应用的授权、重开、续期、分块上传中断/恢复、封面与最终可见性回读由同一合成流程覆盖。

扩大回归结果记录如下，真实Google上传证据按实际联验记录。

完整核心178、最新Google44、原生最终55及UI34通过，外部5项按原定义默认忽略。BUG关闭范围为已复现的现代凭据误判，真实Google双账号上传仍待联验。详见[VER-0031](../verification/VER-0031-google-account-flow.md)。
