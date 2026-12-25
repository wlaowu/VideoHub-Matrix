# Publisher License 文件激活合同

2026-11-08，PM-20261108-001／FEAT-0016，提供方为WSL videobuddy-platform，使用方为本项目。平台源码dev起点d9226caa5b5f277f463c1069a4ed51cf2437e1e4，桌面起点2f0be78934cca3023e4532d60adda104266567b6。双方dirty字节及最终OpenAPI摘要按本轮验收登记，不以HEAD代替实现身份。

固定端点为 `POST /api/v5/products/publisher/license/activate`，仅使用当前软件账号Bearer。请求content包含用户主动选择的LIC，最多16 KiB；界面传递会话范围标识，Rust在发送前核对当前账号和会话代次。IPC为 `platform_import_license`，输入content及sessionScope，返回既有AccountStatus。

服务端采用protocolVersion5、productsVersion1及独立licenseVersion1，成功HTTP200，data.snapshot包含原v5账号/会话/权限，data.license包含id、明确商品videobuddy-publisher、deviceLimit1和alreadyActivated。Rust核对协议、产品、账号和会话，再将新权限保存到既有DPAPI会话，文件内容不进入本地持久化或诊断。

平台校验签名、环境、签发原件与产品。首次激活绑定当前账号和Publisher安装身份，从首次激活计时；重复导入恢复原结果。网络断开、5xx及结果不明保留原文件，重试不再次增加期限。错账号、错设备、撤销、到期、历史文件、有效授权冲突及未提供接口分别反馈。

平台schema38新增业务文件绑定，原v4授权和Publisher管理员开通分别保留。既有v5 me响应保持原结构，读取权限时同时核对当前文件和设备。服务端仍为schema37时，新导入明确显示服务未就绪，用户继续使用当前已开通的原业务。

参考项目仅提供界面与流程参考。本项目采用自己的React控件、Rust能力及v5软件会话，不复制参考工程的数据、硬件凭据或内部模块。实际部署、Windows安装和用户文件激活独立验收。[需求](../features/FEAT-0016-publisher-license-import.md) / [WORK](../worklog/WORK-20261108-publisher-license-import.md)。

2026-11-08 15:45，提供方bb7457c已通过完整Actions并在远端运行schema38，443运行文件及合同摘要核对通过。OpenAPI 1.1.0摘要11ffcfce97f649cd0776bb9b3eb6d1ef00d151e2104a6fdb7a49776c9920c233，可执行products合同摘要79c4dcec651ace26babe11fde8cf9881aa2bfd2613e35a4d5c8142a08b6b1616。使用方0.1.5／5cf68ca通过本地完整回归与安装制品验证，云端构建和更新源接续。原业务合同生成检查全部通过，真实授权由用户导入。[接收证据](../verification/VER-0074-publisher-license-import.md)。

2026-11-08 17:00，使用方621项完整云端UI及全部工程门禁通过，应用5cf68ca的704项打包输入逐项一致。候选42462725672及稳定晋升42465154270成功，实际HTTPS稳定索引0.1.5与整包原生验签通过。远端提供方仍为bb7457c／schema38，双方代码和执行合同已核对。真实用户文件激活及Windows安装分别由用户验收，本段不代写用户或另一仓的验收结论。[最终证据](../verification/VER-0074-publisher-license-import.md)。
