# 工程规范

## 目录与责任

| 位置                    | 职责                              |
| ----------------------- | --------------------------------- |
| apps/web/src/components | 页面与通用 UI 组件                |
| apps/web/src/hooks      | 页面状态、事件和生命周期协调      |
| apps/web/src/api        | IPC 调用、响应校验和安全提示映射  |
| contracts               | 跨语言 DTO 合同与共同样例         |
| crates/app-core         | 业务模型、规则与当前设置存储      |
| crates/desktop-shell    | Tauri 窗口、IPC、单实例与日志适配 |
| scripts                 | 开发、构建、检查工具              |
| tests                   | 跨层、启动与 UI 验证              |

新业务增加自己的模块，再按变化原因拆 model/service/storage。达到实际需要后再引入 application、transport 等层，不预建空目录。

## 编码

JavaScript/TypeScript 使用 ESM、严格类型、2 空格、Prettier、100 列参考宽度。Rust 使用 edition 2024、rustfmt、Clippy。名称表达职责；注释解释原因和边界。
Rust `mod.rs` 组织模块，默认私有；跨 crate 的真实接口才 `pub`。不要用 include/path 别名制造第二套实现。

## 数据与错误

返回值使用明确 DTO。每次保存前校验输入并序列化操作，失败保留草稿和旧磁盘值。
设置 schemaVersion 升级要定义迁移；不能把未来版本当缺失。
用户文案与诊断分离；未知原始错误不得直接渲染，日志也不记录秘密和完整用户载荷。

## 测试与协作

行为变化对应必要测试：成功、失败、重试、重开与并发；不要为低风险样式调整堆实现镜像测试。
先运行相关检查，再运行受影响的更广检查；已通过的检查不无故重复。
协作修改共享文档前读最新内容，仅合并本批增量。dirty 工作区的验收须附文件摘要，不能只记录 HEAD。
