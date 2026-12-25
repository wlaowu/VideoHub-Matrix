# VER-0001 原版隔离验证基线

日期：2026-10-30，北京时间；PM-20261030-001；[WORK](../worklog/WORK-20261030-business-migration.md)。

## 身份与环境

来源 [71 文件冻结摘要](../migration/origin-baseline.json)，包括 V0.5 未提交工作树；没有使用历史 HEAD 代替当前文件身份。测试使用目标 artifacts/origin-tests 下的独立 Python 3.14 环境，安装来源 desktop/requirements.lock.txt 中完整依赖；UI 使用独立 node_modules 和来源 package-lock.json。未改来源代码、锁文件或断言。

## 实际结果

| 检查           | 结果         | 外部证据（不入 Git，需随项目保管）        |
| -------------- | ------------ | ----------------------------------------- |
| 桌面 Python    | 102/102 通过 | artifacts/origin-tests/desktop-tests.txt  |
| 本机 AI Python | 39/39 通过   | artifacts/origin-tests/local-ai-tests.txt |
| DOM            | 15/15 通过   | artifacts/origin-tests/ui-tests.txt       |

共 156 项原版测试通过。测试使用合成身份、模拟上游、本机 HTTP 和临时文件，包括真实 DPAPI、FFmpeg 和素材子进程。没有调用线上生成、Google 授权或上传，没有搬运用户数据。Python 版本不同于来源说明中的 3.12，已列入 [复核清单](../project/migration-review-queue.md)。这些结果仅是旧业务回归基线，不是新 Rust 实现或真实发布验收。

## R-001 补充 Python 3.12 基线

2026-10-30：用户确认后，使用 uv 0.10.9 在项目 artifacts 内安装 CPython 3.12.13，禁注册、禁全局命令链接，创建独立 venv 并安装原 desktop 完整锁定依赖（26 项）。来源只声明 3.12，未留下实际解释器补丁版本，不能声称复现了原部署环境。

命令 `node tests/origin/run-baseline.mjs`；完整报告及日志：`artifacts/origin-tests/baseline-312-2026-10-30T03-05-27.159Z/result.json`。结果为桌面 101 通过、1 项 teardown 错误，本机 AI 39/39、DOM 15/15；不记为全量通过。失败为授权取消用例的临时 app 目录清理 WinError 32，业务断言未报错。原用例单独复验仍失败；诊断中仅主线程存活，3.14 同目录也出现，强制 GC 未解除，一次额外等待 3 秒后通过。诊断改变了 teardown 时机，不计为原测试通过，文件占用根因尚未确定。原源码、锁文件、断言未改；前后 71 源文件与 7 缓存摘要全部一致。

只读审计比较 1,333 个固定样例：210 个日期值随解释器变化，完整 Unicode 遍历另有 27 个大小写折叠和 80 个数字字符差异。按来源声明的 3.12 修正当前 Rust 兼容基线，保留原 3.14 证据，见 [BUG-0012](../bugs/BUG-0012-python-runtime-baseline.md)。新增日期文件 `platform-epoch-python312.json` 含 1,228 值，其中 659 有效；原 `platform-epoch.json` 保留其 3.14 身份。
