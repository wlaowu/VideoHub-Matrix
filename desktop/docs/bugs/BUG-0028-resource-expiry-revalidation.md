# BUG-0028 到期重验的迟到响应未继续取得真实总数

状态：closed（桌面源码与隔离期限重验范围） / P1。关联PM-20261101-001、FEAT-0006、WORK-20261101-resource-library。

2026-11-03真实WebView2/Rust验收发现：按服务器期限保守撤显后，重新读取的响应也可能在网络/IPC中耗尽剩余有效时间。解析层正确拒绝该响应，但页面停止在“资源可见期已变化”，未继续取得新的服务端总数。不能改为本地扣减总数或展示已过期数据。

证据：artifacts/native-desktop/1f99225414c6437f85613dade5db42e1/failure.json、failure.png及本轮native-separate-sixth.log。卡片与详情已撤显，但服务器到期空结果未被请求。普通网络失败与资源期限失效必须区分。

修复范围：同一读者/查询/手动刷新代次中，期限失效最多增加一次重新核验；成功、新查询或手动刷新重置限额，不为普通失败增加自动请求，不形成轮询。晚到响应仍拒绝，数量只接受服务端结果。先保留可控迟到失败，再执行资源UI和Windows原生复验；完成后附验收证据关闭。

修复：将保守展示截止点与较晚安全重验点分开，均由同一服务器时间差和performance.now导出；先撤显/取消，再到服务器必然越过期限后重读。并保留一次连续迟到失效的补充核验上限。新增可控传输耗时样例证明不提前循环读取，原迟到测试先红后绿，Windows真实WebView2/Rust/DPAPI本轮9项通过。证据：artifacts/resource-library-integration-20261103/expiry-red.log、expiry-green.log；artifacts/native-desktop/92b8fbc3134b49dd8826158572240fcc/result.json。最新完整UI与字节身份见VER-0025，不覆盖日常未切换平台的验收状态。

同轮补充期限恢复分支：无效筛选使query暂停并释放计时器后，恢复原条件曾短暂复用旧快照。已以暂停时钟保留resume-red.log的原失败，query暂停现在直接清除受保护快照，恢复时重新读取。该补充范围先fixed，待本轮resume-green与新Windows结果后关闭；前述已通过记录保持原字节，不自动继承。

补充分支验证完成并关闭：resume-red原失败保留；最新资源27项通过，真实Windows9项通过（artifacts/native-desktop/101ac277b6cf479f9b7277b558a23109/result.json）。未改原暂停恢复断言，未让旧快照回填；其他会话的紧凑任务详情失败不属于此缺陷范围。
