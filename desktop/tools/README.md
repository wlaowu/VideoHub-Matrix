# 受控第三方工具

[manifest.json](manifest.json) 固定版本、下载来源、SHA256 和许可证文件。开发入口先调用 scripts/prepare-tools.mjs，仅校验或安装这些公开工具到 tools/cache；安装下载为 Node 开发工具工作，不运行 Node 业务后台。

- yt-dlp 2026.12.12 使用官方 Windows 独立工具，业务规则仍由 Rust 执行。Node 仅作为其 JavaScript 运行时。
- FFmpeg 使用原 imageio-ffmpeg 0.6.0 wheel 中的同一 7.1 Windows 二进制，Rust 直接启动该工具，不使用 Python 包装器。该二进制启用了 GPL/version3；不能只按包装器 BSD 许可证描述。
- 首次下载 FFmpeg 超过 180 秒中止，未安装不完整文件；本轮从已隔离安装的相同 wheel 提取现有二进制，复制前后均按 manifest SHA256 核对。开发下载上限调整为 600 秒。
- 官方 Codex 启动器的版本与调用记录随独立本机 AI 实施补充，不将下载工具记录冒充 Codex 验收。

缓存不入Git；许可证原文保留，不格式化。2026-11-07开始受控测试安装打包，范围和正式分发许可门槛见[打包说明](../packaging/README.md)。

[node-manifest.json](node-manifest.json)固定Node24.18.0 Windows x64官方EXE及同版本LICENSE摘要。仅用于既有下载器和Codex启动器，开发版仍从PATH读取Node，安装版校验包内运行时。准备及装配入口为scripts/package-resources.mjs，实际候选收据分别保存每个安装文件的SHA256。

图片兼容：Cargo.lock 固定 turbojpeg 1.5.1 / turbojpeg-sys 1.2.0（内含 libjpeg-turbo 3.1.0，CMake 从源编译，不要求 NASM）。来源为 [Rust 绑定](https://github.com/honzasp/rust-turbojpeg) 与 [libjpeg-turbo](https://github.com/libjpeg-turbo/libjpeg-turbo)，包摘要由 Cargo.lock 校验；绑定 MIT、原生库 IJG/BSD/zlib 组合许可随依赖源保留。原版隔离 Pillow 13.0.0 使用 libjpeg-turbo 3.2.0，已通过的样例不扩大为全格式保证。

Rust RGB 缩放和转换语义依据 [Pillow 13.0.0](https://github.com/python-pillow/Pillow/tree/13.0.0/src/libImaging) 的 Resample.c、Reduce.c、Convert.c；[MIT-CMU 原文](licenses/Pillow-13.0.0.txt) SHA256 为 15181e7363dca9aed78b79bebebc7fde7f1814b8bd311ea3b87ae8ccadfc185b。参考源 SHA256 分别为 880ea65963006a99e758f994673c7d51b51c26e3164be770f8299856563e9f20、004b924809006795da0e0d5b872c80cb3592006129e4e8d984ae3de2ad228a96、9bfdb3fbcd69935282cf4214f97f8d37c4f6e8d708920cb5b87b82b67d27969b。参考下载保存在 artifacts/migration/pillow-reference，原文未修改。

2026-11-04，流程传输观测将已有传递依赖 futures-core 0.3.34 显式声明，用于 reqwest 请求体 Stream。来源为 https://crates.io/crates/futures-core/0.3.34，crate SHA256 为 92d699e522242e69e3003b94ecc1f960f3a5e015aa7c5d7486e65ad01dd94f5e，与 Cargo.lock 一致。MIT/Apache-2.0 双许可原文保存在 tools/licenses/futures-core-0.3.34-LICENSE-MIT.txt 和 tools/licenses/futures-core-0.3.34-LICENSE-APACHE.txt，未修改原文。
