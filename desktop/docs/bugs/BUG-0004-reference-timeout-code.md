# BUG-0004 参考帧超时错误码不等价

状态：closed；PM-20261030-001；2026-10-30。

源码对照发现：原 Worker 将 subprocess.TimeoutExpired 记为 step_timeout；新通用进程适配返回 tool_timeout，参考帧调用没有转换，导致任务记录与原错误分类不同。

修复在 NativeMedia 的参考帧适配处将本机工具超时转换为原步骤超时及原文案，其他错误保持原分类。任务核心新增下载完成→参考帧超时→保留视频→继续只重做未完成步骤的案例。

标记 fixed 后，本次 70 核心 + 21 原生全量通过；`reference_timeout_preserves_download_and_resumes_only_unfinished_steps` 确认阶段/错误码/文件和调用次数，原生进程超时及真实 FFmpeg 参考帧测试也通过，改为 closed。未声称真实超长视频等待 90 秒验证。见 [VER-0006](../verification/VER-0006-local-ai.md)。
