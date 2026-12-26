# Cap 的上传与恢复，哪些值得借用？

VideoHub Matrix 3.0 · Cap 专项调研 · 2026-12-25 · [Cap 固定源码 41e0cdc8d](https://github.com/CapSoftware/Cap/tree/41e0cdc8d632172c1a50441a16e57825d2a042a8)

**优先借鉴 Cap 的上传回执和重启核对。VideoHub 自己保存每个分片的会话与进度，成片、封面、标题、简介分别确认。** 在核对的桌面 MP4 路径中，分片失败可以在本轮补传，重启后能否免传则取决于上传证明是否已经保存。两种能力之间仍有缺口。

## 01　用一部剧理解差别

假设一部已通过质检的长剧有 4 GiB，按 16 MiB 分成 256 片。第 240 片成功后电脑断电。若经远端核对，原会话和前 240 片仍然有效，工作站只需再传 16 片，合计 256 MiB。若原会话已过期且没有合并对象，则可能需要重新上传。这是算例，未在真实 R2 测速。

| 发生的情况 | Cap 这条路径能提供什么 | VideoHub 目标 |
|---|---|---|
| 第 240 片之后断电 | [持久化记录](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload/queue.rs#L35-L63)保存上传阶段与确认信息，未见可用于恢复该 MP4 的完整 uploadId 和已收片表。 | 拿原会话向存储端重新列片，再补缺失部分。 |
| 视频合并成功，最后一个响应丢失 | 部分[原始录制分支](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/app/api/upload/%5B...route%5D/multipart.ts#L824-L886)会查已有对象。桌面 MP4、原始录制和开发者 API 走不同路径。 | 优先看原单和对应对象，再决定是否补片。网络错误和无权限不当成对象不存在。 |
| 视频完成、截图上传失败 | [MP4 路径](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload.rs#L1926-L1956)保存分享信息后仍要上传截图，失败可能使函数未能返回用于核对的对象身份。 | 视频完成凭据先落盘，封面单独补传。换封面不能触发重传视频。 |
| 上传证明已保存，服务器仍在处理 | [恢复时可跳过传输](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload/queue.rs#L970-L1065)。[上游重启测试](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload/queue.rs#L2288-L2318)要求传输 0 次、确认 1 次。 | 最值得借用。网络恢复时只核对原交付，无法确认则保留本地素材。 |

**选型建议**　Cap 是录屏及分享产品。所查桌面上传实现位于[独立 GPUI 工程](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/Cargo.toml#L1-L16)，与录制项目、分享设置、鉴权和存储接口相连。普通 MP4 的可靠交付比移植录屏界面更适合当前目标。首版保留 Tauri 与独立 Rust 后台，借鉴规则和测试用例。

## 02　沿源码看三条上传路径

### 桌面端为何不能直接解决断电续传

1. [进入 MP4 上传](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload.rs#L2313-L2365)时申请分片会话。[分片循环](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload.rs#L2756-L2789)从偏移 0 和片号 1 开始。当前这段循环内的错误重试不能证明重启后沿用远端会话。
2. [失败列表](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload.rs#L2790-L2828)保留带有实际字节的块，以便本轮稍后补传。网络连续失败时会积累很多数据。视频越大，风险越高。本次仅核对代码，未测峰值。建议只记录失败片号、偏移和长度，补传时确认文件未变再读取。
3. [队列拿到传输结果后](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload/queue.rs#L978-L1034)才持久保存 verification。已传完却未保存这一小段尤其需要处理。工作站应在首个分片之前登记交付单、对象键和会话，填补最后响应丢失的空档。
4. [本机再次匹配 MP4](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload/queue.rs#L699-L740)可复用已知对象身份、大小和时长。同路径被替换成等长视频时，不能仅依赖这些属性判断整文件相等。

### 服务端同名接口容易让人高估能力

| 路径 | 实际行为 | 借鉴边界 |
|---|---|---|
| 普通上传 | [严格的原始录制判断](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/app/api/upload/%5B...route%5D/multipart-utils.ts#L75-L76)只匹配特定前缀。[普通分支](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/app/api/upload/%5B...route%5D/multipart.ts#L905-L946)的部分异常只记录日志。 | 完成接口成功仅说明该阶段返回成功，不能直接授权删除本地文件。 |
| 原始录制 | [完整性函数](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/lib/recording-multipart-integrity.ts#L5-L43)按片号连续性、字节数与特定格式的分片 ETag 辅助判断。 | 自测只给出第 1 片时，连续性函数也能返回真。它不知道预期本来有几片。必须另存预期片数、总长与完整摘要。 |
| 开发者上传 | [分页列出远端分片](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/packages/web-backend/src/S3Buckets/S3BucketAccess.ts#L643-L672)，[核对已收内容](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/lib/infra-video-upload.ts#L790-L831)，[竞争合并执行权](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/lib/infra-video-upload.ts#L870-L905)。 | 这是设计客户端恢复流程时最有价值的服务端参考。它不等同于 GPUI 队列已经具备完整的跨重启续传。 |
| 录制确认 | [确认路由](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/app/api/upload/%5B...route%5D/recording-complete.ts#L33-L72)可能返回旧回执，也可能发起处理。[两个业务状态](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/app/api/upload/%5B...route%5D/recording-complete.ts#L73-L117)可共用 HTTP 409。 | 单独提供只读查询。处理预算耗尽时暂停，只有确实要求更换原文件才允许重新传输。 |

## 03　建议的自动交付方案

    Windows 生产端  ·  分集已合成，成片质检与整套创作审核通过
    ↓　冻结版本并取得同一份交付清单
    成片与封面  ·  每项独立记录版本和上传结果
    标题与简介  ·  保存审核通过的中文文本
    ↓　视频和封面直传 R2，文本走业务接口
    私有 R2  ·  按原对象核对身份、大小、完整摘要
    PostgreSQL  ·  按原清单核对文本、归属和许可
    ↓　四项全部匹配，服务端只签发一张有效回执
    本地工作站  ·  回执落盘后清理独占文件
    发布执行端  ·  单独排期，公开核验满一小时后评估清理视频
    入库与发布分开。保留最终封面、标题、简介和发布历史，禁止按整个目录清理。


### 四项素材按同一审核版本入库

| 交付物 | 存放位置 | 服务端确认 |
|---|---|---|
| 成片 | 私有 R2，使用不可覆盖的成片版本键 | 对象身份、字节数和完整文件摘要与审核清单一致，已有成片质检证据。 |
| 最终封面 | 私有 R2，独立对象 | 文件大小、摘要与选中的最终封面版本一致。封面晚到不改变已确认的视频。 |
| 标题 | PostgreSQL | 同一审核版本的文本、UTF-8 字节数与摘要一致。 |
| 简介 | PostgreSQL | 同一标准。缺任一项，整剧不能取得入库回执。 |

**版本关系。** 为剧和本次交付分配稳定编号，清单逐项引用独立的成片、封面、文案版本。封面更新需要形成新的审核清单，但可以引用未变且已核验的旧成片。禁止把来自两份不相容清单的成功标记拼在一起。已建立的发布归属继续沿用。

### 上传时只保存必要数据

| 记录 | 至少保留什么 | 作用 |
|---|---|---|
| 交付单 | 矩阵、稳定剧、清单版本、分配编号、许可、当前状态 | 定位唯一交付和执行权限。 |
| 对象与会话 | 对象键、来源文件身份、大小、完整摘要、分片尺寸与数量、uploadId、会话到期依据 | 重启后寻找相同内容和相同会话。长期存储密钥留在服务端。 |
| 分片进度 | 片号、偏移、实际长度、远端 ETag、确认状态 | 分片逐步保存。响应丢失时以远端核对结果为准。签名链接过期重新申请。 |
| 入库回执 | 服务端回执 ID、已确认清单、对象版本、文本摘要、确认时间 | 同一有效版本重复确认返回原回执。持久保存后才检查本地清理条件。 |

### 四个首版实现细节

1. **限制内存。** 首轮试验可选 16 MiB 一片，同时发送 2 片，两份正文共 32 MiB，另有网络和读写缓冲。失败列表只存定位信息。该参数是实验起点，需按真实网速、最大成片和工作站内存调整。
2. **直传分片。** 服务端验证归属，按对象、原会话和片号签发短期写权限。工作站直传，不让业务服务器中转视频。[Cap 的签名方式](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/packages/web-backend/src/S3Buckets/S3BucketAccess.ts#L566-L587)可参考，过期时间不沿用为业务保留规则。
3. **收回完成权限。** 完成分片由服务端再次确认分配和版本。旧机已拿到的链接可能在短期内仍有效。转派时先核对原对象和旧会话，再隔离未完成的代次，避免两台机器同时写同一片。新机没有原文件时不得直接接管。
4. **区分只读和写入。** 查看进度不能中断旧机连接、触发合并或消耗生成次数。重试传输、重算质检、重做封面和重新发布分别判定。

## 04　R2 如何证明文件完整

[Cap 官方 R2 配置](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/content/docs/s3-config/cloudflare-r2.mdx#L8-L17)使用 S3 兼容接口。VideoHub 可使用自己的 R2 私有桶。Cap 的云服务、录屏项目和账号系统均无需成为上传链路的前提。

**最需要先验证的成本。** 按 [Cloudflare S3 兼容表](https://developers.cloudflare.com/r2/api/s3/api/#checksum-types)，SHA-256 支持分片组合校验，未列为 FULL_OBJECT。组合值、分片 ETag 和客户端自己上传的摘要元数据均不能直接替代对实际整文件的独立确认。当前方案仍要求完整摘要一致。

### 建议先做严格校验，再量成本

1. 工作站在质检或单独顺序读取成片时形成完整摘要。上传前冻结文件身份与版本。分片重试要确认原文件未变化。
2. 服务端分页核对原会话中的片号、长度、ETag 和预期总量。按 [R2 条件写入规则](https://developers.cloudflare.com/r2/api/s3/api/#object-level-operations) 在最终 CompleteMultipartUpload 请求上指定不可覆盖条件。重复完成先查原对象。同号分片覆盖上传若失败，R2 可能失去原有分片，需重新列片并核对。
3. 可信核验端按同一对象身份流式读回并计算完整摘要，避免把整个文件装进内存。长时间读取期间不占用数据库写事务。若存储端无法保证版本不变，核验结果不能入账。
4. 服务端用短事务核对最新分配、许可、四项清单和证据，登记唯一回执。先在受控测试中量核验耗时、CPU 和额外读取量，再选择核验端放在 Workers 或独立计算节点。普通 HEAD 只读对象属性。

**规模示例。** 100 部各 4 GiB 的成片，逐部完整读回一次会额外读取 400 GiB。单部若持续 40 MiB/s，仅传输理论上约 102 秒。真实时长还受计算、限额与并发影响。这里没有把读量直接折算成公网账单，也没有假定一次 Worker 调用足够处理所有大小的成片。

**过期处理。** [Workers R2 文档](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/#r2multipartupload)说明未合并的分片上传默认会在 7 天后中止，实际还要核对桶生命周期设置。15 天完结等待应发生在成片制作和启动上传之前。会话失效时先查对象是否已合并，确认既无对象又无可用会话才开启新上传。

## 05　Windows、网页与存储实验

### 真实调用了哪些源码

| 验证对象 | 通过 | 证据范围 |
|---|---|---|
| Cap 网页端原测试 | 59 / 59 | [核验 29 项](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/__tests__/unit/desktop-recording-verification.test.ts#L1-L18)、[上传状态 26 项](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/__tests__/unit/desktop-recording-upload-status.test.ts#L1-L32)、[清单 4 项](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/__tests__/unit/desktop-segments-manifest-contract.test.ts#L1-L18)。使用上游模拟存储与测试初始化。 |
| Cap Rust 原测试 | 7 / 7 | [原始回执模块](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/crates/recording/src/upload_verification.rs#L186-L228)单独放入 Windows MSVC 的 Rust 工程。未编译整个 Cap 客户端。 |
| 补充网页端 | 7 / 7 | 6 项分片清单边界，另用真实网页核验函数与模拟对象信息生成 1 份回执。 |
| 补充 Windows 跨端验证 | 7 / 7 | Rust 接受网页生成的有效样本。对处理中状态不判完成，拒绝视频 ID、对象、大小、音频或解码结果不符。 |
| 本地 R2 模拟 | 9 / 9 | Miniflare 持久化测试桶。只用合成字节，不调用真实 R2。 |
| 临时 PostgreSQL 规则 | 14 / 14 | 由业务规则构造的实验。分配、缺件、回执唯一性、清理起点及重复清理判断。没有删除业务文件。 |

**跨端核对范围。** 上游[生成凭据](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/lib/desktop-recording-upload-status.ts#L100-L189)、[核对请求与对象](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/lib/desktop-recording-upload-status.ts#L192-L239)，再由[Rust 解析核验](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/crates/recording/src/upload_verification.rs#L81-L124)。实验以固定的模拟媒体属性作为输入，使用测试程序包装成功响应。未实测视频解码、网络鉴权或用户许可。普通 MP4 与分段源的[输出摘要要求](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/lib/desktop-recording-verification.ts#L187-L235)存在差异，不能把 Cap 的单视频确认直接当作四项入库回执。

### 断点实验发生了什么

1. 创建 3 片模拟文件，前两片各 5 MiB，最后一片 32 KiB。先上传两片并保存其结果和会话编号。未完成时看不到完整对象。
2. 重启模拟器后，读取保存的编号，只传最后 32 KiB。合并后有意忽略返回值。再重启，按原对象身份读回 10,518,528 字节，完整摘要与初始内容一致。
3. 单独补封面后视频 ETag 未变。另一条同大小替换测试中，旧 ETag 的条件读被拒绝，内容摘要也不匹配。未完成会话中止后没有生成成片。

**不能从该实验推出的结论。** 模拟器使用本地 Workers R2 绑定和已保存的前两份有效分片记录。未验证真实 S3 ListParts 分页、预签名过期、完成请求条件竞争、多 GB 网络速度、Workers 网络与 CPU 上限。单对象条件写实验不能替代分片合并的条件写验收。首轮模拟未开启有效持久化，改用 resourcePersistencePath 并从空目录复跑通过。

## 06　入库、清理与决策

### 成片交付后有两个不同的时钟

**本地清理。** 服务端确认四项齐全并签发回执，工作站持久保存回执后，立即清理原任务独占且不再使用的副本。[Cap 清理流程](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload/queue.rs#L1475-L1545)复查录制项目后可执行目录级删除。VideoHub 应逐文件处理。用户导入原件、共享文件、后补的新分集、同路径替换文件和未完结素材均保留。对照[同名替换测试](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/desktop-gpui/src/upload/queue.rs#L2911-L2942)，另测核查刚通过文件又被换掉的情况。

**云端清理。** 入库本身不触发发布。首次确认频道与视频 ID 正确、处理成功、封面生效且已公开后，满 1 小时才允许评估清理该版本 R2 成片。最终封面、标题、简介及发布历史长期保留。重复通知不重置起算时间。真实删除前要复核引用和状态，删除后确认结果。已清理的视频不会释放频道占用。

**数据库实验。** 6 个并发确认请求取得同一回执。12:03 首次通过，13:02:59 仍保留。13:03 若版本或频道不一致仍保留，条件全部成立时 6 个并发判断只有一个产生模拟清理决定。该实验以真假值模拟核验结果，未证实真实对象删除的原子性。

### 建议按顺序验证

| 次序 | 下一步实验 | 通过条件 |
|---|---|---|
| 1 | 在测试桶使用合成样本，首片、最后一片、合并完成各断一次 | 会话有效时仅补缺片，确认仍未知时保留原件，完成结果丢失后不重新创建同名成片。 |
| 2 | A 机中断后转派 B，旧链接延迟返回，补封面时再断线 | 冻结旧执行权。旧结果不覆盖新对象，恢复封面不重传已确认视频。 |
| 3 | 以实际典型与较大成片对比两种核验端 | 记录每 GiB 读取量、耗时、资源限制和成本。完整摘要校验通过，核验过程中换对象则失效。 |
| 4 | Windows 原生清理与云端发布模拟联动 | 文件被占用、同名替换、掉盘、补集、未公开、清理失败都保留正确的文件和记录。 |

**许可边界。** [根许可](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/LICENSE#L1-L12)和[项目说明](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/README.md#L200-L206)将部分摄像头与采集组件列为 MIT，其余主体按 AGPLv3。[官方商业许可页](https://github.com/CapSoftware/Cap/blob/41e0cdc8d632172c1a50441a16e57825d2a042a8/apps/web/content/docs/commercial-license.mdx#L8-L14)区分官方分发的桌面二进制与自行构建。公司内部使用仍需按实际修改、网络提供和分发方式核对条款。建议独立实现业务代码和协议，保留对照用例，避免把整套录屏应用并入产品。
