# PM-20261214-003 资源库双屏失焦

2026-12-14，Codex，P1。核对 2.0 直连资源库失焦空白、回焦与租期行为，范围覆盖桌面前端及 Playwright。分支 `feat/monorepo-release-2.0`，HEAD `ec713bf2cf56ed8ce1da24c9ddb432b4617450ce`。开工工作树逐文件摘要位于 `desktop/artifacts/PM-20261214-003/dirty-before.tsv`。

完成条件为可见失焦保留目录、精选和详情，停止自动轮询，服务端原租期生效，回焦保留有效内容并复验下架。1.0 已有缓存与非缓存用例继续覆盖。运行仓根契约、桌面静态专项和整个资源库 Playwright 专项。

[台账](../project/tasks.md) · [日报](../project/daily/2026-12/2026-12-14.md)

两条新增用例证实原实现在失焦时丢失页面。调整后保留读取器，以窗口激活暂停或恢复自动复验，原租期独立生效。资源库 165 项通过，含旧版缓存与非缓存场景。[验收](../verification/VER-20261214-resource-library-focus.md)
