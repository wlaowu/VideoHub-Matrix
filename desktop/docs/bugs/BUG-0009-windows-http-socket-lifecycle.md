# BUG-0009 Windows 接受连接与关闭语义导致请求失败

状态：closed；PM-20261030-001；2026-10-30。

本批全量原生测试先发现新合成 AI HTTP 服务器的 read 返回 WouldBlock。Windows accept 继承监听器的非阻塞状态；测试服务器未转为阻塞读，已修正。检查实际独立 AI HTTP Server 发现同样遗漏。

新增 `accepted_windows_connection_waits_for_delayed_headers_and_fragmented_bootstrap`：连接建立后 160ms 才发请求行，100ms 后发其余头，分两段发送合法启动正文。未修复时稳定连接中断，改为带原 30 秒超时的阻塞 socket 后定向通过。

并行原生分组仍稳定出现 ConnectionReset。受限诊断确认状态 200、Content-Length 54 与已收正文 54 一致，失败发生在读取 EOF；不是业务响应失败。显式 shutdown(Write) 完成发送后，原严格 EOF 断言及原生 26/26 全量通过。没有吞掉 reset、改断言、加重试或关闭并行来通过验收；排除部分测试只用于缩小诊断，最终仍跑完整分组。临时 DEBUG-http-fragment 诊断已删除。

此原因可能解释 [BUG-0003](BUG-0003-local-control-intermittent.md)，但原单次失败缺少证据，不能唯一归因，旧问题暂保持 open。验证及最终字节见 [VER-0007](../verification/VER-0007-equivalence-audit.md)。

移除临时诊断后两轮工作区全量通过，最近为 86 核心 + 27 原生；严格分段请求和 EOF 断言保持原样，Clippy 通过。据此由 fixed 改为 closed，后续字节摘要只引用实际冻结记录。
