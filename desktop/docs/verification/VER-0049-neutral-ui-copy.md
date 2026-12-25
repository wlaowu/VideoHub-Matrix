# VER-0049 界面平台文案清理

2026-11-06 01:01，PM-20261106-001 / FEAT-0002，Codex，本次文案子范围已完成。

## 范围和结果

应用自带文案统一采用视频来源、发布频道和发布平台等称呼。覆盖添加来源弹框、频道授权向导、频道空态、上传进度、过程指标、上传恢复、诊断和内置授权帮助。已有任务的message及历史记录、诊断name在展示边界转换。授权配置通过协议技术地址完成复制与官方跳转，视频标题、简介及频道名称作为用户资料按原文显示。

维护16份源码与测试文件，最终源码与固定副本SHA256逐项相符。首轮69项UI通过、4项失败，向导重复标题已区分v3。其余三项在恢复本次改动前的副本同样失败，对应旧退出入口与旧服务状态措辞，已沿现有账号菜单和模型可见表达修正用例操作，原行为及断言意图继续验证。最终六组相关UI共73项通过，覆盖来源输入、取消、错误留稿、键盘、焦点、授权流程、诊断、历史进度、窄窗、深浅主题和自动批次。

Web构建及Node20项通过，新增两项回归覆盖历史反馈转换以及标题、简介、频道名、URL、业务标识和授权范围的原值。TSX字面量和帮助页文本扫描的未处理品牌文案为0，准确技术地址按协议提供。

真实WebView2已热加载。添加来源弹框通过提示文案、取消及焦点归还检查，局部截图已人工核看。实际快照68处旧反馈转换为0处品牌文字，检查期间1项任务继续运行，页面异常与控制台错误计数均为0。该计数对应检查操作期间。

## 证据与复验

证据根为artifacts/neutral-ui-copy-20261106-004407。before.json保存680份dirty文件身份、分支和HEAD。source-identity-final.json对应16份最终维护字节，source/artifacts/final-gates.json对应Web和73UI，source/artifacts/node.log对应20项Node。baseline/artifacts/ui-baseline.log保留三项原失败，source/artifacts/ui-copy.log保留首轮四项失败。native.json、native-source-copy.png和copy-scan.json分别记录真实窗口、截图和文案扫描。

固定副本使用回环5468端口，基线副本使用5470端口，均为strictPort。运行界面通过原5197入口热加载。相关命令为build:web、npm test和test-ui.mjs指定dialog-detail、google-onboarding、diagnostics、workflow、process-details、resource-automation六份spec。格式和文档检查见[WORK](../worklog/WORK-20261106-neutral-ui-copy.md)末次记录。
