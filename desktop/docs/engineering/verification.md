# 按影响选择验证

用户指定的门禁、平台、覆盖与通过标准全部执行。未指定时按下表叠加受影响的层，风险取决于行为和影响范围。可先跑专项定位，再按交付范围复验。命令从仓根运行，桌面脚本定义见 [package.json](../../package.json)。

| 改动                             | 验证范围                                                                                                                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 纯文档                           | `npm --prefix desktop run check:docs` 和 `npm --prefix desktop run format:check`，复核链接及换行。仓根、服务端文档另查各自的链接和格式                                        |
| 脚本、数据校验、前端             | 桌面格式检查、`npm --prefix desktop test` 和相应的 `build:web`、`build:ai`。两个应用共用的改动执行 `npm --prefix desktop run build`                                           |
| 页面和交互                       | 构建、相关 Playwright 行为回归及[视觉检查](../ui-guide/plan-b.md)。公共控件、导航、工作流或跨页变化跑无筛选 `npm --prefix desktop run test:ui`。独立 AI 界面另有 `test:ui:ai` |
| Rust 与原生能力                  | 对改动模块补专项回归，核心规则在 Linux 验证，Windows 执行原生四项。涉及窗口、进程、磁盘、工具参数时核实真实对应能力                                                           |
| API、资源目录、夹具、兼容或依赖  | `npm run check:contracts` 检查七组共享文件，复核冻结基线和双端受影响行为。跨端同时遵守服务端规则                                                                              |
| 计费、权限、迁移、任务恢复与发布 | 叠加[业务不变量](invariants.md)的成功、拒绝、中断、并发、恢复和重开场景，执行受影响端完整门禁。真实付费、上传和发布按授权单列                                                 |

仓根 `npm run format:check` 只覆盖服务端。`npm run test:desktop` 只委派 Node 测试、文档和格式检查。`npm run check:all` 也未覆盖桌面构建、Rust 和 Playwright。

## Rust 命令

Linux 只排除 Windows 壳。使用本项目包装器，不共享 Windows 的 target 和依赖目录。

```sh
node desktop/scripts/cargo.mjs fmt --all --check
node desktop/scripts/cargo.mjs check --locked --workspace --exclude VideoBuddy-YouTube --all-targets
node desktop/scripts/cargo.mjs clippy --locked --workspace --exclude VideoBuddy-YouTube --all-targets -- -D warnings
node desktop/scripts/cargo.mjs test --locked --workspace --exclude VideoBuddy-YouTube
```

Windows 原生 MSVC 工作树在仓根逐项运行，核对输入与验收版本一致。

```powershell
npm.cmd --prefix desktop run format:rust:check
npm.cmd --prefix desktop run check:rust
npm.cmd --prefix desktop run lint:rust
npm.cmd --prefix desktop run test:rust
```

## 冻结基线与验收结论

七组一致性检查比较两端。另用已验收原件逐字节复核冻结基线，防止双端同时漂移。下列 Bash 命令可从本仓历史重建 PM-20261214-011 的 34 项 SHA-256 清单。授权升级时另存新版本和依据，保留旧基线。浅克隆缺少该提交时使用已归档的可信清单，不用待验内容生成期望值。

```bash
set -euo pipefail
base=84ffb3ca023c0331fa09741c9678739f8765bbb7
files=$(git ls-tree -r --name-only "$base" -- desktop/contracts/fixtures server/contracts/fixtures \
  desktop/Cargo.lock desktop/Cargo.toml desktop/crates/{app-core,desktop-shell}/Cargo.toml)
test "$(printf '%s\n' "$files" | wc -l)" -eq 34
while IFS= read -r file; do
  digest=$(git show "$base:$file" | sha256sum)
  printf '%s  %s\n' "${digest%% *}" "$file"
done <<< "$files" | sha256sum --check -
```

记录命令、平台、输入版本、退出状态和实际通过、失败、跳过及重试情况。专项通过和构建成功各自只覆盖所测范围。模拟桥证明界面行为，真实 WebView2、系统缩放、磁盘和网络分别验证。保留失败证据，修正后复跑。共享文件变化时标清隔离副本与合并结果。
