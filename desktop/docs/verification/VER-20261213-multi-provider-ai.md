# PM-20261213-007 多厂商 AI 第一阶段验收

2026-12-13 开工，2026-12-14 完成验收。分支为 `feat/monorepo-release-2.0`，HEAD 为 `ec713bf2cf56ed8ce1da24c9ddb432b4617450ce`。Windows 原生验证位于 `F:\vbyt-ai-channels-20261213\desktop`。开工逐文件摘要与本轮源码摘要分别为 `desktop/artifacts/PM-20261213-007/dirty-before.tsv` 和同目录的 `verified-source.sha256`。

## 门禁实测

| 门禁                                                                | 结果                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------- |
| 仓根 `npm run check:contracts`                                      | 7 组共享夹具逐字节一致                                  |
| Linux 桌面 `format:check`、`check:docs`、`build:web`                | 全部通过                                                |
| Linux 桌面 `npm test`                                               | 64 通过，0 失败，0 跳过                                 |
| Linux Playwright 服务连接、YouTube 工作区、资源自动化和付费回执专项 | 114 通过，0 失败                                        |
| Windows 原生 `format:rust:check`、`check:rust`、`lint:rust`         | 全部通过                                                |
| Windows 原生 `test:rust`                                            | 核心 627 通过，原生壳 131 通过，0 失败，20 项原有忽略。 |

## 新增覆盖

- 2.0 旧设置缺字段时回退为双托管。配置保持双通道独立，允许同厂商共享。跨厂商或根地址需新密钥。Vault 写入失败时保留旧设置。快照和契约均拒绝回显 Key。
- 五个自定义预设使用本地模拟适配。覆盖方舟接入点和受限模型列表、硅基流动斜线模型名、DeepSeek 视觉与纯文本、英文与繁中文案及结构校验。
- 托管轮换后第一条生成使用新 Key。双自定义时模型接入授权请求为零，只读预检的生成 POST 为零。账号切换后的迟到结果不能写入旧工作区。历史 Publisher 结算地址在只读请求前拦截。
- 拒答、坏 JSON 和断流均保留可核对请求身份。回环 HTTP 验证 Chat 文字和图片编码脱敏、上游请求号落盘以及续跑防重发。
- 保留现有服务连接界面。自定义封面生成协议与双卡界面属于第二阶段。测试使用合成账号、回包及上传检查点。

门禁输出位于 `desktop/artifacts/PM-20261213-007/`。[WORK](../worklog/WORK-20261213-multi-provider-ai.md) · [台账](../project/tasks.md) · [收尾日报](../project/daily/2026-12/2026-12-14.md)
