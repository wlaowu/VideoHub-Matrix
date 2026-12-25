# BUG-0044 原视频预填标题误触发覆盖确认

PM-20261105-001 / FEAT-0012，2026-11-05，Codex，P1，closed（源码与隔离浏览器范围）。先fixed并补定向验证，随后固定完整前端91项相关回归通过；原生人工视觉由用户验收。

用户截图为完整沿用模式、原资料待准备、仅资源预填标题，点击应用却提示更新当前发布文案。原判断只要标题非空就要求覆盖确认，将来源占位内容与已编辑发布内容混同。调用链包含PublicationTaskTools与JobEditor的准备/文案动作。

分别核对预填识别、首次应用状态与另一准备入口。真实前端合成任务启用local_workspace_v1和source_metadata_v1，仅保留预填标题。repro-red.log中点击应用出现1个覆盖框，预期0；请求尚未执行，排除重复提交与后台异常。

共享hasPublicationToReplace按当前发布内容判断：完整沿用或原资料加模板首次仅有来源预填标题时直接开始；自写标题、简介、公开话题、后台关键词或已有发布绑定继续要求确认。取消保留草稿。原频道规则与本地手动任务沿原保护。

产物归artifacts/resource-flow-fixes-20261105。targeted-ui.log验证首次应用与编辑保护；最终完整副本、字节及状态沿[VER-0045](../verification/VER-0045-source-metadata-modes.md)和[WORK](../worklog/WORK-20261105-source-metadata-modes.md)。
