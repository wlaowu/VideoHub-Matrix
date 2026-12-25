# VER-0038 本地图片预览性能

2026-11-04，PM-20261104-005 / BUG-0040，Codex，P1，源码及隔离验证通过，正常后台加载待验。

## 输入与证据

仓库F:/video-publisher-desktop，dev，HEAD a4ad30ad4ec08769024e07596709bac16deb2cbc。工作区存在并行改动，artifacts/task-thumbnail-20261104中的before-sha256.json、rust-input.json和maintained-files.json固定实际字节。Rust检查后逐项核对rust-input-differences.json为0差异。

初始5个相关文件副本和Git清单保留。维护media.rs、images/mod.rs、新增media/preview.rs，resource_cover.rs的既有测试构造器补同一缓存字段。后者开工未单独复制，其自身增量仅为缓存初始化，当前全文件SHA与净补丁另存。其他既有改动以自身工作项为准。

## 实际检查

| 检查           | 结果                                                  | 证据                           |
| -------------- | ----------------------------------------------------- | ------------------------------ |
| 修改前重复预览 | 1失败，首读564.331ms、重复三次1693.212ms              | native-before.log              |
| 仅缓存实验     | 3通过，首读419.222ms、重复三次9.087ms，输出字节数保持 | native-cache-only-isolated.log |
| 展示缩图首轮   | 3通过、1竖图比例失败，已修正                          | native-fast-preview.log        |
| 最终针对性     | 4通过，首读212.225ms、重复三次9.921ms                 | native-final-targeted.log      |
| 完整原生       | 65通过、6项既有外部检查忽略                           | native-full.log                |
| 核心           | 260通过，含原账号和任务归属路径                       | core-tests.log                 |
| 工程           | check:rust、lint:rust、format:rust:check通过          | 对应同名日志                   |

测试使用项目Cargo包装器，目标固定在本项目target。合成图片只写临时测试目录，测量不代表用户每张图片的实际耗时。缓存覆盖同长同时间替换、删除/损坏/恢复、64项LRU以及横竖/小图尺寸。

## 交付边界

2026-11-04重新读取真实Video Publisher唯一项目窗口，WebView2指向5197并显示已登录任务列表。此观察没有验证新Rust预览实现，正常后台尚未加载本次字节。安全暂停并退出后重新通过npm.cmd run dev启动，再验证首读、切页返回及替换封面。缓存为进程内存，重开会产生首次处理成本。

缺陷为fixed，PM待验收。过程及后续入口见[WORK](../worklog/WORK-20261104-task-thumbnail-performance.md)。artifacts为本机证据，搬迁需外部保管。
