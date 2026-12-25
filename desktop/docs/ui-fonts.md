# UI-GUIDE 0.1.9 采用与字体资产

PM-20261030-003 / [详细实施计划](project/PLAN-20261102-system-ui.md) / [WORK](worklog/WORK-20261102-ui-fonts.md) / [VER-0026](verification/VER-0026-ui-fonts.md)。2026-11-02。

输入 UI-GUIDE-0.1.9-desktop-fonts-20261102.zip 的 SHA256：3bb8282ae2c42fab5acd1a7cb846084158dc9f16fc1294fd38805b5034ce3452。包148项manifest、149项SHA256SUMS均通过。原包在D:\Download，解压及证据在artifacts/ui-fonts-20261102；大型证据需另行保管。

本项目已采用FONT-PLAN，以及DES-001～010、INT-001～010、ENG-001～008、FLOW、VER的本项目适用方法；79项UI清单按实际页面核对。平台绿色主题、菜单业务、固定列数和内部UI包不迁入。用户认可三类代表字体后明确授权扩展全系统，后续又明确要求整页精致/细腻，范围已扩充，不能停留字体专项。

字体：英文/数字InterVariable4.1，normal100～900；中文Noto Sans SC Google Fonts v41，normal400～700，保留101个Unicode分片。品牌Segoe UI、code/pre等宽、SVG图标及媒体内容字体保留。原字阶保持；关于页版本/平台从18px改16px属于后续整页精修，避免辅助事实抢主标题，不是字体替换时偷偷改字阶。

唯一token为[--font-family-ui](../apps/web/src/styles/tokens.css)，[styles.css](../apps/web/src/styles.css)引入一次原字体声明；独立AI控制页复用同一入口，dialog继承。局部tabular-nums用于比较数量、积分、时长和日期，正文不全局等宽，未引入geometricPrecision。

原[manifest](../apps/shared/font-kit/assets/fonts/manifest.json)、[Inter许可](../apps/shared/font-kit/assets/fonts/inter/OFL.txt)、[Noto许可](../apps/shared/font-kit/assets/fonts/noto-sans-sc/OFL.txt)、[Unicode声明](../apps/shared/font-kit/styles/fonts.css)保持字节，字体目录排除Prettier。两端构建各输出102个WOFF2/4,852,784字节及原许可/manifest；[构建插件](../apps/shared/font-assets.ts)只处理许可材料，无运行时字体CDN或Node服务。来源README原样保留，其中平台命令不是本项目执行入口。

加载使用swap和系统回退，不等待字体阻断应用。WOFF2不内联为data URL，沿用正常CSP；独立AI的Rust静态资源仅增加font/woff2，原路径/Host/Origin边界保留。

维护时先核版本、许可、分片映射与SHA，再验证实际字形和加载回退。回退只恢复本轮字体token/引入与页面精修增量，按before-files和refinement-before逐文件处理，不回滚其他会话、业务数据或API配置。安装器不属于本工程，源码入口仍为npm.cmd run dev。
