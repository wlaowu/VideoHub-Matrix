# BUG-0049 统计入口未开放导致整个资源库撤显

PM-20261101-001 / FEAT-0006，2026-11-05，Codex，P1，closed，客户端源码、真实接口及正常运行恢复范围。

17:27当前恢复：用户再次反馈后在正常34380的日志发现实际HTTP401，原403精确修复未覆盖。新增显式只读原生探针复现：同一软件身份目录前后均20条/4778总量，summary带软件凭据仍返回401、协议5/productsVersion1/staging及DEBUG_ACCESS_REQUIRED。将同一精确兼容条件扩展至401/403，保持路由、协议、产品版本、profile和错误码同时匹配；其他真实业务/会话拒绝不降级，诊断仍保留HTTP状态。

新增401核心回归修改前失败，修正后18项资源权限/缓存回归及真实原生探针通过，正常会话凭据与偏好字节不变。全target Clippy通过。用户明确安全关闭旧窗口后，沿npm.cmd run dev重开为43772、17:25:02，EXE为571E437584523229895414EBB20D64B626F0B063BBD26EB475B1D5DCB3704041。真实页面20资源/20封面成功、仅200图片响应、零页面异常，统计只保留局部待更新提示，5条任务身份保持。证据为artifacts/resource-summary-401-20261105，详见[WORK](../worklog/WORK-20261101-resource-library.md)和[VER-0025](../verification/VER-0025-resource-library.md)。平台统计接口的运行发布仍属原数量概览事项，当前不部署平台、不把待更新显示成数字0。

以下为先前403复现和执行计划，保留当时状态。

用户截图显示资源库服务尚未就绪，所有卡片消失。当前真实客户端原目录读取成功20条/4778总量，新增summary读取失败resource_unavailable_denied；公开旧网关对summary返回403/DEBUG_ACCESS_REQUIRED。客户端已加载resource_summary_v1，而运行平台镜像仍没有summary模块。

新增可选入口的未开放拒绝被当作整个资源域失权，useResourceQuery调用共用denied回调撤显。需区分这个精确兼容场景与真实会话/业务权限拒绝，统计拒绝时清除统计内容并保留明确的不可用提示，不吞HTTP状态；目录、原会话及其他401/403保护保持。

真实只读复现命令为node artifacts/resource-read-regression-20261105/probe-native.mjs summary，summary-native-red.log失败；同脚本默认videos成功。首次脚本表达式转义失败留于native-red.log，不作为有效复现。源码dirty身份归同目录before.json，原窗口PID16828，后台重启/平台切换须安全核对，不改用户数据和活动任务。

排名假设：统计拒绝传播最吻合上述差异；原目录整体失败与独立原目录成功矛盾；软件权限或网络全局失效与同身份成功矛盾。下一步将真实403响应注入原Rust读取路径和UI失败链路，先失败后修正，再复验真实入口与可见页面。
