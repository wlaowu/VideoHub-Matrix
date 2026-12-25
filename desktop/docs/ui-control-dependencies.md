# 控件依赖与来源

2026-12-11（PM-20261211-001）起，桌面端（`apps/web` 与 `apps/local-ai`）全面迁移至自包含 `shadcn/ui` 组件体系（`Tailwind CSS v4` + `@radix-ui/*` 无头原语 + `class-variance-authority` + `clsx` + `tailwind-merge`），移除 `react-aria-components`，继续保留 `@internationalized/date` 的纯 `YYYY-MM-DD` 无时区日历运算。自有视觉继续由 Publisher 皇家蓝 token 驱动，业务状态仍由原页面和 hooks 管理。入口见[公共组件](ui-components.md)，实施见[WORK](worklog/WORK-20261211-shadcn-ui-migration.md)（历史初版记录见[2026-11-02 WORK](worklog/WORK-20261102-custom-controls.md)）。

| 直接依赖                        | 固定版本 | package-lock SRI（SHA-512）                                                                       | 许可证     |
| ------------------------------- | -------- | ------------------------------------------------------------------------------------------------- | ---------- |
| `@radix-ui/react-checkbox`      | 1.4.4    | `sha512-ag1tPzdksOkmsmcCrR1Id8n+8eU59GzSguLT9WjT8DEobgCI5t2f3RS8rsZ4buQnRXRx2+Jttgwc+9uf0rlwXQ==` | MIT        |
| `@radix-ui/react-dialog`        | 1.3.4    | `sha512-Fr9dJRSQRE/gz1v3z54V0IaUMumfkAPfK/fMuhMyp7/xIuhZHWuTKZg+8km2wb69OtsjRnkCoPRai59fe9gaSQ==` | MIT        |
| `@radix-ui/react-dropdown-menu` | 2.2.4    | `sha512-xk5mIZsQS/pA6dDcI3DVLGpG0TsIll5+kEClUguESriYU3Gx01oLImX8kVTiERf0uPwZuEbFhkxlHyGs/LLlng==` | MIT        |
| `@radix-ui/react-popover`       | 1.3.4    | `sha512-CatPkTTKHcP594AIOZbnZlNItvsCJNpunlF5pJkywZ7LIpkX7cRbBMoaZHBMnHLTsjdGf4hzfKzq2TZBDwFGpA==` | MIT        |
| `@radix-ui/react-radio-group`   | 1.5.4    | `sha512-ebwSk6Qgj2kFkn9BMwebVR2oVsSd3WJ1f0BEHSVDnaJyZVrh9WIW+sTSzLjGJNNbLqeLo5IEY6SsMq4ANRRkPA==` | MIT        |
| `@radix-ui/react-select`        | 2.4.4    | `sha512-TYmbtyBrLuqYojfMNf3T0Fk8cF/VldATC0SyHx/TLgcrjPEiH+crdEBW+ZUOBkFFP7LLeinK37Ck71CSJ8ZibQ==` | MIT        |
| `@radix-ui/react-slot`          | 1.5.3    | `sha512-PUCzX7PM79VFt+jMLiZGZc6zUYrslrWvUt6aqDZJmH8/5Jlt4rio6ctY7IReD3Uyjn8wW11xorBuwX8bvbxL1Q==` | MIT        |
| `@radix-ui/react-switch`        | 1.4.4    | `sha512-KreHbPu1hSLCgtyOPtOz5ZncgNxFMpc7UqUcFtnSM2Jnh1PvauTzPUH6QBXRJO+gsQcYExrcEib42PNt/jl1fA==` | MIT        |
| `@radix-ui/react-tabs`          | 1.2.4    | `sha512-1L51LJC48PLr4B31EUrdAIW0DeR1zsCujrpLzgJFai2OePAd+kflwiHgLB+2f71By87Y7B67BxK6ImFv3C/VkA==` | MIT        |
| `@radix-ui/react-tooltip`       | 1.4.4    | `sha512-GnfWp39eyaOShw1BqXFOmzu6fxslVewKYyBE8oklqI/5VUf6qiq2RQVw3m9JUMOf/pZRuG5JL8wwBotBf0JqYA==` | MIT        |
| `class-variance-authority`      | 0.7.1    | `sha512-Ka+9Trutv7G8M6WT6SeiRWz792K5qEqIGEGzXKhAE6xOWAY6pPH8U+9IY3oCMv6kqTmLsv7Xh/2w2RigkePMsg==` | Apache-2.0 |
| `clsx`                          | 2.1.1    | `sha512-eYm0QWBtUrBWZWG0d386OGAw16Z995PiOVo2B7bjWSbHedGl5e0ZWaq65kOGgUSNesEIDkB9ISbTg/JK9dhCZA==` | MIT        |
| `tailwind-merge`                | 3.7.3    | `sha512-mso1nJGehpi+6B8vjy21KqSBRiH07O2gTohSaf7TjbNTYRtT8CHqKJ+6IykDEhfE8e1UpKX7Cx5WjL3QI7jbrQ==` | MIT        |
| `tailwindcss`（dev）            | 4.3.5    | `sha512-FcQk9BuffmEHJP2G0XmB2SplU1aLTI7j07Kunk+U74Ny+XiWOtzXz9aujFZ/avntw1e2cOv/3PkgzflQ7gX2vQ==` | MIT        |
| `@tailwindcss/vite`（dev）      | 4.3.5    | `sha512-BCNiY0a1ZjdOHVqw7kyb7U72BwfMF3dfUuN+tQsLWky/J5JOI/r7abibglXfygrZhVO/3u3V+E25kkKTeMkXaQ==` | MIT        |
| `@internationalized/date`       | 3.12.4   | `sha512-M1dEn4c1U1HsSlaVR8upZtSqvXrTkHDfv18H01uCSJyjVLDxnBR38v/fMxecmlwXKR4i9HeZcmgQAPE6A+aGJQ==` | Apache-2.0 |

来源为 [Radix Primitives](https://github.com/radix-ui/primitives)、[shadcn/ui](https://ui.shadcn.com)、[Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) 与 [Adobe Internationalized Date](https://github.com/adobe/react-spectrum)。精确传递依赖、来源和 SRI 由本项目 `package-lock.json` 冻结；许可证原文保存在 [Radix / shadcn / Tailwind MIT](../tools/licenses/Radix-Shadcn-Tailwind-MIT.txt)、[class-variance-authority Apache-2.0](../tools/licenses/Class-Variance-Authority-Apache-2.0.txt) 和 [internationalized date](../tools/licenses/Internationalized-Date-Apache-2.0.txt)（历史 [React Aria 许可证](../tools/licenses/React-Aria-Apache-2.0.txt) 归档保留以维持旧记录链接）。未修改第三方源码。

所有 `@radix-ui/*` 原语包在 `package-lock.json` 中去重共享单一 `@radix-ui/react-dismissable-layer` 与 `@radix-ui/react-focus-scope` 实例，防止菜单触发模态框时重复锁死 `document.body.style.pointerEvents`。`DialogContent` 通过 `PortalContainerContext` 向内嵌 `SelectContent`、`PopoverContent`、`DropdownMenuContent`、`TooltipContent` 提供所属 `<dialog open>` 门户容器，确保模态框内浮层不被焦点陷阱或 `aria-hidden` 隔离。升级依赖时必须同时核验 `npm ls @radix-ui/react-dismissable-layer @radix-ui/react-focus-scope` 单例去重，并复验内嵌菜单、日历、`Esc`、`Tab`、焦点归还与忙态关闭。
