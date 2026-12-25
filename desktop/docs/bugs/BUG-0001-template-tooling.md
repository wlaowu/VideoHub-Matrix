# BUG-0001 模板生成的编码与缓存标记问题

状态：closed；日期 2026-10-29。属于模板建立过程中的通用工具问题，不是来源项目缺陷状态。

## 事实与修复

1. Windows PowerShell 默认 ASCII 输出经管道传给 Node，使部分中文文档成为问号。修复为显式 UTF-8，重写本批文档并在 check:docs 中检查连续问号/替换字符。已经损坏的文本必须从原意重建，单纯转换文件编码不能恢复。
2. Cargo 包装器提前创建 target 存放位置标记，Cargo 未生成 CACHEDIR.TAG，导致 clean 按安全检查拒绝。标记移到 artifacts/cargo，target 留给 Cargo 创建。没有手工伪造 Cargo 标记或强制清理。

## 验证

F 盘新路径完整 Rust 编译/5 测试/Clippy 通过，target/CACHEDIR.TAG 存在；移动缓存保护测试通过。最终文档编码、格式和本地链接检查必须通过后交付。详情见 [基线验收](../verification/BASELINE.md)。
