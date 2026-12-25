# 批次文案展开挤压资源标题

PM-20261106-005 / FEAT-0002，关联PM-20261104-001，2026-11-07，Codex，P1，fixed，源码和隔离验证完成，实际窗口视觉待验。

用户截图显示确认清单展开文案后，标题被压成竖排，编辑区位于同一横排，内部版本号及资料记录挤占首屏。原父级为Flex，展开区的grid-column跨列属性失效。

接收并行Grid布局修正，展开区独占整行。随后将标题、正文、话题与关键词编辑放在资料记录前，原资料与处理记录按需展开，文案与费用采用实际业务状态，版本号留在原数据及诊断层。工作面采用主题surface，内部说明与字段采用单一间距。

隔离batch-proof仅将父级display恢复成Flex，两主题均复现编辑区556px而整行要求至少852px，覆盖用户截图的问题。复现覆盖有独立SHA说明，实际工作区采用Grid。最新delivery-batch的三项通过，包含原编辑/保存/重新处理/重新确认链路及浅深2560/1280/760/608宽度，标题宽度超过所在行一半，编辑区跨整行，操作区可达。

证据根artifacts/ui-polish-20261107-0005，用户截图为user-batch-before.png，复现配置为batch-proof-overlay.json，失败为batch-layout-red.log，修复为delivery-batch.log。首次batch-red在已收到Grid修正后几何通过，原测试关闭后定位旧入口失效，后由原批次工作项按结束态入口修正，历史结果保留。

最终finish-batch.log三项通过，增加1280宽整段资源标题与编辑区同屏截图，浅色review-title-light-1280.png和深色608宽截图已核看。内部版本不渲染、字段先于记录、完整阅读宽度和底部操作可达均有断言。final-check快照的Web与独立AI类型/构建通过；用户业务运行和真实WebView2视觉由各自范围验收。

[WORK](../worklog/WORK-20261106-ui-system-refinement.md) / [验收](../verification/VER-0055-ui-system-refinement.md)
