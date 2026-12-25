# Rust 开发基准

- desktop-shell/main.rs 仅装配；commands.rs 处理输入和响应；app-core/settings 负责规则及保存。
- 业务核心不依赖 Tauri 和前端，不直接操作窗口。新增业务按职责建立模块。
- 长耗时文件、计算或第三方调用放在受控后台工作中，锁不得跨无界网络等待持有。
- 单一设置存储串行写入；校验与提交属于同一操作范围；错误不返回假成功。
- 新数据版本定义兼容策略，损坏和未知版本明确失败并保留文件。
- 短测试放 #[cfg(test)]；跨层验收使用 tests 和 docs/verification。
- 通过 npm 包装执行 fmt、check、test、clippy；禁止为了构建通过扩大权限或全局允许警告。
- Windows unsafe API 限制在 single_instance 模块，并保留 RAII 句柄释放；新产品必须换标识。
