# Windows 资源海报网络验收

2026-12-09 17:06（北京时间），在原故障 Windows 用户环境重测《和親》的[公开海报](https://i.ytimg.com/vi_webp/IapkEt7fNTs/maxresdefault.webp)。应用代理为空，HTTP_PROXY、HTTPS_PROXY、ALL_PROXY 均未设置。系统代理配置保持现场值。

0.1.25 在取得 HTTP 响应前报 `source_image_connection_failed`。现场对照中，沿 Windows 选择的路由获取同一地址返回 HTTP 200、`image/webp`、127490 字节。修复后的 Rust 海报适配器使用 Windows 为该 URL 选定的代理，下载后执行生产尺寸检查、解码、转存及复读校验，得到 1920 × 1080 的 JPEG，432850 字节。输出写在测试临时目录。

同轮 5 项测试全部通过，覆盖真实下载、显式代理优先且拒绝后停止、NO_PROXY 绕过系统选择的代理、来源白名单及坏图或取消时的原文件保护。复测时将 `VIDEOBUDDY_TEST_PUBLIC_COVER_URL` 指向当前可访问的受信任公开海报，然后运行以下命令。

```powershell
node scripts/cargo.mjs test --offline -p VideoBuddy-YouTube resource_cover -- --include-ignored --nocapture
```
