# VER-20270101 · Desktop 最小公共基础层集成验收

## 1. 版本和结论

PM-20270101-002 的 Server 与 Desktop 最小公共基础层已完成实现、端内测试、独立复核和本地合流。

| 项目                 | 结果                                       |
| -------------------- | ------------------------------------------ |
| Server 任务分支      | `3296442b49682b809ad9251c952a5a9d2bdf1914` |
| Desktop 最终任务分支 | `f6b87321563b315e0c49bbe9bba27172b176b294` |
| Desktop 整改提交     | `ba4e49c`、`f6b8732`                       |
| 本地合流提交         | `d5e456d8e10411662a4e91173208713c8e2f6577` |
| 远端 develop         | 已推送                                     |
| 20-24 业务           | 尚未开始                                   |

工程结论为通过。真实 TikHub、PowerTokens、正式费用、Windows 原生业务操作、WebView2、长期运行和生产部署仍待后续业务验收。

## 2. 已完成能力

- 统一错误类别、错误码和前端状态
- 结构化诊断字段脱敏和 JSONL 实际落盘
- Daemon、SQLite、网络、Server、供应商和磁盘分层健康快照
- HTTP 请求策略、超时、Retry-After、断路器和 TikHub 接入
- 任务事件表、Started/Completed 事件和原单关联
- 服务端策略快照、FeatureFlags 投影和环境版本
- 目录可写、临时目录和磁盘空间探针
- 供应商请求、游标、分页和响应校验公共边界
- Recovery 页面读取健康状态、策略版本和公共状态
- TypeScript 健康 schema 强制七个组件键

## 3. 测试和独立复核

### Desktop 会话 5

- app-core 39 项通过
- daemon collection 68 项通过
- daemon pairing 63 项通过
- daemon recovery 10 项、station 6 项、storage 3 项、entry 2 项通过
- Node 122/122
- shared contracts 10 组通过
- UI/架构/构建/格式/Clippy 交付证据通过

### Desktop 会话 8

最终候选 `f6b8732` 独立复核结果：

- foundation、architecture、UI boundaries、collection IPC、discovery、recovery catalog 共 6 组 Node 测试通过
- shared contracts 10 组通过
- Rust 格式检查通过
- RequestPolicy/CircuitBreaker、HealthSnapshot、诊断落盘和 TaskEvent 实际调用链通过静态核对
- SQLite 健康、磁盘空间和七键 schema 复核通过

独立环境的 Cargo 编译和 Rust 运行测试因离线缓存缺少 `rusqlite`，未在本轮重复执行。Windows 原生、WebView2、正式供方和长时运行仍待验证。

### Server 会话 4/7

- Server 代码和专项测试已完成并推送
- 会话 7 完成静态独立复核
- 独立 PostgreSQL/Redis/Temporal/Nest 复测因沙箱禁止本地 socket 未执行，未虚报为通过

### 总控合流

以下合流检查通过：

- `npm run check:contracts`
- `npm run check:architecture`
- `npm run check:data`
- `npm run check:docs`
- `git diff --check`

## 4. 保留限制

- `catalogFallback` 和 `sourceClassification` 当前作为策略状态投影，实际 20-24 行为分支要在对应业务开发中接入。
- 当前没有实现诊断中心页面、诊断包导出、SQLite 备份恢复向导、升级签名、Windows 安装和回滚。
- 当前没有调用真实 TikHub、PowerTokens、R2 或 YouTube。
- PM-002 的工程验收不能替代正式业务验收。

## 5. 下一步

按照总体开发计划进入 01-03.20～01-03.24，顺序保持：

1. 01-03.20 与 01-03.24
2. 01-03.21 与 01-03.22 并行
3. 01-03.23

开始 20-24 前，先为每项业务把公共基础层的错误、健康、请求策略、事件、策略快照和目录证据映射到任务书和验收用例。
