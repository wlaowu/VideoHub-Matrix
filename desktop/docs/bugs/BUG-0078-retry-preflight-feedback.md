# BUG-0078 重试旧错误与上传前置检查

2026-11-08 18:41，PM-20261104-001／FEAT-0007，关联FEAT-0012、FEAT-0014，Codex，P1，fixed，定向验证通过，完整回归接续。

批次手动重试已被接受，成员为pending且在manual_retry清单内，原Job仍为error。当前前端合并函数优先返回Job的旧失败，等待重试再次显示历史AI错误。使用实际automationBatchProgress的内存回放得到attention及旧错误，断言失败，红例已复现。

任务上传入口保存草稿后直接打开确认框，Rust到真正入队时才检查文字确认指纹，导致已知缺项在确认弹框内才出现。素材检查仅以cleanup_approval是否存在判断文字就绪，缺少当前指纹核对。

修复范围为等待重试/当前执行/历史失败分层、AI检测结果与检测时间、统一只读发布预检及恢复入口。现有上传断点、原AI请求和确认条件参加回归。真实号池恢复已由用户操作，平台HTTP合同沿用当前版本。

完成条件和代码身份见[WORK](../worklog/WORK-20261108-retry-preflight.md)。

本轮回归和待验边界见[VER-0076](../verification/VER-0076-retry-preflight.md)。

## 2026-11-09 工程关闭

fixed后已完成针对性验证及固定源码完整门禁，状态closed。统一0.1.8采用99f6f42，完整477核心、100原生、49Node及642UI通过，18项既有外部条件ignored单列。原红例和修复过程保留，更新接收与用户实际Windows验收分别见[VER-0076](../verification/VER-0076-retry-preflight.md)。历史0.1.6记录属于过程版本，最终交付统一为0.1.8。
