# FIX-0001 迁移共同合成样例

PM-20261030-001；2026-10-30。只使用人工构造的视频、图片、邮箱、令牌和服务回复，不含用户任务、配置、真实账号或授权。来源代码身份见 [冻结基线](../migration/origin-baseline.json)；执行结果见 [VER-0007](../verification/VER-0007-equivalence-audit.md)。

`contracts/fixtures` 保存新旧实现共用的 URL、JSON、提示词/请求指纹、图片像素/JPEG/元数据、频道形象、本机 AI 身份/请求及平台时间样例；各 `tests/origin/generate_*.py` 从冻结源码生成，使用隔离环境 `python -B` 且在导入前设置 dont_write_bytecode。R-001 补测后，当前 Unicode 表及摘要使用来源声明的 Python 3.12 / UCD 15；原 3.14 / UCD 16 证据保留，差异见 BUG-0012。

新增平台时间 1,228 值中 579 有效，其余拒绝；其他 URL/JSON/提示词合计 105 组，图片基准 18 组。共同样例通过只证明列明值，不代表所有格式或真实外部服务通过。原 156 定义对应目标案例见 [迁移矩阵](../migration/business-matrix.json)。

上段平台时间数量为早期 3.14 样例。当前 `platform-epoch-python312.json` 同样 1,228 值，其中 659 有效；两份分别保留，不改历史字节。`pending-cover-python312.json` 另含两组来源真实 SQLite 待定封面检查点，验证重开和未知结果后继续不换请求编号，见 [VER-0009](../verification/VER-0009-confirmed-review-followup.md)。

原生隔离样例位于 `artifacts/native-desktop/<32 位随机标识>` 和 `artifacts/local-ai`；包含真实 SQLite/DPAPI、合成图像视频和受限报告。artifacts 不入 Git，需单独保管；不得把该目录当作用户配置迁移源。清理作为独立操作核对归属，本任务不自动删除未知文件。
