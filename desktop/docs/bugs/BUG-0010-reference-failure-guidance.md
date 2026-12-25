# BUG-0010 参考提取失败遗漏手动图片指引

状态：closed；PM-20261030-001；2026-10-30。

实际 Windows 文件选择器导入 1 秒合成视频及手动参考图后，执行“从视频提取参考”，固定第 5 秒取帧失败。原 `providers.extract_reference` 对 FFmpeg 非零退出和无输出统一提示“无法从该视频获取参考画面，请手动选择参考图。”，迁移版非零退出错误沿用下载通用提示，丢失原恢复指引。

失败证据：`artifacts/native-desktop/0d70887280194be3916008c34ccd5f88/inspection-complete.json`、同目录隔离 SQLite 和截图。原取帧位置保持不变；修复限定参考图适配的失败转换，暂停和超时仍分别保留原分类。先增加真实短视频回归再修改实现。

短视频真实 FFmpeg 回归先失败（tool_failed 与预期 reference_failed 不同），随后只在参考图适配处转换非零退出。原 5 秒取帧、90 秒超时、手动图片保留及暂停语义不变，正在复验。

修复后工作区全量 86 核心 + 27 原生通过，新增 `short_video_reference_keeps_imported_image_and_original_guidance` 验证真实短视频失败分类/原文案、无假输出、手动图片字节不变及暂停分类。已有 6 秒视频取帧成功测试同时通过，Clippy 通过，改为 closed。
