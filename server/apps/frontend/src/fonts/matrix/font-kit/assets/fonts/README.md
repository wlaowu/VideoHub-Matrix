# 离线字体资产

VideoHub 使用 Fira Code SemiBold 600 显示英文、数字和基本 ASCII 标点。中文沿用 Noto Sans SC 可变字重。界面、表单、数值和技术标识经过同一组字体变量，标识符关闭连字。矢量品牌标识和导出图稿独立于界面排版。

## 来源与许可

- [Fira Code 6.2](https://github.com/tonsky/FiraCode/releases/tag/6.2) 使用官方发行包 `firacode@6.2.0` 的 `distr/woff2/FiraCode-SemiBold.woff2`，2026-12-15 补入。只注册这一份静态字形，浏览器对各级英文与数字都选用 SemiBold。限定拉丁字符范围，按原始字号的 97% 排布，保留中文字号和字重。许可见 `fira-code/OFL.txt`。
- [Noto Sans SC](https://github.com/notofonts/noto-cjk/blob/main/Sans/README.md) 使用 Google Fonts v41 的原始 400–700 字重分片，按实际字符加载。许可见 `noto-sans-sc/OFL.txt`。
- 英文常规回退保留 [Inter 4.1](https://rsms.me/inter/download/) 可变字体。代码回退保留 [JetBrains Mono 2.304](https://github.com/JetBrains/JetBrainsMono/tree/v2.304) 的 400 和 500 字重。许可见 `inter/OFL.txt`、`jetbrains-mono/OFL.txt`。

## 加载与维护

各应用独立分发原始 WOFF2、SIL OFL 1.1 许可和 `manifest.json`。清单记录来源、大小、SHA-256。声明使用同源 URL 和 `font-display: swap`，运行时不访问外部字体服务。未加载成功时按字体栈回退。

更新时核对来源与校验和，保留中文分片与 Unicode 范围的一一映射。检查构建产物，再用浏览器检查实际渲染字形、等宽数字、长文本、混排和字体请求失败时的可操作性。
