# 开发工程交付清单

- 根目录：F:/video-publisher-desktop。
- 启动：npm.cmd run dev；本机依赖已就绪。
- 源码：apps/web、apps/local-ai、crates/app-core、crates/desktop-shell、contracts；当前业务迁移仍在验收，见 [台账](../project/tasks.md)。
- 工程：package.json、package-lock.json、Cargo.toml、Cargo.lock、scripts、tests、格式及 Git 忽略配置。
- 规范：AGENTS.md、engineering-standards.md、架构/开发/Rust/UI 规则。
- 文档：产品、项目/日报、功能、缺陷、ADR、集成、验收、工作日志、交付、发布更新、迁移与样例分类和模板。
- 防回归：18 项来源非业务缺陷摘要，模板自身编码/缓存修复记录，适用措施与未接入范围分开。
- 身份：source-provenance.json 和 source-manifest.json 保留模板历史来源/交付摘要；业务来源见 [冻结基线](../migration/origin-baseline.json)，当前逐文件摘要由 scripts/migration-evidence.mjs 写入 artifacts/migration，准确索引见 WORK/VER。
- 验收：模板历史见 [BASELINE](../verification/BASELINE.md)，当前迁移见 [VER-0007](../verification/VER-0007-equivalence-audit.md) 和 [剩余门槛](../verification/migration-remaining-gates.md)；大型证据位于 artifacts，需另行保管。
- 非源码：node_modules、target、dist、artifacts、gen 和测试输出属于本机依赖/缓存/证据，不复制为源码。
- 不包含：EXE 交付、安装器、自动更新、签名、真实用户数据与授权；不随迁移增加定时发布、积分支付、预算管理等来源未实现业务。
