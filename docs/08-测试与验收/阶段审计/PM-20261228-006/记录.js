globalThis.VHAudit = {
  "meta": {
    "id": "PM-20261228-006",
    "commit": "635acacc77db3822f7b441eb33b15a326b452837",
    "version": "VideoHub Matrix 3.0",
    "branch": "develop",
    "start": "2026-12-28T22:19:56+08:00",
    "end": "2026-12-29T01:12:56+08:00",
    "client": "3.0.0-dev.1",
    "scope": "内部获授权的 YouTube 短剧矩阵。基线保留两棵已登记任务树和原有交付模板修改。此次只审计、测试、整理档案与优化离线文档。",
    "summary": "架构分工可以继续沿用。采集隔离流程有可复验证据，付费与无人值守恢复仍需修正。",
    "platform": "Debian 13 · WSL2 · Linux x64，24 个逻辑 CPU，约 15.6 GiB 可见内存。Node 24.21.0，服务端 Node 22.24.0 / pnpm 10.6.1，Prisma 6.5.0，PostgreSQL 16 Alpine，Redis 8.2.10，Rust 1.100.1，Chromium 152。Windows Node 24.18、Rust MSVC 1.98.1。",
    "prior": "基线前一次应用变更与 47c6a06 比对，desktop/apps、desktop/crates、server/apps、server/libraries 无变化。业务进度与工程验收分别记录。",
    "headline": "先核实采集费用与恢复条件",
    "firstLabel": "从余额预留开始",
    "gate": "真实计费前需解决",
    "releases": [
      {
        "label": "v2.0.15",
        "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
        "tagged": "2026-12-26T15:47:28+08:00",
        "recorded": "2026-12-25T14:52:26+08:00",
        "note": "2.0.15 历史导入"
      },
      {
        "label": "v3.0.0-baseline",
        "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68",
        "tagged": "2026-12-26T15:47:28+08:00",
        "recorded": "2026-12-26T15:42:08+08:00",
        "note": "3.0 开发基线"
      }
    ]
  },
  "diagrams": [
    {
      "id": "01",
      "title": "系统装配与接入边界",
      "lead": "采集已在隔离环境联通。正式工作站证明尚未接入，默认拒绝无证明请求。",
      "refs": [
        "desktop/apps/web/src/App.tsx:16-44",
        "desktop/crates/desktop-daemon/src/collection/http.rs:20-46",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:245-270",
        "server/apps/frontend/src/proxy.ts:15-53",
        "server/apps/frontend/src/matrix/web.ts:28-64",
        "server/scripts/recovery-console/app/api/workstation/route.ts:28-76",
        "server/apps/backend/src/app.module.ts:9-24",
        "server/apps/backend/src/matrix/api.module.ts:19-41",
        "server/apps/backend/src/matrix/workstation.adapter.ts:10-32",
        "server/apps/orchestrator/src/app.module.ts:6-13",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/temporal.txt:1-4",
        "docs/08-测试与验收/VER-20261228-postiz-boundaries.md:26-29",
        "docs/07-开发任务/02-混合架构与进度总览.md:19-25"
      ],
      "issues": [
        "PERF-001",
        "BUG-003",
        "TEST-001"
      ],
      "note": "工作站默认构建只展示启动页。采集调试台与正式运营入口分开。编排进程只加载就绪探针，尚无发布工作流。"
    },
    {
      "id": "02",
      "title": "六阶段与 31 个模块的职责分布",
      "lead": "圆点标出模块关联的业务阶段。状态按模块整体记录，同一模块可以横跨多个阶段。",
      "refs": [
        "docs/07-开发任务/02-混合架构与进度总览.md:17-25",
        "docs/07-开发任务/02-混合架构与进度总览.md:56-94",
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:48-86",
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:17-28",
        "server/apps/backend/src/matrix/api.module.ts:19-41"
      ],
      "issues": [
        "MOD-002",
        "MOD-003",
        "REQ-001",
        "REQ-006",
        "TEST-002"
      ],
      "note": "编号沿用开发看板。M、D、W、X 分别对应服务端、工作站、管理台与基础设施。阶段 00 是跨阶段准备，未单列。研究、探针和隔离入口均不等同业务验收。"
    },
    {
      "id": "03",
      "title": "两处写入越过了模块边界",
      "lead": "沿真实控制器追到数据库。蓝色箭头表示调用，红色箭头指向由其他模块负责的字段。",
      "refs": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:56-64",
        "server/apps/backend/src/matrix/access.controller.ts:36-59",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:45-56",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:62-107",
        "server/apps/backend/src/matrix/collection.controller.ts:50-56",
        "server/libraries/nestjs-libraries/src/matrix/collection/index.ts:13-20",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:46-60",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:119-174",
        "server/libraries/nestjs-libraries/src/matrix/collection/catalog.ts:182-199",
        "docs/08-测试与验收/VER-20261228-postiz-boundaries.md:11-14",
        "docs/08-测试与验收/VER-20261228-postiz-boundaries.md:28-29"
      ],
      "issues": [
        "MOD-002",
        "MOD-003"
      ],
      "note": "频道交接和目录成功页已做回滚注错。目录拒绝分支还需单独注错。两处问题涉及写入责任，现有证据没有显示脏数据。"
    },
    {
      "id": "04",
      "title": "从主页预览到目录确认",
      "lead": "第一阶段的指定博主导入。主页身份与作品目录分别申请原单，预览后由用户确认添加。",
      "refs": [
        "desktop/apps/web/src/features/recovery/catalog.ts:24-33",
        "scripts/quality/recovery-catalog.mjs:69-97",
        "scripts/quality/recovery-catalog.mjs:99-174",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:44-90",
        "server/libraries/nestjs-libraries/src/matrix/collection/creators.ts:106-129",
        "server/libraries/nestjs-libraries/src/matrix/collection/catalog.ts:93-164",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:119-174",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:126-140",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:247-273",
        "docs/08-测试与验收/VER-20261227-creator-catalog.md:88-104",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:13-15",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:13-16"
      ],
      "issues": [
        "BUG-003",
        "BUG-006",
        "MOD-003"
      ],
      "note": "主线限定调试程序、模拟身份和回环收包。标为红色的支路已复现。已知归属或已确认的前页可以复用，转派后必须以新分配重新核对。"
    },
    {
      "id": "05",
      "title": "采集原单、预算预留与回执",
      "lead": "以首次成功查询为例。工作站向服务端申请许可，自己请求模拟端，再按执行号提交结果。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:195-210",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:131-160",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:193-235",
        "server/libraries/nestjs-libraries/src/matrix/collection/limits.ts:110-153",
        "server/libraries/nestjs-libraries/src/matrix/collection/billing.ts:151-167",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:221-270",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:46-60",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:119-198",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:2-3",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/cross.txt:1-3"
      ],
      "issues": [
        "DATA-001",
        "BUG-009"
      ],
      "note": "八站对照只改变余额刷新或日上限。刷新把余额统计起点移到最近成功时间，较早的未结清占用被漏算。预留金额和预计费用均不能证明单笔实扣。"
    },
    {
      "id": "06",
      "title": "超时补发的两处竞态",
      "lead": "同一只读查询只建一张原单。到期复查后，找回原页就复用，补发条件不足时转待核对。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:208-210",
        "server/libraries/nestjs-libraries/src/matrix/recovery/index.ts:6-20",
        "server/libraries/nestjs-libraries/src/matrix/recovery/index.ts:147-194",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:54-91",
        "server/libraries/nestjs-libraries/src/matrix/collection/recovery.ts:88-115",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:95-117",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:245-257",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:87-92",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:149-174",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:1-5",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:24-25",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/cross.txt:4-5"
      ],
      "issues": [
        "BUG-002",
        "BUG-001",
        "BUG-005"
      ],
      "note": "两组都用回环计数。五分钟边界有模拟时钟与真实数据库等待两类证据。许可签发后原页先到时，服务端仍只采纳一页，两个执行分别保留估算。"
    },
    {
      "id": "07",
      "title": "多站同步的现状与改进提议",
      "lead": "两个空闲后台共用一个出口时，约 45.5 秒就触发了限流。右侧方案尚待确认。",
      "refs": [
        "server/apps/backend/src/app.module.ts:9-24",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:247-274",
        "server/apps/backend/src/matrix/workstation.controller.ts:32-46",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:117-130",
        "server/libraries/nestjs-libraries/src/matrix/devices/index.ts:32-43",
        "server/libraries/nestjs-libraries/src/matrix/devices/index.ts:108-164",
        "server/libraries/nestjs-libraries/src/matrix/collection/limits.ts:66-125",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses1.txt:1",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses2.txt:1",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses3.txt:1",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses-keep.txt:1",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses-pause.txt:1",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity.txt:1-5",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity.txt:9-20"
      ],
      "issues": [
        "PERF-001",
        "PERF-002",
        "PERF-003",
        "ARCH-002",
        "BUG-009"
      ],
      "note": "同步请求由两台空闲 Rust 后台发向完整 AppModule，未调用供应商。人工静默对照只说明限流可以恢复。方案 A 保留模块化业务核心，须先确认负载与延迟目标。"
    }
  ],
  "summary": {
    "byPriority": {
      "P0": 3,
      "P1": 21,
      "P2": 24,
      "P3": 2
    },
    "byProof": {
      "已验证": 42,
      "初步发现": 8
    },
    "byEvidence": {
      "运行复现": 33,
      "源码或文档对照": 9,
      "待定规则": 8
    },
    "byArea": {
      "DATA": 8,
      "BUG": 13,
      "PERF": 3,
      "TEST": 2,
      "REQ": 9,
      "UI": 6,
      "MOD": 3,
      "ARCH": 2,
      "DOC": 2,
      "DEBT": 1,
      "CODE": 1
    },
    "prior": 62
  },
  "modules": [
    {
      "id": "M01",
      "value": "管理端成员、会话和权限版本，隔离矩阵并限制首次登录。",
      "boundary": "不核工作站证明或频道平台授权，不接上游公开注册和邀请。",
      "io": "/auth/login、/user/self、/user/change-password、/matrix/members 及停用操作，返回本矩阵成员、当前角色和权限版本。",
      "owner": "现由 members、session 写 User、UserOrganization 和会话，accessRevision 另有 M09 直写，目标由 M01 同事务更新。",
      "up": [
        "X01"
      ],
      "rule": "管理员建号，首次改密前拒绝业务访问。每次读取核会话，写操作在组织锁内再核角色、有效期和停用状态。",
      "design": "会话与成员操作边界清楚，requireCurrent 便于复用，失效版本的更新规则分散。",
      "actual": "Nest 本地登录、强制改密、成员创建与停用已装配。S13、S16、S18 确认重登替换旧会话、停用后业务入口拒绝。正式身份和全端撤权联动仍待验。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:56-56",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:13-31",
        "server/apps/backend/src/matrix/api.module.ts:19-41",
        "server/apps/backend/src/matrix/session.controller.ts:39-87",
        "server/libraries/nestjs-libraries/src/matrix/session/index.ts:51-91",
        "server/libraries/nestjs-libraries/src/matrix/session/index.ts:200-234",
        "server/libraries/nestjs-libraries/src/matrix/members/index.ts:33-87"
      ],
      "tests": "现有 PostgreSQL 与浏览器分测角色、首改密、停用、旧标签页。补交接与停用并发及权限版本回滚。",
      "testRefs": [
        "server/scripts/matrix-access.postgres.mjs:187-226",
        "server/scripts/matrix-access.browser.mjs:73-131"
      ],
      "cases": [
        "T45",
        "T48",
        "T49",
        "T50"
      ],
      "accept": "普通运营不能建号。改密前访问业务被拒，改密及停用后旧会话失效，其他成员和矩阵不受影响。",
      "advice": "把权限版本递增封装为接受当前事务的成员操作，统一管理影响范围和回滚。",
      "name": "身份与成员权限",
      "role": "管矩阵、成员、会话与操作权限，设备另验",
      "lists": [
        "00-01",
        "01-01",
        "05-01"
      ],
      "mode": "局部改造",
      "from": [
        "M09",
        "M12",
        "W02"
      ],
      "steps": [
        "1.01",
        "1.02",
        "1.03",
        "1.08"
      ],
      "phase": [
        "00",
        "01",
        "05"
      ],
      "tag": "已有入口",
      "issues": [
        "REQ-002",
        "MOD-002"
      ],
      "checks": [
        "E01",
        "E03",
        "E05",
        "E09",
        "E19"
      ]
    },
    {
      "id": "M02",
      "value": "识别工作站并维护当前博主分配，保障转派、解绑和持续禁用。",
      "boundary": "管理登录不替代设备证明。是否付费由 M04 单独核验，不按设备计费。",
      "io": "/api/account/v1/workstations/register、sync、logout 接收证明上下文、会话及可选分配号，输出当前工位、分配和恢复摘要或明确拒绝。",
      "owner": "MatrixDevices 独占 MatrixWorkstation 与 MatrixAssignment。M03 在同一事务调用 claimLocked。",
      "up": [
        "X01"
      ],
      "rule": "同矩阵同设备并发只保留一份工位和一个有效会话，禁用拒绝重登，转派换分配号。",
      "design": "会话、禁用和归属集中在设备服务。分配读取与恢复快照按需执行，恢复摘要属于费用模块。",
      "actual": "Nest 已装配，默认设备证明拒绝。专用夹具替换身份提供者后，S06 复现转派旧单仅作证据，重新分配生成新号，正式证明链待接。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:57-57",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:46-63",
        "server/apps/backend/src/matrix/workstation.adapter.ts:11-45",
        "server/apps/backend/src/matrix/workstation.controller.ts:13-57",
        "server/libraries/nestjs-libraries/src/matrix/devices/index.ts:88-129",
        "server/libraries/nestjs-libraries/src/matrix/devices/index.ts:191-235",
        "server/libraries/nestjs-libraries/src/matrix/devices/index.ts:239-290"
      ],
      "tests": "同机并发、跨矩阵、禁用重登、转派旧分配拒绝、无证明拒绝有断言。补真实凭据轮换和重启后的离线恢复。",
      "testRefs": [
        "server/scripts/matrix-collection.postgres.mjs:18-88",
        "server/scripts/matrix-access.postgres.mjs:567-598"
      ],
      "cases": [
        "T01",
        "T04",
        "T05",
        "T45"
      ],
      "accept": "同机重复登记不会增站，禁用不能借重登解除，转派后旧站无新执行许可，其他分配不被暂停。",
      "advice": "保留默认拒绝及独立身份适配，管理动作区分转派在用分配与重新领取已释放分配，减少旧界面误操作。",
      "name": "工作站与分配",
      "role": "写设备登记、会话、禁用、心跳与分配版本",
      "lists": [
        "01-01",
        "01-04",
        "01-05"
      ],
      "mode": "自主实现",
      "from": [
        "M03",
        "M04",
        "M05",
        "M07",
        "D02",
        "D03",
        "D05",
        "D09",
        "D10",
        "D11",
        "W01"
      ],
      "steps": [
        "1.02",
        "1.03",
        "1.04",
        "1.05",
        "1.08"
      ],
      "phase": [
        "01"
      ],
      "tag": "已有入口",
      "issues": [
        "PERF-001",
        "BUG-003",
        "DATA-002",
        "TEST-001",
        "PERF-002",
        "PERF-003",
        "DOC-001",
        "DOC-002"
      ],
      "checks": [
        "E01",
        "E05",
        "E06",
        "E07",
        "E08",
        "E09",
        "E11",
        "E14",
        "E15",
        "E18",
        "E19"
      ]
    },
    {
      "id": "M03",
      "value": "合并各工位发现结果，维护博主身份、归属依据、目录和进度，减少重复查询。",
      "boundary": "不代跑发现、初筛和下载，分配委托 M02，执行与费用应由 M04 维护。",
      "io": "/api/account/v1/creators/lookup、claim 及 M04 的已核回执输入平台、字符串 UID、来源、位置和作品，输出归属、身份映射、目录进度及冲突。",
      "owner": "MatrixCreators 和目录操作写博主、来源、主页映射、作品、游标。applyCatalog 现仍改 M04 执行状态。",
      "up": [
        "M02",
        "M04",
        "X01"
      ],
      "rule": "按矩阵、平台和稳定 ID 去重，黑名单跨来源生效，身份冲突和无进展不能推进，转派复用已确认页。",
      "design": "目录判断集中，归属通过事务内设备操作取得。拒绝时执行状态及异常空页校验分散于目录、回执和客户端。",
      "actual": "模拟主页和目录已支持映射、去重、初筛门槛、共享页与冲突。S07 黑名单晚识别未留回执，S11 旧目录及发现页可空页续行。初筛策略为夹具。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:58-58",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:9-15",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:65-95",
        "server/apps/backend/src/matrix/collection.controller.ts:18-60",
        "server/libraries/nestjs-libraries/src/matrix/collection/creators.ts:106-129",
        "server/libraries/nestjs-libraries/src/matrix/collection/catalog.ts:50-121",
        "server/libraries/nestjs-libraries/src/matrix/collection/catalog.ts:182-199"
      ],
      "tests": "现有用例覆盖映射、重复页、拒绝与重放，补黑名单晚识别和各接口同构异常页。",
      "testRefs": [
        "server/scripts/matrix-collection.catalog.mjs:116-193",
        "server/scripts/matrix-collection.catalog-review.mjs:45-89"
      ],
      "cases": [
        "T02",
        "T03",
        "T04",
        "T05",
        "T08",
        "T11",
        "T12"
      ],
      "accept": "多来源同人只归一站，重名不合并，长 ID 不变。受限和无进展页留证不推进，其他博主继续。",
      "advice": "身份冲突和受限结果统一返回领域判定，由 M04 事务落证。按接口明确非末空页规则并双端共测。",
      "name": "博主与采集",
      "role": "管博主去重、目录进度与共享结果，委托 M02 维护归属",
      "lists": [
        "01-01",
        "01-02",
        "01-03",
        "01-04",
        "01-05"
      ],
      "mode": "自主实现",
      "from": [
        "M04",
        "M05",
        "D02",
        "D03",
        "W01"
      ],
      "steps": [
        "1.02",
        "1.04",
        "1.06",
        "2.01"
      ],
      "phase": [
        "01"
      ],
      "tag": "已有入口",
      "issues": [
        "BUG-003",
        "BUG-011",
        "REQ-007",
        "MOD-003",
        "PERF-002",
        "DATA-008",
        "DOC-001"
      ],
      "checks": [
        "E01",
        "E03",
        "E05",
        "E06",
        "E07",
        "E08",
        "E09",
        "E11",
        "E13",
        "E19",
        "E23"
      ]
    },
    {
      "id": "M04",
      "value": "按原单限制授权、预留、回执、异常恢复和对账，约束共用账号费用。",
      "boundary": "不代工位发起外部采集，余额差不证明单笔扣费。模型原单为目标范围。",
      "io": "/api/account/v1/collection/authorize、requests/{id}、receipts 和回查接收原单、执行许可及回执，输出准许、暂停、复用、待核或证据结果。",
      "owner": "采集服务和 recovery 写请求、执行、回执、占用、补发计数和告警。M03 拒绝分支另写执行状态。W01 调试脚本另写 MatrixSourceAccount 的日月预算、限速和暂停。",
      "up": [
        "M02",
        "M03",
        "X01"
      ],
      "rule": "先核设备、策略与原单。未获 UID 的发现核批次与查询，已有博主的采集另验分配。按共享账号锁核余额和日月额度。仅指定只读超时允许五分钟后重查并限额补一次。",
      "design": "Redis 临时限流和 PostgreSQL 账本分离合理。补发判定跨两次取时，告警重开和快照覆盖缺少独立版本。",
      "actual": "隔离 HTTP 和数据库已接模拟回执。S01 余额刷新漏未决占用，S12 跨界可绕过到期重查，S19 拒绝补发后仍可查原号。未接真实付费和模型。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:59-59",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:193-210",
        "server/apps/backend/src/matrix/collection.controller.ts:36-60",
        "server/libraries/nestjs-libraries/src/matrix/collection/limits.ts:83-125",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:55-91",
        "server/libraries/nestjs-libraries/src/matrix/collection/recovery.ts:88-110",
        "server/libraries/nestjs-libraries/src/matrix/recovery/index.ts:147-192",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:74-149",
        "scripts/quality/recovery-management.mjs:137-148",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:131-140",
        "server/libraries/nestjs-libraries/src/matrix/collection/input.ts:125-164"
      ],
      "tests": "已有同账号并发预算、超时、补发竞争、迟到回执测试。补余额跨快照、等待边界、重复告警和精确报文上限。",
      "testRefs": [
        "server/scripts/matrix-collection.billing.mjs:63-90",
        "server/scripts/matrix-collection.billing.mjs:150-220",
        "server/scripts/matrix-collection.recovery.mjs:55-108"
      ],
      "cases": [
        "T05",
        "T08",
        "T09",
        "T10",
        "T11",
        "T31"
      ],
      "accept": "未决占用跨快照保留，受限只影响相应范围。到期重查、补发次数及金额上限同事务成立，结果只推进一次。",
      "advice": "以执行号记录快照覆盖依据和到期复核时间，补发阶段只消费同一决策，告警区分独立发生轮次。",
      "name": "业务原单与费用",
      "role": "受理前核权、预留预算，按执行留证、核账与解冻",
      "lists": [
        "01-02",
        "01-03",
        "01-05",
        "03-01",
        "03-02"
      ],
      "mode": "自主实现",
      "from": [
        "M03",
        "M06",
        "D03",
        "D05",
        "D09",
        "D11",
        "W01",
        "X05"
      ],
      "steps": [
        "1.02",
        "1.05",
        "1.06",
        "1.08",
        "2.03",
        "2.04"
      ],
      "phase": [
        "01",
        "03"
      ],
      "tag": "已有入口",
      "issues": [
        "DATA-001",
        "BUG-001",
        "BUG-002",
        "PERF-001",
        "BUG-003",
        "BUG-004",
        "BUG-005",
        "BUG-006",
        "BUG-007",
        "BUG-008",
        "BUG-009",
        "DATA-003",
        "BUG-010",
        "BUG-011",
        "TEST-001",
        "DATA-005",
        "DATA-006",
        "UI-001",
        "REQ-007",
        "MOD-003",
        "PERF-003",
        "ARCH-002",
        "DOC-001"
      ],
      "checks": [
        "E01",
        "E03",
        "E05",
        "E06",
        "E07",
        "E08",
        "E09",
        "E11",
        "E14",
        "E15",
        "E16",
        "E18",
        "E19",
        "E23",
        "E24"
      ]
    },
    {
      "id": "M05",
      "value": "给同一博主下的剧一个稳定身份，让补集、重合成和换机共享同一发布历史。",
      "boundary": "不跨博主判重，不在云端分剧、转码或代签入库回执。",
      "io": "分配、作品标识和顺序、缺口处置、文件摘要与质检报告 → 剧 ID、合并映射、成片版本与交付资格。",
      "owner": "目标由 M05 写稳定剧、合并映射和版本证据。D06–D08 提供依据，M07 独占写入库回执。",
      "up": [
        "M02",
        "M03",
        "D06",
        "D07",
        "D08"
      ],
      "rule": "原发布时间满 15 天与博主 60 天复查分开。新证据先登记就暂停旧交付，已入库则记待核对，不自动再发。",
      "design": "把身份证据与成片版本分开可避免换图、转派绕过防重。关键耦合在证据更新与回执确认必须按同一剧串行。",
      "actual": "当前 MatrixCatalogWork 仅记录博主目录，发布时间必填。Post 不表达有序分集及质检历史。共享剧和版本仍为设计。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:60-60",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:376-378",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:48-54",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:72-79",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:138-141",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:21-32",
        "server/libraries/nestjs-libraries/src/database/prisma/schema.prisma:2135-2150",
        "server/libraries/nestjs-libraries/src/database/prisma/schema.prisma:493-510",
        "docs/07-开发任务/并行任务/PM-20261227-002-任务书.md:3-3",
        "docs/07-开发任务/并行任务/PM-20261227-002-任务书.md:20-23"
      ],
      "tests": "现有归档页测试只到作品层。本次验证缺时间会整页拒绝。分组、未知待核、重复集和补集并发仍需按清单模拟。",
      "testRefs": [
        "server/scripts/matrix-collection.catalog.mjs:247-265",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/contracts-audit.mjs:18-29",
        "docs/07-开发任务/02-自动分剧与合成质检/01-分剧补集与完结判断清单.md:9-22",
        "docs/07-开发任务/02-自动分剧与合成质检/02-视频合成与独立质检清单.md:9-21"
      ],
      "cases": [
        "T21",
        "T22",
        "T23",
        "T24",
        "T25",
        "T26",
        "T27",
        "T28",
        "T29",
        "T34",
        "T37"
      ],
      "accept": "到期前后差一秒可解释。补集与回执按两种顺序竞争，只有当前版本可首次入库。合并已占用剧时归属不丢失。",
      "advice": "分清原始线索、已确认分集和交付清单。只在版本变更时标记受影响的下游证据，避免整批重跑。",
      "name": "剧目与版本",
      "role": "记录剧、分集版本和质检依据，接收桌面产出",
      "lists": [
        "02-01",
        "02-02",
        "03-01",
        "04-01"
      ],
      "mode": "自主实现",
      "from": [
        "M06",
        "M07",
        "D06",
        "D10"
      ],
      "steps": [
        "2.01",
        "2.02"
      ],
      "phase": [
        "02",
        "03",
        "04"
      ],
      "tag": "方案阶段",
      "issues": [
        "DATA-008",
        "TEST-002",
        "REQ-008"
      ],
      "checks": []
    },
    {
      "id": "M06",
      "value": "用已验证的频道条件生成一套可发布的中文素材，运营只需处理无法自动恢复的单项。",
      "boundary": "不持有供应商长期密钥，不直接执行生成，不替 M04 核账，不把候选当成正式占用。",
      "io": "成片、质检和剧情依据、有效频道条件与许可 → 字形、模板、次数快照、逐项审核与整套放行决定。",
      "owner": "目标由 M06 写创作规则、计数与审核快照。D09 保存素材和逐项结果，M04 写核权、预留和实扣证据。",
      "up": [
        "M04",
        "M05",
        "M08",
        "M09",
        "D09"
      ],
      "rule": "无候选零调用。标题、简介、封面各含首次最多 3 次。通过即停，转派不清零，复审不耗生成次数，旧审核不放行新版。",
      "design": "单项管理和整套校验有助于局部返工。建议共享候选硬条件，适用范围待 REQ-006 确认。T79、T80 只供对比排期，不提前引入同一过滤规则。",
      "actual": "PowerTokens 已有双端样例。Matrix API 尚未装配创作、审核与次数管理。已扣费且原图不可补领有协议规则，需测执行链。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:61-61",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:9-18",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:95-108",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:112-126",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:235-239",
        "docs/10-讨论与决策/2026/12月/DEC-005-PowerTokens工作站授权.md:13-29",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:195-205",
        "server/apps/backend/src/matrix/api.module.ts:19-39",
        "server/contracts/fixtures/powertokens-v1.json:36-44"
      ],
      "tests": "现有共享夹具检查保证两端一致。本次模拟字形与画幅冲突。仍需无人值守转派、断线续审及硬伤封顶测试。 E03 与 E13 涉及共享样例和规则核对，不含 PowerTokens 运行链。",
      "testRefs": [
        "scripts/check-shared-contracts.mjs:69-81",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/requirements.log.txt:26-27",
        "docs/07-开发任务/03-AI智能创作/01-候选频道与中文创作清单.md:9-17",
        "docs/07-开发任务/03-AI智能创作/02-素材审核与局部重做清单.md:9-17",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:149-157",
        "scripts/check-shared-contracts.mjs:15-18",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/fixture-check.log.txt:1-1",
        "docs/07-开发任务/03-AI智能创作/01-候选频道与中文创作清单.md:18-18"
      ],
      "cases": [
        "T30",
        "T31",
        "T32",
        "T33",
        "T34"
      ],
      "accept": "只有兼容繁体的频道就只做繁体，不改原字幕。三项计数能复现 3、1、2。三次全有硬伤留证停该剧，其他剧继续。",
      "advice": "共用频道匹配解释和版本指纹。对原单已计费、文件丢失且不可补领单独提示，防止换机再购买。",
      "name": "创作与审核策略",
      "role": "管模板、次数与审核规则快照，生成由桌面执行",
      "lists": [
        "03-01",
        "03-02"
      ],
      "mode": "自主实现",
      "from": [
        "M07",
        "D09",
        "X05"
      ],
      "steps": [
        "2.04"
      ],
      "phase": [
        "03"
      ],
      "tag": "方案阶段",
      "issues": [
        "REQ-005",
        "REQ-006",
        "DOC-001"
      ],
      "checks": [
        "E03",
        "E13"
      ]
    },
    {
      "id": "M07",
      "value": "让运营在共享片库按剧选片，让工作站凭可信回执释放本地空间。",
      "boundary": "不代传大文件，不在入库时占频道或结算，不把 R2 写成功当作四项交付完成。",
      "io": "当前分配、成片和审核版本、许可、两对象独立核验及 UTF-8 两正文 → 唯一回执、七项筛选、可用性及清理凭据。",
      "owner": "目标由 M07 写交付清单、回执、片库可用性与清理记录。X03 只交核验证据，D04 自查本地文件和引用。",
      "up": [
        "M02",
        "M05",
        "M06",
        "M08",
        "X03"
      ],
      "rule": "四项同版才自动入库。回执匹配才清本地独占文件。首次全部公开核验通过满 60 分钟再复核，只删该 R2 视频，不释放发布归属。",
      "design": "入库、占用、公开和清理分离便于独立恢复。旧版已传未入库与处理失败的保留对象需分开记录。",
      "actual": "现有 Media 与通用上传不表达同版四项回执。Matrix API 无交付与片库入口，正式持久化未实施。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:62-62",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:138-141",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:7-22",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:26-44",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:58-76",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:207-213",
        "server/apps/backend/src/matrix/api.module.ts:19-39",
        "server/libraries/nestjs-libraries/src/database/prisma/media/media.service.ts:242-304",
        "docs/07-开发任务/并行任务/PM-20261227-001-任务书.md:3-3",
        "docs/07-开发任务/并行任务/PM-20261227-001-任务书.md:20-25"
      ],
      "tests": "现有为清单与设计用例。模拟缺图、文本错版、同路径替换、引用增加、迟到回执及删除超时，尚无业务通过证据。",
      "testRefs": [
        "docs/07-开发任务/04-云端入库与共享片库/01-同版交付与入库回执清单.md:9-21",
        "docs/07-开发任务/04-云端入库与共享片库/02-片库筛选与频道占用清单.md:9-19",
        "docs/07-开发任务/04-云端入库与共享片库/03-公开核验与云端清理清单.md:9-18",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:78-87"
      ],
      "cases": [
        "T33",
        "T34",
        "T35",
        "T36",
        "T37",
        "T39",
        "T40",
        "T41",
        "T42",
        "T43",
        "T44",
        "T86",
        "T98",
        "T100"
      ],
      "accept": "并发确认只发一份回执。旧回执不清新图。已占用不因筛选重新可选。首次 12:03 通过，13:03 复查后仅删指定视频。",
      "advice": "给未入库对象单独建立可核对清单，明确何时可回收。片库显示异常占用时按频道权限隐藏详情。",
      "name": "交付与共享片库",
      "role": "写同版清单、入库回执、可用性和清理凭据",
      "lists": [
        "04-01",
        "04-02",
        "04-03",
        "06-02"
      ],
      "mode": "自主实现",
      "from": [
        "M10",
        "M11",
        "D10"
      ],
      "steps": [
        "2.02",
        "2.03",
        "2.05",
        "3.03"
      ],
      "phase": [
        "04",
        "06"
      ],
      "tag": "方案阶段",
      "issues": [
        "REQ-004",
        "REQ-005",
        "REQ-008",
        "REQ-009"
      ],
      "checks": [
        "E22"
      ]
    },
    {
      "id": "M08",
      "value": "让下载、创作、交付和发布各自有许可依据，避免超期、超范围或超次数使用片源和配乐。",
      "boundary": "频道 OAuth 和运营上传同意单独检查。入库不消费发布次数，处理失败不视为成功结算。",
      "io": "素材、用途、地区、平台、时限、剩余次数与业务原单 → 分步准入、预留、释放、公开结算和拒绝原因。",
      "owner": "目标由 M08 独占写素材许可与用量。M10 在排期事务中调用预留，M11 在公开核验后调用结算。",
      "up": [
        "X01"
      ],
      "rule": "同一许可最后一次只有一单能预留。确认从未开始上传且原任务已停才能随取消释放。撤权后停止新增动作，已设定时须单独核对。",
      "design": "把许可与成员权限、频道连接、平台自动上传同意分开，能定位哪个条件失效。许可预留与时段同事务，平台回读在事务外。",
      "actual": "当前 MatrixChannels 写的是频道授权状态。素材许可、预留与跨阶段核验尚未装配。定时已生效后撤权的外部结果不完全可控。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:63-64",
        "docs/10-讨论与决策/2026/12月/DEC-020-六阶段生产范围与素材许可.md:13-25",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:414-418",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:132-136",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:50-54",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:165-174",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:189-193",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:219-247",
        "server/apps/backend/src/matrix/api.module.ts:19-39"
      ],
      "tests": "现有交接隔离测试只证明频道授权复核。许可争最后一次、定时后撤权、平台失联与迟到公开是独立待验分支。",
      "testRefs": [
        "server/scripts/matrix-access.postgres.mjs:379-390",
        "docs/07-开发任务/04-云端入库与共享片库/01-同版交付与入库回执清单.md:9-12",
        "docs/07-开发任务/04-云端入库与共享片库/02-片库筛选与频道占用清单.md:9-19",
        "docs/07-开发任务/06-自动发布与异常恢复/01-分段上传与原单恢复清单.md:9-13",
        "docs/07-开发任务/00-开发准备与联调/03-六阶段联调与试点清单.md:9-12"
      ],
      "cases": [
        "T18",
        "T33",
        "T37",
        "T41",
        "T44",
        "T64",
        "T68",
        "T69",
        "T70",
        "T100",
        "T101"
      ],
      "accept": "少配乐许可不上传。两剧争一次只预留一次，重放不增额。撤销未知显示仍可能公开并保留证据。原视频真实公开核验只结算一次。",
      "advice": "按动作输出缺少的授权及期限。排期、改期和调用平台前重查计划公开时刻，另定平台已接收定时后撤权的处置。",
      "name": "素材许可",
      "role": "管使用及发布授权、范围、占用和释放依据",
      "lists": [
        "00-03",
        "01-04",
        "02-01",
        "03-01",
        "04-01",
        "04-02",
        "04-03",
        "05-03",
        "06-01",
        "06-02"
      ],
      "mode": "自主实现",
      "from": [
        "M06",
        "M07",
        "M10",
        "M11",
        "D05",
        "D09",
        "D10"
      ],
      "steps": [
        "2.02",
        "3.01",
        "3.02",
        "3.03",
        "4.02"
      ],
      "phase": [
        "00",
        "01",
        "02",
        "03",
        "04",
        "05",
        "06"
      ],
      "tag": "方案阶段",
      "issues": [
        "REQ-003",
        "REQ-004"
      ],
      "checks": []
    },
    {
      "id": "M09",
      "value": "约束频道可见范围，登记授权请求、负责人交接、版本与复核结果。",
      "boundary": "登录不代表已获平台授权，交接不重写发布历史。排期和上传由后续模块发起。",
      "io": "提供 channelScope 规则，/matrix/channels/transfer 提交频道、目标成员与版本。beginGrant、confirmGrant、recheck 仅为内部操作。列表入口归 M10。",
      "owner": "MatrixChannels 写 Integration、MatrixGrantRequest、MatrixChannelTransfer。权限版本现由 invalidate 直写，目标委托 M01。",
      "up": [
        "M01",
        "X01"
      ],
      "rule": "管理员交接核同矩阵有效成员和期望版本。无可信平台证据时状态保留 INVALID 或转 UNKNOWN，旧授权回调不得覆盖新负责人。",
      "design": "channelScope 供日历和通知共用，交接与历史同事务。平台验证作为可信参数，仍需受控适配器。",
      "actual": "交接与过期回调拒绝已实测，S13 交接后授权 UNKNOWN、旧版本和旧请求 409。真实 Google OAuth、授权续期与频道分组继承未接。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:64-64",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:33-65",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:68-90",
        "server/apps/backend/src/matrix/access.controller.ts:33-60",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:27-105",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:110-166",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:220-249",
        "server/apps/backend/src/matrix/calendar.controller.ts:8-16",
        "server/libraries/nestjs-libraries/src/matrix/calendar/index.ts:28-36"
      ],
      "tests": "已有并发争抢、错选、重复回调、授权复核和交接过滤测试。补接入后撤销、过期及配置继承。",
      "testRefs": [
        "server/scripts/matrix-access.postgres.mjs:230-275",
        "server/scripts/matrix-access.postgres.mjs:293-367",
        "server/scripts/matrix-access.browser.mjs:103-131"
      ],
      "cases": [
        "T30",
        "T45",
        "T46",
        "T47",
        "T50",
        "T51",
        "T52",
        "T53",
        "T54",
        "T55",
        "T56",
        "T57"
      ],
      "accept": "同频道同版本只有一次交接生效。新旧负责人、权限版本、通知和历史一致，授权不明时不得上传。继承按目标用例另验。",
      "advice": "沿用组织锁、频道版本和可信验证边界，事务内调用 M01 刷新权限，把配置继承与批量修改分离。",
      "name": "频道与配置",
      "role": "管频道归属、授权状态、分组、候选与继承",
      "lists": [
        "03-01",
        "04-02",
        "05-01",
        "05-02",
        "05-04"
      ],
      "mode": "局部改造",
      "from": [
        "M06",
        "M10",
        "M11",
        "M12",
        "D09",
        "W02"
      ],
      "steps": [
        "1.01",
        "1.02",
        "2.04",
        "3.01"
      ],
      "phase": [
        "03",
        "04",
        "05"
      ],
      "tag": "已有入口",
      "issues": [
        "REQ-001",
        "REQ-002",
        "REQ-003",
        "REQ-006",
        "MOD-002"
      ],
      "checks": [
        "E01",
        "E03",
        "E05",
        "E09"
      ]
    },
    {
      "id": "M10",
      "value": "在同一日历协调多频道空位、补排和手动改期，避免重复占剧及超出每日上限。",
      "boundary": "不接通原 Post 写入口，不上传视频，不以浏览器日期结算频道名额。",
      "io": "当前 /integrations/list 由 CalendarController 调用 MatrixCalendar.channels 并使用 M09 的 channelScope 读取。目标为 频道配置、严格匹配片库、许可、当地时段和原单状态 → 带版本的计划、剧归属、名额预留和发布建单请求。",
      "owner": "现行 MatrixCalendar 只读 Post 与 Integration。目标 M10 写排期时段、计划版本及轮转位置，M11 写发布单。",
      "up": [
        "M07",
        "M08",
        "M09",
        "M11"
      ],
      "rule": "先核可顺延原单，再轮转取首次入库最早的合格剧。并列按稳定剧 ID。草稿不占位，改期未知保护两处时段。",
      "design": "读视图可复用。写排期须统一手动、批量、自动和 Pi 的事务边界，分清展示时区、频道自然日和 UTC 瞬间。",
      "actual": "已装配只读频道、日历和分页。实测夏令时周视图卡片重漏、同刻分页非稳定、宽屏首次默认周视图。排期写入未接。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:65-65",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:134-139",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:197-208",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:216-229",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:235-247",
        "server/libraries/nestjs-libraries/src/matrix/calendar/index.ts:73-81",
        "server/apps/frontend/src/components/matrix/calendar.tsx:27-33",
        "server/apps/frontend/src/components/launches/calendar.tsx:822-829",
        "server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts:220-259",
        "server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts:281-289",
        "server/apps/backend/src/matrix/calendar.controller.ts:18-27",
        "server/apps/backend/src/matrix/calendar.controller.ts:8-16",
        "server/libraries/nestjs-libraries/src/matrix/calendar/index.ts:28-36"
      ],
      "tests": "现有日历和隔离库测试覆盖基础权限与不同时间分页。本次 JSDOM 双时区、总控 PostgreSQL 同刻 201 条翻页交叉验证。并发写排期待测。",
      "testRefs": [
        "server/scripts/matrix-web.test.mjs:194-212",
        "server/scripts/matrix-access.postgres.mjs:391-439",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-audit.mjs:78-153",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/cross.mjs:70-83",
        "docs/07-开发任务/05-频道矩阵与运营管理/03-排期事务与定时撤销清单.md:9-12",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/list-state-audit.mjs:20-53"
      ],
      "cases": [
        "T41",
        "T44",
        "T58",
        "T59",
        "T60",
        "T61",
        "T62",
        "T63",
        "T65",
        "T67",
        "T68",
        "T69",
        "T70",
        "T71",
        "T72",
        "T73",
        "T74",
        "T75",
        "T76",
        "T77",
        "T78",
        "T79",
        "T80",
        "T81",
        "T82",
        "T83",
        "T84",
        "T87",
        "T88",
        "T104"
      ],
      "accept": "周视图每个有权记录仅出现一次，同刻编辑正文不致翻页重漏。10 部三频道分 4、3、3，重启从 B 续。旧操作不覆盖已确认的新排期。",
      "advice": "先修只读时区和稳定排序。写入前确定跳时、重复时刻的创建规则，所有排期入口共用可复核的判定结果。",
      "name": "排期与轮排",
      "role": "写频道时段、选剧和排期版本，调用许可与片库用例",
      "lists": [
        "04-02",
        "05-03",
        "05-04",
        "06-03"
      ],
      "mode": "局部改造",
      "from": [
        "W02"
      ],
      "steps": [
        "1.01",
        "3.01",
        "3.02"
      ],
      "phase": [
        "04",
        "05",
        "06"
      ],
      "tag": "已有入口",
      "issues": [
        "BUG-012",
        "DATA-004",
        "REQ-001",
        "REQ-003",
        "REQ-004",
        "REQ-006",
        "UI-003",
        "DOC-001",
        "DEBT-001",
        "UI-005"
      ],
      "checks": [
        "E01",
        "E05",
        "E09",
        "E11",
        "E12",
        "E13",
        "E14",
        "E16",
        "E19",
        "E22"
      ]
    },
    {
      "id": "M11",
      "value": "视频从私密上传到实际公开始终沿一份原单恢复，避免重复上传、补选和误结算。",
      "boundary": "不经业务服务器转发大文件。工作流就绪、上游 ready、已得 ID 或定时成功都不足以认定实际公开。",
      "io": "计划版本、素材、许可、频道状态和并发额度 → 执行号、会话、平台偏移、视频 ID、封面与公开证据、结算及通知事件。",
      "owner": "目标 M11 写原单、待投递事件、执行历史与平台核验。M08 写许可结算，M07 据首次完整核验决定清理。",
      "up": [
        "M07",
        "M08",
        "M09",
        "X02",
        "X04"
      ],
      "rule": "先登记后执行，未知查原单，已有 ID 禁重传。续传默认首次外 3 次，封面另计。只在明确 failed 时保留原剧并核对补选资格。",
      "design": "持久事件和版本比较可隔离迟到结果。拆开传输、处理、封面、定时与公开证据，避免一个成功标志驱动清理。",
      "actual": "编排进程只装配 readiness。上游提取方法实测 failed、terminated 或超时可返回 ready，只能参考思路。正式发布用例尚未接入。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:66-66",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:161-174",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:7-28",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:32-50",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:69-73",
        "docs/05-技术架构/05-媒体与智能体/入库排期与发布恢复.md:9-11",
        "server/apps/orchestrator/src/app.module.ts:6-12",
        "server/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts:620-657"
      ],
      "tests": "就绪测试断言只有 matrixReadiness。本次隔离探测异常平台回包。仍须模拟外部成功、内部超时、迟到回执与多次补选竞争。",
      "testRefs": [
        "server/scripts/matrix-temporal.test.mjs:61-79",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/contracts-audit.mjs:56-80",
        "docs/07-开发任务/06-自动发布与异常恢复/01-分段上传与原单恢复清单.md:9-13",
        "docs/07-开发任务/06-自动发布与异常恢复/02-封面处理与发布核验清单.md:9-25"
      ],
      "cases": [
        "T38",
        "T41",
        "T61",
        "T63",
        "T64",
        "T65",
        "T66",
        "T68",
        "T69",
        "T70",
        "T71",
        "T85",
        "T86",
        "T89",
        "T90",
        "T91",
        "T92",
        "T93",
        "T94",
        "T95",
        "T96",
        "T97",
        "T98",
        "T99",
        "T100",
        "T101",
        "T102",
        "T103",
        "T104",
        "T105",
        "T106",
        "T107",
        "T108",
        "T112",
        "T113"
      ],
      "accept": "末段丢回执只查原会话。自动封面不提前公开，处理失败不入成功结算。迟到和重启不增加发布、扣量或补选次数。",
      "advice": "补齐替补剧再次失败、外部手动改图和撤权失联三类判定。将通知补送与发布恢复分开，减少误触发。",
      "name": "发布与恢复",
      "role": "管发布原单、外部会话、视频 ID、撤销及公开证据",
      "lists": [
        "04-03",
        "05-03",
        "05-04",
        "06-01",
        "06-02",
        "06-03"
      ],
      "mode": "自主实现",
      "from": [
        "M10"
      ],
      "steps": [
        "2.03",
        "3.01",
        "3.02",
        "3.03",
        "4.02"
      ],
      "phase": [
        "04",
        "05",
        "06"
      ],
      "tag": "方案阶段",
      "issues": [
        "REQ-001",
        "REQ-003",
        "REQ-004",
        "REQ-005",
        "REQ-009",
        "DOC-001"
      ],
      "checks": [
        "E13",
        "E22"
      ]
    },
    {
      "id": "M12",
      "value": "按当前负责范围提供异常通知和未读统计，目标支持个人已读、聚合与恢复追踪。",
      "boundary": "不接管频道或账务凭证，不因查看通知恢复任务、上传或清空全员未读。",
      "io": "/notifications 返回可见未读总数，/notifications/list 返回最近十条可见内容及 unread 标记。",
      "owner": "现行 MatrixNotifications 只读 Notifications 和 User.lastReadNotifications。逐人已读及去重事件为目标，原始业务证据仍归来源模块。",
      "up": [
        "M01",
        "M09",
        "X01"
      ],
      "rule": "管理员可见矩阵与频道事件，运营只见其负责的频道。旧全局游标不能推断新负责人已读。",
      "design": "两种查询共用 channelScope。个人已读未建，频道记录始终算未读，窗口计数与全量统计口径需在呈现层区分。",
      "actual": "S13 交接后两人分别 12 和 1 条，最近窗口 10 条。S18 停用账号拒绝访问，记录保留。无个人已读及恢复写入口。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:67-67",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:77-94",
        "server/apps/backend/src/matrix/notifications.controller.ts:1-20",
        "server/libraries/nestjs-libraries/src/matrix/notifications/index.ts:11-68",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:27-42"
      ],
      "tests": "交接后可见集和未读数已有断言，补窗口超额、同刻排序、个人已读及通知恢复去重。",
      "testRefs": [
        "server/scripts/matrix-access.postgres.mjs:283-292",
        "server/scripts/matrix-access.postgres.mjs:325-367"
      ],
      "cases": [
        "T109",
        "T110",
        "T111",
        "T112",
        "T113"
      ],
      "accept": "交接前后按当前负责范围过滤，个人阅读只改变本人该条状态。未读与待处理独立，故障聚合及恢复留痕。",
      "advice": "复用可见范围，按成员与事件建幂等阅读记录，分页采用稳定顺序并提供总数，业务恢复由原模块确认。",
      "name": "通知与审计",
      "role": "管事件、告警聚合、可见范围和审计轨迹",
      "lists": [
        "00-03",
        "01-05",
        "05-01",
        "06-03"
      ],
      "mode": "局部改造",
      "from": [
        "W02"
      ],
      "steps": [
        "1.01",
        "1.07",
        "3.03"
      ],
      "phase": [
        "00",
        "01",
        "05",
        "06"
      ],
      "tag": "已有入口",
      "issues": [
        "REQ-002",
        "REQ-003",
        "UI-004"
      ],
      "checks": [
        "E01",
        "E05",
        "E09"
      ]
    },
    {
      "id": "D01",
      "value": "把操作交给正确的工作区和后台实例，使关窗、重连、退出具有可核对的结果。",
      "boundary": "窗口负责展示和命令，设备资格、采集计费、持久任务分别交给 M02、M04 与 Rust 后台。",
      "io": "React 操作 → 调试工作站 Tauri 命令 → IPC v2 → 快照 v1。采集调试页另走 /__recovery/。",
      "owner": "现行 React 保存界面及未确认模拟请求，Tauri 持有连接，后台独占工作区，业务原单归 M04。",
      "up": [
        "D02",
        "D03",
        "D11"
      ],
      "rule": "窗口与实例绑定，修改带修订号。启动、调试工作站、采集调试三条入口分开。采集快照校验弱于模拟任务契约。",
      "design": "壳、存储和窗口分层清楚。采集调试页把网络读取、类型校验和动作限制放在同一 Hook，新增状态容易漏检。",
      "actual": "默认仅启动页。工作站特性限调试构建，托盘与模拟任务 IPC 已接。采集页为 Vite 调试代理，正式采集 IPC、设备证明和安装包待接。",
      "evidence": [
        "docs/05-技术架构/02-桌面端架构/Desktop.md:30-45",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:46-60",
        "desktop/apps/web/src/App.tsx:16-44",
        "desktop/crates/desktop-shell/src/main.rs:12-33",
        "desktop/crates/desktop-shell/src/workstation.rs:57-109",
        "desktop/apps/web/src/features/recovery/useStation.ts:206-245"
      ],
      "tests": "已有构建隔离、旧实例与退出确认测试。Chromium 注入错站、字符串完成值和空限制项，后两者暴露误判及整页降级。总控另跑 Windows 工程门禁，未实操原生窗口。",
      "testRefs": [
        "desktop/tests/build-isolation.test.mjs:30-55",
        "desktop/crates/desktop-daemon/tests/recovery.rs:153-194",
        "desktop/crates/desktop-shell/src/workstation.rs:175-227"
      ],
      "cases": [
        "T01",
        "T05"
      ],
      "accept": "错站、错实例、未知完成值均不能改写视图或发命令。关窗保活，退出未确认可重试。正式验证另需原生多实例与禁用恢复。",
      "advice": "复用通用响应校验入口，把采集快照转成明确状态后再渲染。构建隔离断言同时覆盖两套调试路由。",
      "name": "工作站运行与界面",
      "role": "Tauri、React、TypeScript 通过受控命令连接独立 Rust 后台",
      "lists": [
        "00-01",
        "01-01",
        "01-05"
      ],
      "mode": "自主实现",
      "from": [],
      "steps": [
        "1.03",
        "1.08"
      ],
      "phase": [
        "00",
        "01"
      ],
      "tag": "已有入口",
      "issues": [
        "UI-002",
        "ARCH-001",
        "CODE-001"
      ],
      "checks": [
        "E01",
        "E02",
        "E03",
        "E08",
        "E10",
        "E19",
        "E23"
      ]
    },
    {
      "id": "D02",
      "value": "工作站自主发现并预览博主，展示矩阵归属，依据当前有效分配发起采集申请。",
      "boundary": "浏览不占用。服务端裁定唯一归属和排除状态，页面不能自行分配、选游标或放行初筛。",
      "io": "主页、UID 或关键词等 → 预览、归属查询和领取 → 发现、我的、全部博主视图。调试代理与 Rust 消费 creators/lookup 和 claim。",
      "owner": "现行页面只存筛选、待确认预览和站点。M03 保存共享身份和来源，M02 保存分配，工作站保留本地映射。",
      "up": [
        "M02",
        "M03",
        "D03"
      ],
      "rule": "平台和原文 UID 是身份依据，昵称不合并。黑名单、重复提示和预览有效性分布在 React、代理和服务端。",
      "design": "主页解析和展示判断已有纯函数。入口代理额外直查共享库和拼来源，正式接入需要与服务端统一可信来源和归属口径。",
      "actual": "已演示标准主页预览、UID 导入、双站重复提示和只读归属。关键词、相似、热榜是合成结果。评级、定时策略、完整多源核验未实现。",
      "evidence": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:65-87",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:279-320",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:445-464",
        "desktop/apps/web/src/features/recovery/catalog.ts:24-33",
        "desktop/apps/web/src/features/recovery/Creators.tsx:111-172",
        "scripts/quality/recovery-catalog.mjs:65-98",
        "scripts/quality/recovery-workspace.mjs:304-341",
        "server/libraries/nestjs-libraries/src/matrix/collection/creators.ts:106-130",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:53-90"
      ],
      "tests": "已有伪造链接、冲突映射、有效分配、双站重复和预览重放断言。黑名单在回执阶段命中仍会打断无关请求。四入口真实并发待验。",
      "testRefs": [
        "desktop/tests/recovery-catalog.test.mjs:34-84",
        "desktop/tests/recovery-catalog.test.mjs:133-157",
        "desktop/crates/desktop-daemon/tests/scenarios/permissions.rs:70-118"
      ],
      "cases": [
        "T02",
        "T03",
        "T04",
        "T05",
        "T11",
        "T12",
        "T13",
        "T14",
        "T15"
      ],
      "accept": "同名异人分开，长标识无损。四来源命中同人仅一活动归属，浏览不占归属，补查须独立获准。转派后旧机只读，解除排除不重放旧请求。",
      "advice": "将预览依据、策略版本和来源显式交给认领用例，正式接入复用一套归属判定和失效提示。",
      "name": "发现与博主管理",
      "role": "发现博主、我的博主、全部博主，申请归属并显示重复提示",
      "lists": [
        "01-03",
        "01-04"
      ],
      "mode": "自主实现",
      "from": [
        "D01"
      ],
      "steps": [
        "2.01"
      ],
      "phase": [
        "01"
      ],
      "tag": "已有入口",
      "issues": [
        "BUG-003",
        "DATA-002",
        "UI-002"
      ],
      "checks": [
        "E01",
        "E03",
        "E08",
        "E10"
      ]
    },
    {
      "id": "D03",
      "value": "以合规成本获取博主身份和作品目录，保存每页依据，避免重复付费或拿不完整目录推断缺集。",
      "boundary": "工作站只按许可发送。M04 管预算、许可和结算，M03 管共享目录。目录成功不代表初筛通过或已下载。",
      "io": "冻结查询、批次、分配和位置 → collection/authorize → 回环模拟提供方 → collection/receipts → 页、作品、游标或待核证据。",
      "owner": "现行 Rust 维护 SQLite 请求、执行、原始位置与作品投影。M03 写共享身份目录，M04 写服务端原单及费用。",
      "up": [
        "M02",
        "M03",
        "M04",
        "D04",
        "D11"
      ],
      "rule": "首屏 App 优先，续页沿原接口，首条确认元数据保留。仅可证明未发或未计费的首屏服务故障可切 Web。页校验、查重、限流范围分散在两端。",
      "design": "Intent、Page、Permit 与 HTTP 发送拆开，有利于隔离测试。新旧接口的空页、限制范围和续页链判断不同步，队列还依赖入队顺序。",
      "actual": "调试后台只允许回环，自动重试和跳转关闭。主页、首屏、重叠去重、转派复用已演示。后页和初筛为模拟，真实 TikHub、60 天增量及正式初筛均待接。",
      "evidence": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:25-43",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:88-96",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:193-214",
        "desktop/crates/desktop-daemon/src/collection/http.rs:20-46",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:221-270",
        "desktop/crates/app-core/src/collection/page.rs:263-312",
        "desktop/crates/app-core/src/collection/catalog.rs:152-195",
        "scripts/quality/recovery-catalog.mjs:153-173",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:95-117"
      ],
      "tests": "已有目录回放、重叠页、丢确认及跨站续读断言。新增回环测试覆盖接口级限制、空页、V5 乱序和旧键遮挡。真实字段、费用与长稳待验。",
      "testRefs": [
        "desktop/crates/desktop-daemon/tests/scenarios/catalog.rs:170-204",
        "desktop/crates/desktop-daemon/tests/scenarios/catalog/review.rs:391-459",
        "desktop/crates/desktop-daemon/tests/scenarios/receipts.rs:198-233",
        "desktop/tests/recovery-catalog.test.mjs:159-189"
      ],
      "cases": [
        "T02",
        "T03",
        "T04",
        "T05",
        "T06",
        "T07",
        "T08",
        "T09",
        "T10",
        "T11",
        "T12"
      ],
      "accept": "发现按批准查询，已分配采集须校验有效分配，同执行至多一次。续页必须来自前页确认。空页仍有下一页、重复游标或无进展只暂停相关链，其他接口照常。",
      "advice": "让四接口共享限制范围和分页状态表，按已确认前驱关联后继，区分全局查询去重与当前执行资格。",
      "name": "采集与目录",
      "role": "获准后用共享专用 Key 直连 TikHub，落本地作品与游标",
      "lists": [
        "01-02",
        "01-03",
        "01-05"
      ],
      "mode": "自主实现",
      "from": [
        "D01",
        "D02",
        "D05",
        "D06"
      ],
      "steps": [
        "1.04",
        "2.01"
      ],
      "phase": [
        "01"
      ],
      "tag": "已有入口",
      "issues": [
        "BUG-001",
        "PERF-001",
        "BUG-003",
        "BUG-004",
        "BUG-005",
        "BUG-007",
        "BUG-008",
        "BUG-009",
        "DATA-002",
        "BUG-011",
        "BUG-013",
        "MOD-001",
        "DATA-007",
        "ARCH-002",
        "DATA-008"
      ],
      "checks": [
        "E01",
        "E02",
        "E03",
        "E06",
        "E07",
        "E08",
        "E10",
        "E11",
        "E13",
        "E15",
        "E19",
        "E23",
        "E24"
      ]
    },
    {
      "id": "D04",
      "value": "保留可恢复的本机事实，并在迁移和清理时保护仍在用的素材。",
      "boundary": "本地文件路径、SQLite 记录不能代替共享权限或入库回执。媒体清理只处理归属明确的独占文件。",
      "io": "工作区标记、设置、任务、页及回执 → 原子设置文件及两套 SQLite。目标再接文件摘要、空间预留、引用、迁移和清理记录。",
      "owner": "现行后台持有工作区锁，TaskStore 与 Ledger 分库写入。目标 D04 管本机文件身份和引用，M07 签发入库依据。",
      "up": [],
      "rule": "已建目录缺库、身份冲突、坏数据或未来版本须保留现场。模拟库单独处理锁忙，采集库将存储错误统一折成无效数据。",
      "design": "分库降低数据串用，库错误传播仍共用进程。设置保存和模拟迁移可复用，媒体保留和迁移须单独定义提交点。",
      "actual": "工作区互斥、设置原子写、模拟进度、采集 SQLite 及去重投影存在。未接正式素材库、文件身份索引、跨盘迁移、独占清理和空间调度。",
      "evidence": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:341-350",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:394-410",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:14-22",
        "desktop/crates/desktop-daemon/src/transport.rs:93-139",
        "desktop/crates/app-core/src/settings/store.rs:23-63",
        "desktop/crates/app-core/src/simulation/infra.rs:55-102",
        "desktop/crates/app-core/src/collection/mod.rs:28-93",
        "desktop/crates/app-core/src/collection/catalog.rs:22-71"
      ],
      "tests": "既有设置坏文件、未知版本、占锁和提交回滚测试。短时持锁实验区分模拟库自恢复与采集库退出。媒体迁移、引用变化未实测。",
      "testRefs": [
        "desktop/crates/app-core/src/settings/store.rs:70-97",
        "desktop/crates/app-core/tests/simulation.rs:219-247",
        "desktop/crates/app-core/tests/simulation.rs:269-331",
        "desktop/crates/app-core/src/collection/catalog.rs:198-238"
      ],
      "cases": [
        "T19",
        "T20",
        "T34",
        "T35",
        "T36"
      ],
      "accept": "锁忙不误判为坏库。25 GB 剩余扣 10 GB 保留与 8 GB 在途后最多新写 7 GB。迁移先验后切，回执和引用不符不删。",
      "advice": "统一分类锁忙、永久故障和版本错误。将确认过的文件身份与引用变动持久化，使迁移或清理中断可续办。",
      "name": "本地文件与存储",
      "role": "管文件归属、摘要、空间、迁移与清理凭据",
      "lists": [
        "01-04",
        "02-02",
        "04-01"
      ],
      "mode": "自主实现",
      "from": [
        "D03",
        "D05",
        "D06",
        "D07",
        "D08",
        "D09",
        "D10",
        "D11"
      ],
      "steps": [
        "2.01",
        "2.05"
      ],
      "phase": [
        "01",
        "02",
        "04"
      ],
      "tag": "已有入口",
      "issues": [
        "MOD-001",
        "ARCH-001"
      ],
      "checks": [
        "E01",
        "E02",
        "E10"
      ]
    },
    {
      "id": "D05",
      "value": "在许可和空间范围内取得可核验的分集，避免下载重复文件或拼接错误断点。",
      "boundary": "负责取址和传输。剧集分组、云端交付与共享费用各归 D06、D10、M04。",
      "io": "目标以已选作品、许可、分配、文件版本和地址为输入，经获准取址及范围续传，输出文件、校验记录和缺口。",
      "owner": "目标 D05 记录各集尝试、地址状态和已确认范围，D04 持有文件及引用，M04 裁定追加取址费用。",
      "up": [
        "D03",
        "D04",
        "D11",
        "M02",
        "M04",
        "M08"
      ],
      "rule": "半自动先确认。默认并行 2，单批最多 30。单集可恢复失败加试 3 次，断网不扣。确证过期后另核一次补取资格。",
      "design": "按集独立保存传输和取址两套计数，跨批沿用作品版本。应与博主执行名额和合成队列解耦。",
      "actual": "仅有原稿和验收清单。现行回环请求传输 JSON 页，模拟任务计数不能充当媒体下载或续传证据。",
      "evidence": [
        "docs/07-开发任务/02-混合架构与进度总览.md:80-80",
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:44-45",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:189-191",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:234-250",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:341-350",
        "docs/05-技术架构/05-媒体与智能体/媒体生产与智能体.md:15-19",
        "desktop/crates/app-core/src/collection/page.rs:91-129"
      ],
      "tests": "暂无媒体下载实现用例。设计用可控 HTTP 源分别回正确区间、200 整件、版本变更和权限撤销，另测整机断线及跨批复用。",
      "testRefs": [
        "docs/07-开发任务/01-片源发现与采集/04-归属与分集下载清单.md:7-26",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:341-350"
      ],
      "cases": [
        "T13",
        "T14",
        "T16",
        "T17",
        "T18",
        "T19",
        "T20"
      ],
      "accept": "65 条按 30、30、5 传输。仅同版本且范围匹配才续写。第 25 集总计四次失败转整剧复核，第 26 集继续，重启计数不变。",
      "advice": "先用生成数据建立范围和版本校验测试，按任务区分取址费用与传输次数，防止整目录重复拉取。",
      "name": "分集下载",
      "role": "取址、续传、校验与复用，失败只影响相应分集",
      "lists": [
        "01-02",
        "01-04"
      ],
      "mode": "自主实现",
      "from": [
        "D06"
      ],
      "steps": [
        "2.01"
      ],
      "phase": [
        "01"
      ],
      "tag": "方案阶段",
      "issues": [],
      "checks": []
    },
    {
      "id": "D06",
      "value": "将同一博主的作品证据整理成可信的剧集顺序、缺口和可制作版本。",
      "boundary": "不按下载前缀、合集位置或昵称猜集号。计时到期不触发付费查询，剧情结局与缺集分开。",
      "io": "目标接收目录、分集元数据、已有确认及评估时点，输出稳定剧 ID、有序候选、缺集原因与版本变更。",
      "owner": "目标本机记录归组、候选、缺口和判断依据，M05 保存共享剧目版本与入账先后。",
      "up": [
        "D03",
        "D04",
        "D05",
        "M05"
      ],
      "rule": "同一作者内综合判断，弱证据留候选。从同剧最新已知新正片原始发布时间满 15 天判定，补旧集不重计。目录核对周期另算。",
      "design": "先按固定输入和评估时点做可重放判断，独立于下载批次。归组、计时与交付资格分别表达有利于变更复验。",
      "actual": "有分组样本及未派工讨论稿。目录中可有明确集号或未知值，尚无分剧引擎、缺口决策与共享版本闭环。",
      "evidence": [
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:7-18",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:44-79",
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:59-64",
        "docs/05-技术架构/05-媒体与智能体/媒体生产与智能体.md:19-21",
        "docs/07-开发任务/并行任务/PM-20261227-002-任务书.md:3-14",
        "desktop/crates/app-core/src/collection/page.rs:165-173"
      ],
      "tests": "暂有原稿样本和拟定用例，未找到可执行分剧测试。需固定时钟覆盖 15 天前后、热榜先发现、补集晚到、未知集号和换机。",
      "testRefs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:18-42",
        "docs/07-开发任务/02-自动分剧与合成质检/01-分剧补集与完结判断清单.md:7-22"
      ],
      "cases": [
        "T21",
        "T22",
        "T23",
        "T24",
        "T25",
        "T34"
      ],
      "accept": "弱线索不跨剧拼接，倒序文件名不改集序。15 天阈值只由新正片重算。关键缺口待补，新增证据先于入库时停止旧版交付。",
      "advice": "把判断与文件读写分开，给每个归组、缺口、期限及改版结论保留来源，方便隔离回放。",
      "name": "自动分剧",
      "role": "记录分组、集序、缺集、补集和完结依据",
      "lists": [
        "01-04",
        "02-01"
      ],
      "mode": "自主实现",
      "from": [
        "M05",
        "D07",
        "D08"
      ],
      "steps": [
        "2.01"
      ],
      "phase": [
        "01",
        "02"
      ],
      "tag": "方案阶段",
      "issues": [
        "DATA-008"
      ],
      "checks": []
    },
    {
      "id": "D07",
      "value": "按冻结集序生成临时成片，尽量直接复制兼容轨道，保留原始画幅、首尾和音画。",
      "boundary": "不决定分剧归属，不自行签发质检结论，不以 FFmpeg 退出码直接放行交付。",
      "io": "目标为有序作品和文件清单 → FFprobe 探测 → 轨道策略与 FFmpeg 合成 → 临时成片、实际读取记录和参数。",
      "owner": "目标记录本地探测、执行参数、处理位置和临时输出，D04 保存文件身份，D08 独立核验。",
      "up": [
        "D04",
        "D06",
        "D11"
      ],
      "rule": "相同比例时按集数选择分辨率，并列取较高档。只转不兼容部分，预处理乱序按原位回填。缺轨或不能保留原画幅则暂停该剧。",
      "design": "探测、策略和合成可独立演进。把实际读取记录交给质检，避免拼接器自己证明顺序正确。",
      "actual": "有六集拼接耗时和音频告警研究。未在当前桌面主流程接入 FFprobe、FFmpeg 生产任务、进程退出和持久检查点。",
      "evidence": [
        "docs/07-开发任务/02-混合架构与进度总览.md:82-82",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:81-97",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:132-148",
        "docs/05-技术架构/05-媒体与智能体/媒体生产与智能体.md:23-32",
        "docs/01-六阶段方案/依据/VideoHub-短剧合成耗时对照-20261225.md:7-19"
      ],
      "tests": "历史试验包含复制、转封装和音轨处理，未覆盖目标安装包。需以授权或生成样片测旋转、混编码、采样率、乱序完成与中断。 本轮合成对照复核复制接缝与缺轨。",
      "testRefs": [
        "docs/01-六阶段方案/依据/VideoHub-短剧合成耗时对照-20261225.md:27-32",
        "docs/07-开发任务/02-自动分剧与合成质检/02-视频合成与独立质检清单.md:7-21"
      ],
      "cases": [
        "T26",
        "T27",
        "T28",
        "T29"
      ],
      "accept": "兼容样片一次拼接，无需逐集转封装。两段 2 秒异编码顺播约 4 秒，不能变成多轨并播。仅修音轨时保留视频。",
      "advice": "先交付清单到轨道策略的可测规则，冻结实际读取序列，再接执行器及失效版本清理。",
      "name": "视频生产",
      "role": "FFprobe 探测，FFmpeg 优先复制兼容轨道",
      "lists": [
        "02-02"
      ],
      "mode": "自主实现",
      "from": [
        "M05",
        "D08"
      ],
      "steps": [
        "2.01"
      ],
      "phase": [
        "02"
      ],
      "tag": "仅验证",
      "issues": [
        "TEST-002"
      ],
      "checks": [
        "E21"
      ]
    },
    {
      "id": "D08",
      "value": "独立检出错序、重复、漏集和音画异常，阻止问题成片进入创作和交付。",
      "boundary": "不把计划清单或总时长当作唯一答案，不代替分剧决策、许可核验或云端整件核验。",
      "io": "目标消费冻结清单、原片、实际读取日志与临时成片，输出同版本质检报告、水印抽检范围、修复建议或暂停依据。",
      "owner": "目标 D08 保存质检记录及结论，M05 留存共享版本依据，D11 记录原任务重做和恢复。",
      "up": [
        "D04",
        "D06",
        "D07",
        "D11"
      ],
      "rule": "比对实际读取和输出，检查可解码性、首尾、中段和每个接缝。失败同任务最多自动重合成一次。断电和预处理不额外计次。",
      "design": "独立验证源清单和结果可检出等长替换。修复和复检需绑定同一任务并区分不同成片版本。",
      "actual": "已有等长错序与接缝研究，未形成可调度的独立验证器、报告模型或重合成恢复流程。",
      "evidence": [
        "docs/07-开发任务/02-混合架构与进度总览.md:83-83",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:98-131",
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:62-64",
        "docs/05-技术架构/05-媒体与智能体/媒体生产与智能体.md:27-32"
      ],
      "tests": "等长错序、重复、缺轨和有意静音已用独立标记与音频采样复核。历史调换同长片段的研究只能证明单看时长不够。需构造错序、等长替换、未读到清单项、缺参考时间和修复后再失败。",
      "testRefs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:112-131",
        "docs/07-开发任务/02-自动分剧与合成质检/02-视频合成与独立质检清单.md:14-21"
      ],
      "cases": [
        "T26",
        "T27",
        "T28",
        "T29",
        "T33"
      ],
      "accept": "等时长错拼仍被拒。重启、转派或改参数不重置重做额度。二次失败保留证据，只停该剧。未检位置不得标记无水印。",
      "advice": "先建立独立于拼接清单生成器的错序夹具，再验证报告与版本绑定，降低错误结果被共同接受的风险。",
      "name": "独立质检",
      "role": "比对分集、成片、音画和时长，留存报告",
      "lists": [
        "02-02",
        "03-01",
        "04-01"
      ],
      "mode": "自主实现",
      "from": [
        "M05",
        "D09",
        "D10"
      ],
      "steps": [
        "2.01"
      ],
      "phase": [
        "02",
        "03",
        "04"
      ],
      "tag": "仅验证",
      "issues": [
        "TEST-002"
      ],
      "checks": [
        "E21"
      ]
    },
    {
      "id": "D09",
      "value": "为通过质检的成片制作一套符合中文候选频道要求的标题、简介与最终封面。",
      "boundary": "不占频道、不做发布。模型和 Pi 推理仅经 PowerTokens，Matrix 核权预算，工作站模型正文不经 Matrix 转发。",
      "io": "目标接收成片版、剧情依据、简繁要求和模板快照 → 按原单直连 PowerTokens → 每项生成与审核记录、最终素材。",
      "owner": "目标工作站保存本地输入、候选和审核依据，M06 管策略与次数规则，M04 管原单预算，M09 提供频道候选。",
      "up": [
        "D08",
        "D04",
        "D11",
        "M02",
        "M04",
        "M06",
        "M08",
        "M09",
        "X05"
      ],
      "rule": "无可用匹配频道零调用。令牌 24 小时自动续期，每单受理前核权。每项含首次最多 3 次，复审不扣次数，不明结果不换模型重发。",
      "design": "生成和复审各自可恢复，模板、成片版、请求与素材摘要需要贯通。令牌生命周期与业务去重分开。",
      "actual": "仅有规则、接入设计和验证清单。未接工作站模型令牌、逐单核验、生成审核、局部重做或 Pi 运行链。",
      "evidence": [
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:7-38",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:93-120",
        "docs/05-技术架构/05-媒体与智能体/媒体生产与智能体.md:45-66",
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:78-85",
        "docs/07-开发任务/02-混合架构与进度总览.md:84-84"
      ],
      "tests": "暂无运行测试。设计用模拟中转验证跨续期同单、撤权、超时不明、断线续审、字形和不合格项单独重做。 E03 与 E13 涉及共享样例和规则核对，不含 PowerTokens 运行链。",
      "testRefs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:143-152",
        "docs/07-开发任务/03-AI智能创作/01-候选频道与中文创作清单.md:9-15",
        "docs/07-开发任务/03-AI智能创作/02-素材审核与局部重做清单.md:7-17"
      ],
      "cases": [
        "T30",
        "T31",
        "T32",
        "T33",
        "T34",
        "T35"
      ],
      "accept": "无候选零费用请求。续期同单只执行和结算一次。标题、简介、封面可分别计 3、1、2 次。旧审核不晋级，新图须与现文案复审。",
      "advice": "先用模拟中转和标记图片核对请求去向与费用，再验证跨转派计数和迟到审核，避免模型切换重复执行。",
      "name": "AI 创作",
      "role": "直连 PowerTokens，保存剧情依据、素材与按项审核记录",
      "lists": [
        "03-01",
        "03-02"
      ],
      "mode": "自主实现",
      "from": [
        "M06",
        "D10"
      ],
      "steps": [
        "2.04"
      ],
      "phase": [
        "03"
      ],
      "tag": "方案阶段",
      "issues": [
        "REQ-006"
      ],
      "checks": [
        "E03",
        "E13"
      ]
    },
    {
      "id": "D10",
      "value": "交付同版四项，取得唯一入库回执，为安全清理和云端排期提供依据。",
      "boundary": "业务服务不转发视频或图片。工作站不签发回执、不启动排期、不处理 YouTube 上传及云端成片清理。",
      "io": "目标以成片、封面、标题、简介及审核清单为输入，前两项直传私有 R2，文案经业务 API，按原单取回入库回执。",
      "owner": "目标工作站保存待交付清单、上传分片和回执副本，M07 写唯一入库事实，X03 保存及核验对象，D04 执行本地清理。",
      "up": [
        "D04",
        "D08",
        "D09",
        "D11",
        "M02",
        "M05",
        "M07",
        "M08",
        "X03"
      ],
      "rule": "在线复核权限、分配、版本、许可。按四项字节数与完整摘要核验。中断先查原单，只补缺项。匹配回执后清理独占文件。",
      "design": "把上传进度、入库确认和清理进度分离。对象版本与内容摘要分别保留，换文案可以复用相同成片。",
      "actual": "只有入库和分片协议设计、预制四项讨论稿。当前工作站无真实 R2 直传、完整性核验、取回回执或清理入口。",
      "evidence": [
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:5-22",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:380-399",
        "docs/05-技术架构/05-媒体与智能体/入库排期与发布恢复.md:13-36",
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:91-98",
        "docs/07-开发任务/02-混合架构与进度总览.md:85-85"
      ],
      "tests": "未接执行器。目标测试分片中断、丢确认、替换封面、许可撤回、旧回执、补集同时入库，以及仅改文案。大于 1 GB 另验。",
      "testRefs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:78-82",
        "docs/07-开发任务/04-云端入库与共享片库/01-同版交付与入库回执清单.md:7-21"
      ],
      "cases": [
        "T33",
        "T34",
        "T35",
        "T36",
        "T85"
      ],
      "accept": "缺配乐许可不上传。错版拒绝，同版重复确认只一回执。丢回执先查询，清理失败不重传。只清独占生成文件并保护后来补入素材。",
      "advice": "先冻结四项清单和状态查询契约，在隔离存储演练丢确认、旧回执、引用变化和清理中断，再接授权大文件验证。",
      "name": "云端交付",
      "role": "直传视频与封面到私有 R2，经 API 提交文案，先查回执再清理",
      "lists": [
        "00-02",
        "04-01"
      ],
      "mode": "自主实现",
      "from": [],
      "steps": [
        "2.05",
        "4.02"
      ],
      "phase": [
        "00",
        "04"
      ],
      "tag": "方案阶段",
      "issues": [
        "REQ-008"
      ],
      "checks": [
        "E22"
      ]
    },
    {
      "id": "D11",
      "value": "从本机最后一次有效提交接续工作，使已确认步骤不重复执行，失去资格的旧任务不能推进新任务。",
      "boundary": "本机检查点没有授权效力。恢复资格与预算由服务端裁定，不根据超时本身推断允许重发。",
      "io": "工作区标记、任务修订、分配号、原请求、执行和回执 → 同步、查单、补报或暂停 → 已确认快照和可继续步骤。",
      "owner": "现行后台单写模拟进度，采集 Ledger 保存本地意图、执行、回执、证据及补发占用。M02/M04 裁定当前资格与原单。",
      "up": [
        "D04",
        "M02",
        "M04"
      ],
      "rule": "重启先同步原分配，旧分配仅补证。超时先查原请求，满足等待及预算条件后仅凭新许可补一次。异常隔离由调度、错误码和数据库共同决定。",
      "design": "模拟任务以事务推进和非抢占执行保序。采集循环串行处理心跳、任务和补证，错误范围过宽会停整站。",
      "actual": "真实调试进程可重连、重放原请求、补报和恢复目录。旧故障留证、补发拒绝、采集库短锁等分支尚有停滞。媒体、模型和交付恢复未实施。",
      "evidence": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:252-272",
        "docs/05-技术架构/02-桌面端架构/Desktop.md:91-98",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:72-75",
        "desktop/crates/desktop-daemon/src/lib.rs:140-157",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:200-274",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:120-197",
        "desktop/crates/app-core/src/simulation/ops.rs:62-93",
        "desktop/crates/app-core/src/collection_recovery.rs:28-100"
      ],
      "tests": "已有进程中断、暂停保序、失效会话、丢回执、超时补发测试。新增对照覆盖转派迟到故障、补发申请拒绝、多次启动与持锁。",
      "testRefs": [
        "desktop/crates/app-core/tests/reconnect.rs:61-132",
        "desktop/crates/desktop-daemon/tests/recovery.rs:47-96",
        "desktop/crates/desktop-daemon/tests/scenarios/receipts.rs:3-82",
        "desktop/crates/desktop-daemon/tests/scenarios/provider.rs:3-77",
        "desktop/crates/desktop-daemon/tests/scenarios/permissions.rs:175-211"
      ],
      "cases": [
        "T01",
        "T05",
        "T08",
        "T09",
        "T10",
        "T11",
        "T13",
        "T17",
        "T19",
        "T20",
        "T29",
        "T31",
        "T34",
        "T35",
        "T36"
      ],
      "accept": "断线与重启保留暂停及任务身份。旧回执不晋级也不误封无关任务。补发申请未落单仍能查原结果。确认过的页、分片和回执不重发。",
      "advice": "让原请求与补发申请各自保留查询状态，将设备、账号、接口、博主和单执行错误分开处理，回执状态与本地禁发条件同事务更新。",
      "name": "本地恢复",
      "role": "SQLite 保留进度、待补回执和证据，重连先核归属",
      "lists": [
        "01-01",
        "01-02",
        "01-03",
        "01-04",
        "01-05",
        "02-02",
        "03-02",
        "04-01"
      ],
      "mode": "自主实现",
      "from": [
        "D01",
        "D03",
        "D05",
        "D07",
        "D08",
        "D09",
        "D10"
      ],
      "steps": [
        "1.03",
        "1.04",
        "1.08",
        "2.01"
      ],
      "phase": [
        "01",
        "02",
        "03",
        "04"
      ],
      "tag": "已有入口",
      "issues": [
        "BUG-001",
        "PERF-001",
        "BUG-003",
        "BUG-004",
        "BUG-005",
        "BUG-007",
        "BUG-008",
        "BUG-009",
        "DATA-002",
        "BUG-011",
        "UI-002",
        "BUG-013",
        "MOD-001",
        "DATA-007",
        "ARCH-001",
        "ARCH-002",
        "DOC-002",
        "CODE-001"
      ],
      "checks": [
        "E01",
        "E02",
        "E03",
        "E06",
        "E07",
        "E08",
        "E10",
        "E11",
        "E15",
        "E19",
        "E23",
        "E24"
      ]
    },
    {
      "id": "W01",
      "value": "为采集、工作站、博主目录、费用和异常恢复提供本机调试及验证界面。",
      "boundary": "独立模拟入口，不承担运营登录、真实付费或正式管理权。正式环境不能挂载此调试代理。",
      "io": "RecoveryConsole 经 /api/workstation 轮询快照和提交动作。模拟网关调用设备与费用操作，返回工位、目录和告警。",
      "owner": "浏览器只持交互状态。调试管理脚本直接写模拟预算，初筛由夹具写入。目标是授权 API 调 M02 至 M04。",
      "up": [
        "M02",
        "M03",
        "M04"
      ],
      "rule": "停用、转派、限额及恢复须准确定位工位、分配、账号或接口。操作时复核当前版本。",
      "design": "界面与独立调试网关便于场景复现，轮询快照缺版本，恢复动作与服务端按顺序选择的告警耦合。",
      "actual": "S09 两个过期配置提交可恢复已暂停的模拟预算。S17 同时两项接口受限时显示发现接口且未提交范围。与 W02 分开装配。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:79-79",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:46-63",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:193-205",
        "server/scripts/recovery-console/app/api/workstation/route.ts:55-118",
        "server/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx:451-500",
        "server/apps/frontend/src/components/matrix/recovery/Finance.tsx:104-165",
        "scripts/quality/recovery-workspace.mjs:251-270",
        "scripts/quality/recovery-management.mjs:117-148"
      ],
      "tests": "现有 React 目录和双站调试场景可独立验，补多范围告警、过期视图、并发编辑和版本冲突。",
      "testRefs": [
        "server/scripts/matrix-collection.catalog-ui.test.mjs:80-112",
        "scripts/quality/recovery-matrix.test.mjs:89-150"
      ],
      "cases": [
        "T01",
        "T05",
        "T08",
        "T09",
        "T10",
        "T12"
      ],
      "accept": "当前范围、限制原因、等待时间和恢复条件可辨，旧动作拒绝覆盖新状态。正式发布包不能使用模拟管理通道。",
      "advice": "调试入口保持隔离，先在模拟场景验证按范围及版本恢复，复用展示组件时切换为受权管理 API。",
      "name": "采集管理台",
      "role": "Next.js 展示工作站、博主、目录、原单、费用与事件，写入走 API",
      "lists": [
        "01-01",
        "01-02",
        "01-03",
        "01-05"
      ],
      "mode": "自主实现",
      "from": [],
      "steps": [
        "1.03",
        "1.08"
      ],
      "phase": [
        "01"
      ],
      "tag": "已有入口",
      "issues": [
        "DATA-006",
        "UI-001",
        "CODE-001"
      ],
      "checks": [
        "E01",
        "E08",
        "E09",
        "E19"
      ]
    },
    {
      "id": "W02",
      "value": "管理成员和频道交接，并按可见频道展示只读日历、列表和通知。",
      "boundary": "不挂载 W01 调试接口，禁用上游直接发帖和拖动改期。共享片库与发布控制为目标。",
      "io": "Next.js 路由和请求白名单调用登录、成员、频道、/posts、/posts/list 与通知接口，呈现权限对应的管理操作和日历。",
      "owner": "浏览器维护筛选、表单和查询缓存。持久写入经 M01、M09，排期将由 M10 处理，通知状态由 M12 管理。",
      "up": [
        "M01",
        "M09",
        "M10",
        "M12"
      ],
      "rule": "初始密码先改密，成员管理限管理员。可见频道变更后清理旧缓存，四视图应在同一时间边界和权限范围展示记录。",
      "design": "复用 Postiz 日历和通知组件，MatrixCalendar 强制只读。时间区间、窗口统计、错误状态仍分散在上游组件。",
      "actual": "S16 真实 Next 页面完成登录、通知及日周切换，发现时间边界漏显和通知失败显示空。S14 同时刻列表跨页不稳定。未核真实发布。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:80-80",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:195-209",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:77-94",
        "server/apps/frontend/src/proxy.ts:15-53",
        "server/apps/frontend/src/matrix/web.ts:26-64",
        "server/apps/frontend/src/components/matrix/calendar.tsx:19-52",
        "server/apps/frontend/src/components/matrix/access.tsx:56-96",
        "server/apps/frontend/src/components/launches/calendar.context.tsx:240-268",
        "server/apps/frontend/src/components/notifications/notification.component.tsx:63-113"
      ],
      "tests": "浏览器已有登录、改密、交接与撤权刷新断言，补同刻多页、时区及毫秒边界、通知失败和键盘操作。",
      "testRefs": [
        "server/scripts/matrix-access.browser.mjs:73-131",
        "server/scripts/matrix-access.postgres.mjs:325-367"
      ],
      "cases": [
        "T48",
        "T49",
        "T50",
        "T51",
        "T72",
        "T73",
        "T109",
        "T110",
        "T111"
      ],
      "accept": "四视图同一可见集合无重复或遗漏，跨时区名额与计划不变。旧标签页交接后不显示原频道，通知加载失败可辨并可恢复。",
      "advice": "保持只读入口白名单，统一半开时间区间和唯一排序，区分通知离线、错误与确实为空。",
      "name": "运营管理台",
      "role": "成员权限、频道、创作配置、共享片库、日历与通知",
      "lists": [
        "03-01",
        "04-02",
        "05-01",
        "05-02",
        "05-03",
        "05-04",
        "06-03"
      ],
      "mode": "局部改造",
      "from": [],
      "steps": [
        "1.01",
        "2.02",
        "2.04",
        "3.01",
        "3.03"
      ],
      "phase": [
        "03",
        "04",
        "05",
        "06"
      ],
      "tag": "已有入口",
      "issues": [
        "BUG-012",
        "DATA-004",
        "REQ-001",
        "REQ-002",
        "UI-003",
        "UI-004",
        "REQ-009",
        "DEBT-001",
        "UI-005",
        "UI-006"
      ],
      "checks": [
        "E01",
        "E09",
        "E12",
        "E19"
      ]
    },
    {
      "id": "X01",
      "value": "把多台工作站共享的归属、单据、预算和并发控制落到可验证的持久记录，限制短时突发。",
      "boundary": "基础设施不决定授权、转派、退款或什么算一次计费。Redis 失联不能变成免核权、免预留。",
      "io": "领域事务与临时限流请求 → 受约束的版本和执行记录、短时许可或明确拒绝。",
      "owner": "业务模块各自写业务事实。Prisma 与 PostgreSQL 承载事务，Redis 只管临时额度及入口限流。",
      "up": [],
      "rule": "同账号共享额度，先预留再放行。Redis 票据在事务外取得，事务内再次按账号核对一秒窗口和预算。",
      "design": "账号锁保护并发正确性。工作站读写还会锁整个矩阵。每次恢复快照重新聚合预算，读取成本随周期数据增加。",
      "actual": "入口和供应商有不同限流器。A4 未装根守卫，整应用下 3 站同一出口的第 91 次同步开始被拒绝。临时库已复测锁等待和恢复。 同出口两台空闲调试后台即可稳定触发。",
      "evidence": [
        "server/apps/backend/src/app.module.ts:8-23",
        "server/libraries/nestjs-libraries/src/matrix/devices/index.ts:108-164",
        "server/libraries/nestjs-libraries/src/matrix/collection/limits.ts:66-151",
        "server/libraries/nestjs-libraries/src/database/prisma/schema.prisma:2166-2253",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:197-214"
      ],
      "tests": "临时 PostgreSQL 与 Redis 实测并发、预留、回滚、同出口 429 和不同账量。无生产流量分布或长期压测。",
      "testRefs": [
        "server/scripts/matrix-collection.fixture.mjs:67-139",
        "scripts/quality/postiz-audit.mjs:311-356"
      ],
      "cases": [
        "T01",
        "T05",
        "T09",
        "T10",
        "T106"
      ],
      "accept": "共用出口不误停合法工位，匿名仍受限。重放、并发、余额刷新和恢复后都不破坏资金与归属约束。",
      "advice": "先修预留和同步范围，再比较增量查询与锁粒度。保留事务一致性用例，避免只靠提高限额。",
      "name": "业务数据库与限流",
      "role": "PostgreSQL 保存业务事实，Redis 管短期状态与限流，Prisma 执行事务",
      "lists": [
        "00-01",
        "01-01",
        "01-02",
        "01-05",
        "04-01",
        "05-03",
        "06-03"
      ],
      "mode": "直接复用",
      "from": [
        "M01",
        "M02",
        "M03",
        "M04",
        "M08",
        "M09",
        "M12",
        "X06"
      ],
      "steps": [
        "1.02",
        "1.05",
        "1.06",
        "1.07",
        "1.08",
        "2.03",
        "4.01"
      ],
      "phase": [
        "00",
        "01",
        "04",
        "05",
        "06"
      ],
      "tag": "已有入口",
      "issues": [
        "PERF-001",
        "DATA-004",
        "TEST-001",
        "PERF-002",
        "PERF-003"
      ],
      "checks": [
        "E01",
        "E14",
        "E15",
        "E16",
        "E18",
        "E23"
      ]
    },
    {
      "id": "X02",
      "value": "承载可重放的等待、调度、任务消费和恢复，让工作站退出后云端仍能继续已受理业务。",
      "boundary": "不承载业务事实的唯一副本，不处理大文件，不因工作流重放而重新调用收费或上传接口。",
      "io": "现有 matrix-main 队列的就绪请求 → 版本及提供方列表。目标由已提交原单触发，活动返回可复查证据。",
      "owner": "Temporal 持有编排历史。领域模块拥有原单、许可、外部状态和下一步资格。",
      "up": [],
      "rule": "副作用先登记、结果不明先回查。就绪活动 10 秒内完成且最多一次，只适用于探针。",
      "design": "API 与消费者隔离装配，明确指定工作流和活动。共享名字空间可连通，不能证明指定队列有人消费。",
      "actual": "当前只挂载就绪活动。临时 Temporal 重启后恢复一条排队探针，再并发执行五条。未验证任何业务工作流或生产库回放。",
      "evidence": [
        "server/apps/orchestrator/src/app.module.ts:1-13",
        "server/apps/orchestrator/src/matrix/readiness.workflow.ts:1-12",
        "server/apps/orchestrator/src/health.controller.ts:7-24",
        "server/libraries/nestjs-libraries/src/temporal/matrix.module.ts:6-24",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:5-19"
      ],
      "tests": "已核对编排包、探针活动和重启保留历史。无真实业务工作流，补投、重复消费、视频 ID 恢复仍缺实测。",
      "testRefs": [
        "server/scripts/matrix-temporal.test.mjs:56-118",
        "docs/09-部署与运维/本地联调.md:71-85"
      ],
      "cases": [
        "T66",
        "T82",
        "T91",
        "T106",
        "T113"
      ],
      "accept": "在登记后、发起前、远端成功后分别中断，恢复只推进一次。队列无人消费能发现并报警。",
      "advice": "先用一张无外部副作用的业务单验证持久意图、投递与查询，再决定独立队列和并发配置。",
      "name": "工作流与执行器",
      "role": "Temporal 管编排历史，活动调用业务用例，关键状态由业务库裁定",
      "lists": [
        "00-02",
        "04-01",
        "04-03",
        "05-03",
        "06-01",
        "06-02",
        "06-03"
      ],
      "mode": "局部改造",
      "from": [
        "M11",
        "X06"
      ],
      "steps": [
        "2.03",
        "3.02",
        "3.03",
        "4.01"
      ],
      "phase": [
        "00",
        "04",
        "05",
        "06"
      ],
      "tag": "仅验证",
      "issues": [
        "TEST-001",
        "ARCH-002",
        "DOC-001"
      ],
      "checks": [
        "E01",
        "E17",
        "E22"
      ]
    },
    {
      "id": "X03",
      "value": "保存两件私有大对象并独立证明内容和版本，让工作站可以放心回收本地副本。",
      "boundary": "不签业务入库回执，不把上传者自报摘要或 multipart ETag 视为整文件证明，不自行决定清理。",
      "io": "受限对象授权、上传 ID、片号、长度和预期摘要 → 分片清单、唯一对象身份、独立核验结果或明确失败。",
      "owner": "目标受限上传方写私有对象，独立校验器读原对象并回报。M07 写核验与清理决定。",
      "up": [],
      "rule": "合并超时先查原对象，只补缺片。换版或存在引用则保留。清理限制到明确对象，禁止按前缀整批删除。",
      "design": "把写权限和读回核验分离，减少自证风险。与发布传输只共享固定对象身份，不共用分片进度。",
      "actual": "现有上游通用上传器的短期所有权、客户端元数据及 MIME 检测不足以支撑独立整文件核验。真实私有 R2 权限及校验未验。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:83-83",
        "docs/10-讨论与决策/2026/12月/DEC-015-R2直传与云端发布.md:13-28",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:7-17",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:72-76",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:211-213",
        "docs/05-技术架构/05-媒体与智能体/入库排期与发布恢复.md:30-35",
        "server/libraries/nestjs-libraries/src/upload/r2.uploader.ts:96-104",
        "server/libraries/nestjs-libraries/src/upload/r2.uploader.ts:155-181",
        "server/libraries/nestjs-libraries/src/upload/r2.uploader.ts:280-326"
      ],
      "tests": "仅有本地模拟传输研究。按清单补做合并丢响应、同键换版、整文件摘要错误、重复清理和旧版本滞留。 E22 只使用模拟桶读取合成数据。",
      "testRefs": [
        "docs/01-六阶段方案/依据/VideoHub-R2-Workers-可行性复核-20261225.html:17-22",
        "docs/07-开发任务/00-开发准备与联调/02-传输与工作流恢复验证清单.md:9-12",
        "docs/07-开发任务/04-云端入库与共享片库/01-同版交付与入库回执清单.md:9-12",
        "docs/07-开发任务/04-云端入库与共享片库/03-公开核验与云端清理清单.md:9-11"
      ],
      "cases": [
        "T33",
        "T34",
        "T35",
        "T36",
        "T42",
        "T43",
        "T85",
        "T98",
        "T100"
      ],
      "accept": "合并超时不盲传，长度相同但内容不同不能签收。删除只命中复核的专用视频对象，封面和其他版不受影响。",
      "advice": "区分在传分片、已合并待验、已入库与失效待核对象。按授权清点滞留费用，避免引入会误删成片的桶级过期规则。",
      "name": "对象存储与核验",
      "role": "私有 R2 保存最终对象，独立执行器核对对象版本与整文件",
      "lists": [
        "00-02",
        "04-01",
        "04-03",
        "06-01"
      ],
      "mode": "自主实现",
      "from": [
        "M07",
        "D10",
        "X04",
        "X06"
      ],
      "steps": [
        "2.05",
        "3.03",
        "4.02"
      ],
      "phase": [
        "00",
        "04",
        "06"
      ],
      "tag": "方案阶段",
      "issues": [
        "REQ-008"
      ],
      "checks": [
        "E22"
      ]
    },
    {
      "id": "X04",
      "value": "把获准的长视频分段从私有 R2 送到原频道，掉线后按平台已确认进度恢复。",
      "boundary": "不允许任意 URL 或对象读取，不自建第二会话，不裁定发布、补选或清理。",
      "io": "执行号、指定对象版本、允许范围与会话引用 → 平台已收范围、视频 ID 和查询证据，交 M11 判定。",
      "owner": "目标 Workers 只执行受控传输，平台确认偏移和实际视频状态，M11 落库并撤销失效执行权。",
      "up": [
        "X03"
      ],
      "rule": "续传从平台最后确认字节下一位开始。未知先查，已有 ID 停止传输。旧端未确认停止前不发新执行权。",
      "design": "控制与数据路径分开，可独立调整块大小。R2 分片与 YouTube 会话约束不同，只共享版本和长度。",
      "actual": "历史试验和本轮重放中，本地模拟约 1、2 GiB 样本可从 21 MiB 恢复。上游未装配方法容忍错范围、越界偏移和缺 ID。真实 Workers、长片与平台配额待验。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:84-84",
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:90-91",
        "docs/10-讨论与决策/2026/12月/DEC-015-R2直传与云端发布.md:13-28",
        "docs/05-技术架构/05-媒体与智能体/入库排期与发布恢复.md:30-37",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:7-18",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:69-73",
        "server/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts:521-550",
        "server/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts:562-586"
      ],
      "tests": "本轮独立抽测原方法，206 错区间、1000 字节对象回报 1100 和成功体缺 ID 均未被阻止。未产生真实网络请求。",
      "testRefs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/contracts-audit.mjs:32-68",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/contracts.log.txt:4-8",
        "docs/01-六阶段方案/依据/VideoHub-R2-Workers-可行性复核-20261225.html:17-22",
        "docs/07-开发任务/00-开发准备与联调/02-传输与工作流恢复验证清单.md:9-12"
      ],
      "cases": [
        "T85",
        "T89",
        "T90",
        "T91",
        "T92",
        "T93",
        "T94",
        "T99",
        "T105",
        "T106",
        "T107",
        "T108"
      ],
      "accept": "错区间、错对象或矛盾进度暂停并核对，不能推进本地偏移。丢最后响应后能复用已生成的视频，双端竞争只发一份。",
      "advice": "只参考上游会话查询。补对状态码、Content-Range、实际长度、偏移和 ID 的联合校验。模拟和经授权的长片试点分开留证。",
      "name": "云端传输与平台",
      "role": "Cloudflare Workers 按授权范围传输，YouTube 返回会话、视频与状态",
      "lists": [
        "00-02",
        "05-03",
        "06-01",
        "06-02"
      ],
      "mode": "局部改造",
      "from": [
        "M11"
      ],
      "steps": [
        "3.02",
        "4.02"
      ],
      "phase": [
        "00",
        "05",
        "06"
      ],
      "tag": "仅验证",
      "issues": [
        "REQ-005"
      ],
      "checks": [
        "E13",
        "E22"
      ]
    },
    {
      "id": "X05",
      "value": "让 Pi 辅助核对、审核及异常判断，在已批准范围内调用业务能力。",
      "boundary": "不直写数据库或发布状态，不读长期供应商密钥，不直接删片。相似视频和空结果不能自动解除未知。",
      "io": "受限任务证据、业务工具、版本和原单 → 有依据的判断、单项请求、审核意见或转人工建议。",
      "owner": "Pi 无业务写权。目标 M04 核单与预算、M06 管审核规则，其他用例各自核权。PowerTokens 受理前逐单回查。",
      "up": [
        "M04",
        "M06"
      ],
      "rule": "首版所有模型含 Pi 仅走 PowerTokens。24 小时自动续期工作站模型令牌仅适用工作站。Pi 自身授权另验。调用不明只查原单。",
      "design": "独立进程与受控小工具可以限制误操作。工具按当前身份和版本复核，不信任模型返回的对象、权限或费用。",
      "actual": "上游通用 Agent 与 MCP 已隔离。Pi 独立接入暂缓，工作站原单已有协议样例，不能据此认定 Pi 已接入或认证。",
      "evidence": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:85-90",
        "docs/10-讨论与决策/2026/12月/DEC-005-PowerTokens工作站授权.md:13-29",
        "docs/10-讨论与决策/2026/12月/DEC-019-Pi独立运行与受控工具.md:15-30",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:22-28",
        "docs/05-技术架构/05-媒体与智能体/媒体生产与智能体.md:80-89",
        "server/contracts/fixtures/powertokens-v1.json:31-44",
        "server/apps/backend/src/matrix/api.module.ts:19-39"
      ],
      "tests": "启动隔离断言排除上游 Agent。后续模拟外部文本误导、旧版意见、核验超时、错频道近似视频和迟到回执。 E03 与 E13 涉及共享样例和规则核对，不含 PowerTokens 运行链。",
      "testRefs": [
        "server/scripts/matrix-runtime.test.mjs:24-34",
        "server/scripts/matrix-api.test.mjs:130-153",
        "docs/07-开发任务/03-AI智能创作/01-候选频道与中文创作清单.md:12-17",
        "docs/07-开发任务/06-自动发布与异常恢复/01-分段上传与原单恢复清单.md:11-13"
      ],
      "cases": [
        "T31",
        "T32",
        "T92",
        "T93",
        "T94",
        "T100"
      ],
      "accept": "无旁路模型请求。过期或越权不执行，证据不足转人工。迟到证据只回原单。停 Pi 不影响本地独立质检。",
      "advice": "首批先开放只读核对，按操作逐项补授权与审计。推理身份不要借用工作站会话，避免无关任务互相阻塞。",
      "name": "Pi 与模型接入",
      "role": "Pi 独立运行，通过受控工具决策，推理只经 PowerTokens",
      "lists": [
        "01-02",
        "01-03",
        "02-01",
        "03-01",
        "03-02",
        "05-04",
        "06-01",
        "06-03"
      ],
      "mode": "暂缓",
      "from": [
        "D09"
      ],
      "steps": [
        "2.04",
        "3.01",
        "3.02"
      ],
      "phase": [
        "01",
        "02",
        "03",
        "05",
        "06"
      ],
      "tag": "方案阶段",
      "issues": [
        "DOC-001",
        "DOC-002"
      ],
      "checks": [
        "E03",
        "E13"
      ]
    },
    {
      "id": "X06",
      "value": "保证工作站、业务服务和执行器能安全上线、观测、备份并恢复，记录部署版本和回退依据。",
      "boundary": "不代替业务模块补记费用或重发原单。恢复必须先限制外部副作用，核账后再放行。",
      "io": "版本、部署配置、运行指标和备份 → 健康信号、告警、恢复点及分步开放记录。",
      "owner": "运维管理运行配置、备份和审计保留策略。业务模块独立核实资产、权限和单据。",
      "up": [
        "X01",
        "X02",
        "X03"
      ],
      "rule": "建议单机 Compose 起步，内网服务隔离，密钥和备份分开保管。恢复先查禁用、转派和外部事实。",
      "design": "开发容器和正式拓扑边界清楚。多存储恢复时点不同，单库可读不能代表全局可继续处理。",
      "actual": "配置解析和临时测试库可用。实测 pg_dump 回放后保留原单与重复 ACK，备份后禁用的状态需再对齐。未部署生产监控及异机备份。",
      "evidence": [
        "docs/05-技术架构/06-部署与运维/部署拓扑与网络.md:12-35",
        "docs/05-技术架构/06-部署与运维/运维监控与灾难恢复.md:7-55",
        "server/libraries/nestjs-libraries/src/matrix/config.ts:34-76",
        "server/apps/orchestrator/src/health.controller.ts:6-24"
      ],
      "tests": "已运行配置反例、两次隔离逻辑备份恢复、Temporal 开发服务器重启。未做整机故障、WAL 连续恢复或云资产对账。 T05 仅供还原后复查旧设备资格。",
      "testRefs": [
        "server/scripts/matrix-runtime.test.mjs:9-88",
        "server/scripts/matrix-temporal.test.mjs:91-122"
      ],
      "cases": [
        "T05",
        "T66",
        "T69",
        "T108",
        "T113"
      ],
      "accept": "旧会话与撤权记录不复活，已受理的上传及扣费不重发。隔离还原后测出可恢复时点和恢复用时。",
      "advice": "按损失容忍度确定恢复点和恢复时间，试点前演练断供与恢复。先采少量有处置动作的指标。",
      "name": "部署与运维",
      "role": "Linux、Docker Compose、Nginx、监控告警、日志与异机备份",
      "lists": [
        "00-01",
        "00-02",
        "00-03",
        "06-03"
      ],
      "mode": "自主实现",
      "from": [],
      "steps": [
        "1.07",
        "4.01",
        "4.02"
      ],
      "phase": [
        "00",
        "06"
      ],
      "tag": "仅验证",
      "issues": [
        "TEST-001",
        "REQ-002",
        "ARCH-002",
        "DOC-002"
      ],
      "checks": [
        "E17",
        "E18"
      ]
    }
  ],
  "stages": [
    {
      "id": "01",
      "goal": "工作站发现获授权片源，断线、换机、多人同时命中仍能接着做，避免重复付费和漏集。",
      "rule": "各站自行发现，服务端按矩阵、平台、文本 UID 去重并分配。有效快照支持普通本地工作。付费、交付、清理在线复核。仅指定 TikHub 只读超时按 DEC-010 核对、等 5 分钟、限额补 1 次。",
      "design": "桌面留页、游标和待补回执，直接向 TikHub 读数据。M02 决定执行者，M03 认页，M04 按执行记预计费用。未知字段留证，按剧隔离等待。",
      "implemented": "隔离验证主页导入、目录首屏、跨站争用与转派续采。后页、初筛和原单恢复限模拟。正式设备身份适配未提供证明时拒绝。",
      "unverified": "首次配对 C 仍待确认。更多发现入口、真实账单、原始字段缺失、正式分集下载和文件断点未贯通。把缺少时间当作格式错误会阻碍分剧。",
      "accept": "同人多源一份归属，旧机无权继续。迟到结果只推进一页，按每次成功留账。半自动只下载选中剧，单集故障不阻塞其他任务。",
      "refs": [
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:40-47",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:35-36",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:46-63",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:189-191",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:205-214",
        "docs/10-讨论与决策/2026/12月/DEC-006-工作站首次配对.md:15-19",
        "docs/10-讨论与决策/2026/12月/DEC-010-TikHub只读超时恢复.md:13-25",
        "server/apps/backend/src/matrix/workstation.adapter.ts:10-32",
        "server/scripts/matrix-collection.catalog.mjs:247-265",
        "server/scripts/matrix-collection.recovery.mjs:85-112",
        "docs/07-开发任务/02-混合架构与进度总览.md:19-19"
      ],
      "cases": [
        "T01",
        "T02",
        "T03",
        "T04",
        "T05",
        "T06",
        "T07",
        "T08",
        "T09",
        "T10",
        "T11",
        "T12",
        "T13",
        "T14",
        "T15",
        "T16",
        "T17",
        "T18",
        "T19",
        "T20",
        "T24",
        "T33",
        "T35",
        "T36",
        "T37",
        "T38"
      ],
      "name": "片源发现与采集",
      "lists": [
        "01-01",
        "01-02",
        "01-03",
        "01-04",
        "01-05"
      ],
      "modules": [
        "M01",
        "M02",
        "M03",
        "M04",
        "M08",
        "M12",
        "D01",
        "D02",
        "D03",
        "D04",
        "D05",
        "D06",
        "D11",
        "W01",
        "X01",
        "X05"
      ],
      "issues": [
        "DATA-001",
        "BUG-001",
        "BUG-002",
        "PERF-001",
        "BUG-003",
        "BUG-004",
        "BUG-005",
        "BUG-006",
        "BUG-007",
        "BUG-008",
        "BUG-009",
        "DATA-002",
        "DATA-003",
        "BUG-010",
        "BUG-011",
        "TEST-001",
        "REQ-003",
        "DATA-005",
        "DATA-006",
        "UI-001",
        "REQ-007",
        "BUG-013",
        "MOD-003",
        "PERF-002",
        "PERF-003",
        "ARCH-002",
        "DATA-008",
        "REQ-008",
        "DOC-001",
        "DOC-002",
        "CODE-001"
      ]
    },
    {
      "id": "02",
      "goal": "同一博主连更多剧、缺集或转派时拼对顺序，用最少转码取得可交付的成片。",
      "rule": "按同剧最新已知正片原始发布时间满 15 天完结，博主 60 天增量独立。疑点只停相关剧。兼容轨道尽量复制，独立质检后同任务最多自动重合成一次。",
      "design": "D06 提交有序作品、缺口和证据。D07 合成，D08 独立比对画面、音频、时长与接缝。M05 固定剧和成片版本，与 M07 串行判定补集和入库先后。",
      "implemented": "原稿有样本与合成试验。当前目录仅提供有限字段，分剧、独立质检及共享版本模型未实施。",
      "unverified": "弱线索、未知时间及冲突分组如何补证，音画容差、采样不足处理与真实多机恢复尚需用例验证。宽松放行会污染后续创作与发布。",
      "accept": "到期前一秒仍连载，到点零额外请求。调换等长分集能检出，音频异常只修所需轨道。第二次失败留证停该剧，等待释放执行名额。补集先到使旧版无法入库。",
      "refs": [
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:59-66",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:9-16",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:48-54",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:72-79",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:100-110",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:114-130",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:134-146",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:29-30",
        "docs/07-开发任务/02-自动分剧与合成质检/02-视频合成与独立质检清单.md:9-21",
        "docs/07-开发任务/02-混合架构与进度总览.md:20-20"
      ],
      "cases": [
        "T14",
        "T16",
        "T17",
        "T20",
        "T21",
        "T22",
        "T23",
        "T24",
        "T25",
        "T26",
        "T27",
        "T28",
        "T29",
        "T33",
        "T34"
      ],
      "name": "自动分剧与合成质检",
      "lists": [
        "02-01",
        "02-02"
      ],
      "modules": [
        "M05",
        "M08",
        "D04",
        "D06",
        "D07",
        "D08",
        "D11",
        "X05"
      ],
      "issues": [
        "DATA-008",
        "TEST-002",
        "REQ-008"
      ]
    },
    {
      "id": "03",
      "goal": "有实际可投的中文频道才付费，停电或换机后继续同一套文案与封面，避免重复购买。",
      "rule": "一剧一套字形。无匹配候选零调用。标题、简介、封面各含首次最多 3 次，只返工有问题的项。全部模型含 Pi 仅经 PowerTokens。工作站模型令牌 24 小时自动续期，每单独立核验。",
      "design": "M09 给频道条件，M06 冻结模板、审核和次数，M04 记录原单。工作站直连 PowerTokens，受理前向 Matrix 核单。D09 保存原结果，模型正文不经 Matrix 转发。",
      "implemented": "DEC-005 和双端协议样例已存在。核验、生成、受控 Pi、复审和转派补领没有运行闭环。",
      "unverified": "候选是否也排除方向、类型、时长不符的频道仍需定界。已扣费、写盘失败且原图不可补领时的暂停规则已有，缺端到端验证。",
      "accept": "无匹配零费用。跨续期重复提交只执行结算一次。转派沿用模板和结果，原图不可取时只暂停该项。标题改两次、封面改一次的计数为 3、1、2。旧图审批不能放行新图。",
      "refs": [
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:78-85",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:9-18",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:95-108",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:149-157",
        "docs/10-讨论与决策/2026/12月/DEC-005-PowerTokens工作站授权.md:13-29",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:195-205",
        "server/contracts/fixtures/powertokens-v1.json:3-44",
        "docs/07-开发任务/03-AI智能创作/01-候选频道与中文创作清单.md:9-17",
        "docs/07-开发任务/02-混合架构与进度总览.md:21-21"
      ],
      "cases": [
        "T30",
        "T31",
        "T32",
        "T33",
        "T34",
        "T35",
        "T36",
        "T37",
        "T38"
      ],
      "name": "AI 智能创作",
      "lists": [
        "03-01",
        "03-02"
      ],
      "modules": [
        "M04",
        "M05",
        "M06",
        "M08",
        "M09",
        "D08",
        "D09",
        "D11",
        "W02",
        "X05"
      ],
      "issues": [
        "REQ-003",
        "REQ-006",
        "REQ-008",
        "DOC-001",
        "DOC-002"
      ]
    },
    {
      "id": "04",
      "goal": "审核与授权齐备后无需逐剧点击，云端只认一份完整版本。运营可按条件找片，工作站能安全释放空间。",
      "rule": "成片、最终 AI 封面、标题、简介同版核验后只记一次入库。匹配回执才清本任务独占副本。入库不占频道、不扣发布次数。首次全部公开核验通过满 60 分钟再复核并只删对应 R2 成片。",
      "design": "D10 直传两项文件至私有 R2，文本经 API。X03 独立核对版本和完整摘要，M07 固化清单、可用性和回执。M08 另管许可，M10 排期才占位。",
      "implemented": "已有协议、清单及本地模拟传输证据。上游通用媒体上传不提供四项业务回执。正式入库、独立核验、片库和清理链未实施。",
      "unverified": "同键替换、回执丢失、引用增加与补集并发待验证。旧文件已上传却从未入库时的去向需确认。明确处理失败的原剧在片库缺少直接对应的筛选状态。",
      "accept": "缺任一项不入库。重启只补缺项，重复确认仍一份回执。保留共享、导入和替换文件。两个频道争剧只有一方成功。12:03 首验成功，13:02:59 仍保留，13:03 复核后才可删该版视频。",
      "refs": [
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:97-103",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:138-141",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:7-22",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:26-44",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:48-54",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:58-76",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:207-213",
        "docs/05-技术架构/05-媒体与智能体/入库排期与发布恢复.md:30-37",
        "docs/07-开发任务/02-混合架构与进度总览.md:22-22"
      ],
      "cases": [
        "T33",
        "T34",
        "T35",
        "T36",
        "T37",
        "T38",
        "T39",
        "T40",
        "T41",
        "T42",
        "T43",
        "T85",
        "T86",
        "T98",
        "T100"
      ],
      "name": "云端入库与共享片库",
      "lists": [
        "04-01",
        "04-02",
        "04-03"
      ],
      "modules": [
        "M05",
        "M07",
        "M08",
        "M09",
        "M10",
        "M11",
        "D04",
        "D08",
        "D10",
        "D11",
        "W02",
        "X01",
        "X02",
        "X03"
      ],
      "issues": [
        "REQ-003",
        "REQ-004",
        "REQ-005",
        "REQ-006",
        "REQ-008",
        "REQ-009",
        "DOC-001"
      ]
    },
    {
      "id": "05",
      "goal": "运营切换频道、交接人员或跨时区查看日历时能准确判断空档、名额和异常，手动与自动排期不会抢同一部剧。",
      "rule": "矩阵内先核权限，频道按当地自然日计额。先恢复原单，再按频道轮转选最早入库的合格剧，缺额留空。默认提前 180 分钟入队。普通暂停保留已设定时，紧急暂停逐条核实撤销。",
      "design": "M09 管归属及配置。M10 联动片库、许可和频道校验，写时段及版本，交 M11 建单。日历展示时区独立于频道时区。改期结果未知时保护原位和目标位。",
      "implemented": "成员、频道交接及日历只读查询已有隔离证据。独立复测发现周视图跨夏令时重漏卡、同刻分页不稳定和宽屏默认周视图。",
      "unverified": "真实 OAuth、按组逐项继承、写排期、并发改期、跨日轮转待接。跳时与重复时刻如何新建计划待定。平台已接受定时后，撤权失联无法承诺一定阻止公开。",
      "accept": "首次日视图、显式链接优先。重复小时两条记录各显示一次，同刻翻页 ID 无重漏。交接后旧人不可见。10 部三频道分 4、3、3，重启从 B 续。撤销未知逐条告警。",
      "refs": [
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:115-120",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:134-139",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:161-174",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:189-208",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:216-229",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:235-247",
        "server/libraries/nestjs-libraries/src/matrix/calendar/index.ts:73-81",
        "server/apps/frontend/src/components/launches/calendar.context.tsx:183-192",
        "server/apps/frontend/src/components/launches/calendar.tsx:822-829",
        "server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts:281-289",
        "docs/07-开发任务/02-混合架构与进度总览.md:23-23"
      ],
      "cases": [
        "T37",
        "T41",
        "T44",
        "T45",
        "T46",
        "T47",
        "T48",
        "T49",
        "T50",
        "T51",
        "T52",
        "T53",
        "T54",
        "T55",
        "T56",
        "T57",
        "T58",
        "T59",
        "T60",
        "T61",
        "T62",
        "T63",
        "T64",
        "T65",
        "T66",
        "T67",
        "T68",
        "T69",
        "T70",
        "T71",
        "T72",
        "T73",
        "T74",
        "T75",
        "T76",
        "T77",
        "T78",
        "T79",
        "T80",
        "T81",
        "T82",
        "T83",
        "T84",
        "T85",
        "T86",
        "T87",
        "T88",
        "T103",
        "T104",
        "T109",
        "T110"
      ],
      "name": "频道矩阵与运营管理",
      "lists": [
        "05-01",
        "05-02",
        "05-03",
        "05-04"
      ],
      "modules": [
        "M01",
        "M08",
        "M09",
        "M10",
        "M11",
        "M12",
        "W02",
        "X01",
        "X02",
        "X04",
        "X05"
      ],
      "issues": [
        "BUG-012",
        "DATA-004",
        "TEST-001",
        "REQ-001",
        "REQ-002",
        "REQ-003",
        "REQ-004",
        "REQ-005",
        "REQ-006",
        "MOD-002",
        "UI-003",
        "UI-004",
        "REQ-009",
        "DOC-001",
        "DEBT-001",
        "UI-005"
      ]
    },
    {
      "id": "06",
      "goal": "长片上传中断能从已确认位置继续，封面异常、平台故障或通知失败时只暂停相关步骤，绝不重复上传。",
      "rule": "同单首传外默认再试 3 次。取得视频 ID 后不重传。未知查原会话，证据不足转人工。明确封面失败才按规则用自动封面。确认处理失败保留原剧、原频道和预留。实际公开且全部核验后才结算。",
      "design": "M11 把原单、执行和证据持久化，Temporal 负责编排。X04 只传获准范围。两级并发与当地日名额分开。Pi 只读核对。站内通知失败独立补送。",
      "implemented": "有通知筛选、编排就绪探针和模拟分段记录。上游未装配的 ready 不能说明处理成功。Matrix 尚无真实上传、定时、公开、结算与异常恢复闭环。",
      "unverified": "长视频边缘吞吐、真实会话恢复、用户对自动补选的同意范围、补选再次失败上限、封面版本无法识别时的放行条件均待核实。",
      "accept": "丢末段回执后原会话只查不重传。平台明示 failed、未知和拒绝分流。撤权或无法证明封面状态时不得推断成功。重启、并发和迟到消息下只结算一次，异常原剧及其成片保留。",
      "refs": [
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:134-140",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:7-28",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:32-50",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:69-73",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:79-94",
        "docs/05-技术架构/05-媒体与智能体/入库排期与发布恢复.md:30-37",
        "server/libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts:620-657",
        "server/apps/orchestrator/src/app.module.ts:6-12",
        "docs/07-开发任务/02-混合架构与进度总览.md:24-24"
      ],
      "cases": [
        "T38",
        "T42",
        "T43",
        "T63",
        "T64",
        "T65",
        "T66",
        "T68",
        "T69",
        "T70",
        "T71",
        "T85",
        "T86",
        "T89",
        "T90",
        "T91",
        "T92",
        "T93",
        "T94",
        "T95",
        "T96",
        "T97",
        "T98",
        "T99",
        "T100",
        "T101",
        "T102",
        "T103",
        "T104",
        "T105",
        "T106",
        "T107",
        "T108",
        "T109",
        "T110",
        "T111",
        "T112",
        "T113"
      ],
      "name": "自动发布与异常恢复",
      "lists": [
        "06-01",
        "06-02",
        "06-03"
      ],
      "modules": [
        "M07",
        "M08",
        "M10",
        "M11",
        "M12",
        "W02",
        "X01",
        "X02",
        "X03",
        "X04",
        "X05",
        "X06"
      ],
      "issues": [
        "TEST-001",
        "REQ-001",
        "REQ-003",
        "REQ-004",
        "REQ-005",
        "MOD-002",
        "PERF-002",
        "PERF-003",
        "ARCH-002",
        "UI-003",
        "UI-004",
        "REQ-008",
        "REQ-009",
        "DOC-001"
      ]
    }
  ],
  "issues": [
    {
      "key": "S01",
      "title": "余额刷新后漏计尚未结清的执行占用",
      "modules": [
        "M04"
      ],
      "category": "DATA",
      "priority": "P0",
      "proof": "已验证",
      "now": "隔离双站共用 2000 微美元余额。首笔已预留 2000，另一笔先因 BALANCE 暂停。刷新同额余额后再次获批，总预留 4000。首笔超时未决也可重现。",
      "expect": "在途和扣费不明的执行须保留预留。余额检查不得仅凭时间推定早前执行已结清。",
      "cause": "balance 成功即推进 lastSuccess。budget 只汇总此后创建的执行的 occupied，从而漏掉更早的未决占用。reserved 仅反映在途预留，正常成功估算后可为零，此时仍可存在上界占用。",
      "impact": "快照刷新后可签发超出可用资金的许可，阻断真实费用接入。日月预算核算另有约束。未调用真实供应商。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:195-208",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:298-302",
        "server/libraries/nestjs-libraries/src/matrix/collection/billing.ts:151-185",
        "server/libraries/nestjs-libraries/src/matrix/collection/limits.ts:83-125",
        "server/scripts/matrix-collection.billing.mjs:206-220",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/cross.txt:1-3",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/budget2.txt:1-3",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:2-3",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:18-20",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:412-416"
      ],
      "verify": "bash run.sh 执行 audit.mjs S01。run-5.jsonl 第 2–3 行分别核对两笔在途、超时未决和同步摘要。既有用例只判刷新后同批请求。 总控独立 cross.mjs C01，两个矩阵八站、余额 8000，刷新后占用 16000，不刷新或设置同额日上限均为 8000。 双端复核 R10 每次刷新后再超时，三笔合计预留 6000，余额仍是 2000，独立日限或月限均能守住 2000。",
      "fix": "区分有证据被快照覆盖的执行与未决风险，按执行号合并占用，明确每笔何时可以释放，同一账号锁内复核。 不按 reserved 单字段释放，增加成功未结与已覆盖结算对照。",
      "alt": "无法判断覆盖时保守冻结相关金额并触发核对，成本是暂时降低可用余额。勿把全部历史占用叠加到每次新余额。",
      "cost": "中高，约 3–5 人日，含对账口径和迁移验证。",
      "risk": "重复扣减会误停付费，过早释放会继续透支。",
      "needs": "余额快照时间与可信覆盖依据、原单和账本字段。",
      "accept": "余额只够一笔时，在途和超时未决跨多次刷新均挡住第二笔。明确结清后准确释放，跨矩阵并发、跨日和日月上限分别通过。",
      "cases": [
        "T09",
        "T10"
      ],
      "id": "DATA-001",
      "status": "待确认",
      "proposals": [
        "Q01"
      ],
      "checks": [
        "E09",
        "E11",
        "E16"
      ],
      "lists": [
        "01-02",
        "01-03"
      ],
      "work": [
        "1.06",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S01 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09、E11、E16，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q01。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S01、C01、R10 对照在途、超时和日月上限。按 lastSuccess 下界统计 occupied 时，较早未决被排除。双矩阵 8000 余额同额刷新后总预留 16000，日上限 8000 对照仅预留 8000。",
        "limit": "两次许可不代表两次实扣。reserved 为零时仍可按上界占用。刷新余额不能自动证明已覆盖哪几笔，日月占用按固定周期另算。"
      }
    },
    {
      "key": "RV-01",
      "title": "原页在补发许可签发后、发包前找回，仍发出第二次模拟请求",
      "modules": [
        "M04",
        "D03",
        "D11"
      ],
      "category": "BUG",
      "priority": "P0",
      "proof": "已验证",
      "now": "原单五分钟到期并再次核查后可获补发。模拟找回页在补发事务提交后、工作站最终同步前按原执行号提交并获 ACK。原单已为 REUSE，Rust 仍发送第二包。两个执行各记预计 1800 微美元，服务端仅确认一页。",
      "expect": "发送前重新核对已找回页与撤销。原页已确认就复用，仍未发送的许可须停止。只有确证未发时才可释放该次预留。",
      "cause": "服务端签发时查询原页，之后可接收原执行的迟到成功页。工作站保存一次性许可后只复核设备或分配，最终发送前未查询原单结果。普通同步也不返回该执行的有效性。",
      "impact": "阻断只读补发接入真实计费。可能在已有可用结果时多消耗一次请求。没有超过两次上限，没有证实真实扣款。隔离场景由测试连接代表原工作站注入缓存找回页，正式缓存找回链路未接。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:208-210",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:166-166",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:406-406",
        "docs/07-开发任务/01-片源发现与采集/05-A批次联调与验收清单.md:70-78",
        "server/libraries/nestjs-libraries/src/matrix/collection/recovery.ts:89-115",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:87-92",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:149-174",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:95-117",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:245-257",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/window.mjs:32-207",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:1-5",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/realtime.mjs:46-116",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/realtime.txt:4-6"
      ],
      "verify": "在 07-review 执行 bash replay.sh。R01-before-authorize 仅一包。after-commit 在下发 201 前补证，before-sync 在新许可已存且 sent=0 时补证。两组均已 ACK 并查到 REUSE，之后站点同步成功，第二包到达。no-late-page 在原页未找回时正常补发。真实 Rust、Nest、SQLite、临时 PostgreSQL 和 Redis，模拟时钟和回环收包。",
      "fix": "将发送前的最终核对与原单、执行号、补发资格及当前策略绑定，在原单锁内与原页确认串行。返回复用、停止、待核或允许本执行开始的明确结果。发送端持久化一次性决定，结果不明先查原单。",
      "alt": "过渡期可在补发前再查原单并在已找回时停止，仍需界定查单完成到实际发包之间的并发窗口。只能将明确已进入发送的执行按在途处理。",
      "cost": "中高，约 3–5 人日，涉及跨端协议、许可状态与竞态回归。",
      "risk": "不能把已签发视为已收包，也不能把同步失败视为未发。错误释放预留或重置补发次数会扩大费用风险。",
      "needs": "总控、M04、D03、D11 明确允许开始发送的事务时点、撤销确认与中断恢复口径。正式缓存来源须另验。",
      "accept": "原页在授权前、201 途中、最终同步前找回均只收一包并可复用。补发已经开始后两笔分别留账且只确认一页。无结果时重新核权后最多补一次，未明状态不得重发。",
      "cases": [
        "T09"
      ],
      "id": "BUG-001",
      "status": "待确认",
      "proposals": [
        "Q03"
      ],
      "checks": [
        "E11",
        "E23"
      ],
      "lists": [
        "01-02"
      ],
      "work": [
        "1.04",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 RV-01 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E11，结论以证据边界为限。"
        ],
        [
          "2026-12-29",
          "补充对照",
          "E23，原页迟到 · 实际等待五分钟的三组对照。不替代正式验收。"
        ],
        [
          "2026-12-29",
          "待确认",
          "关联 Q03。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "R01-before-authorize 为 1 包。after-commit 与 before-sync 在第二次发送之前出现原页 ACK 和 REUSE，服务仅确认 1 页但收 2 包。 E23 保留系统实时时钟，跨过 300 秒后仍分别收到 1、2、2 个模拟包。补发前已落盘未发，原页确认后才开始最后一次同步。",
        "limit": "客户端直连无法把数据库提交与远端物理发送合并成一个事务。R01-after-send 已经发出，不构成本项反例。"
      }
    },
    {
      "key": "S12",
      "title": "截止前的核查可能在五分钟后被当成有效补发依据",
      "modules": [
        "M04"
      ],
      "category": "BUG",
      "priority": "P0",
      "proof": "已验证",
      "now": "模拟 299999 ms 请求经查询跨到 300001 ms，原本 WAIT 的申请获批。另一路用本机可信方法在 299999 ms 传入固定三项布尔证据，300001 ms 才记 checkedAt 时，正常先查的客户端获补发并发出第二个模拟包。",
      "expect": "满五分钟还须重新核对。到期前的核对不能授权到期后的补发。",
      "cause": "checkedTimeout 返回 WAIT 仍满足“不为 REVIEW”的条件，适配层把 lookupComplete 设为真。恢复模块另取当前时间，期间一次查询足以跨过截止点。 另一路将证据落库时刻用于判定核查是否足够新，未区分取证时刻。",
      "impact": "同一原单可能在尚未确认无结果时获得第二次付费许可，阻断此恢复路径接真实服务。未发现超过一次的补发。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:208-210",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:54-68",
        "server/libraries/nestjs-libraries/src/matrix/collection/recovery.ts:88-110",
        "server/libraries/nestjs-libraries/src/matrix/recovery/index.ts:147-192",
        "server/scripts/matrix-collection.recovery.mjs:55-74",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/cross.txt:4-5",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/budget2.txt:4-5",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:17",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:22",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:24-25",
        "server/libraries/nestjs-libraries/src/matrix/collection/billing.ts:8-36",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/window.mjs:638-669"
      ],
      "verify": "bash run.sh 执行 audit.mjs S12。仅替换 Date，在真实 PostgreSQL 查询时推进 2 毫秒，核验 WAIT 和第二执行创建时间。见 run-5.jsonl 第 22 行。 总控 cross.mjs C02 用真实数据库等待跨界、运行时钟不变，同样从 REVIEW 对照变成 GRANTED。 R09、R14 另测取证与入账跨界，真实 Rust、Nest 和临时库，提前入账对照一包，迟入账两包。该分支用模拟时钟，尚无生产耗时样本。 R14 不代表真正在截止前完成了供应商核查。verifyMissing 只接本机证据，无 HTTP 入口。",
      "fix": "区分等待、待核与允许补发。由可信一侧保存实际取证时刻及关联执行号。在同一原单事务中确认取证不早于截止点、原页仍缺失、有权且预算足够。",
      "alt": "也可把复核时间直接传入恢复模块集中判断，代价是变更接口。只统一取时仍应显式验证复核时间。",
      "cost": "中，约 1–2 人日，含边界、竞争和回滚用例。",
      "risk": "误将单纯等待改为永久待核，或在失败路径消耗日额度。",
      "needs": "恢复账本回调语义与端侧等待状态。",
      "accept": "截止前取证、截止后落库和事务内跨界都不能批准。过期后新核查确实无结果才能批准一次。并发、迟到页、换机、余额不足和重启均保持原预算与证据。",
      "cases": [
        "T09"
      ],
      "id": "BUG-002",
      "status": "待确认",
      "proposals": [
        "Q02"
      ],
      "checks": [
        "E09",
        "E11",
        "E16"
      ],
      "lists": [
        "01-02"
      ],
      "work": [
        "1.06",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S12 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09、E11、E16，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q02。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S12 与 C02 表明 WAIT 被视为 lookupComplete，真实等待跨截止线得到第二笔许可。R14 比较同一组 proof 的落库先后，分别收 1、2 包。",
        "limit": "R14 在模拟 299999 ms 传入固定 proof，300001 ms 写 checkedAt。未接实际供应商取证。C02 是补发请求直调，正常客户端路径另由 R14 说明。"
      }
    },
    {
      "key": "P05",
      "title": "同一出口两台空闲工作站就能触发同步限流",
      "modules": [
        "M02",
        "M04",
        "D03",
        "D11",
        "X01"
      ],
      "category": "PERF",
      "priority": "P1",
      "proof": "已验证",
      "now": "无采集任务。单站 67 秒内成功 67 次。两站共用一个出口，约 45.5 秒后第 91 次返回 429，67 秒内拒绝 44 次。三站约 30.4 秒即触发，拒绝 111 次。进程都存活。 双站延长到 620 秒共 1234 次，仅前 90 次成功，两个后台各被限流 572 次。",
      "expect": "没有业务请求时也能持续同步，转派和恢复可及时传达。入口繁忙与供应商限流的展示、重试和账务彼此独立。",
      "cause": "后台每轮同步后只停 1 秒。15 秒限制的是扫任务。根守卫对同路由、同出口计数，90 次／60 秒。被拦截的请求仍可能计入下一窗口，模块级夹具未挂此守卫。",
      "impact": "同一公司多台设备共用网络时，正常心跳就可能导致暂停和反复重连。与持锁和全量统计叠加。仅证当前配置及回环映射，实际代理链未部署。",
      "refs": [
        "server/apps/backend/src/app.module.ts:13-22",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:247-274",
        "server/scripts/matrix-collection.fixture.mjs:139-157",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses1.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses2.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses3.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses-pause.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses-keep.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity.txt:1-2",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses-long.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/stability.txt:1-3"
      ],
      "verify": "P01 三轮完整 AppModule 90/96，模块对照 96/96。P05 三个临时环境使用真实空闲 Rust 后台。两站 122 秒连续发只收 90 次成功，两站同停 64 秒后下一次成功出现在第 114 秒。身份注入，未调用供应商。 186 秒持续同步时观察 370 次，收到 90 次成功、280 次 429，约第 46、106、166 秒都重新提示等待 60 秒。 比较 1 steady、2 break 与 2 steady。确认两站处于同一出口，未发起任何供应商请求。",
      "fix": "分开低频在线信号和有版本的恢复增量。正常失联按照 Retry-After 加抖动，保留关键动作临发复核。正式身份通过后再按可信工作站与账号联合限流。",
      "alt": "先降低空闲请求频率并退避。单独调高全局上限会扩大匿名入口压力，且无法消除共享出口竞争。",
      "cost": "中，约 3–6 人日，含跨端协议与网关测试。",
      "risk": "同步放慢可能延迟转派。静默退避不能继续发付费请求。",
      "needs": "1.03 的可信身份及代理边界。先做可独立验证的空闲减频。",
      "accept": "完整应用连续跨越多个限流窗口，1/2/3 站合法心跳无误停，退避期间付费前仍在线核验。分别注入入口 429 和供应商 429，事件与费用不混。",
      "cases": [
        "T01",
        "T05",
        "T10"
      ],
      "id": "PERF-001",
      "status": "待确认",
      "proposals": [
        "Q06",
        "Q07"
      ],
      "checks": [
        "E07",
        "E14",
        "E15"
      ],
      "lists": [
        "01-01",
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.05",
        "1.06",
        "1.07",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 P05 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E07、E14、E15，结论以证据边界为限。"
        ],
        [
          "2026-12-29",
          "补充对照",
          "E15 延长双站运行至 620 秒，另验暂时只留单站与重新加入。"
        ],
        [
          "2026-12-29",
          "待确认",
          "关联 Q06、Q07。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "P05 空闲单站 67/67、双站 90/134、三站 90/201。持续双站 90/370，同停 64 秒后又成功。完整入口守卫每 60 秒 90 次，空闲后台每轮暂停 1 秒。 延长对照中，单站 250 秒成功 248/248。双站连续 620 秒成功 90/1234，在观测期内未再成功。另一组双站第 65 秒起只暂停第二站 90 秒，第一站第 105.8 秒恢复。两站重聚后第 226.7 秒再次出现 429。",
        "limit": "身份适配注入，未测生产出口代理或多机负载。只证明同一来源计数环境的现象。T106 为上传执行并发名额，和空闲工作站同步无直接关系。"
      }
    },
    {
      "key": "S07",
      "title": "单个博主被拒后原单悬挂，工作站停止无关采集",
      "modules": [
        "M03",
        "M04",
        "D11",
        "D03",
        "D02",
        "M02"
      ],
      "category": "BUG",
      "priority": "P1",
      "proof": "已验证",
      "now": "未知 sec_uid 获主页许可，返回的 UID 已在矩阵黑名单。相同成功页两次提交均 403 CREATOR_BLOCKED，回执回查 404，执行仍 IN_FLIGHT、预留 2000，同站和另一站查原查询都为 WAIT。 服务端拒绝受限博主并返回 403 CREATOR_BLOCKED，后台仍存活但停止心跳。主页回执被拒后重启会再报原回执，再次停住，无关任务未开始。",
      "expect": "拒绝受限博主进入候选和目录，同时记下已发送执行的受限结果，回查可辨，费用按证据待核。 确认是博主限制时将对应业务挂起并记录原因。工作站身份失效和设备禁用仍须停止相关工作站执行。",
      "cause": "首次限制检查只能按已有映射判断。bindProfile 在取得 UID 后直接抛出 403，回执事务整体回滚，未走其他拒绝结果的落证路径。 统一请求层把所有 401、403 当作工作站失效，清除会话后主循环永久等待。服务端同时使用 403 表示博主业务限制。",
      "impact": "受限资料不能被采用，但已有执行必须有可查处置。无关任务也被停住，重启会遇到同一回执。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:13-15",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:195-210",
        "server/libraries/nestjs-libraries/src/matrix/collection/catalog.ts:50-62",
        "server/libraries/nestjs-libraries/src/matrix/collection/catalog.ts:92-121",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:83-92",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:119-149",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:86-91",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:126-140",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:247-273",
        "desktop/crates/desktop-daemon/src/collection/report.rs:188-206",
        "server/libraries/nestjs-libraries/src/matrix/collection/creators.ts:8-24",
        "server/libraries/nestjs-libraries/src/matrix/collection/catalog.ts:93-105",
        "scripts/quality/recovery-workspace.mjs:124-132",
        "scripts/quality/recovery-workspace.mjs:303-306",
        "scripts/quality/recovery-workspace.mjs:361-365",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:174-187",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:249-250",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:13",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/daemon.log.txt:10-14",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_daemon.py",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:13"
      ],
      "verify": "bash run.sh 执行 audit.mjs S07。模拟策略夹具设黑名单，真实 HTTP 保存两次、查回执、查执行并跨站查询。见 run-5.jsonl 第 13 行。 运行 audit_daemon.py 的 forbidden 用例。409 身份冲突时无关任务完成，403 CREATOR_BLOCKED、403 STATION_DENIED 和 401 均只发生一次心跳。主页回执拒绝跨重启提交两次，供应商只请求一次。见 logs/daemon.log 第 10–14 行。服务端 S07-blacklist 验明真实主页归并返回该业务码并允许无关请求。 另见独立复核 run-2.jsonl 第 13 行。",
      "fix": "在事务内返回受限判定，M04 持久化最小证据与明确的核查状态。保持黑名单，不写可复用主页或推进游标。 按路径、响应版本和明确业务码区分限制。对受限博主持久标记待核对，继续刷新会话和其他任务。未知拒绝保持保守处理。",
      "alt": "可单列受限回执类型或复用现有仅证据结果。需约定客户端区分业务受限与会话拒绝，不能靠释放预留规避。",
      "cost": "中，约 3–5 人日，含服务端留证、客户端作用域处理及回归。",
      "risk": "不能因识别出受限 UID 而保存或返回原始页面，也不能把所有权限拒绝都当成可继续。",
      "needs": "M03 受限判定、M04 回执语义和客户端恢复分支。",
      "accept": "晚识别黑名单后同号重放幂等、回查可知受限原因、无活跃等待假象和目录推进。解除后依据当前策略处理，不重发旧请求。 拒绝单个主页或分配后，其余任务仍能刷新和执行。重启不反复提交已确认拒绝，不重发付费读取。身份失效、禁用及未知权限错误均不放行。",
      "cases": [
        "T09",
        "T12",
        "T05"
      ],
      "also": [
        "D-03"
      ],
      "id": "BUG-003",
      "status": "待确认",
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E09",
        "E10",
        "E11"
      ],
      "lists": [
        "01-02",
        "01-03",
        "01-01"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S07, D-03 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09、E10、E11，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q05。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S07、R05 与桌面拒绝对照。未映射的主页返回已拉黑 UID 后抛出 403，回执事务回滚，执行仍在途。后台把 403 当设备拒绝而停止。",
        "limit": "黑名单拒绝本身正确，需要修复留证和无关任务恢复。设备真的停用时不得仅隔离博主。"
      }
    },
    {
      "key": "D-05",
      "title": "补发申请被拒后只查未成立的新号，错过原单迟到结果",
      "modules": [
        "D11",
        "D03",
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "proof": "已验证",
      "now": "只读超时后，服务端拒绝补发并返回 REVIEW/POLICY_DENIED，补发申请号查不到原单。之后两次重启都只查这个新号，原请求已有可复用结果仍未完成。",
      "expect": "补发未获准时保留原执行和预算占用，继续核对原请求及迟到回执。确认结果可复用后只推进一次。",
      "cause": "后台在申请前固化 recovery_id，后续始终优先用它查询。拒绝响应没有 orderId，服务端事务回滚后也没有新号记录。新号 404 路径没有回查原请求的分支。",
      "impact": "已找回的结果仍不可见，分页和后续作业持续待核对。未观测到重复发送或多次扣费。",
      "refs": [
        "desktop/crates/desktop-daemon/src/collection/collect.rs:157-187",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:188-217",
        "desktop/crates/app-core/src/collection/orders.rs:282-290",
        "server/libraries/nestjs-libraries/src/matrix/recovery/index.ts:99-103",
        "server/libraries/nestjs-libraries/src/matrix/recovery/index.ts:180-195",
        "server/libraries/nestjs-libraries/src/matrix/recovery/index.ts:221-227",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:92-114",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:207-214",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/edges.log.txt:11-12",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_edges.py",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:6",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:37"
      ],
      "verify": "运行 audit_edges.py 的 recovery 用例。用调试时钟推进五分钟，补发获准对照完成，拒绝后两次重启仅查新号两次，原号零次，模拟供应商总发送一次。见 logs/edges.log 第 11–12 行。服务端 S19-denied-recovery 独立实测预算拒绝、新号 404、迟到成功后原号 REUSE 且新号仍为 404。 另见独立复核 run-2.jsonl 第 6 行。",
      "fix": "分别持久化补发申请、授权和执行状态。明确拒绝或新号无法定位时并行核对原请求与回执。任何 404 或待核对均不得自行触发再次付费。",
      "alt": "服务端可为拒绝的补发号建立指向原单的只读查询记录，仍须兼容已存在的新号缺失记录。",
      "cost": "中，约 2–3 人日，含崩溃窗口与旧库恢复。",
      "risk": "拒绝、未送达与授权响应丢失的语义不同，不能简单重置次数或清空补发编号。",
      "needs": "M04 明确拒绝和查询缺失的语义，D11 保留原请求及执行链。",
      "accept": "分别覆盖明确拒绝、应答丢失、新号 404、旧成功迟到和获准补发。重启后找回原页且推进一次，授权未明确前无新供应商请求，补发上限不重置。",
      "cases": [
        "T09",
        "T10"
      ],
      "id": "BUG-004",
      "status": "待确认",
      "proposals": [
        "Q04"
      ],
      "checks": [
        "E09",
        "E10",
        "E11"
      ],
      "lists": [
        "01-02",
        "01-03"
      ],
      "work": [
        "1.04",
        "1.08",
        "2.01"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 D-05 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09、E10、E11，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q04。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S19 原号可查，补发申请被拒后新号查不到。R01-budget-denied 仅收到 1 包，此后两次 read-new。桌面对照两次重启均未回查原号。",
        "limit": "这是未取回应有结果的故障，不能推断已重复扣费。明确拒绝、丢失应答和未入库要分开。"
      }
    },
    {
      "key": "RV-02",
      "title": "补发已送出后原页先确认，本机将有效任务排除，重启仍不查单",
      "modules": [
        "D11",
        "D03",
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "proof": "已验证",
      "now": "两次收包后，原执行成功页先确认，补发执行得到 EVIDENCE_ONLY。当前资格仍有效，服务端查原号为 REUSE。本地仅置 evidence=1，未保存成功页，重启重投同一意图后两次心跳内零次查单。",
      "expect": "第二份结果只供核账。任务若仍有权，应按原请求核验服务端已采纳的页并在本机推进一次。旧分配和被禁用设备不得恢复。",
      "cause": "本地把单次执行只留证等同于整项任务不再待办。当前分配下另一个执行先成功、转派后旧机只留证，两种情况共用同一终止标记。按查询键重新入队也不会补上成功页。",
      "impact": "服务端已有正确的可复用页，当前工作站仍无法显示该页已完成或继续本地分页。未见服务端重复推进。与补发拒绝后仅查新号的 D-05 共用原单恢复方案。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:210-214",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:154-158",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:87-92",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:149-174",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:69-90",
        "desktop/crates/desktop-daemon/src/collection/report.rs:236-250",
        "desktop/crates/app-core/src/collection/orders.rs:158-178",
        "desktop/crates/app-core/src/collection/orders.rs:430-440",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/window.mjs:53-200",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:2-6",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/realtime.mjs:46-116",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/realtime.txt:4-6"
      ],
      "verify": "R01-after-send 先确认模拟供应商已收到第二包，再按原执行号送入模拟迟到页，最后放回第二包结果。数据库为 PAGE 与 EVIDENCE，本地 complete=0。重启后重新排同一任务仍不查原单。对照 no-late-page 为 complete=1。",
      "fix": "分别记录执行回执与任务完成条件。收到只留证时保留该执行的证据，重新核当前分配及原单。只从有权读取的 REUSE 页补齐，不直接推进只留证的页。",
      "alt": "可先用现有查单接口在未完成任务中恢复。恢复资格不明时明确停在待核状态，切勿一律把只留证改为已完成。",
      "cost": "中，约 2–3 人日。与 D-05 同期处理可共用回归和本地迁移。",
      "risk": "把之前已转派的任务重新放入队列可能错误推进新分配。未恢复资格时不得继续读取或付费。",
      "needs": "D11 与 D03 明确 SQLite 的旧记录恢复，M04 确认第一份成功页的授权查询与回执语义。",
      "accept": "原单与补发分别先到时，当前合法站均只确认服务端采纳的页一次。重启、重复回执或再次入队均不重发。旧分配只留证且不阻塞其他任务。",
      "cases": [
        "T05",
        "T09"
      ],
      "id": "BUG-005",
      "status": "待确认",
      "proposals": [
        "Q04"
      ],
      "checks": [
        "E11",
        "E23"
      ],
      "lists": [
        "01-01",
        "01-02"
      ],
      "work": [
        "1.04",
        "1.08",
        "2.01"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 RV-02 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E11，结论以证据边界为限。"
        ],
        [
          "2026-12-29",
          "补充对照",
          "E23，原页迟到 · 实际等待五分钟的三组对照。不替代正式验收。"
        ],
        [
          "2026-12-29",
          "待确认",
          "关联 Q04。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "R01-after-send 已发两包，原执行先胜出，补发仅留证。客户端仍有权但 evidence=1 排除整项任务，重启与同键重排不再查单。 E23 实时时钟对照复核了本地仅留证的结果。重启后行为另看 E11。",
        "limit": "计两次执行但只认一页符合既定规则。问题是有效任务未补齐本地状态。不能拿旧分配继续读新结果。"
      }
    },
    {
      "key": "S08",
      "title": "HTTP 回执在 100 KiB 处提前拒绝，缺少统一错误和恢复依据",
      "modules": [
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "proof": "已验证",
      "now": "20 条作品回执恰为 102400 字节时 HTTP 200，102401 字节即 413，状态仍 IN_FLIGHT。110609 字节同份回执走领域服务则 ACK 并写入 20 条。",
      "expect": "实际传输、领域和客户端对载荷上限及超限状态应一致。文档 1 MiB 是待核的候选值。超限要保留原结果，不截断推进。",
      "cause": "Nest 装配沿用默认请求体解析阈值，早于领域 1048576 字节校验。提前失败仅含 message 和 statusCode，缺协议版本和业务码。",
      "impact": "正式数据若落入差异区间，已完成的页面无法正常补报，查询无回执。未估算真实命中率，未认定客户端无限重试。",
      "refs": [
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:306-318",
        "server/apps/backend/src/main.ts:8-14",
        "server/apps/backend/src/matrix/http.ts:7-28",
        "server/apps/backend/src/matrix/collection.controller.ts:50-60",
        "server/libraries/nestjs-libraries/src/matrix/collection/input.ts:206-212",
        "server/libraries/nestjs-libraries/src/matrix/collection/input.ts:247-254",
        "desktop/crates/desktop-daemon/src/collection/report.rs:199-217",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:14-16",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:15"
      ],
      "verify": "bash run.sh 执行 audit.mjs S08。真实 Nest HTTP 两个相邻长度与同一对象直接领域调用对照，查执行、回执和作品。见 run-5.jsonl 第 14–16 行。 另见独立复核 run-2.jsonl 第 15 行。",
      "fix": "按实测样本确定字节上限，按路由协调入口、反代和领域限制，规范 413 错误。桌面按回查和保留原件处置。",
      "alt": "也可将共同上限收紧至 100 KiB，需核对真实作品样本与分页协议。避免全站放大请求体。",
      "cost": "中，约 2–3 人日，含前后端及边界测试。",
      "risk": "限制过松提高内存占用，过严导致合法回执受阻。",
      "needs": "共享通信约定、反向代理和桌面补报策略。",
      "accept": "约定阈值前一字节、恰好、超一字节在 HTTP 和领域表现一致。超限可辨、无部分写入或重复外发，原结果可核对。",
      "cases": [
        "T08",
        "T09"
      ],
      "id": "BUG-006",
      "status": "待确认",
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E09",
        "E11"
      ],
      "lists": [
        "01-03",
        "01-02"
      ],
      "work": [
        "1.08",
        "2.01"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S08 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09、E11，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q08。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S08 在 102400 字节 HTTP 成功、102401 被拒。110609 字节的同体直接走领域层写入 20 条。R07 HTTP 413、404、413，仍只向模拟源请求一次。",
        "limit": "1 MiB 是拟议接口与领域上限，非已承诺真实供应商返回大小。样本为构造的长中文标题，尚无真实频率。"
      }
    },
    {
      "key": "D-01",
      "title": "主页或目录接口单独受限时，后台拒收整份心跳",
      "modules": [
        "D03",
        "D11",
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "proof": "已验证",
      "now": "调试后台遇到 mock.creator.profile 或 mock.catalog.page 限制，连分配都不再复核，无关发现请求也未获申请机会。清除限制后恢复。界面仍允许新建发现。",
      "expect": "按接口暂停，其他接口照常核权。账号限制继续覆盖全部相关调用。",
      "cause": "服务端按实际端点发出限制，React 已识别四个端点，Rust 心跳白名单仍只有账号和两个早期端点，未进入现有逐任务判断。",
      "impact": "一个主页或目录接口受限就能挂起相同快照下的整条采集队列，且按钮状态和执行结果不一致。当前只在回环联调路径验证。",
      "refs": [
        "desktop/crates/desktop-daemon/src/collection/mod.rs:200-233",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:247-273",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:136-153",
        "server/libraries/nestjs-libraries/src/matrix/collection/alerts.ts:35-51",
        "server/libraries/nestjs-libraries/src/matrix/collection/limits.ts:65-80",
        "desktop/apps/web/src/features/recovery/useStation.ts:26-38",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:199-205",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:249-250",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/daemon.log.txt:2-5",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_daemon.py",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:10",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:9-10"
      ],
      "verify": "运行 audit_daemon.py 的 scope 用例。两次心跳内，新两端点限制均为零次核权，旧 mock.creator.page 限制下无关发现执行一次，账号限制下复核分配但不发送。见 logs/daemon.log 第 2–5 行及 logs/ui.log 第 5 行。服务端独立 S05-holds 实测 403、429 均产生上述范围，且无关接口 GRANTED。 另见独立复核 run-2.jsonl 第 10 行。",
      "fix": "让 Rust 心跳解析和任务端点使用同一枚举，按版本验证后仅限制匹配任务。未知范围继续停止受影响执行并给出诊断。",
      "alt": "短期补齐两项白名单并对两端快照运行契约矩阵。保留多处枚举仍有遗漏风险。",
      "cost": "低，约 0.5–1 人日，主要是两端控制用例。",
      "risk": "把未知范围当成可忽略项可能遗漏限制。",
      "needs": "确认 M04 的账号和接口范围枚举，D03、D11 与界面共享夹具。",
      "accept": "四端点分别模拟 403 和 429，匹配项停，其他可核权，账号限制全停。清除限制后按分配和原单恢复，未知范围不得放行。",
      "cases": [
        "T10"
      ],
      "id": "BUG-007",
      "status": "待确认",
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E10",
        "E11",
        "E09"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 D-01 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E10、E11，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q05。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S05 确认新端点限流后无关请求仍可获批。桌面心跳仅接受两个老端点和 account，scope 对照与 R03 表明新端点限制时连无关分配也不复核。",
        "limit": "限定 recovery_sync=真。账号限制与接口限制不同，未知范围继续保守处理。"
      }
    },
    {
      "key": "D-02",
      "title": "旧分配故障已获留证确认，仍在本地阻止同一密钥的无关请求",
      "modules": [
        "D11",
        "D03",
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "proof": "已验证",
      "now": "转派前在途请求转派后返回账号级 402 或 403，服务确认 EVIDENCE_ONLY 且后续无生效限制，SQLite 留下 evidence=1、reported=0。无关发现任务重启后仍未开始。",
      "expect": "旧执行只留证待核账，禁止推进新分配。无关任务按照当前有效限制和资格继续。",
      "cause": "收据确认只写 jobs.evidence，待办查询排除了留证行，但阻断查询仍计入这些行的未报告故障。调试快照也未区分只留证状态。",
      "impact": "历史故障能把当前密钥下的无关采集持续锁住。旧任务不会重报，也不会通过正常同步自动清掉这条错误门禁。",
      "refs": [
        "desktop/crates/desktop-daemon/src/collection/report.rs:236-260",
        "desktop/crates/app-core/src/collection/orders.rs:108-125",
        "desktop/crates/app-core/src/collection/orders.rs:172-178",
        "desktop/crates/app-core/src/collection/orders.rs:430-440",
        "scripts/quality/recovery-workspace.mjs:9-19",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:76-117",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:81-87",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/daemon.log.txt:6-9",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_daemon.py",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:11-12",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:11"
      ],
      "verify": "运行 audit_daemon.py 的 obsolete 用例。四组均确认留证，200 和 500 下无关任务完成，402 和 403 下未启动，重启结果相同。见 logs/daemon.log 第 6–9 行。服务端 S06-evidence 验明旧 402 查回仍是 EVIDENCE_ONLY，无计费结论，无新限制，原执行保持 REVIEW。 另见独立复核 run-2.jsonl 第 11-12 行。",
      "fix": "原子记录匹配执行的留证确认，在本地阻断计算中剔除已确认只留证的故障，保留其原单和计费待核对状态。界面独立展示留证。",
      "alt": "先让阻断查询按 evidence 过滤，另行核对旧库中留证的来源和含义，避免把其他拒绝状态当作成功。",
      "cost": "中，约 1–2 人日，含既有库回放和快照回归。",
      "risk": "留证不能等同于已计费或可推进，仍须遵守服务端生效限制。",
      "needs": "D11 收据状态及 M04 留证、费用和限制语义。",
      "accept": "旧分配 402、403 留证后，只要当前有效快照无限制，无关任务仍能在重启前后申请。当前有效限制仍生效，旧页不推进，原预留不被释放。",
      "cases": [
        "T05",
        "T10"
      ],
      "id": "BUG-008",
      "status": "待确认",
      "proposals": [
        "Q04"
      ],
      "checks": [
        "E10",
        "E11",
        "E09"
      ],
      "lists": [
        "01-01",
        "01-03"
      ],
      "work": [
        "1.04",
        "1.08",
        "2.01"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 D-02 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E10、E11，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q04。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S06 与 R04。旧分配 402 只留证后无新活动限制，reported 仍为 0。402、403 的无关发现未开始，200、500 对照完成。",
        "limit": "账号确实仍被限制时不能仅凭本机留证恢复。只在新鲜同步下区分权威限制和失效本机故障。"
      }
    },
    {
      "key": "RV-03",
      "title": "普通许可落盘后账号暂停或凭据版本改变，最后一次同步仍放行发包",
      "modules": [
        "D03",
        "D11",
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "proof": "已验证",
      "now": "隔离发现请求获得合法许可且本机 sent=0 后，夹具设置账号暂停或调整凭据版本。带恢复快照的独立查询已看到变更。后台发送前只做普通同步，返回 200 后仍发送一包。禁用设备对照返回 403，零收包。",
      "expect": "受保护动作实际发出前，当前工作站、必要分配、执行、适用的暂停和凭据版本均应匹配。对已签发且尚未开始发送的许可须明确生效边界。",
      "cause": "许可检查比较本机配置的版本。取恢复快照只在循环心跳发生，临发包的 current 仅查设备或分配。该同步请求不带 recovery，服务端不返回暂停和版本变化。",
      "impact": "策略变化与落盘到发包相邻时，可能继续一次调用。实验修改的是隔离策略和版本号，未使用真实密钥，未证明外部供应商仍会接受旧密钥或扣费。当前调试入口默认不向生产开放。",
      "refs": [
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:142-142",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:412-412",
        "desktop/crates/app-core/src/collection/orders.rs:48-74",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:95-117",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:136-155",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:221-257",
        "server/apps/backend/src/matrix/workstation.controller.ts:30-46",
        "server/libraries/nestjs-libraries/src/matrix/collection/limits.ts:65-80",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/window.mjs:221-270",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:7-9",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/holds.mjs:19-78",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/holds.txt:1-7"
      ],
      "verify": "R02-pause、rotation、disable 在最后同步进入 Nest 前注入各自变更，先检查本机 sent=0。模拟供应商实际收包分别为 1、1、0。此处仅注入策略变化，未改业务代码或替换同步响应。",
      "fix": "与补发共用执行开始前复核，按执行号核对账号暂停、版本、设备和分配。已签发预留只能计一次，避免普通预算正好用尽时错误拒绝已预留执行。",
      "alt": "临时可在发送前刷新恢复快照并拒绝版本变化。快照无法区分本执行已占用余额和新增请求预算，仍须按执行号细分。",
      "cost": "中，与 RV-01 共同实现，额外约 1–2 人日。",
      "risk": "错误复扣同笔预算、将已发当成未发、把限于新申请的策略当成所有在途任务的取消，均需避免。",
      "needs": "总控明确已签发许可的截止点及暂停、换版生效语义。M04、D03、D11 核对两端协议。",
      "accept": "发送开始前的有效暂停或版本不符停止该执行，设备禁用始终拒绝。已发请求仅回查，不退未知预留。普通已预留执行在余额恰好用尽时仍按原许可一次执行。",
      "cases": [
        "T09",
        "T10"
      ],
      "id": "BUG-009",
      "status": "待确认",
      "proposals": [
        "Q03"
      ],
      "checks": [
        "E11",
        "E24"
      ],
      "lists": [
        "01-02",
        "01-03"
      ],
      "work": [
        "1.04",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 RV-03 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E11，结论以证据边界为限。"
        ],
        [
          "2026-12-29",
          "补充对照",
          "E24，同一笔预留与下一笔申请 · 七组对照。不替代正式验收。"
        ],
        [
          "2026-12-29",
          "待确认",
          "关联 Q03。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "R02 在落盘未发时改变暂停或版本，分别收 1 包。设备禁用的对照返回 403，零包。普通同步缺恢复字段。 E24 两轮区分初始暂停与许可落盘后暂停。同额预留时，余额、日限和月限也会阻止新单，不能按“任何阻止信号都取消原许可”实现。",
        "limit": "策略变化对既有许可的生效时点要确认。没有真实凭据试验，不能推断旧版本在供应商处仍有效。"
      }
    },
    {
      "key": "D-04",
      "title": "分配回到原机后，旧分配未启动的同页任务吞掉新申请",
      "modules": [
        "D03",
        "D11",
        "D02",
        "M02"
      ],
      "category": "DATA",
      "priority": "P1",
      "proof": "已验证",
      "now": "原机残留一条从未获准的目录首屏任务，旧分配同步返回已变更。同 UID 新分配就绪后，新请求未写入，旧任务仍不可执行。没有旧行的对照能正常申请。",
      "expect": "保留已有原单、页和核对历史。旧行确定尚未启动且分配已失效时，新分配应能沿用业务任务向服务端请求复用或核权。",
      "cause": "本地唯一查询键只包含端点、参数与位置。冲突直接返回成功，旧 intent 的 assignmentId 不会改变。界面和代理也按 UID 或游标合并，无法区分失效排队项。",
      "impact": "一次转派后再回到原机，当前合法分配可能一直读不到首屏，用户重复点击与重启均无法自行解除旧记录。",
      "refs": [
        "desktop/crates/app-core/src/collection/page.rs:134-141",
        "desktop/crates/app-core/src/collection/orders.rs:138-171",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:177-190",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:74-90",
        "desktop/crates/desktop-daemon/src/collection/collect.rs:120-135",
        "scripts/quality/recovery-catalog.mjs:128-162",
        "scripts/quality/recovery-workspace.mjs:229-236",
        "desktop/apps/web/src/features/recovery/useStation.ts:150-166",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:81-87",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:298-298",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/edges.log.txt:7-8",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_edges.py",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:14",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:12"
      ],
      "verify": "运行 audit_edges.py 的 assignment 用例。真实 Rust 和 SQLite 分别接收模拟 ASSIGNMENT_CHANGED 及同机新分配。两组新分配均 ready=1，有旧行时新申请数为 0，无旧行时为 1。见 logs/edges.log 第 7–8 行。服务端 S06-released 独立证明回到原机可获得新编号，本用例未运行两台真实工作站。 另见独立复核 run-2.jsonl 第 14 行。",
      "fix": "分开表示冻结的查询身份、执行历史和当前有效分配。仅在确认旧行未启动且分配失效时转接排队意图。若已有执行，先按原单核对。同步更新代理与界面阻塞条件。",
      "alt": "先让入队显式返回冲突原因和旧任务定位，提供受控的归属重核入口。直接把分配加入全局查询键会削弱跨机去重。",
      "cost": "中，约 2–3 人日，含本地迁移和往返转派回归。",
      "risk": "修改已发送意图或绕开原单会引入重复费用和旧机复活。",
      "needs": "M02 当前分配、M04 未决原单与 D11 冻结记录的联合约束。",
      "accept": "原机到异机再回原机，旧未启动、已发送未决、已确认三组分别能重核、仅查旧单、复用结果。旧分配不得发新请求，同页无重复扣费。",
      "cases": [
        "T05",
        "T09"
      ],
      "id": "DATA-002",
      "status": "待确认",
      "proposals": [
        "Q04"
      ],
      "checks": [
        "E06",
        "E10",
        "E11",
        "E09"
      ],
      "lists": [
        "01-01",
        "01-02"
      ],
      "work": [
        "1.04",
        "1.08",
        "2.01"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 D-04 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E06、E10、E11，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q04。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S06 回到原机有新 assignmentId。R06 及 SQLite 对照中，存在从未启动的旧任务时新任务未写入，缺旧行时正常申请。查询键不区分分配。",
        "limit": "冻结查询身份保障不重付，本身有价值。不宜把分配号直接塞进跨站付费去重键。"
      }
    },
    {
      "key": "S02",
      "title": "同一任务再次遭遇余额异常时从恢复队列消失",
      "modules": [
        "M04"
      ],
      "category": "DATA",
      "priority": "P1",
      "proof": "已验证",
      "now": "同账号、工位和任务连续经历两轮 402 与确认充值。第一轮插入、统计、恢复各 1，第二轮都有有效 402 却均为 0。同轮由 WAITING 重报为 MANUAL 仍返回待恢复项。",
      "expect": "同轮重复上报幂等，新一轮应重新计入受影响任务。人工、待核和未结清任务不进入自动恢复批次。",
      "cause": "MatrixSourceWait 主键没有告警轮次。affected 只插入且跳过重复，不刷新 resumedAt 和任务状态。统计与恢复又过滤已恢复记录。",
      "impact": "接入批量恢复时漏报真实停顿，或错误唤醒已转人工的任务。当前为内部服务，返回候选仍须在线核验，未直接发放许可。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:197-203",
        "server/libraries/nestjs-libraries/src/database/prisma/schema.prisma:2268-2294",
        "server/libraries/nestjs-libraries/src/matrix/collection/billing.ts:208-265",
        "server/libraries/nestjs-libraries/src/matrix/collection/alerts.ts:4-17",
        "server/scripts/matrix-collection.billing.mjs:150-177",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:4-5",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:23"
      ],
      "verify": "bash run.sh 执行 audit.mjs S02。真实 402 回执和数据库，内部 affected、counts、balance、resumeBatch 两轮及状态改报对照。见 run-5.jsonl 第 4–5 行。 另见独立复核 run-2.jsonl 第 23 行。",
      "fix": "为每轮告警分配独立标识，同轮幂等登记、按版本变更任务状态，恢复时再核当前轮次和状态。",
      "alt": "若不保留每轮明细，可在重开时有条件重置同一行。须防旧上报覆盖当前人工状态，历史追踪较弱。",
      "cost": "中，约 2–4 人日，含键迁移、并发及恢复测试。",
      "risk": "历史等待项被多次恢复或新一轮被旧回执清除。",
      "needs": "告警轮次口径、任务权威状态和迁移策略。",
      "accept": "同轮重复只计一次，两轮同任务都可独立恢复。转人工、待核、未结清时自动批次排除，并发领取不重复。",
      "cases": [
        "T10"
      ],
      "id": "DATA-003",
      "status": "待确认",
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E09",
        "E11"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S02 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09、E11，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q05。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S02 两轮同原因、同任务分别恢复 1、0 条。WAITING 再报 MANUAL 仍入候选。R13 为 UNSETTLED，仍有 1 次候选。",
        "limit": "此方法仅返回重新核验资格，不直接签发许可。不能据此推断真的唤醒付费请求。"
      }
    },
    {
      "key": "S03",
      "title": "恢复后的 429 沿用上一轮累计次数，提前升级为持续暂停",
      "modules": [
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "proof": "已验证",
      "now": "首次同接口连续五次 429 后验证恢复。第二轮首次重开为 hits=6、有等待截止，第二次变为 hits=7、until=null，已有新的明确等待时刻。",
      "expect": "已核验恢复后重新计算持续异常次数，保留本轮适用的等待时刻，不因旧累计次数提前升级。",
      "cause": "providerFault 在已解决时按 0 计算间隔，alert 却在原行递增 hits。下一次将历史总数当作本轮连续次数。",
      "impact": "共用接口第二轮短时受限即可让所有相关站进入持续暂停。仅模拟供应商回执，未核真实 429 分布。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:199-205",
        "server/libraries/nestjs-libraries/src/matrix/collection/alerts.ts:4-17",
        "server/libraries/nestjs-libraries/src/matrix/collection/alerts.ts:43-52",
        "server/libraries/nestjs-libraries/src/matrix/collection/billing.ts:189-206",
        "server/libraries/nestjs-libraries/src/matrix/collection/limits.ts:66-80",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:6",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:21"
      ],
      "verify": "bash run.sh 执行 audit.mjs S03。首轮五次异常，内部验证恢复后签发两份新许可，再收两次 429，通过库行和心跳复核。见 run-5.jsonl 第 6 行。 另见独立复核 run-2.jsonl 第 21 行。",
      "fix": "区分历史总量和本轮连续次数，已解决后重新从 1 累积，同轮只延长等待，持久化截止与升级原因。",
      "alt": "可独立存每轮记录并汇总历史，审计更清楚，代价是模式迁移。",
      "cost": "小至中，约 1–2 人日。",
      "risk": "误重置活跃限流，或缩短供应商仍有效的等待。",
      "needs": "429 连续判定口径与恢复依据。",
      "accept": "相同新故障序列在新账号与完成恢复的账号上产生相同等待和升级结果，重启及同轮并发不清零。",
      "cases": [
        "T10"
      ],
      "id": "BUG-010",
      "status": "待确认",
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E09",
        "E11"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S03 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09、E11，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q05。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S03 证明上一轮累计 hits=5 后，新一轮第二次就 hits=7 且已无等待截止时间。旧历史会把新一轮计数提前推高。",
        "limit": "R11 另证未到期旧截止在内部解除后仍比新截止长 30 秒。旧等待是否应继续有效需确认。R11 并未独立复现累计七次，也不能据此要求缩短供应商等待。"
      }
    },
    {
      "key": "S11",
      "title": "旧目录和发现接口将带新游标的异常空页确认为成功",
      "modules": [
        "M03",
        "M04",
        "D03",
        "D11"
      ],
      "category": "BUG",
      "priority": "P1",
      "proof": "已验证",
      "now": "mock.creator.page、mock.discovery.page 的游标和 V5 三种请求均可用空 items、hasMore=true 与新位置取得 ACK，执行记 PAGE、预计 1800 微美元，下一页获准。桌面对应三路亦发第二次请求。",
      "expect": "无进展的分页应有界停止，保留未读完和费用证据。新目录、旧目录和发现的接口差异须可核验。",
      "cause": "服务端只有新目录和主页检查非空，其他分支只核对下一位置与循环。桌面旧分支同样未在确认前识别空页。",
      "impact": "可能无新增数据仍继续申请费用许可。已证实续发一页，未证明无限循环。新 mock.catalog.page 已拒绝空页。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:90-96",
        "server/libraries/nestjs-libraries/src/matrix/collection/input.ts:247-282",
        "server/libraries/nestjs-libraries/src/matrix/collection/pagination.ts:102-132",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:119-174",
        "desktop/crates/app-core/src/collection/page.rs:263-289",
        "desktop/crates/desktop-daemon/src/collection/report.rs:72-95",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:19-21",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/edges.log.txt:1-4",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_edges.py",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:16",
        "server/libraries/nestjs-libraries/src/matrix/collection/input.ts:249-251",
        "desktop/crates/app-core/src/collection/page.rs:271-275"
      ],
      "verify": "bash run.sh 执行 audit.mjs S11，run-5.jsonl 第 19–21 行。另核 03-desktop/audit_edges.py 的 empty 组，logs/edges.log 第 1–4 行为三路两次收包和新目录一次收包对照。 另见独立复核 run-2.jsonl 第 16 行。 对照新目录入参和 Rust 校验，两端都拒绝空 items。不能将旧发现路径的表现外推至新目录。",
      "fix": "明确各接口异常空页条件。双端在推进前检查并标未读完，保留执行与计费证据，其他任务独立运行。",
      "alt": "若供应商确有允许的空中间页，须用真实契约明确上限和继续依据，不能仅凭新游标持续发单。",
      "cost": "中，约 2–4 人日，含跨端夹具与恢复验证。",
      "risk": "误拒真实无结果末页或置顶重复。",
      "needs": "接口原生分页约定、共用夹具与桌面补报。",
      "accept": "空非末页不得按正常页无限续发或伪报完成，明确末页、局部重叠及正常非空页各自按契约处理。",
      "cases": [
        "T08",
        "T09"
      ],
      "id": "BUG-011",
      "status": "待确认",
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E09",
        "E10",
        "E11"
      ],
      "lists": [
        "01-03",
        "01-02"
      ],
      "work": [
        "1.08",
        "2.01"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S11 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09、E10、E11，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q08。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S11 旧模拟目录和发现支持 hasMore=true、items 为空且游标前进，实际 ACK 获下页许可。R08 的 5 页均计预计费用，新目录已拒绝空页。",
        "limit": "原稿禁止异常空页伪报完成，没有规定所有空页必异常或所有终止空页合法。未证明无限循环或真实供应商返回该模式。"
      }
    },
    {
      "key": "REQ-CAL-TIME",
      "title": "周视图在夏令时交界重复或漏掉卡片，整点与日末还会丢毫秒",
      "modules": [
        "M10",
        "W02"
      ],
      "category": "BUG",
      "priority": "P1",
      "proof": "已验证",
      "now": "Matrix 只读页展示纽约时区时，2026-03-08 03:30 出现两次，11-01 第二个 01:30 消失。上海也漏整点前最后 1 毫秒和当日 23:59:59.500。",
      "expect": "每个已存在且有权查看的排期在对应日期仅出现一次。当地日期和小时相同时，仍需区分不同的 UTC 瞬间。",
      "cause": "周格由本地小时反推瞬间，跳过时刻向后映射，重复时刻取较早者。比较使用小于该小时末毫秒，日查询末端又格式化到秒。",
      "impact": "运营值班时会错判空位、异常或已安排数量。已在只读入口复现，未证明会重复写单或上传。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:197-208",
        "server/apps/frontend/src/components/matrix/calendar.tsx:27-33",
        "server/apps/frontend/src/components/layout/set.timezone.tsx:89-106",
        "server/apps/frontend/src/components/launches/calendar.tsx:590-604",
        "server/apps/frontend/src/components/launches/calendar.tsx:822-829",
        "server/apps/frontend/src/components/launches/calendar.context.tsx:240-251",
        "server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts:151-159",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-audit.mjs:78-114",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-shanghai.log.txt:2-8",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/requirements.log.txt:21-23",
        "server/apps/backend/src/matrix/calendar.controller.ts:18-22",
        "server/libraries/nestjs-libraries/src/matrix/calendar/index.ts:73-76",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:195-209",
        "docs/05-技术架构/03-服务端架构/postiz.md:56-56",
        "server/apps/frontend/src/components/launches/calendar.context.tsx:240-252",
        "server/apps/frontend/src/components/launches/calendar.tsx:822-836",
        "server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts:149-170",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/calendar.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/calendar-New_York.jsonl.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/calendar-Shanghai.jsonl.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/calendar-UTC.jsonl.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:30",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:32"
      ],
      "verify": "calendar-audit.mjs 在进程时区纽约及上海分别加载真实 /launches，模拟同一批 UTC 时间。两次均重现。Python zoneinfo 另证 02:30 零个、01:30 两个合法瞬间。 bash run.sh 执行 audit.mjs S15 与 ui.mjs S16。UTC HTTP 带与不带 .999 的查询分别 3、2 条。Next Chromium 逐视图核对文本和网络参数，见 run-5.jsonl 第 30、32 行。 用真实日期组件逐 UTC 分钟扫描纽约、柏林的切换日和上海的普通日。每个进程时区各 7200 点，两个夏令时地区各漏 60、重 60，上海分钟样本无误。",
      "fix": "先把记录按展示时区的日期与小时分组。重复小时同格内标出偏移，跳时格标为不可用。查询起止采用当地日初至次日日初的左闭右开范围，接口配套处理。",
      "alt": "可先保留现有闭区间协议并显式提交末毫秒。单改小于等于无法处理跳时和重复小时。新排期歧义策略仍待决定。",
      "cost": "中，约 2–3 人日，含前后端日期协议与回归。",
      "risk": "变更端点语义可能影响老链接和周期记录，须连同相邻页测试。",
      "needs": "M10、W02 同步日界语义。写排期另确认 DST 歧义策略。",
      "accept": "纽约春秋两周和上海同一批 UTC 记录逐 ID 各见一次。xx:59:59.999、23:59:59.500 不漏，次日 00:00 不串日。切换展示时区不改存储的 UTC 或配额日。",
      "cases": [
        "T59",
        "T72",
        "T73"
      ],
      "also": [
        "S15"
      ],
      "id": "BUG-012",
      "status": "待确认",
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E09",
        "E12"
      ],
      "lists": [
        "05-03",
        "05-04"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-CAL-TIME, S15 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09、E12，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q10。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "纽约及柏林切换日按 UTC 逐分钟对照，各漏 60、重 60。上海无分钟重复，但周视图遗漏整点前最后 1 毫秒，日请求按秒截尾。S15/S16 核实日末差异。",
        "limit": "已验证读视图，没有实际写入排期或重复上传。读时唯一归格不应擅自规定用户新建歧义时刻的取舍。"
      }
    },
    {
      "key": "S14",
      "title": "日历列表同刻排序与跨页时间移动都会漏项",
      "modules": [
        "W02",
        "M10",
        "X01"
      ],
      "category": "DATA",
      "priority": "P1",
      "proof": "已验证",
      "now": "无并发改动。501 条同频道同一时刻记录按页面默认每页 100 读完，得到 501 条但仅 500 个不同 ID。101 条每页 20 时得到 100 个不同 ID，每页 100 的对照完整。 另用 102 个唯一时刻，翻页前推进 1.5 秒，一条首项过期，仍距未来 99.5 秒的记录也丢失。",
      "expect": "稳定数据按当前频道权限过滤后，跨页每个记录恰好出现一次，去重数等于总数。",
      "cause": "偏移分页只按发布时间排序。同刻数据可以换序。另外每一页按新的当前时间过滤未来，过期记录让余下的偏移整体前移。",
      "impact": "运营浏览多页时可能漏看排期或重复检查同一项。原表记录和总数未丢失，实际漏项取决于数据分布和执行计划。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:195-209",
        "docs/05-技术架构/03-服务端架构/postiz.md:56-56",
        "server/apps/frontend/src/components/launches/calendar.context.tsx:254-269",
        "server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts:220-227",
        "server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts:279-329",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:204-206",
        "docs/06-开发规范/UI设计规范/通用交互与数据规范.md:27-30",
        "server/libraries/nestjs-libraries/src/matrix/calendar/index.ts:79-81",
        "server/apps/frontend/src/components/launches/calendar.context.tsx:254-267",
        "server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts:281-289",
        "server/scripts/matrix-access.postgres.mjs:391-439",
        "server/scripts/matrix-web.test.mjs:194-212",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-audit.mjs:116-153",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/cross.mjs:70-83",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/cross.txt:6-7",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/budget2.txt:6-7",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:24-29",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt:22"
      ],
      "verify": "bash run.sh 执行 audit.mjs S14。临时 PostgreSQL 录入 101、301、501 条同刻排期，按页请求真实 /posts/list，核总数、唯一 ID 和重复样本。见 run-5.jsonl 第 24–29 行。 总控 cross.mjs C03 另验 201 条同刻记录，翻页间更新非排序内容后仅有 200 个不同 ID。 calendar-audit.mjs 用真实仓储和两种合法的并列顺序，模拟 101 次只见 100 个 ID。总控 04-control/cross.mjs C03 另以 201 条实测。静态翻页不是必现。 R12 在 102 个不同时刻上单独核对自然到期。",
      "fix": "保留逐次权限校验。按发布时间和稳定 ID 使用确定次序，冻结本轮查询时间边界，采用连续游标。下一次主动刷新才开启新时间窗。",
      "alt": "小范围先固定查询时刻和有序 ID 快照，每页重新核权。只补排序不能解决列表自然过期。",
      "cost": "中，约 2–4 人日，含 DTO、分页及兼容性回归。",
      "risk": "缓存旧授权会越权，跨页时间窗不清晰也会显示已过期操作。",
      "needs": "M10 只读仓储、W02 列表及分页契约。",
      "accept": "同刻 101、201、501 条、编辑正文、102 个不同时刻且首项到期，去重后的授权 ID 集合无遗漏。撤权即时生效，换页不能恢复旧权限。",
      "cases": [
        "T72",
        "T73"
      ],
      "also": [
        "REQ-CAL-PAGE"
      ],
      "id": "DATA-004",
      "status": "待确认",
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E09",
        "E11",
        "E12",
        "E16"
      ],
      "lists": [
        "05-04"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S14, REQ-CAL-PAGE 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09、E11、E12、E16，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q10。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "S14 每页 100 条，同刻 501 条返回 500 个不同 ID，101/301 条对照同分页大小均完整。C03 仅正文编辑后 201 变 200，R12 还证明时间移动可漏一条未来记录。",
        "limit": "静态漏项取决于执行计划。R12 直接仓储调用，为模拟时间对照，不是平台事件。附 ID 排序不能单独解决动态时间筛选。"
      }
    },
    {
      "key": "CLEAN",
      "title": "还原旧快照后，库内资格会回到禁用前",
      "modules": [
        "X06",
        "X01",
        "M02",
        "M04",
        "X02"
      ],
      "category": "TEST",
      "priority": "P1",
      "proof": "已验证",
      "now": "隔离还原后原单数量、WAIT、重复 ACK 及费用都保持一致。但备份后禁用的 A 在原库同步为 403，旧副本为 200，重施禁用后为 403，B 始终可用。",
      "expect": "事故前已撤销的工作站、授权和任务不能因恢复旧数据重新获得执行资格。",
      "cause": "逻辑备份只能反映快照时点。已有恢复顺序要求关闭出站，尚缺把备份后的变更和外部结果核实、逐项开放的演练证据。",
      "impact": "这体现时间点恢复的正常特性和运维验证缺口。没有生产恢复路径被运行，不能据此认定线上权限缺陷。",
      "refs": [
        "docs/05-技术架构/06-部署与运维/运维监控与灾难恢复.md:26-41",
        "server/libraries/nestjs-libraries/src/matrix/devices/index.ts:108-164",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/backup.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/backup4.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/backup5.txt"
      ],
      "verify": "两轮使用版本匹配的 PG16 工具在两个临时库间逻辑备份还原。逐单比较金额，再用同一组合成站点验证禁用前后。Temporal 重启为另一项独立实验。",
      "fix": "恢复默认仅只读。先比对禁用、转派和有效身份清单，逐单对账，不确定的单独挂起，关键操作在准入清单通过后分批开放。",
      "alt": "缺少最新变更时让受影响工作站重新配对，再由管理员按当前分配重新确认。全量手工复验成本较高。",
      "cost": "中高，约 3–6 人日建立首轮演练，异机灾备另估。",
      "risk": "误将副本接入真实出口可能产生重复费用或发布。",
      "needs": "确定可接受的丢失窗口与恢复时间及独立获取最新授权的依据。",
      "accept": "在停写、断网及快照滞后下，旧站无法派工、已扣原单不重付、已存在视频 ID 不重传，记录安全开放时刻与恢复点。",
      "cases": [
        "T05",
        "T09",
        "T66",
        "T108"
      ],
      "id": "TEST-001",
      "status": "待确认",
      "proposals": [
        "Q06",
        "Q17"
      ],
      "checks": [
        "E18"
      ],
      "lists": [
        "01-01",
        "01-02",
        "05-03",
        "06-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.05",
        "4.01",
        "4.02"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 CLEAN 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E18，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q06、Q17。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "两轮同版本逻辑备份还原，A 在原库禁用、旧库、旧库复施禁用的同步分别为 403、200、403。B 保持可用。原单、金额与重复回执对照一致。",
        "limit": "时点快照天然会回退其后变化。现有灾备手册已经要求封锁出站与只读核账。未复现线上权限事故。"
      }
    },
    {
      "key": "REQ-AUTO-CONSENT",
      "title": "自动上传及失败补选的具体同意尚未形成可验收的业务规则",
      "modules": [
        "M09",
        "M10",
        "M11",
        "W02"
      ],
      "category": "REQ",
      "priority": "P1",
      "proof": "已验证",
      "now": "方案定义频道 OAuth、素材许可、每日上限和自动补选。风险文档与 06-01 明列具体片单、补选范围和撤回待核。正式表未明确如何证明某部自动替换的剧也在用户同意内。",
      "expect": "能答出由谁、何时、对哪个频道、何种片单和可见性授权，后续变更或撤回何时生效。",
      "cause": "有权管理频道、素材可用、此次自动上传获准是不同事实。当前 T46 检查连接，T96 的免再确认只指自动封面。",
      "impact": "运营同意原剧 A 后，A 处理失败自动换为 B，可能无法证明 B 的上传也被授权。仅此缺口不构成已发生平台违规的证据。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:35-43",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:235-245",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:44-50",
        "docs/05-技术架构/01-总体架构/验证路径与风险.md:38-38",
        "docs/07-开发任务/06-自动发布与异常恢复/01-分段上传与原单恢复清单.md:9-13",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/requirements.log.txt:8-11",
        "docs/07-开发任务/00-开发准备与联调/03-六阶段联调与试点清单.md:9-12"
      ],
      "verify": "对照正式 T46、T64、T96、T101，复查 YouTube API 开发者政策 III.E 与禁止事项，以及最低功能要求的“Uploading videos”。核实了规则和验收缺口。具体可采用的授权粒度须再确认，未进行平台接入审查。",
      "fix": "优先评估具体可识别的授权片单。上传前允许确认频道、内容及版本、标题、描述、可见性、时刻和备选范围，记录同意并允许撤回。替补超出范围时暂停。平台未明确许可的批量形式不能默认开放。",
      "alt": "首个私密试点采用明确的有限片单，未列替补不自动上传。常态无人值守方案按平台和运营确认另定。",
      "cost": "中，约 1–2 人日梳理规则和测试材料，界面与联调另估。",
      "risk": "把每个后台步骤都做成审批会打断无人值守。过宽默认范围又不能说明具体授权。",
      "needs": "平台条款核验、产品与运营确认是否允许规则授权，接入授权变更和审计。",
      "accept": "只有 OAuth 无具体同意时不自动上传。仅同意 A 不得默认替换为 B。选定替补、撤回、换负责人、已有定时分别验证，并能追溯操作人和版本。",
      "cases": [
        "T45",
        "T46",
        "T64",
        "T68",
        "T70",
        "T96",
        "T101",
        "T102"
      ],
      "id": "REQ-001",
      "status": "待确认",
      "proposals": [
        "Q11"
      ],
      "lists": [
        "05-01",
        "05-03",
        "06-02"
      ],
      "work": [
        "3.01",
        "3.02"
      ],
      "evidenceKind": "源码或文档对照",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-AUTO-CONSENT 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "源码或文档对照。依据见原稿与验收条目，尚无相应业务运行证据。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q11。未授权变更业务或关闭问题。"
        ]
      ],
      "checks": [],
      "cross": {
        "why": "T46 约束 OAuth 和频道权限，T96 免人工仅指自动封面，T101 未说明授权范围。政策与最低功能列出具体同意、频道、标题、说明和可见性。",
        "limit": "无实账号试验，未构成已发生违规结论。工作站持有素材或频道已获 OAuth 不能替代对具体上传的同意。"
      }
    },
    {
      "key": "RET",
      "title": "频道交接、撤销同意和内部历史保留缺分界",
      "modules": [
        "M01",
        "M09",
        "M12",
        "W02",
        "X06"
      ],
      "category": "REQ",
      "priority": "P1",
      "proof": "初步发现",
      "now": "已要求交接后保留矩阵频道、排期和历史。接手人能看哪些从 YouTube 授权取得的数据、撤销后哪些字段何时清除，还没有逐项验收。当前隔离装配不提供真实 Google 接入。",
      "expect": "新负责人只在授权及代理范围内访问数据。内部自有的业务记录、从 API 取得的数据、凭据和备份的保留规则分别可查。",
      "cause": "组织内的分配、频道授权状态、授权用户对代理范围的同意是三类事实。内部交接不自动证明后两项。平台撤销和主动删除还有不同处理时限。",
      "impact": "涉及频道交接、历史页、通知缓存、统计、导出、备份恢复。上线前存在不当展示或超期保留风险，尚无真实数据事故证据。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:34-65",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:151-191",
        "docs/05-技术架构/06-部署与运维/运维监控与灾难恢复.md:30-39"
      ],
      "verify": "对照 T46、T47、T50、T51 与平台开发者政策的 Revocation、III.E.3–4。现有频道错绑和有效期条件不能代替授权数据的可见范围及删除验收。",
      "fix": "先列来源、主体、目的、访问及保留期限。无法证明接手人是获批代理时，保留必要内部记录并屏蔽受限字段，重新取得授权。撤销、删除与还原按清单核对。",
      "alt": "首版尽量不持久化非必需平台字段。重新授权后按需读取。保留必要发布关联也须明确来源及适用条件。",
      "cost": "中高，约 3–5 人日完成字段归类与场景，接入另估。",
      "risk": "将内部数据全部删除会损害业务核对，误将平台数据当作自有资料会越界。",
      "needs": "明确频道实际授权主体、代理关系和适用政策，接入前复核官方最新要求。",
      "accept": "至少覆盖甲转乙有代理／无代理、应用内撤销、Google 权限页撤销、用户删除请求、缓存与旧库还原。受限数据不可见，各时限可举证，无关频道不受影响。",
      "cases": [
        "T46",
        "T47",
        "T50",
        "T51"
      ],
      "id": "REQ-002",
      "status": "待确认",
      "proposals": [
        "Q11"
      ],
      "lists": [
        "05-01"
      ],
      "work": [
        "3.01",
        "3.02"
      ],
      "evidenceKind": "待定规则",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 RET 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "待定规则。依据见原稿与验收条目，尚无相应业务运行证据。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q11。未授权变更业务或关闭问题。"
        ]
      ],
      "checks": [],
      "cross": {
        "why": "T50、T51 要求内部交接、授权失效和保留历史。平台规定获授权人或明确批准代理可见，撤销和用户删除涉及不同数据范围和期限。",
        "limit": "未查真实授权主体及公司代理关系，不能断言现有内部交接一定违规。不得把合法内部业务记录与平台取得字段混为一类。"
      }
    },
    {
      "key": "REQ-LICENSE-SCHEDULE",
      "title": "已生效的平台定时遇到撤权和失联时，验收仍承诺绝对拦截",
      "modules": [
        "M08",
        "M09",
        "M10",
        "M11",
        "M12"
      ],
      "category": "REQ",
      "priority": "P1",
      "proof": "已验证",
      "now": "T37 和第三阶段要求私密上传后撤权不能公开。第五阶段明确定时已被平台接受后服务离线仍可能公开，紧急撤销失败需告知。联调清单已识别此事，正式用例尚未分支。",
      "expect": "分别验收本地停止发起动作、平台确认撤销、平台结果未知和已发生公开，避免把已发撤销当作拦截成功。",
      "cause": "素材许可、频道 OAuth 与平台实际定时分别变化。T37 未区分撤权发生在提交定时之前还是之后。",
      "impact": "许可失效后仍可能按既定时间公开。若按统一成功状态验收，值班人员看不到需要人工介入的具体视频。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:414-418",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:160-160",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:165-174",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:189-193",
        "docs/07-开发任务/06-自动发布与异常恢复/01-分段上传与原单恢复清单.md:9-13",
        "docs/05-技术架构/01-总体架构/验证路径与风险.md:38-40",
        "docs/07-开发任务/04-云端入库与共享片库/02-片库筛选与频道占用清单.md:9-11"
      ],
      "verify": "交叉核对 T37、T64、T66、T69、T70。设 19:40 回读 20:00 定时成功，19:55 撤权且失联，20:00 平台仍可能执行。属验收冲突推演，未真实调平台。",
      "fix": "排期和改期时验证许可覆盖计划公开时刻。撤权阻断新增动作，联动逐视频撤销、回读与人工提示。未知仍保留原单，恢复若已公开需另记违例、处置与结算审核。",
      "alt": "若业务不能容忍平台自主执行的窗口，待确认仅限高风险片单临近发布时在线复核再行动，并明示离线可能错过。",
      "cost": "中高，规则与验收约 1–2 人日，接入撤销、回读与处置需另估。",
      "risk": "扩大撤销范围会误伤其他剧。已公开违例不能套用普通成功清理。",
      "needs": "明确素材撤权、频道失效和紧急暂停的关联范围，法务与运营确认已发生公开的处置。",
      "accept": "覆盖定时前、在途、已确认、撤销超时、授权失效、平台先公开六种先后。未确认逐条提示仍可能公开，绝不新传或换频道。",
      "cases": [
        "T37",
        "T64",
        "T66",
        "T68",
        "T69",
        "T70",
        "T71"
      ],
      "id": "REQ-003",
      "status": "待确认",
      "proposals": [
        "Q12"
      ],
      "lists": [
        "04-02",
        "05-03"
      ],
      "work": [
        "3.02",
        "3.03"
      ],
      "evidenceKind": "源码或文档对照",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-LICENSE-SCHEDULE 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "源码或文档对照。依据见原稿与验收条目，尚无相应业务运行证据。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q12。未授权变更业务或关闭问题。"
        ]
      ],
      "checks": [],
      "cross": {
        "why": "T37 写撤权不得公开。T69、T70 与阶段五明确平台已收到定时请求，撤销失败或结果未知时仍可能公开。失联示例可同时满足两个前提。",
        "limit": "这是规格冲突推演，无真实平台试验。任何方案都不能在失联后承诺撤销一定成功。"
      }
    },
    {
      "key": "REQ-REPLACE-CHAIN",
      "title": "每张失败单只补一张，仍可能在同一时段连续补选多部",
      "modules": [
        "M07",
        "M08",
        "M10",
        "M11"
      ],
      "category": "REQ",
      "priority": "P1",
      "proof": "初步发现",
      "now": "第六阶段和 T101 按失败单限一次，任务清单按时段及名额描述只补一次。若补选剧也处理失败，是否允许继续补选及通用轮排能否再填该空位未明确。",
      "expect": "相同时段的替补上限、与普通轮排的关系，以及多张失败单仍占用的资源需要一致的处理口径。",
      "cause": "限制父单的直接后继数不能限制整条替补链。每天公开数量和执行重试上限也不约束尚未公开的不同剧。",
      "impact": "平台持续故障时，空位只有一个，仍可能连续消耗带宽并冻结多份许可、频道归属和 R2 成片。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:52-54",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:239-245",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:44-50",
        "docs/07-开发任务/06-自动发布与异常恢复/02-封面处理与发布核验清单.md:9-11",
        "docs/07-开发任务/06-自动发布与异常恢复/02-封面处理与发布核验清单.md:22-25",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/requirements.log.txt:24-25"
      ],
      "verify": "check_requirements.py 以 5 部不同合格剧、许可充足、同一当地日未来空位为例。前四张均明确失败且无定时，每单一次可到 E，按根空位一次只到 B。规则模型，未实现发布引擎。",
      "fix": "待确认按原始空位关联整条链，首版同一空位自动补选一次。B 再失败后停止该空位自动补入并提示，保留所有失败证据和许可，不跨日追补。",
      "alt": "若追求尽量填满，可显式约定每个根空位上限及频道连续失败暂停条件，仍由补选和普通轮排共同检查。",
      "cost": "中，约 1 人日定规则，另约 2–3 人日补模拟状态与并发回归。",
      "risk": "限一次可能多留一个空档，允许多次会增加占用。不能为释放名额而擅自释放失败剧许可。",
      "needs": "确认失败后是否允许再填及人工处置，M10、M11 共用空位与补选记录。",
      "accept": "A→B 后 B 再失败，重放通知、普通自动轮排、顺延和重启并发，新增单数不超过确认上限。其他频道正常轮转，原剧不重传、不结算。",
      "cases": [
        "T79",
        "T81",
        "T88",
        "T99",
        "T100",
        "T101",
        "T102"
      ],
      "id": "REQ-004",
      "status": "待确认",
      "proposals": [
        "Q13"
      ],
      "checks": [
        "E13"
      ],
      "lists": [
        "05-04",
        "06-02"
      ],
      "work": [
        "3.01",
        "3.02"
      ],
      "evidenceKind": "待定规则",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-REPLACE-CHAIN 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "待定规则。对应 E13，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q13。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "Phase6 与 T101 每个失败单只有一个后继，06-02 清单按时段和名额表述。A→B→C 在每个失败单一次条件下仍可能成立。",
        "limit": "规则模型假设前 4 剧均明确失败且权利充足，未接发布引擎。原剧仍归原频道、不得重新入选已有规定。"
      }
    },
    {
      "key": "REQ-THUMBNAIL",
      "title": "平台已存在自定义图但无法证明具体版本时，定时与清理条件仍需明确",
      "modules": [
        "M06",
        "M07",
        "M11",
        "X04"
      ],
      "category": "REQ",
      "priority": "P1",
      "proof": "初步发现",
      "now": "第六阶段要求已有自定义图不覆盖，也指出 hasCustomThumbnail 不能独自证明版本。第四、五阶段要求封面就绪才进入后续动作。T97 未定义只读回 true 且原设置回执永久丢失后的判定。",
      "expect": "区分已核验本版 AI 图、平台自动图、存在自定义图但版本未知，分别确定能否定时、统计归属与清理。",
      "cause": "平台图存在、图片版本一致和用户手动改图是不同事实。一个布尔值无法建立和审核摘要的一一关联。",
      "impact": "可能误把人工换图当作 AI 审核通过，也可能无期限等候。未经确认就启动清理会丢失回查所需的成片。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:95-108",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:63-70",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:165-172",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:32-40",
        "docs/07-开发任务/06-自动发布与异常恢复/02-封面处理与发布核验清单.md:9-11"
      ],
      "verify": "把 T97 扩为两条历史。A 设置成功但回执丢失，B 在此期间又手动换图。两者返回 true，无法单靠此值辨别。仅为协议推演。 复查视频资源字段 contentDetails.hasCustomThumbnail 和 thumbnails.set。前者只表明有无自定义图。",
      "fix": "保留现图且不冒认版本。优先查询与视频 ID、图片摘要绑定的回执，缺证时仅该项待核，给出有权处理人和最终动作。是否允许人工确认现图需先获业务确认。",
      "alt": "可确认允许外部自定义图作为独立来源，单独记录同意和归因。不能当作 AI 原图或自动封面。",
      "cost": "中，约 1–2 人日定状态和补验收，平台能力另验。",
      "risk": "过严可能错过时段，过宽则绕过审核和归因。已生效定时需与撤销处理联动。",
      "needs": "确认手动换图是否被允许、可核对证据和待核超时后的处理权限。",
      "accept": "设置成功、自动封面、回执丢失且 true、关键字段缺失、人工换图各有唯一可见结果。未知不覆盖、不误归因，不凭布尔值启动清理。",
      "cases": [
        "T42",
        "T64",
        "T95",
        "T96",
        "T97",
        "T98"
      ],
      "id": "REQ-005",
      "status": "待确认",
      "proposals": [
        "Q14"
      ],
      "checks": [
        "E13"
      ],
      "lists": [
        "04-03",
        "05-03",
        "06-02"
      ],
      "work": [
        "2.02",
        "2.05",
        "3.03"
      ],
      "evidenceKind": "待定规则",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-THUMBNAIL 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "待定规则。对应 E13，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q14。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "Phase6 与 T97 要求不覆盖现有自定义封面。hasCustomThumbnail 只表示有图。原回执缺失且用户改图时，布尔值不足以证明版本。",
        "limit": "记录缺口是长期未知如何判定，不能改写为“平台已有自定义图就是失败”或“必须更换封面”。"
      }
    },
    {
      "key": "REQ-CANDIDATE",
      "title": "创作前与排期时的频道匹配条件可能选出相反字形",
      "modules": [
        "M06",
        "M09",
        "M10",
        "D09"
      ],
      "category": "REQ",
      "priority": "P1",
      "proof": "初步发现",
      "now": "第三阶段付费前列出频道、中文受众、题材、字形和许可。第五阶段还要求类型、时长、方向等启用项全部匹配。T30 没有覆盖题材匹配而时长方向冲突的两个候选。",
      "expect": "选择唯一一套简繁素材前，先排除当前已知不满足该剧静态条件的候选。当天已满不应被误作长期不兼容。",
      "cause": "“匹配”在创作和排期阶段列举的维度不同，默认字形只需某个候选支持，创作后不自动再做一套。",
      "impact": "可能支付完创作费用才发现素材没有任何可投频道，真正合格的频道受字形限制无法接收。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:9-16",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:149-149",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:30-38",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:235-239",
        "docs/05-技术架构/05-媒体与智能体/媒体生产与智能体.md:40-43",
        "docs/07-开发任务/03-AI智能创作/01-候选频道与中文创作清单.md:9-10",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/requirements.log.txt:26-27"
      ],
      "verify": "check_requirements.py 构造 45 分钟竖屏甜宠剧。A 繁体只收横屏长剧，B 简体收竖屏中剧，矩阵默认繁体。宽口径产繁体后可投 0，按已知静态条件先筛后产简体可投 1。仅为规划推演。",
      "fix": "M09 提供相同的静态条件判定和逐项解释，M06 付费前选字形，M10 再查当前权限、已占用、日期和名额。不为未来空位预占。",
      "alt": "允许提前囤稿也可行，但应由业务明确可囤的范围和没有适用频道时的费用处理。",
      "cost": "中，规则和对照用例约 1–2 人日，共用实现随候选与排期开发。",
      "risk": "把时段、日上限也当作创作先决条件会造成不必要停工。未知类型要单独确认。",
      "needs": "确认静态必备条件、未识别项口径和已指定频道不再匹配时的动作。",
      "accept": "上述双频道案例只产简体，去掉 B 后文案和生图零调用。B 今日满额但长期兼容时按确认规则办理。创作候选不占频道。",
      "cases": [
        "T30",
        "T39",
        "T79",
        "T80"
      ],
      "id": "REQ-006",
      "status": "待确认",
      "proposals": [
        "Q15"
      ],
      "checks": [
        "E13"
      ],
      "lists": [
        "03-01",
        "04-02",
        "05-04"
      ],
      "work": [
        "2.04",
        "3.01"
      ],
      "evidenceKind": "待定规则",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-CANDIDATE 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "待定规则。对应 E13，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q15。未授权变更业务或关闭问题。"
        ]
      ],
      "cross": {
        "why": "Phase3 列简繁和题材许可，Phase5 的严格匹配还包括时长和方向。一部 45 分钟竖屏甜宠剧的两种筛法得到繁体 0 个可投与简体 1 个可投。",
        "limit": "“符合条件”可以解释为复用全部静态规则，实际缺口是明示范围和 T30 的区分样例，不能说已产生模型损失。"
      }
    },
    {
      "key": "S04",
      "title": "密钥恢复只比较当前版本，旧恢复结果可再次改变已解决告警",
      "modules": [
        "M04"
      ],
      "category": "DATA",
      "priority": "P2",
      "proof": "已验证",
      "now": "在内部 SourceBilling.restore 上，401 从 k1 验证恢复至 k2 后，同一已关闭告警再传 k1 可把同步版本回拨。另一路旧 k1 的迟到 403 仍使新接口暂停。",
      "expect": "恢复操作应绑定当前未解决事件和待核版本，重复结果幂等，过时结果不改变新配置。403 是否跨密钥有效应按证据范围区分。",
      "cause": "restore 仅要求传入版本不同于当前版本，未绑定告警轮次、原版本或未解决状态。回执仅对旧密钥的 401 做版本过滤。",
      "impact": "内部验证结果失序时可能覆盖较新的配置或再次停用接口。没有公开 401 恢复路由，未使用真实密钥，也不能据此断定账号级 403 应忽略。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:201-205",
        "server/libraries/nestjs-libraries/src/matrix/collection/billing.ts:8-12",
        "server/libraries/nestjs-libraries/src/matrix/collection/billing.ts:189-206",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:94-110",
        "server/libraries/nestjs-libraries/src/matrix/collection/alerts.ts:35-42",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:7-8"
      ],
      "verify": "bash run.sh 执行 audit.mjs S04。先换版、提交旧 403，查心跳及新许可，再对已关闭的 401 重复恢复。见 run-5.jsonl 第 7–8 行。",
      "fix": "验证结果携带事件编号与预期版本，同事务只更新匹配的未解决行，旧结果保留证据。按实际授权作用域处理迟到 403。",
      "alt": "可在唯一可信验证适配器串行处理并丢弃旧请求，但数据库仍应校验当前版本，避免跨进程竞争。",
      "cost": "中，约 2–3 人日。",
      "risk": "错误忽略真实账号禁用，或误阻止经管理员确认的合法回退。",
      "needs": "可信验证适配器、密钥版本与受限范围语义。",
      "accept": "已解决事件不能再次变更版本，新事件不被旧结果解除，合法显式回退需独立当前验证，账号级限制继续生效。",
      "cases": [
        "T10"
      ],
      "id": "DATA-005",
      "status": "待确认",
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E09"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S04 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q05。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "S09",
      "title": "旧版调试策略保存可撤销另一操作已设置的暂停和费用上限",
      "modules": [
        "W01",
        "M04"
      ],
      "category": "DATA",
      "priority": "P2",
      "proof": "已验证",
      "now": "两个视图读同一份策略。先暂停并把日上限改为 0，真实授权返回 PAUSED。旧视图仅改接口速率后整表保存，暂停和上限一并恢复为关闭与不限，原申请获 GRANTED。",
      "expect": "保存速率不应改变后来设置的暂停或其他额度。过期操作须返回冲突并保留当前策略。",
      "cause": "表单发送完整策略，调试代理直接按账号 ID 更新全部字段。动作互斥只能限制同时执行，无法识别已过期的表单。",
      "impact": "可使隔离演示失去预算保护并误导联调。没有正式策略路由或外部扣费。",
      "refs": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:79-79",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:195-203",
        "server/apps/frontend/src/components/matrix/recovery/Finance.tsx:30-46",
        "server/apps/frontend/src/components/matrix/recovery/Finance.tsx:104-165",
        "scripts/quality/recovery-management.mjs:137-148",
        "scripts/quality/recovery-workspace.mjs:251-256",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:17"
      ],
      "verify": "bash run.sh 执行 audit.mjs S09。直接调用调试 management 两次保存同一基线，使用真实 Nest HTTP 读取前后授权。见 run-5.jsonl 第 17 行。未模拟两个并发浏览器。",
      "fix": "提交策略版本与变更字段，事务内按预期版本更新，冲突后保留草稿并展示最新值。正式管理入口须委托受权领域操作。",
      "alt": "可先拆分暂停和额度操作，降低互相覆盖概率，但仍需处理同字段的过期提交。",
      "cost": "中，约 1–3 人日。",
      "risk": "轮询重绘丢失人工输入，旧接口缺版本仍可覆盖。",
      "needs": "调试快照、表单和管理命令版本。",
      "accept": "两视图先暂停再保存旧速率时，后者应冲突或只更新速率。暂停和日上限仍有效，重新确认后方可改变。",
      "cases": [
        "T10"
      ],
      "id": "DATA-006",
      "status": "待确认",
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E09"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S09 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q05。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "S05",
      "title": "采集调试台把不同受限接口都标成发现，恢复动作未指定对象",
      "modules": [
        "W01",
        "M04"
      ],
      "category": "UI",
      "priority": "P2",
      "proof": "已验证",
      "now": "服务端可同时同步目录与主页两项 403 或 429，而发现仍可用。真实 RecoveryConsole 组件显示“发现接口权限受限”，仅一个恢复按钮，提交 restore 无对象。",
      "expect": "逐项说明账号或具体接口、原因、等待与可操作条件。恢复仅作用于当前所选且已验证的限制。",
      "cause": "侧栏只取 holds[0]，文案按错误码固定，代理再从新快照找第一条可解除项。显示时和执行时的对象没有绑定。",
      "impact": "本机调试会错误指示故障范围，快照变化时可能恢复另一项。W02 未装配该调试通道。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:199-205",
        "server/libraries/nestjs-libraries/src/matrix/collection/limits.ts:66-80",
        "server/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx:40-44",
        "server/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx:305-308",
        "server/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx:451-480",
        "scripts/quality/recovery-workspace.mjs:251-270",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:9-10",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:35"
      ],
      "verify": "bash run.sh 执行 audit.mjs S05 与 ui.mjs S17。前者是实际双站 HTTP，后者用相同结构模拟快照挂载真实 React 组件、点击并记录请求。见 run-5.jsonl 第 9–10、35 行。",
      "fix": "逐项展示 scope、reason、截止和事件版本。回传选中范围与版本，仅在仍匹配时恢复。",
      "alt": "仅允许单项可恢复时执行也能降低误操作，但仍须显示全部受影响对象和变更提示。",
      "cost": "小至中，约 1–2 人日。",
      "risk": "旧演示脚本的空请求需要同步切换，防止把调试恢复路径带入正式管理端。",
      "needs": "告警作用域与事件版本、W01 调试代理。",
      "accept": "目录、主页和账号同时受限可区分，发现不被误报。旧快照动作被拒，恢复一项不清除其余项。",
      "cases": [
        "T10"
      ],
      "id": "UI-001",
      "status": "待确认",
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E08",
        "E09"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S05 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E08、E09，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q05。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "D-08",
      "title": "采集调试页对完成标志和限制条目校验不足",
      "modules": [
        "D01",
        "D02",
        "D11"
      ],
      "category": "UI",
      "priority": "P2",
      "proof": "已验证",
      "now": "同一条未完成任务的 done 从数值 0 变成字符串 0 后，界面显示回执确认并启用该 UID 的立即采集。限制数组包含 null 时整页进入错误兜底。",
      "expect": "未知或缺失的完成状态不可用于展示成功或解锁动作。异常限制条目应让快照失效并保留明确恢复入口。",
      "cause": "快照检查部分身份字段和容器类型，但未校验 done、reported 等标志或逐条校验 holds。展示和动作判断直接使用 JS 真值及成员访问。",
      "impact": "接口演进或坏快照时可误显示完成、开放错误操作入口或失去页面。当前代理正常生成的是数值标志，本测试没有发起 POST，也没有证明后台放行。",
      "refs": [
        "desktop/apps/web/src/features/recovery/useStation.ts:86-137",
        "desktop/apps/web/src/features/recovery/useStation.ts:150-166",
        "desktop/apps/web/src/features/recovery/Recovery.tsx:475-498",
        "desktop/apps/web/src/components/ErrorBoundary.tsx:4-20",
        "scripts/quality/recovery-workspace.mjs:9-19",
        "docs/06-开发规范/通用开发规范/API与通信规范.md:60-65",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/ui.log.txt:1-6",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_ui.mjs"
      ],
      "verify": "运行 node audit_ui.mjs。真实 Vite 页面和 Chromium，拦截回环 GET 并注入快照。数值 0 显示核验中且禁用该 UID，错站被拦截，字符串 0 和 null 限制分别复现误判和整页降级。见 logs/ui.log 第 1–4 行。",
      "fix": "按版本定义快照运行时校验和规范化，逐项校验状态、限制范围与时间，失败时禁用危险动作并允许重新同步。",
      "alt": "先给关键标志和限制条目加严格判断及容错渲染，再逐步替换整个解析器。单靠 TypeScript 声明无法处理输入异常。",
      "cost": "低，约 0.5–1 人日，含浏览器回归。",
      "risk": "旧版默认站点快照可能合理缺字段，须按版本区分可选项。",
      "needs": "调试代理和 D01 约定状态值域、旧版兼容及错误提示。",
      "accept": "数值 0 和 1 正常显示。字符串、未知值、缺字段、空限制项和错站均不显示假成功，不放开危险动作，可重新同步。",
      "cases": [],
      "id": "UI-002",
      "status": "待确认",
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E08",
        "E10"
      ],
      "lists": [],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 D-08 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E08、E10，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q05。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "S10",
      "title": "搜索来源仅凭认领参数登记，旧模拟目录仍可获得许可",
      "modules": [
        "M03",
        "M04"
      ],
      "category": "REQ",
      "priority": "P2",
      "proof": "初步发现",
      "now": "没有发现回执时提交来源 SEARCH 和 UID 可认领。博主处于 PENDING，缺少主页映射仍能获批旧 mock.creator.page 首次请求。",
      "expect": "需确认可信指定导入、搜索命中和仅凭 UID 的旧演示各自允许的凭据及首屏范围，避免未经核实的信息被当成已验证来源。",
      "cause": "claim 校验来源枚举、批次和可认领性后直接 remember。旧接口的初筛条件取决于是否已有主页映射。",
      "impact": "兼容模拟数据可能掩盖来源完整性缺口。新目录已有独立门槛，初筛前首屏本身可合法，不据此认定正式权限绕过。",
      "refs": [
        "docs/08-测试与验收/VER-20261228-postiz-boundaries.md:51-52",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:59-63",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:240-245",
        "server/libraries/nestjs-libraries/src/matrix/collection/creators.ts:106-129",
        "server/libraries/nestjs-libraries/src/matrix/collection/catalog.ts:63-79",
        "server/scripts/matrix-collection.catalog.mjs:126-135",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:18"
      ],
      "verify": "bash run.sh 执行 audit.mjs S10，真实 HTTP 和合成身份，查收据数量与状态，见 run-5.jsonl 第 18 行。行为可复现，是否允许旧入口为待确认项。",
      "fix": "确定来源证据分类，搜索等自动来源关联有效结果，受信导入单独留证。限制演示旧接口的可用配置。",
      "alt": "若兼容入口专用于旧回归，可固定在测试装配并断言正式适配器不可达，避免改变现有导入流程。",
      "cost": "中，约 2–4 人日，待来源口径明确。",
      "risk": "过严校验会误拒授权手工导入、首屏初筛或旧记录。",
      "needs": "来源契约、设备证明、初筛与兼容策略。",
      "accept": "受信导入可走明确路径，搜索命中可追溯，来源未明时按确认规则限制后续，黑名单和新目录初筛不受影响。",
      "cases": [
        "T02",
        "T03",
        "T12"
      ],
      "id": "REQ-007",
      "status": "待确认",
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E09"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.08",
        "2.01"
      ],
      "evidenceKind": "待定规则",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S10 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "待定规则。对应 E09，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q08。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "D-07",
      "title": "V5 分页按入队先后找前页，乱序入队后卡在已确认页",
      "modules": [
        "D03",
        "D11"
      ],
      "category": "BUG",
      "priority": "P2",
      "proof": "已验证",
      "now": "相同三页按 1、2、3 入队可全部复用。改为 2、1、3 后，前两页依次确认，但第三页两次重启后仍未启动。",
      "expect": "只有前页确认的完整原生位置才允许下一页。若不支持乱序输入，应在接收前明确拒绝或重排。",
      "cause": "非目录分页取已开始任务中 rowid 最大的记录。插入顺序可能与实际确认顺序不同，本例第二页确认后仍选中第一页作为前页。",
      "impact": "批量恢复或重建队列时可能漏读后页，界面无法区分未满足前置条件与本地链条停滞。本例全部用 REUSE，未发生供应商调用。",
      "refs": [
        "desktop/crates/app-core/src/collection/orders.rs:172-178",
        "desktop/crates/app-core/src/collection/orders.rs:228-263",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:258-273",
        "server/libraries/nestjs-libraries/src/matrix/collection/pagination.ts:62-77",
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:92-94",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/edges.log.txt:5-6",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_edges.py"
      ],
      "verify": "运行 audit_edges.py 的 order 用例。模拟服务仅返回 REUSE，比较 123 和 213 两种入队顺序及两次重启。授权查询序列分别为 123 和 12。见 logs/edges.log 第 5–6 行。当前只证明调试批量入口可构造，未证明页面自然产生乱序。",
      "fix": "显式持久化每个分页链最后一次确认的位置或前后页关系，原子推进并保留循环检测。恢复按链条调度。",
      "alt": "先限定批量输入必须按已知位置有序，拒绝不满足要求的批次并解释原因。不能凭页号猜测未知游标。",
      "cost": "中，约 1–2 人日，含历史队列和无进展测试。",
      "risk": "不能仅按页码排序，仍要逐字段核对原生位置及账号、批次和查询条件。",
      "needs": "D03 的分页位置模型与 D11 任务确认顺序。",
      "accept": "123、213、321 和断点恢复要么按确认链完整执行，要么在入队前明确拒绝。缺前页、模式错与循环位置均不发新请求。",
      "cases": [
        "T09"
      ],
      "id": "BUG-013",
      "status": "待确认",
      "proposals": [
        "Q04"
      ],
      "checks": [
        "E10"
      ],
      "lists": [
        "01-02"
      ],
      "work": [
        "1.04",
        "1.08",
        "2.01"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 D-07 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E10，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q04。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "D-09",
      "title": "批量启动失败仍保存前面的合法任务，空配置重启后会继续申请",
      "modules": [
        "D11",
        "D03",
        "D04"
      ],
      "category": "MOD",
      "priority": "P2",
      "proof": "已验证",
      "now": "调试启动配置包含一个合法目录请求和一个非法发现请求。两种顺序都以 21 退出，但合法请求在前时已留下一条任务。下次传空请求列表仍会申请并在获准后执行。",
      "expect": "批量启动失败应有明确的受理边界。整批拒绝不留下本批任务，允许部分受理则须给出逐项可查询结果。",
      "cause": "启动时逐条解析并独立写库，后项校验错误不会回滚前项。已有测试只覆盖第一条就不合法的输入。",
      "impact": "调用者无法从同一个失败码判断是否有残留作业，重启后可能出现未预料的执行。实际发送仍经过模拟服务核准，未发现越权。",
      "refs": [
        "desktop/crates/desktop-daemon/src/collection/mod.rs:88-114",
        "desktop/crates/app-core/src/collection/orders.rs:138-171",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:258-270",
        "desktop/crates/desktop-daemon/tests/scenarios/discovery.rs:34-65",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/edges.log.txt:9-10",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_edges.py"
      ],
      "verify": "运行 audit_edges.py 的 batch 用例。反转两项顺序，首次启动均未登记和发送。随后使用 requests=[] 重启，保留任务和发送次数分别为 0 与 1。见 logs/edges.log 第 9–10 行。是否允许部分受理尚待确认。",
      "fix": "对现行只返回整次启动状态的入口，先校验全批，再在同一事务处理请求 ID、重复意图和入队。",
      "alt": "若需部分成功，明确逐项受理结果和恢复语义，保留本批接受记录并由调用者查询。",
      "cost": "低到中，约 1 人日，含写入中途失败与旧待办回归。",
      "risk": "回滚范围仅限本批新写入，不可删除历史未决任务或重置已有原单。",
      "needs": "确认调试批量入口的受理语义与失败结果呈现。",
      "accept": "非法项在首、中、尾以及写入冲突时，按选定语义保持一致。重启只恢复原有待办和已明确受理任务。",
      "cases": [],
      "id": "MOD-001",
      "status": "待确认",
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E10"
      ],
      "lists": [],
      "work": [
        "1.08",
        "2.01"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 D-09 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E10，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q08。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "D-10",
      "title": "供应商响应内同一作品标识出现两次时静默采用末值",
      "modules": [
        "D03",
        "D11"
      ],
      "category": "DATA",
      "priority": "P2",
      "proof": "已验证",
      "now": "模拟指定 UID 采集返回一条对象，包含两个值不同的 workId 键。Rust 仅保留第二个值，将其作为成功页上报并落库。",
      "expect": "同一对象内关键标识冲突时停止推进该页并保留原执行核对依据，避免不同解析器各取一个身份。",
      "cause": "响应先解析成 serde_json::Value，重复键在业务校验前已折叠。后续字段白名单和数字字符串校验看到的只是末值。分配解析已使用原始嵌套值规避同类问题。",
      "impact": "异常供应商载荷可能让作品身份和成功回执失去一致依据。仅用合成异常响应验证，未发现真实服务产生这类内容。",
      "refs": [
        "desktop/crates/desktop-daemon/src/collection/report.rs:72-95",
        "desktop/crates/app-core/src/collection/page.rs:151-186",
        "desktop/crates/app-core/src/collection/page.rs:263-285",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:43-54",
        "docs/06-开发规范/通用开发规范/API与通信规范.md:60-65",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/edges.log.txt:13-14",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_edges.py"
      ],
      "verify": "运行 audit_edges.py 的 input 用例。发送未经对象序列化的 JSON 字节，同一项先后出现 0007、0009，与只有 0009 的对照均上报 PAGE 且只保存 0009。见 logs/edges.log 第 13–14 行。",
      "fix": "在原始字节到领域类型的第一步拒绝重复的关键字段，保留既有无效页核对路径，并验证身份、位置和执行编号等嵌套字段。",
      "alt": "为通用解析器增加递归重复键检测，优点是覆盖面广，需先明确非关键扩展字段兼容性。",
      "cost": "中，约 1–2 人日，含原始载荷与正常重叠页回归。",
      "risk": "对象内重复键与多条记录中作品重复的业务含义不同，不可误拒正常重叠页。",
      "needs": "D03 响应适配规则和 D11 无效页回执路径。",
      "accept": "冲突标识、重复位置和执行标识不得形成成功页。单一长整数字符串保留原文，合法的跨页重叠仍按规则去重。",
      "cases": [],
      "id": "DATA-007",
      "status": "待确认",
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E10"
      ],
      "lists": [],
      "work": [
        "1.08",
        "2.01"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 D-10 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E10，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q08。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "D-06",
      "title": "采集库短暂写锁被当成库异常，连同无关 IPC 任务一起退出",
      "modules": [
        "D04",
        "D11",
        "D01"
      ],
      "category": "ARCH",
      "priority": "P2",
      "proof": "已验证",
      "now": "在心跳复核分配时对 collection.sqlite3 持有 2.2 秒写锁，调试后台退出码为 21。并发的模拟任务也中断，重启后能恢复。对模拟库施加同样写锁可自动继续。",
      "expect": "采集账本暂不可写期间阻止相关新执行，保留待核对状态。释放锁后应重新核验，并让无关本地工作继续。",
      "cause": "采集层把 SQLite 错误统一转为 InvalidData，100 毫秒等待后写 ready 及暂停均失败，错误穿透运行循环。采集和 IPC 由同一 select 等待，任一返回都会结束后台。",
      "impact": "短锁会被误诊为库不可用并扩大停工范围。测试使用第二连接主动加锁，实际单写者运行中的触发概率未经评估，未发现数据丢失。",
      "refs": [
        "desktop/crates/app-core/src/collection/mod.rs:28-30",
        "desktop/crates/app-core/src/collection/mod.rs:47-56",
        "desktop/crates/app-core/src/collection/mod.rs:146-166",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:225-232",
        "desktop/crates/desktop-daemon/src/collection/mod.rs:252-256",
        "desktop/crates/desktop-daemon/src/lib.rs:140-156",
        "desktop/crates/desktop-daemon/src/main.rs:25-37",
        "docs/05-技术架构/02-桌面端架构/Desktop.md:93-98",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/daemon.log.txt:15-16",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_daemon.py"
      ],
      "verify": "运行 audit_daemon.py 的 lock 用例。分别用 BEGIN IMMEDIATE 锁住两个独立临时库，比较真实进程退出码、IPC 任务进度与重启。见 logs/daemon.log 第 15–16 行。",
      "fix": "区分库忙、损坏和权限错误，短锁时禁止相关派发并限次退避，恢复后复核分配和执行。将可恢复的采集错误与 IPC 生命周期分开。",
      "alt": "单纯增加等待时长可减少碰撞，但会拖慢心跳，也无法消除异常传播。",
      "cost": "中，约 1–2 人日，含锁、坏库和退出竞态验证。",
      "risk": "错误隔离不能让没有可靠持久化的任务继续发送，真正损坏仍应保留原件并停用。",
      "needs": "D04 存储错误分类，D11 调度和 D01 运行状态展示。",
      "accept": "短锁时采集停发，无关任务继续。释放后自动重核恢复。持续锁可诊断、库损坏与未知版本均不重建，重启不重发。",
      "cases": [],
      "id": "ARCH-001",
      "status": "待确认",
      "proposals": [
        "Q09"
      ],
      "checks": [
        "E10"
      ],
      "lists": [],
      "work": [
        "1.02",
        "1.06",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 D-06 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E10，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q09。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "S21",
      "title": "频道事务在成员模块外直接更新权限版本",
      "modules": [
        "M09",
        "M01"
      ],
      "category": "MOD",
      "priority": "P2",
      "proof": "已验证",
      "now": "M09 的 invalidate 直接更新 UserOrganization.accessRevision。交接、确认授权和复核共用此函数，当前交接确实同事务递增。",
      "expect": "M01 统一维护权限失效版本，M09 在当前事务传入受影响成员并调用其操作。",
      "cause": "复用了组织表和事务客户端，但未把成员更新封装为 M01 操作。",
      "impact": "后续增加撤权分支时可能遗漏或重复失效。现有证据未见交接部分提交或越权。",
      "refs": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:56-56",
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:64-64",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:45-56",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:95-106",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:207-216",
        "server/libraries/nestjs-libraries/src/matrix/channels/index.ts:240-249",
        "scripts/quality/postiz-audit.mjs:181-209",
        "docs/08-测试与验收/VER-20261228-postiz-boundaries.md:11-11"
      ],
      "verify": "已知写入边界复核。bash run.sh 的 S13 交接后旧负责人版本加一，旧授权回调被拒。核对原回滚测试源码和既有报告，未将其当成本轮自跑。",
      "fix": "把成员筛选与版本递增移入 M01 接收事务客户端的函数，保留当前组织锁和同一提交。",
      "alt": "事务外事件通知可以刷新展示，但不宜承担权限失效写入，会留出不一致窗口。",
      "cost": "小至中，约 1–2 人日。",
      "risk": "漏刷新管理员、额外刷新无关成员，或错误拆成多次提交。",
      "needs": "M01 事务接口及 M09 授权、交接和复核三个入口。",
      "accept": "交接成功只刷新管理员和相关成员一次，注入失败全部回滚，版本冲突不写入。确认授权与复核同验。",
      "cases": [
        "T47",
        "T50",
        "T51",
        "T110"
      ],
      "id": "MOD-002",
      "status": "待确认",
      "proposals": [
        "Q09"
      ],
      "checks": [
        "E03",
        "E05",
        "E19"
      ],
      "lists": [
        "05-01",
        "06-03"
      ],
      "work": [
        "1.02",
        "1.06",
        "1.08"
      ],
      "evidenceKind": "源码或文档对照",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S21 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "源码或文档对照。对应 E03、E05、E19，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q09。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "S22",
      "title": "目录拒绝分支越过账务模块直接更新执行状态",
      "modules": [
        "M03",
        "M04"
      ],
      "category": "MOD",
      "priority": "P2",
      "proof": "已验证",
      "now": "applyCatalog 在身份冲突或目录无进展时直接把同单未有页面的执行更新为 REVIEW。M04 回执服务同时负责执行、回执和冲突证据。",
      "expect": "目录模块返回拒绝原因、对象与证据，M04 在原事务执行完整状态转换。",
      "cause": "目录拒绝逻辑携带对执行表及筛选范围的直接写入，判定与账务处理缠在同一函数。",
      "impact": "新增拒绝原因和补发分支时易遗漏证据或扩大处理范围。属于现存边界问题，未据此推断已有错账。",
      "refs": [
        "docs/05-技术架构/01-总体架构/项目目录与模块边界.md:58-59",
        "server/libraries/nestjs-libraries/src/matrix/collection/catalog.ts:182-199",
        "server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts:119-174",
        "server/scripts/matrix-collection.catalog-review.mjs:45-89",
        "scripts/quality/postiz-audit.mjs:276-296",
        "docs/08-测试与验收/VER-20261228-postiz-boundaries.md:12-12"
      ],
      "verify": "复核已知写入点和现有拒绝、回滚断言。S07 是另一路抛错的动态反例。既有成功页故障注入不能替代拒绝分支回滚测试。",
      "fix": "M03 返回明确的判定结果，M04 统一维护执行状态、费用和回执，沿用原事务和作用范围。",
      "alt": "可先引入事务内回调过渡，但要避免让 M03 决定 M04 行状态。",
      "cost": "中，约 2–3 人日，含故障注入与重放。",
      "risk": "改变受影响执行集合、遗失 409 拒绝依据、重复记费或推进游标。",
      "needs": "M03 判定结果、M04 拒绝状态及回执契约。",
      "accept": "身份冲突和无进展保持明确拒绝、同号回查一致且不推进。写入末步失败全部回滚，转派及补发迟到另验。",
      "cases": [
        "T03",
        "T05",
        "T08",
        "T09"
      ],
      "id": "MOD-003",
      "status": "待确认",
      "proposals": [
        "Q09"
      ],
      "checks": [
        "E03",
        "E05",
        "E19"
      ],
      "lists": [
        "01-03",
        "01-01",
        "01-02"
      ],
      "work": [
        "1.02",
        "1.06",
        "1.08"
      ],
      "evidenceKind": "源码或文档对照",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S22 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "源码或文档对照。对应 E03、E05、E19，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q09。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "P02",
      "title": "同矩阵的独立工作站同步会在组织行串行等待",
      "modules": [
        "M02",
        "M03",
        "X01"
      ],
      "category": "PERF",
      "priority": "P2",
      "proof": "已验证",
      "now": "8 站并发，三轮同矩阵 P95 为 14.17–17.22 ms，不同矩阵为 4.89–6.08 ms。人为持有组织行锁约 280 ms 时，同矩阵等待 288.1–289.1 ms，对照矩阵 9.3–11.9 ms。",
      "expect": "保持禁用、转派和重绑的事务顺序。无关站点不应长时间互相等待。",
      "cause": "设备事务先锁 Organization，再校验会话、写入在线状态和计算恢复快照。锁范围大于多数空闲同步所需范围。",
      "impact": "单个矩阵扩容或慢查询会扩大无关请求的尾延迟。当前没有生产延迟目标。测试未观察到死锁或数据损坏。",
      "refs": [
        "server/libraries/nestjs-libraries/src/matrix/devices/index.ts:32-43",
        "server/libraries/nestjs-libraries/src/matrix/devices/index.ts:108-164",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:117-130",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/probe.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity.txt:3-5",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity2.txt:3-5",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity3.txt:3-5"
      ],
      "verify": "每轮预热后 8×15 次设备服务调用。PG 等待视图确实可见一条组织锁等待。不同矩阵为同一临时库内对照。",
      "fix": "先减低无变化同步并缩短事务。在复验仍超目标后，按固定顺序锁必要的设备、分配与原单，保留临提交资格复核。",
      "alt": "先保留组织锁，异步收集锁等待及事务时长分布。仅把不参与资格判断的重读移出锁。",
      "cost": "中高，约 4–7 人日，需并发回归。",
      "risk": "优化失当可使旧机越权或形成锁序冲突。",
      "needs": "1.04 减频后重测，先定转派可见时限和工作站规模。",
      "accept": "禁用、转派、同机重登与并发写交错时不放过旧资格。重复本实验，给出同矩阵与对照差距和等待分布，按确认的目标验收。",
      "cases": [
        "T01",
        "T05",
        "T106"
      ],
      "id": "PERF-002",
      "status": "待确认",
      "proposals": [
        "Q07"
      ],
      "checks": [
        "E14"
      ],
      "lists": [
        "01-01",
        "06-03"
      ],
      "work": [
        "1.04",
        "1.05",
        "1.06",
        "1.07",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 P02 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E14，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q07。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "P04",
      "title": "恢复心跳重复汇总整段账期，成本随执行量增长",
      "modules": [
        "M04",
        "M02",
        "X01"
      ],
      "category": "PERF",
      "priority": "P2",
      "proof": "已验证",
      "now": "同一账号 5 万条当日执行，单站完整恢复 P95 为 27.77–38.01 ms，空库 5.97–7.57 ms，8 站同矩阵并发达 210.78–237.73 ms。普通同步对照稳定。",
      "expect": "没有账本变化时，读取同步状态不应重复承担整个活跃账期的计算。授权前仍以事务内可信账目为准。",
      "cause": "恢复快照读取预算，分别按日、月、余额时间窗汇总。集中负载下等值维度覆盖几乎全部行。临时库的月聚合计划读取 5 万行、1852 个共享命中块。",
      "impact": "账单越多，事务占用越久，联动组织行锁。集中造数是压力对照，不能外推线上吞吐或将顺序扫描判为缺索引。",
      "refs": [
        "server/libraries/nestjs-libraries/src/matrix/collection/limits.ts:66-128",
        "server/libraries/nestjs-libraries/src/matrix/collection/orders.ts:117-127",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity.txt:9-20",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity2.txt:9-20",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity3.txt:9-20",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/probe.mjs"
      ],
      "verify": "每级 50 次串行，1 万和 5 万级加 10×8 次并发。相同站点普通同步控制组，EXPLAIN ANALYZE 仅在临时库执行。",
      "fix": "先让无变化心跳只比较修订号。若仍超目标，在相同业务事务中维护可重算账期摘要，按日复算核对。",
      "alt": "保留精确聚合，先合并同一批可共用的读取。Redis 只作展示加速，不得代替额度判定。",
      "cost": "中，约 3–6 人日。",
      "risk": "摘要过时可能让超额申请通过或让账号误停。",
      "needs": "先确认未决占用口径，再定同步与预算的时效目标。",
      "accept": "比较 0、1 千、1 万、5 万执行及跨日分散样本。正常、回滚与迟到回执的汇总与逐条重算一致，空闲心跳开销受控。",
      "cases": [
        "T09",
        "T10",
        "T106"
      ],
      "id": "PERF-003",
      "status": "待确认",
      "proposals": [
        "Q07"
      ],
      "checks": [
        "E14"
      ],
      "lists": [
        "01-02",
        "01-03",
        "06-03"
      ],
      "work": [
        "1.04",
        "1.05",
        "1.06",
        "1.07",
        "1.08"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 P04 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E14，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q07。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "DIAG",
      "title": "同步暂停与任务等待缺少跨端可关联的诊断线索",
      "modules": [
        "D03",
        "D11",
        "M04",
        "X02",
        "X06"
      ],
      "category": "ARCH",
      "priority": "P2",
      "proof": "已验证",
      "now": "调试后台同步失败即暂停，任务处理失败记录 collection_pending，尚不能靠该事件区分入口 429、回执 413 或当前原单。Temporal 状态端点只查命名空间。",
      "expect": "运行人员可以在不接触正文和凭据的条件下，从一次暂停查到范围、原因及下一次动作。消费者可用性要有单独证据。",
      "cause": "已有脱敏规范，仍未在多条等待分支落下安全的关联引用。命名空间连通与消费能力是两个度量。",
      "impact": "网络和供应商异常容易混淆，真正的用户需要手工比对多处记录。Temporal 探针本身符合当前职责，缺的是运行判据。",
      "refs": [
        "desktop/crates/desktop-daemon/src/collection/mod.rs:237-273",
        "desktop/crates/desktop-daemon/src/main.rs:19-30",
        "server/apps/orchestrator/src/health.controller.ts:6-24",
        "docs/06-开发规范/通用开发规范/日志与可观测性规范.md:29-34",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/temporal.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses-keep.txt"
      ],
      "verify": "读调试后台的失败分支，用 P05 对照请求轨迹。临时 Temporal 的无消费者对照队列超时，同期命名空间状态返回 200，实际 matrix-main 探针正常。",
      "fix": "1.07 先统一少量安全事件。按原单内部引用、工作站代号、原因分类及下次动作定位，聚合同类等待。真正启用任务队列时再加分队列消费探针。",
      "alt": "试点期保留受权的单据查询和最近一次失败摘要，只在已接队列上做低频闭环验证。",
      "cost": "中，约 2–4 人日。",
      "risk": "过多字段可能引入敏感内容和高基数指标，轮询告警可能刷屏。",
      "needs": "明确内部关联号的可见范围和事件保留期。",
      "accept": "四类故障可从界面定位到单据和同一组安全事件，重复等待有聚合，原始标识和凭据不入日志。消费者停机与服务不可达可区分。",
      "cases": [
        "T05",
        "T09",
        "T10",
        "T108",
        "T113"
      ],
      "id": "ARCH-002",
      "status": "待确认",
      "proposals": [
        "Q07",
        "Q17"
      ],
      "checks": [
        "E15",
        "E17"
      ],
      "lists": [
        "01-01",
        "01-02",
        "01-03",
        "06-03"
      ],
      "work": [
        "1.04",
        "1.05",
        "1.06",
        "1.07",
        "1.08",
        "4.01",
        "4.02"
      ],
      "evidenceKind": "源码或文档对照",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 DIAG 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "源码或文档对照。对应 E15、E17，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q07、Q17。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "REQ-CAL-ERROR",
      "title": "列表无法找回计划时间已过的异常单",
      "modules": [
        "M10",
        "W02"
      ],
      "category": "UI",
      "priority": "P2",
      "proof": "已验证",
      "now": "列表“全部”虽包含 ERROR，却排除当前时刻之前的记录。界面和 DTO 仅允许全部、已排期、草稿、已发布。已过时刻的失败记录在列表四个筛选中都无法命中。",
      "expect": "运营可在列表集中查看已过期的异常和待核对项，保留频道权限范围。",
      "cause": "上游默认近期计划查询被沿用，异常项与正常未来排期共用日期下限。",
      "impact": "值班人员次日接班容易漏掉昨晚的失败。日历其他视图或通知可能能找到，本结论只覆盖列表。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:204-208",
        "server/apps/frontend/src/components/launches/filters.tsx:290-295",
        "server/libraries/nestjs-libraries/src/dtos/posts/get.posts.list.dto.ts:40-42",
        "server/libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts:225-259",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-audit.mjs:116-153",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-shanghai.log.txt:9-11",
        "server/apps/backend/src/matrix/calendar.controller.ts:24-27",
        "server/libraries/nestjs-libraries/src/matrix/calendar/index.ts:79-81",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/list-state-audit.mjs:20-53",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/list-state.log.txt:1-6"
      ],
      "verify": "list-state-audit.mjs 实际运行 DTO 校验、MatrixCalendar 和仓储，用内存代理模拟数据库。四种筛选全漏历史 ERROR。“全部”能命中未来 ERROR，已发布可查历史。添加 error 筛选被 DTO 拒绝。",
      "fix": "区分未来计划和未解决异常的时间范围。提供受权异常筛选并带原计划时间，待核对状态接入 M11 证据。",
      "alt": "如先保留上游近期查询，明确标成“即将到来”，并提供可回查的异常入口。只改文案无法找回历史失败。",
      "cost": "中，约 1–2 人日处理现有 ERROR，未来待核对另接发布单。",
      "risk": "扩大历史范围会改变分页与查询量，先按权限和未处理条件筛选。",
      "needs": "确认历史查询口径及异常关闭依据，W02 与 M10 同步接口。",
      "accept": "构造昨日 ERROR、今日失败、未来计划和他人频道失败。有权者能找回前两项，无权数据既不显示也不计总数。",
      "cases": [
        "T72",
        "T73",
        "T112"
      ],
      "id": "UI-003",
      "status": "待确认",
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E12"
      ],
      "lists": [
        "05-04",
        "06-03"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-CAL-ERROR 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E12，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q10。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "S16A",
      "title": "通知把读取失败显示成空列表，未读总数取了最近十条",
      "modules": [
        "W02",
        "M12"
      ],
      "category": "UI",
      "priority": "P2",
      "proof": "已验证",
      "now": "账号有 12 条可见未读，正常面板显示最近 10 条。只把列表 GET 返回改为 JSON 503 后，真实页面显示 No notifications，警报元素为 0。 账号实际可见未读总数 12，列表只返回 10 条。铃铛仅有红点，展开标题显示 10，无分页。",
      "expect": "读取失败与成功空列表必须区分。展示失败和重试，不能将故障解释为没有异常。 当前可见未读总数与窗口条数应明确区分，展开列表不改变未读。个人已读写入为后续能力。",
      "cause": "请求直接解析 JSON，未判定 HTTP 成功，面板忽略 SWR 错误并将缺少 notifications 的响应回退为空数组。 总数接口只驱动红点，标题以 latest 返回的至多十条自行统计。列表没有明确最近十条的标签或继续读取入口。",
      "impact": "运营人员可能漏看待处理异常。此处模拟读取失败，没有测试通知投递或修改已读记录。",
      "refs": [
        "docs/06-开发规范/UI设计规范/通用交互与数据规范.md:11-20",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:77-92",
        "server/apps/frontend/src/components/notifications/notification.component.tsx:63-83",
        "server/apps/frontend/src/components/notifications/notification.component.tsx:104-132",
        "server/apps/frontend/src/components/notifications/notification.component.tsx:145-155",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:90-92",
        "docs/06-开发规范/UI设计规范/通用交互与数据规范.md:28-30",
        "server/libraries/nestjs-libraries/src/matrix/notifications/index.ts:30-67",
        "server/apps/frontend/src/components/notifications/notification.component.tsx:78-102",
        "server/apps/frontend/src/components/notifications/notification.component.tsx:145-189",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:31-33"
      ],
      "verify": "bash run.sh 执行 ui.mjs S16。真实 Next 和 Chromium 先正常读取，再拦截单个列表请求注入 503，见 run-5.jsonl 第 31、33 行。 bash run.sh 执行 audit.mjs S13、S18 及 ui.mjs S16。前后 HTTP 均为 12，真实面板显示 10。见 run-5.jsonl 第 23、31、36 行。",
      "fix": "检查响应状态和结构，区分加载中、空、失败及过期状态，提供重试。失去权限时清理旧内容。 直接使用按权限过滤后的总数，并明确标注最近窗口和后续入口。分页时按时间与唯一编号稳定排序。",
      "alt": "可先复用通用错误展示和 SWR 重验，不将旧频道资料留在新范围。",
      "cost": "小，约 1–2 人日。",
      "risk": "错误时保留未经当前权限确认的缓存。",
      "needs": "W02 通知请求封装和错误展示组件。",
      "accept": "空数组显示空态，503、断线和格式错误给出可恢复提示，重试成功更新列表，权限变更不泄露旧内容。 0、10、12 条及跨频道交接时，标题总数和权限过滤后的接口一致，展开列表不清除未展示项。",
      "cases": [
        "T109",
        "T111",
        "T110"
      ],
      "also": [
        "S16B"
      ],
      "id": "UI-004",
      "status": "待确认",
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E09"
      ],
      "lists": [
        "06-03"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S16A, S16B 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q10。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "REQ-CATALOG-PROJECTION",
      "title": "模拟目录的六字段契约无法直接承接缺时间的原始作品与分剧线索",
      "modules": [
        "D03",
        "M03",
        "M05",
        "D06"
      ],
      "category": "DATA",
      "priority": "P2",
      "proof": "已验证",
      "now": "现模拟页严格要求 publishedAt，并拒绝 suggest_words 或 topics。一个有问题的作品使该页解析整体失败。原稿要求缺失字段保留未知，分剧证据涉及话题和搜索推荐词。",
      "expect": "正式采集适配应把缺字段的业务未知和损坏或越权的响应区分开，保留可追溯的原始线索。",
      "cause": "当前为归档首屏和模拟分页设计了受限投影。Rust、服务端及数据库均按此投影定义，不能直接照搬为正式采集输入。",
      "impact": "若直接交给 D06，单条缺时间可能阻断其他作品，提前丢弃线索又会影响分组和到期判断。现模拟契约本身仍符合已定范围。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:35-36",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:9-12",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:48-52",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:242-243",
        "desktop/crates/app-core/src/collection/page.rs:151-172",
        "desktop/crates/app-core/src/collection/page.rs:197-212",
        "server/libraries/nestjs-libraries/src/matrix/collection/input.ts:230-256",
        "server/libraries/nestjs-libraries/src/database/prisma/schema.prisma:2135-2150",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/contracts-audit.mjs:18-29",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/contracts.log.txt:1-3",
        "docs/07-开发任务/并行任务/PM-20261227-002-任务书.md:3-3",
        "docs/07-开发任务/并行任务/PM-20261227-002-任务书.md:20-23"
      ],
      "verify": "contracts-audit.mjs 调原 pageData。两条完整记录可解析，第二条分别注入 null 时间、推荐词或话题，三次均返回 400 INVALID_INPUT。无真实供应商请求。",
      "fix": "定义正式适配投影和证据来源，未知时间不参与到期计算。原始推荐词可留在桌面，跨机所需证据用受控字段同步。保留现有模拟契约的严格校验。",
      "alt": "增加单独的补证记录而不改现有投影也可行，需覆盖换机和重放。直接放开未知字段会破坏现有协议。",
      "cost": "中，约 2–4 人日设计契约与双端样例，迁移另算。",
      "risk": "放宽字段可能破坏摘要和旧回执，应按版本兼容并保留非法页拒绝。",
      "needs": "正式供应商字段样本与授权，D03、M03 和 D06 对必填、未知、冲突分类。",
      "accept": "同页同时有完整项、缺时间和缺推荐词的合法项时按正式规则分别保留，未知不猜时间。非法标识仍拒绝。重连复用不新增付费。",
      "cases": [
        "T06",
        "T08",
        "T21",
        "T22",
        "T23",
        "T24"
      ],
      "id": "DATA-008",
      "status": "待确认",
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E13"
      ],
      "lists": [
        "01-03",
        "02-01"
      ],
      "work": [
        "1.08",
        "2.01"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-CATALOG-PROJECTION 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E13，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q08。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "REQ-QC-LIMITS",
      "title": "时长小幅差异与音画明显不同步尚缺可重复的通过标准",
      "modules": [
        "D07",
        "D08",
        "M05"
      ],
      "category": "TEST",
      "priority": "P2",
      "proof": "初步发现",
      "now": "原稿要求按有效音视频边界精确到毫秒，容许小幅差异并检查明显不同步。离线六集样例三版均 8/8 可解码，一版仍有 18 条 DTS 告警。未找到可执行的分档容差和证据不足判定表。",
      "expect": "同一素材在受支持工具版本及不同工作站上，应有可解释的放行、修复或待核结果。",
      "cause": "离线试验记录的是观察值，未定义基准音视频时间轴、允许封装差异和接缝漂移的分级边界。",
      "impact": "自动化判断可能一端放行另一端返工，既可能消耗仅有的自动重做机会，也可能把错误音轨带到创作。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:100-110",
        "docs/01-六阶段方案/依据/VideoHub-Phase2.md:114-130",
        "docs/05-技术架构/05-媒体与智能体/媒体生产与智能体.md:27-32",
        "docs/07-开发任务/02-自动分剧与合成质检/02-视频合成与独立质检清单.md:9-21",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/09/synthetic.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/09/archive.txt"
      ],
      "verify": "对照原稿容器合计 1907.502 秒和三版 1907.658、1907.658、1907.625 秒。相同容器时长有不同告警。没有重跑原媒体，不能据此推断哪版音画不同步。 E21 对照中 150 包和时长一致仍有错拼、缺轨。已证实指标的局限，生产阈值待确认。",
      "fix": "用授权或合成样片标注基准时间、采样点及接缝漂移。按帧率、音频包时长和处理路径分别校准阈值，保留无法确认分支。",
      "alt": "先用固定样例和人工复核标注边界。直接把此次相差的毫秒数定为通用阈值没有依据。",
      "cost": "中，约 2–4 人日准备可重复样例与边界表，工具环境适配另估。",
      "risk": "统一绝对阈值易在可变帧率或混合采样率下误判。",
      "needs": "D07、D08 共同确定合成输入、独立核验基准和支持的工具版本。",
      "accept": "刚低于、等于、刚高于已确认边界分别有明确结果。等长错序、丢音轨、原片静音和时间戳倒退可区分，原因可复查。",
      "cases": [
        "T26",
        "T27",
        "T28",
        "T29"
      ],
      "id": "TEST-002",
      "status": "待确认",
      "proposals": [
        "Q16"
      ],
      "lists": [
        "02-02"
      ],
      "work": [
        "2.01"
      ],
      "evidenceKind": "待定规则",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-QC-LIMITS 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "待定规则。依据见原稿与验收条目，尚无相应业务运行证据。"
        ],
        [
          "2026-12-28",
          "补充对照",
          "E21，FFmpeg 合成与独立质检对照。不替代正式验收。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q16。未授权变更业务或关闭问题。"
        ]
      ],
      "checks": [
        "E21"
      ]
    },
    {
      "key": "REQ-UNRECEIPTED",
      "title": "补集使旧版永远不能入库时，已写入 R2 的旧对象缺少处置规则",
      "modules": [
        "M05",
        "M07",
        "X03",
        "D10"
      ],
      "category": "REQ",
      "priority": "P2",
      "proof": "初步发现",
      "now": "第三阶段明确有“旧版已传完，补集先提交，旧版不能入库”的场景。第四阶段仅授权清理全部公开核验成功的成片，并禁止按前缀或上传时间清理。",
      "expect": "能够查清未入库的旧视频、旧封面和未完成分片各自关联哪张清单、是否仍可复用、何时允许处置。",
      "cause": "入库失败后的重试强调补缺，已入库后的删除强调核验。永久失效的旧清单不能触发两者的完成条件。",
      "impact": "长片被反复替换会积累私有对象和费用。若用桶级过期代替版本核对，则有误删在用文件的风险。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:138-141",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:58-76",
        "docs/05-技术架构/05-媒体与智能体/入库排期与发布恢复.md:30-37",
        "docs/05-技术架构/04-数据与通信/数据模型与跨端协议.md:211-213",
        "docs/07-开发任务/04-云端入库与共享片库/01-同版交付与入库回执清单.md:9-12",
        "docs/07-开发任务/04-云端入库与共享片库/03-公开核验与云端清理清单.md:9-11",
        "docs/07-开发任务/并行任务/PM-20261227-001-任务书.md:20-25"
      ],
      "verify": "沿 T34 模拟 V1 视频和图已合并，补集事务先提交为 V2，V1 迟到确认不入库。V1 没有首次公开核验时间。原稿未提供该对象的专门终态，没有实际写桶。",
      "fix": "将待补传、已合并待验、版本失效和处理失败保留分开清点。先展示滞留量与原因，确需回收时另定保留期、批准和逐对象引用复查，确认前不删。",
      "alt": "试点可采用只读清单和人工核对，暂不引入自动回收。不得套用公开后 60 分钟或整桶自动过期。",
      "cost": "中，约 1–2 人日确定清单与验收，自动回收另估。",
      "risk": "务必保留已有回执、其他引用、未决请求与明确处理失败的原剧。",
      "needs": "确认保留要求、对象身份与归属，M07 和 X03 协调核对能力。",
      "accept": "V1、V2、合并丢响应、迟到回执、共享引用和处理失败分别可追溯。仅确认可处置的准确对象被处理，其余不动。",
      "cases": [
        "T34",
        "T35",
        "T42",
        "T43",
        "T100"
      ],
      "id": "REQ-008",
      "status": "待确认",
      "proposals": [
        "Q14"
      ],
      "lists": [
        "04-01",
        "04-03",
        "06-02"
      ],
      "work": [
        "2.02",
        "2.05",
        "3.03"
      ],
      "evidenceKind": "待定规则",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-UNRECEIPTED 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "待定规则。依据见原稿与验收条目，尚无相应业务运行证据。"
        ],
        [
          "2026-12-28",
          "补充对照",
          "E22，本地 workerd 部分接收、重启与最终失联。不替代正式验收。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q14。未授权变更业务或关闭问题。"
        ]
      ],
      "checks": [
        "E22"
      ]
    },
    {
      "key": "REQ-FAILED-LIBRARY",
      "title": "明确处理失败的原剧仍被占用，片库五种发布状态都难以准确表达",
      "modules": [
        "M07",
        "M11",
        "W02"
      ],
      "category": "REQ",
      "priority": "P2",
      "proof": "初步发现",
      "now": "片库列未发布、已排期、上传中、待核验、已发布。第六阶段明确 failed 后原单不再上传或顺延、未公开但仍归原频道。日历要求显示异常，片库未给出对应映射。",
      "expect": "运营从片库、日历和通知打开同一部剧，应看到一致的不可选原因和可进行的处理。",
      "cause": "当前状态列同时承担发布进度和是否可再选两种业务含义。明确失败已非待核验，却仍长期占用。",
      "impact": "管理人员可能将已确认失败误作仍在处理中，反复核对，或误判成空闲。无频道权限的人又不能获知具体失败详情。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:35-44",
        "docs/01-六阶段方案/依据/VideoHub-Phase4.md:50-54",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:204-208",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:44-50",
        "docs/07-开发任务/04-云端入库与共享片库/02-片库筛选与频道占用清单.md:9-19",
        "docs/07-开发任务/06-自动发布与异常恢复/02-封面处理与发布核验清单.md:9-11"
      ],
      "verify": "把 T100 的原剧代入 T39、T40。该剧已有平台 ID、处理明确失败、已失去有效时段、仍保留归属。候选规则能排除它，筛选展示缺对应解释。",
      "fix": "增加明确的异常占用映射，独立计算是否可再选。授权者能按异常回查原剧和补选关系，无权者仍仅见已占用。",
      "alt": "保留五个主状态并加单独的异常筛选和原因标签也可行，但须定义与主状态的组合及汇总口径。",
      "cost": "低中，约 1 人日确定映射和验收，随片库开发落地。",
      "risk": "调整筛选维度会影响计数，不能把失败剧重新计入未发布可选数。",
      "needs": "M07、M11、W02 对原单、可选性和详情权限给出一致投影。",
      "accept": "A 明确失败后 B 补选成功。原剧仍只有一条，不在未发布可选项，授权者找到异常原因，无权者看不到频道和诊断。",
      "cases": [
        "T39",
        "T40",
        "T73",
        "T99",
        "T100",
        "T101"
      ],
      "id": "REQ-009",
      "status": "待确认",
      "proposals": [
        "Q13"
      ],
      "lists": [
        "04-02",
        "05-04",
        "06-02"
      ],
      "work": [
        "3.01",
        "3.02"
      ],
      "evidenceKind": "待定规则",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-FAILED-LIBRARY 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "待定规则。依据见原稿与验收条目，尚无相应业务运行证据。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q13。未授权变更业务或关闭问题。"
        ]
      ],
      "checks": []
    },
    {
      "key": "REQ-TEST-BASELINE",
      "title": "验收入口、重试费用和上传起点有不同口径",
      "modules": [
        "M02",
        "M03",
        "M04",
        "M06",
        "X05",
        "M10",
        "M11",
        "X02"
      ],
      "category": "DOC",
      "priority": "P2",
      "proof": "已验证",
      "now": "第一、三阶段的验收入口仍打开 20261225 旧表。与正式 113 项表逐字段对比，1 个场景名、7 项操作、9 项预期变化。另有验证路线仍把 T01–T15 写成原单最多扣费一次。 验收表「113 项验收」I66 写默认在 17:00 或前日 22:00 开始私密上传，未写并发前提。I107 已写满载时等待。两项均待执行。",
      "expect": "按正式对照表与最新 DEC 验收。设备无商业数量上限。指定 TikHub 只读超时可追加一次独立执行，两次可能均收费，页仅推进一次。模型仍逐单最多执行结算一次。 默认提前 180 分钟先入队，矩阵和频道都有余量且获唯一执行权、核权通过后才传。满载只排队，首传与续传均不发生。",
      "cause": "旧研究依据仍承担当前验收导航。早期一句话幂等规则没有区分业务结果、供应商执行和每次费用。 T63 用同一个时间表述准备和实际传输，T104 单列了等待条件。",
      "impact": "从原稿开始的开发或验收可能重新引入卡密与设备名额，误判 T09 重试费用，或漏测 T31 令牌续期和逐笔核验。 满载时，正确的等待行为可能被当成超时。未发现生产运行缺陷。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase1.md:7-7",
        "docs/01-六阶段方案/依据/VideoHub-Phase3.md:145-150",
        "docs/05-技术架构/01-总体架构/验证路径与风险.md:29-30",
        "docs/10-讨论与决策/2026/12月/DEC-010-TikHub只读超时恢复.md:15-29",
        "docs/10-讨论与决策/2026/12月/DEC-005-PowerTokens工作站授权.md:13-29",
        "server/scripts/matrix-collection.recovery.mjs:99-112",
        "scripts/architecture/progress.py:54-79",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/requirements.log.txt:1-7",
        "docs/01-六阶段方案/VideoHub-六阶段统一方案.md:187-191",
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:159-165",
        "docs/01-六阶段方案/依据/VideoHub-Phase6.md:69-75",
        "docs/07-开发任务/05-频道矩阵与运营管理/03-排期事务与定时撤销清单.md:8-12",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/10/boundaries.log.txt"
      ],
      "verify": "check_requirements.py 比较正式表第 4 页和旧表第 2 页。预期不同的编号为 T01、T02、T05、T09、T10、T11、T31、T45、T48。服务端原有测试分别记录两次执行估算和一次采纳。 用 10-transfer/boundaries.py 从工作表 4 读 I66、I107，与统一方案及两阶段原稿交叉核对。只证实用例缺少前提，未运行排期业务。",
      "fix": "当前验收链接统一指向正式表，旧表保留为历史背景。验证路线分别列 TikHub 限额补发、模型原单、入库及发布幂等。 待确认后在 T63 分开断言入队时间和首次发片前提，可沿用 T104 的满载等待场景。T85 的 17:00 启动用例注明有空位。",
      "alt": "如历史原稿要求保留原链，可在原处显著标注历史并列出正式入口，明确生效日期。 保留 T63 正常场景并显式注明两级都有余量，另引用 T104、T106、T107 覆盖满载和变更。",
      "cost": "低，约 0.5–1 人日，含链接核对和离线文档刷新。",
      "risk": "不应改写历史表、重置正式表执行状态或将 TikHub 例外推广至模型。",
      "needs": "总控确认更新文档原稿与验收导航，保留 DEC-005、DEC-010 的作用范围。",
      "accept": "从阶段 1、3 均能进入同一正式表。T01 不再以设备名额验收，T09 两个合规成功执行可各记一次预计费用、页只进一次，T31 跨续期仍只执行一次。 同一计划分别在有余量和满载时测试，到点均入队，满载时无数据请求且不扣续传次数。取得余量和唯一执行权后重验条件，计划时刻不重复发片。",
      "cases": [
        "T01",
        "T02",
        "T05",
        "T09",
        "T10",
        "T11",
        "T31",
        "T45",
        "T48",
        "T63",
        "T85",
        "T104",
        "T106",
        "T107"
      ],
      "id": "DOC-001",
      "status": "待确认",
      "proposals": [
        "Q18"
      ],
      "checks": [
        "E13",
        "E20",
        "E22"
      ],
      "lists": [
        "01-01",
        "01-03",
        "01-02",
        "03-01",
        "05-01",
        "05-03",
        "06-01",
        "06-03"
      ],
      "work": [
        "1.08"
      ],
      "evidenceKind": "源码或文档对照",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-TEST-BASELINE 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "源码或文档对照。对应 E13、E20，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "补充对照",
          "E22，本地 workerd 部分接收、重启与最终失联。不替代正式验收。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q18。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "HIST",
      "title": "续办集成与历史授权记录缺少时点和验证范围",
      "modules": [
        "M02",
        "D11",
        "X05",
        "X06"
      ],
      "category": "DOC",
      "priority": "P2",
      "proof": "已验证",
      "now": "基线 62 条 PM、22 份 VER 均可定位。并行表未逐轮列 v2 至 v4，旧行“已回收”和当前 2/2 并存。DEC-017 首次状态不符同提交的开发日志。A4-09 写有离线制作目标，但实测仅验证采集相关行为。",
      "expect": "可按轮次还原原任务、集成、决策变更以及未验边界。历史确认与当前适用状态分开。",
      "cause": "跨日续办共用任务号，后续复验分布在日志和交接里。早期记录被误作最新结果。",
      "impact": "容易误判会话分支能否复用、任务级模型令牌是否生效及离线媒体是否已验。本次只补可核实的索引与时点。",
      "refs": [
        "docs/07-开发任务/01-并行任务状态与依赖清单.md:93-102",
        "docs/07-开发任务/01-片源发现与采集/05-A批次联调与验收清单.md:55-65",
        "docs/08-测试与验收/VER-20261226-collection-a4.md:67-72",
        "docs/07-开发任务/03-AI智能创作/99-开发日志.md:23",
        "docs/10-讨论与决策/2026/12月/DEC-017-按任务签发模型令牌.md:39"
      ],
      "verify": "对照 f848178 和 d6d579c 的 AI 开发日志。按 76 个关联提交的父链、文件对象、13 版 XLSX 与 39 项档案断言交叉核对。24 条早期 PM 只定位统一汇入，不推断单独交付。",
      "fix": "保留原记录，追加基线冻结时点、对应完整 SHA、当前范围和未验条件。在原 PM、DEC 和 VER 间建立可跳转索引。",
      "alt": "仅列一页本批差异和勘误，不调整旧记录。读者需要比对多个入口。",
      "cost": "小，本轮已补可证记录，复核约半日。",
      "risk": "误把合入提交当作完整交付，或用新口径覆盖旧状态。",
      "needs": "仅采用可回查的本地提交及工程证据。",
      "accept": "在历史归档选 023、024 能找回 v1 至 v4。DEC-017 可见曾确认后被替代。离线制作仍明确未验，原有 113 个状态和清单勾选不变。",
      "cases": [
        "T05",
        "T10",
        "T31"
      ],
      "id": "DOC-002",
      "status": "已补证，待复核",
      "proposals": [
        "Q18"
      ],
      "checks": [
        "E04",
        "E07",
        "E20"
      ],
      "lists": [
        "01-01",
        "01-03",
        "03-01"
      ],
      "work": [
        "1.08"
      ],
      "evidenceKind": "源码或文档对照",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 HIST 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "源码或文档对照。对应 E04、E07、E20，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "已补证，待复核",
          "关联 Q18。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "DEPM",
      "title": "只读日历源码仍依赖编辑器的动态入口",
      "modules": [
        "W02",
        "M10"
      ],
      "category": "DEBT",
      "priority": "P2",
      "proof": "已验证",
      "now": "日历的只读分支保护编辑入口。去类型后的本地导入图仍通过异步边连到上游编辑器，存在三组强连通分量。未证明它们在首屏运行。",
      "expect": "只读日历可以独立构建和验证。升级上游编辑器或模型插件时，能判断哪些依赖会影响只读能力。",
      "cause": "直接复用了较完整的发布日历。组件内部按模式选择，编辑入口由 dynamic 延迟加载，依赖在构建期仍可达。",
      "impact": "上游依赖更新和拆包调整可能增加构建成本或引起回归。没有证据证明上游写入已开放或浏览器加载了整个编辑器。",
      "refs": [
        "server/apps/frontend/src/components/matrix/calendar.tsx:1-33",
        "server/apps/frontend/src/components/launches/calendar.tsx:53-79",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/metrics.mjs"
      ],
      "verify": "原始导入 242 个文件、4 组循环。去类型后 241 个文件、3 组。对照构建清单和只读路径，统计组件相关的一组消失。隔离入口检查保留写路由拒绝断言。",
      "fix": "继续复用日期、权限和展示。下次改日历时将编辑能力放在可选外层入口，监测首屏模块和写路由，先修分页与时区。",
      "alt": "维持动态导入，增加只读构建和实际网络请求对照，只有确认影响后再拆。",
      "cost": "中，约 2–4 人日。",
      "risk": "强拆可能丢失上游可维护性及已有日历行为。",
      "needs": "先确定唯一只读查询和日期边界，结合实际静态产物确认收益。",
      "accept": "只读入口渲染、筛选、翻页与跨时区结果不变。写入口仍拒绝，构建依赖与首屏实际请求分别可查，消除不必要编辑器依赖或留有测试的保留理由。",
      "cases": [
        "T59",
        "T72",
        "T73"
      ],
      "id": "DEBT-001",
      "status": "待确认",
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E05",
        "E19"
      ],
      "lists": [
        "05-03",
        "05-04"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "evidenceKind": "源码或文档对照",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 DEPM 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "源码或文档对照。对应 E05、E19，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q10。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "HOT",
      "title": "两端采集页把多类操作和状态分支集中在主组件",
      "modules": [
        "W01",
        "D01",
        "D11"
      ],
      "category": "CODE",
      "priority": "P2",
      "proof": "已验证",
      "now": "桌面 Recovery 跨 304 行、56 个分支语法点，管理台 RecoveryConsole 跨 245 行、53 个。既有测试可跑业务流程，类型异常、重复限制与对象切换仍有缺口。",
      "expect": "快照校验、状态解释、可用动作和副作用发起各自可测，保持两端独立组件入口。",
      "cause": "调试台集中编排多个表格与动作。部分约束散落在渲染分支，新增一种作用域就可能漏一处。行数只用于定位。",
      "impact": "影响调试与后续接入维护成本。没有从代码长度推导运行错误、内存泄漏或生产事故。",
      "refs": [
        "desktop/apps/web/src/features/recovery/Recovery.tsx:270-573",
        "server/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx:285-529",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/metrics.mjs"
      ],
      "verify": "对 TypeScript 语法树做分支计数，再核对组件状态与请求，参照 UI 异常、范围限制的真实浏览器观察。",
      "fix": "修具体缺陷时先补纯数据输入输出用例，按页面内部的状态解释与动作选择拆小函数。界面只消费已经校验的模型。",
      "alt": "保留组件文件，先固定快照解析和操作矩阵回归。避免为了缩短文件而新建跨端共享 UI 层。",
      "cost": "小到中，约 2–3 人日。",
      "risk": "移动动作判断可能改变按钮可用性和刷新时序。",
      "needs": "确认同一受限作用域的展示和恢复规则，结合页面整改。",
      "accept": "逐个覆盖过期快照、错站、同账号双限制、缺字段和网络失败。不会发送错误操作，状态可独立单测。",
      "cases": [
        "T05",
        "T09",
        "T10"
      ],
      "id": "CODE-001",
      "status": "待确认",
      "proposals": [
        "Q09"
      ],
      "checks": [
        "E01",
        "E19"
      ],
      "lists": [
        "01-01",
        "01-02",
        "01-03"
      ],
      "work": [
        "1.02",
        "1.06",
        "1.08"
      ],
      "evidenceKind": "源码或文档对照",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 HOT 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "源码或文档对照。对应 E01、E19，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q09。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "REQ-CAL-FIRST",
      "title": "宽屏首次打开进入周视图，偏离当天值班入口",
      "modules": [
        "W02",
        "M10"
      ],
      "category": "UI",
      "priority": "P3",
      "proof": "已验证",
      "now": "没有日历偏好和视图参数时，宽屏默认 week，窄屏才默认 day。",
      "expect": "首次打开是今天的日视图，已有偏好可恢复，显式链接优先。",
      "cause": "上游按屏宽选择缺省视图，Matrix 直接使用该提供器。",
      "impact": "运营第一眼看不到合并了预设时段和当天计划的日视图，需多切换一次。",
      "refs": [
        "docs/01-六阶段方案/依据/VideoHub-Phase5.md:197-204",
        "server/apps/frontend/src/components/matrix/calendar.tsx:27-33",
        "server/apps/frontend/src/components/launches/calendar.context.tsx:183-210",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-audit.mjs:103-114",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-shanghai.log.txt:6-8"
      ],
      "verify": "calendar-audit.mjs 清 calendar-display，提供宽屏 matchMedia，打开无参数 /launches，真实页面首次请求 display=week。",
      "fix": "统一无偏好缺省值为 day，保留显式链接和已保存视图的优先级。",
      "alt": "可向复用提供器传 Matrix 专用默认值，避免影响上游其他入口。",
      "cost": "低，约 0.5 人日含回归。",
      "risk": "默认值不能覆盖已保存偏好。",
      "needs": "W02 首次访问、回访和分享链接三组对照。",
      "accept": "宽窄屏首次都是当日，有偏好按偏好，明确周链接仍进入指定周。",
      "cases": [
        "T72"
      ],
      "id": "UI-005",
      "status": "待确认",
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E12"
      ],
      "lists": [
        "05-04"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 REQ-CAL-FIRST 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E12，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q10。未授权变更业务或关闭问题。"
        ]
      ]
    },
    {
      "key": "S16C",
      "title": "通知铃铛无法通过常规键盘导航打开",
      "modules": [
        "W02"
      ],
      "category": "UI",
      "priority": "P3",
      "proof": "已验证",
      "now": "Chromium 中铃铛是仅有点击处理的 div，tabIndex 为 -1，无角色与可访问名称，鼠标可打开通知。",
      "expect": "通知入口应能通过键盘访问、识别未读和展开状态，并在关闭后恢复焦点。",
      "cause": "沿用图标容器的点击事件，没有原生按钮或键盘语义。",
      "impact": "键盘及读屏用户难以访问当前通知。未实际使用读屏软件。",
      "refs": [
        "docs/06-开发规范/UI设计规范/UI质量验收规范.md:24-30",
        "server/apps/frontend/src/components/notifications/notification.component.tsx:145-165",
        "server/apps/frontend/src/components/notifications/notification.component.tsx:179-194",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt:31"
      ],
      "verify": "bash run.sh 执行 ui.mjs S16。在真实页面读取 DOM 属性并用鼠标打开，见 run-5.jsonl 第 31 行。",
      "fix": "使用已注册的按钮组件，提供可访问名称、展开状态、键盘开关、关闭与焦点管理。",
      "alt": "自行模拟键盘按钮需同时处理空格、回车与焦点，优先采用原生语义。",
      "cost": "小，约 0.5–1 人日。",
      "risk": "弹层关闭后的焦点或移动布局回归。",
      "needs": "通知入口与本端按钮组件。",
      "accept": "Tab 可达，回车或空格打开，Esc 关闭并恢复焦点，语义工具能读出入口和状态。",
      "cases": [],
      "id": "UI-006",
      "status": "待确认",
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E09"
      ],
      "lists": [],
      "work": [
        "3.01",
        "3.03"
      ],
      "evidenceKind": "运行复现",
      "history": [
        [
          "2026-12-28",
          "发现与分析",
          "按 S16C 收集同一基线的触发条件、现状与反例。"
        ],
        [
          "2026-12-28",
          "交叉复核",
          "运行复现。对应 E09，结论以证据边界为限。"
        ],
        [
          "2026-12-28",
          "待确认",
          "关联 Q10。未授权变更业务或关闭问题。"
        ]
      ]
    }
  ],
  "decisions": [
    {
      "id": "Q01",
      "name": "刷新余额后，哪笔预留可以释放？",
      "area": "费用规则",
      "level": "P0",
      "issues": [
        "DATA-001"
      ],
      "work": [
        "1.06",
        "1.08"
      ],
      "decisions": [
        "DEC-009",
        "DEC-004"
      ],
      "needs": [],
      "modules": [
        "M04"
      ],
      "now": "共用一个采集账号。已确认按成功估算、未知保留、逐笔实扣另核，不改变这三条原则。",
      "problem": "可用余额 2000 微美元时，同额刷新后仍可批准第二笔。执行账没有丢，余额判断却不再考虑旧预留。",
      "why": "正式直连前，所有站点都依赖同一额度。单独设置日上限无法证明余额覆盖了具体执行。",
      "options": [
        {
          "label": "未决金额继续占用，按执行号逐笔释放",
          "gain": "即使只有账号汇总也能保守放行，路径短",
          "loss": "供应商余额已扣但缺凭据时可能暂时少用额度",
          "cost": "约 3–5 人日，先加并发回归"
        },
        {
          "label": "按可信账单截止位置冲销已覆盖金额",
          "gain": "能减少重复占用，适合稳定账单",
          "loss": "首先要证明账单完整、时点可信且能区分迟到执行",
          "cost": "约 5–8 人日，另需允许核对账单"
        }
      ],
      "recommend": "A",
      "reason": "先守住无法证明已覆盖的执行。不得把全部历史消费再扣一次。可证明已覆盖时再扩大自动释放范围。",
      "skip": "账号余额判断失真，多个矩阵可能同时收到不应签发的付费许可。",
      "tasks": [
        "画出预留到核销的状态表，区分余额、日限和月限",
        "按账号事务合并口径，展示冻结原因与可复查范围",
        "回放同额刷新、超时、迟到、跨日和跨矩阵并发",
        "对照预留为零但仍按上限占用、已出逐笔账单、只有总账和未发请求"
      ],
      "accept": "一笔余额只够一笔。反复刷新不能多批，可信结清仅释放一次，实际费用与预计费用不相加。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "区分账号余额快照、保守占用与可证实实扣。确认未覆盖执行的释放依据，不能覆盖失败就退预留，也不能重复扣全部历史。"
    },
    {
      "id": "Q02",
      "name": "五分钟到期，什么才算完成了最后一次核查？",
      "area": "恢复规则",
      "level": "P0",
      "issues": [
        "BUG-002"
      ],
      "work": [
        "1.06",
        "1.08"
      ],
      "decisions": [
        "DEC-010",
        "DEC-009"
      ],
      "needs": [
        "Q01"
      ],
      "modules": [
        "M04"
      ],
      "now": "已决定只读查询等待五分钟，按原单核查后最多补发一次。本次不重新选择等待时长和上限。",
      "problem": "截止前得到“没有结果”，到截止后才落库或才签发许可，客户端可能正常申请并发出第二包。",
      "why": "这条规则一旦被多个客户端各自解释，将很难分辨合法补发与提前重试。",
      "options": [
        {
          "label": "到期后重新取证，账内再复核",
          "gain": "取证发生时间可核实，不依赖本机时钟",
          "loss": "到期后要再做一次可查证的操作",
          "cost": "约 2–4 人日"
        },
        {
          "label": "缺少到期后证据一律留待人工复核",
          "gain": "首版可先限制自动补发风险",
          "loss": "可能堆积待核单，降低无人值守程度",
          "cost": "约 1–2 人日，另计运维"
        }
      ],
      "recommend": "A",
      "reason": "将等待、可复用、待核和可补发分开。证据不可得时才留待核对，提交前保留资格与预算检查。",
      "skip": "仅凭跨过某一毫秒就可能产生额外执行，后续对账无法说明当时依据。",
      "tasks": [
        "定义证据取时、完成时间和归属执行号",
        "区分查单结果并在原单事务内再判",
        "重放边界前后 1 ms、真实锁等待、重启与并发"
      ],
      "accept": "提前取证即使延后入账也不得补发。到期后新证据充分且无原页时只允许一个后继。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "固定 5 分钟和每单补 1 次已有 DEC-010。新确认仅涉及证据来源、对应范围、取证时刻和保存时刻。"
    },
    {
      "id": "Q03",
      "name": "已获许可、还没发出时，找回原页或暂停账号怎么办？",
      "area": "执行边界",
      "level": "P0",
      "issues": [
        "BUG-001",
        "BUG-009"
      ],
      "work": [
        "1.04",
        "1.08"
      ],
      "decisions": [
        "DEC-003",
        "DEC-004",
        "DEC-010"
      ],
      "needs": [
        "Q01",
        "Q02"
      ],
      "modules": [
        "M04",
        "D03",
        "D11"
      ],
      "now": "工作站拿到许可后还会复核设备或分配。已确认原页在发送前找回时应停掉未发补单。账号暂停对已签许可的范围待定。",
      "problem": "临发同步没有逐笔判断原页、执行号和当前策略。补发许可存入 SQLite 后，即使原页已确认，回环端仍能收到第二包。",
      "why": "客户端直连意味着数据库提交与外部收包之间存在时间差。要约定系统最后能阻止发送的位置，以及过了该位置如何核账。",
      "options": [
        {
          "label": "复用最后一次在线核验，绑定到具体执行",
          "gain": "校验原页、许可版本和账号状态，能保留直连",
          "loss": "需处理批准后网络中断和未发证明",
          "cost": "约 4–7 人日，含双端"
        },
        {
          "label": "只在补发前查原请求，普通许可按签发时策略生效",
          "gain": "改动小，普通请求开销低",
          "loss": "暂停后已有许可可能继续发送，结果与撤销竞态仍需核对",
          "cost": "约 2–3 人日"
        }
      ],
      "recommend": "A",
      "reason": "在原单锁内将最终核验与原页确认排序，明确已开始边界。开始后只收证，不许承诺跨网络绝对一次，也不能重复预留。 E24 表明，在只够支付这一笔时，按下一笔额度检查会误停本笔。",
      "skip": "会出现可避免的第二笔费用，或管理台显示已停而旧许可仍发送。",
      "tasks": [
        "明确未发、已开始和结果不明三种语义",
        "补齐原页确认、暂停、版本切换与临发复核裁决",
        "工作站持久化执行状态，模拟回执先后及两次崩溃"
      ],
      "accept": "原页先到只收一包。开始后原页才到只采纳一页、分开记两次执行。暂停与禁用按确认范围生效，断网不盲发。 余额、日限、月限刚好够本次预留时，原许可不被其自身占用拦截。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "执行开始须有可观测分界。确认原页回收和暂停对已签许可的生效条件。付款前即时核对不等于每个本地步骤都要联网。"
    },
    {
      "id": "Q04",
      "name": "补发被拒或只收到留证回执，工作站应继续查哪个结果？",
      "area": "原单与进度",
      "level": "P1",
      "issues": [
        "BUG-004",
        "BUG-005",
        "BUG-008",
        "DATA-002",
        "BUG-013"
      ],
      "work": [
        "1.04",
        "1.08",
        "2.01"
      ],
      "decisions": [
        "DEC-003",
        "DEC-008",
        "DEC-010"
      ],
      "needs": [
        "Q03"
      ],
      "modules": [
        "D11",
        "D03",
        "M04",
        "D02",
        "M02"
      ],
      "now": "原单、一次申请、具体执行以及本地任务各有标识。换机不换业务历史，旧分配的回执仅作证据。",
      "problem": "补发申请未成立时桌面只查新号。另一条路径中，补发执行仅留证会使有效任务也退出待办。旧任务还可能压住新分配的同页工作。",
      "why": "本地表和续采游标还在隔离试点前，先确定恢复依据能避免迁移错误状态。",
      "options": [
        {
          "label": "保留根请求、执行与当前分配三个独立维度",
          "gain": "按原单回查已采纳页，旧证据与新任务可区分",
          "loss": "需兼容现有未完任务和分页前驱",
          "cost": "约 4–7 人日"
        },
        {
          "label": "继续按新申请轮询，由服务端建立别名",
          "gain": "桌面变更少",
          "loss": "未成立的申请也需保留映射，不能单独解决本机待办消失",
          "cost": "约 3–5 人日"
        }
      ],
      "recommend": "A",
      "reason": "让服务端决定当前资格和权威页，客户端管理持久待办。拒绝新申请不应使原号失联，不能依靠入队顺序定位上页。",
      "skip": "用户只能尝试重启，仍看不到原结果，转派后还可能一直阻塞。",
      "tasks": [
        "把任务与执行状态分开，明确恢复键",
        "按有效分配与协议游标选择待办，旧分配只留证",
        "核验拒绝、先到原页、回切和乱序重启"
      ],
      "accept": "受权任务最终只续采一次，旧机拿不到新结果。未成立新号不会无限查询，旧限制不能挡无关工作。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "根请求、补发申请、具体执行、当前分配与页面游标应独立。补发拒绝或只留证都不能绕过当前分配。"
    },
    {
      "id": "Q05",
      "name": "限制应停账号、单接口、单博主，还是整台工作站？",
      "area": "权限和恢复范围",
      "level": "P1",
      "issues": [
        "BUG-003",
        "BUG-007",
        "DATA-003",
        "BUG-010",
        "DATA-005",
        "UI-001",
        "DATA-006",
        "UI-002"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "decisions": [
        "DEC-003",
        "DEC-004",
        "DEC-007",
        "DEC-014"
      ],
      "needs": [
        "Q04"
      ],
      "modules": [
        "M03",
        "M04",
        "D11",
        "D03",
        "D02",
        "M02",
        "W01",
        "D01"
      ],
      "now": "既定原则是只暂停受影响操作。管理台和客户端分别解释服务端错误、限制条目及解除结果。",
      "problem": "单博主拒绝会使心跳停住，多项限制显示成同一接口。相同任务第二轮异常沿用旧恢复记录，旧策略也可能覆盖新值。",
      "why": "影响运维解除与自动恢复。只修一个按钮不能消除跨端误判和重复故障。",
      "options": [
        {
          "label": "明确限制对象、发生轮次与有效版本",
          "gain": "跨端能对同一轮核验，过期解除不覆盖新停用",
          "loss": "多一组契约与旧响应兼容测试",
          "cost": "约 5–9 人日，可分步"
        },
        {
          "label": "先分离设备与业务错误，同类事件管理员集中处理",
          "gain": "能先减少整站停顿",
          "loss": "同一任务反复故障和并行改策略仍需人工核实",
          "cost": "约 2–4 人日"
        }
      ],
      "recommend": "A",
      "reason": "范围沿用已有业务对象。一次事件重报去重，新一轮恢复要重新计数。未知设备权限仍保守停止受保护操作。",
      "skip": "局部故障会扩大到整站，或新一轮故障无人看到，运营会恢复错接口。",
      "tasks": [
        "编写设备、账号、接口、博主与原单判定表",
        "给限制与配置变更加当前轮次核对，回执有可查终态",
        "两端展示对象与原因，测重开、旧响应和并行操作"
      ],
      "accept": "CREATOR_BLOCKED 只隔离受限博主，真禁用仍阻止执行。两接口能逐一恢复，同任务第二轮可见。过期恢复与配置保存不得覆盖最新状态。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "对象、原因、轮次、授权版本四类区分，可共用讨论，不是否认已有的差异化暂停原则。新旧等待截止关系需另明示。"
    },
    {
      "id": "Q06",
      "name": "新工作站首次使用是否等待管理员核对一次？",
      "area": "现有 DEC-006",
      "level": "P1",
      "issues": [
        "PERF-001",
        "TEST-001"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.05"
      ],
      "decisions": [
        "DEC-006",
        "DEC-007",
        "DEC-003"
      ],
      "needs": [],
      "modules": [
        "M01",
        "M02",
        "D01",
        "D11",
        "W01",
        "M04",
        "D03",
        "X01",
        "X06",
        "X02"
      ],
      "now": "原稿要求首次自动登记。DEC-006 倾向 C，安装后自动申请、管理员核对一次、原机证明身份、随后自动认证。正式适配仍默认拒绝。",
      "problem": "管理员不在线时是否等待、解绑后是否重新审批、丢失证明的重装机如何识别历史禁用尚未确定。不能用测试身份或管理登录代替。",
      "why": "决定可信限流维度、恢复后资格和两端页面。本议题细化已有选项，保留 DEC-006 原编号及原三案。",
      "options": [
        {
          "label": "沿用原方案 C，待批只显示申请进度",
          "gain": "少量内部设备可逐台核对，长期无日常人工登录",
          "loss": "首次等待管理员，重装丢证明时仍要核实历史",
          "cost": "中，跨端批准与恢复测试"
        },
        {
          "label": "采用原方案 B，预发一次性配置",
          "gain": "现场无需等待",
          "loss": "逐台分发、过期、设备替换和丢配置处理更重",
          "cost": "中，增加配置管理"
        }
      ],
      "recommend": "A",
      "reason": "优先保留 C。明确解绑与丢失证明回到人工复核，不能因为密钥变化就认定是新的合格设备。禁用始终优先。",
      "skip": "配对与限流假设会不一致，调试身份无法转成可验收生产路径。",
      "tasks": [
        "确认等待与人工恢复流程并回填 DEC-006",
        "定义状态、凭据保管与重启恢复契约",
        "按 T01、T05、T45 验证同时登录、跨机、解绑及禁用"
      ],
      "accept": "审批前不发业务资格。审批后仅当前原设备自动登记。日常复用 ID，禁用、解除禁用、解绑和证明丢失分别有明确定义。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "DEC-006 原 C 未确认。当前方案 A 引用原 C，方案 B 引用原 B。建议显示完整原编号，避免不同会话误认选项。"
    },
    {
      "id": "Q07",
      "name": "同一出口多站运行，哪些请求需要即时同步？",
      "area": "容量与交互",
      "level": "P1",
      "issues": [
        "PERF-001",
        "PERF-002",
        "PERF-003",
        "ARCH-002"
      ],
      "work": [
        "1.04",
        "1.05",
        "1.06",
        "1.07",
        "1.08"
      ],
      "decisions": [
        "DEC-003",
        "DEC-013"
      ],
      "needs": [
        "Q06"
      ],
      "modules": [
        "M02",
        "M04",
        "D03",
        "D11",
        "X01",
        "M03",
        "X02",
        "X06"
      ],
      "now": "实际两台后台即能让正常同步触发 429。同矩阵设备共享组织锁，恢复快照还会汇总当期金额。",
      "problem": "固定间隔高频重试会推迟恢复。单纯加大全局额度会把额外压力转到数据库。 延长对照中，单站 250 秒成功 248/248。双站连续 620 秒成功 90/1234，在观测期内未再成功。另一组双站第 65 秒起只暂停第二站 90 秒，第一站第 105.8 秒恢复。两站重聚后第 226.7 秒再次出现 429。",
      "why": "应在增加工作站前明确正常台数、共享出口数量、转派可见时限和账量范围，把它们写成同一负载模型。",
      "options": [
        {
          "label": "低频在线信号、变更增量与临发核验分开",
          "gain": "空闲成本低，关键动作仍最新",
          "loss": "需要定义断连补同步与可接受延迟",
          "cost": "中，先改频率和重试，再评估查询"
        },
        {
          "label": "先把空闲周期调长并尊重等待提示",
          "gain": "实施快，容易回退",
          "loss": "全量查询和同步尖峰仍在",
          "cost": "小，适合过渡"
        }
      ],
      "recommend": "A",
      "reason": "目标采用 A。可先用 B 做短期对照。以确认的站点数和账期样本比较限流、锁等待与恢复时延，按结果决定是否缩小锁与维护汇总。",
      "skip": "同网办公容易相互影响。积累账量后，一次慢查询可能拖延多站。",
      "tasks": [
        "确认站点与账量样本、转派目标",
        "明确入口与供应商 429 的区分和退避",
        "在完整根应用测同步、账户预留、共用出口、锁等待和连接池",
        "复测稳定单站、双站持续和减站后重新加入。分开记录每次限流持续时间、重试提示和再次成功时间。"
      ],
      "accept": "在确认规模下连续跨多个窗口无误停，临发资格不变。记录 P95、恢复时延、调用数、锁等待，比较改造前后。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "A 为目标，B 也可先对照。若要先 B，明确它只是量测和减压，不能当成 A 已经验收。"
    },
    {
      "id": "Q08",
      "name": "目录收到异常页或超大回执，如何留证和续采？",
      "area": "数据契约",
      "level": "P1",
      "issues": [
        "BUG-006",
        "BUG-011",
        "REQ-007",
        "DATA-007",
        "DATA-008",
        "MOD-001"
      ],
      "work": [
        "1.08",
        "2.01"
      ],
      "decisions": [
        "DEC-008",
        "DEC-009",
        "DEC-010"
      ],
      "needs": [
        "Q04"
      ],
      "modules": [
        "M04",
        "M03",
        "D03",
        "D11",
        "M05",
        "D06",
        "D04"
      ],
      "now": "当前新目录与早期发现、目录模拟路径并存。目标需要稳定作品身份、时间、来源与分页证据。对外真实单页样本尚待授权。",
      "problem": "HTTP 正好 102400 字节能收，多一字节被框架拒绝。旧路径的非终止空页可推进，重复键可丢掉先前标识。部分来源声明还没有相应证据。",
      "why": "纯调大请求限制既无法证明内容一致，也无法解释真正可推进的页和费用。",
      "options": [
        {
          "label": "限定页投影，统一异常留证并支持缺失信息补证",
          "gain": "保持载荷可控，复查与换机有依据",
          "loss": "需定义正式字段与旧协议兼容范围",
          "cost": "约 4–7 人日"
        },
        {
          "label": "只为受信回执接口设更高上限，空页暂挂",
          "gain": "小规模对接快",
          "loss": "未知大页、重复字段、旧投影与换机证据仍需处理",
          "cost": "约 2–3 人日，需后续补齐"
        }
      ],
      "recommend": "A",
      "reason": "先验明旧路径是否还允许使用。原始内容按授权保存在需要的位置，服务端只接收可审计事实。超限不能重新花钱获取同一页。",
      "skip": "进度可能错误推进、正常作品被漏采，或重复上报同一不可接受的载荷。",
      "tasks": [
        "逐端点确定必需字段、来源与缺失值",
        "在入口、域校验和回执查询统一错误语义",
        "验空页、重复键、长标识、断网、失败批次和 100 KiB 上下边界"
      ],
      "accept": "异常页不推进。按端点确认合法无结果末页，仅符合契约才结束，其他保留未读完。超限只形成一笔外部执行，未知发布时间不自动补成今天。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "按端点定义空页和字节阈值。新目录拒绝空页是现状，旧目录空末页能否接受待确认，不混用“末页空位置”与“空 items”。"
    },
    {
      "id": "Q09",
      "name": "如何约束两处跨域写入和本机写锁故障？",
      "area": "工程取舍",
      "level": "P2",
      "issues": [
        "MOD-002",
        "MOD-003",
        "ARCH-001",
        "CODE-001"
      ],
      "work": [
        "1.02",
        "1.06",
        "1.08"
      ],
      "decisions": [
        "DEC-001",
        "DEC-013",
        "DEC-014"
      ],
      "needs": [
        "Q04"
      ],
      "modules": [
        "M09",
        "M01",
        "M03",
        "M04",
        "D04",
        "D11",
        "D01",
        "W01"
      ],
      "now": "1.02 已完成写入权梳理。频道交接仍直写成员修订号，目录拒绝仍直写执行状态。桌面两个数据库已分离，采集库短锁仍可带停模拟 IPC。",
      "problem": "写入责任和故障隔离都有文档，运行时仍有两处越界和一处故障扩大。一次性拆服务会把现有事务变成分布式一致性问题。",
      "why": "改动尚集中在少数入口，新增排期或更多后台任务后将更难收口。",
      "options": [
        {
          "label": "保留同进程事务，把写入收回所属模块",
          "gain": "回滚语义清楚，桌面可按库隔离退避",
          "loss": "需补负向事务测试并定义调用接口",
          "cost": "约 3–6 人日"
        },
        {
          "label": "短期登记豁免，加守卫和回归",
          "gain": "变更最小",
          "loss": "持续允许跨域直写，下一次改模型仍需找多个入口",
          "cost": "约 1–2 人日"
        }
      ],
      "recommend": "A",
      "reason": "同一事务传受控能力，保持原子提交。桌面只处理可恢复忙锁，对损坏、错库等仍拒绝。复杂组件随具体缺陷整理。",
      "skip": "一次改权限或账务字段就可能漏掉另一处写入，短暂写入繁忙还会打断无关工作。",
      "tasks": [
        "按 M01、M04 收回两个写入入口",
        "为交接与拒绝末步故障补回滚对照",
        "采集存储忙时有限退避，验证 IPC 和重启不重复"
      ],
      "accept": "故障注入后权限与原单全回滚或全提交。采集忙锁不终止无关任务，错库仍不写。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "跨模块写入和独立数据库忙锁的业务理由不同。可一起讨论，但不能让一次批准自动允许两类重构。"
    },
    {
      "id": "Q10",
      "name": "值班日历如何定义完整列表和当地时间？",
      "area": "运营体验",
      "level": "P1",
      "issues": [
        "DATA-004",
        "BUG-012",
        "UI-003",
        "UI-005",
        "UI-004",
        "UI-006",
        "DEBT-001"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "decisions": [
        "DEC-002",
        "DEC-014"
      ],
      "needs": [],
      "modules": [
        "W02",
        "M10",
        "X01",
        "M12"
      ],
      "now": "首版目前为只读日历和通知。发布日历需看到完整授权集合及异常历史，时区显示不能改变存储时刻和计数日。",
      "problem": "等时排序、自然过期、跨夏令时和末毫秒都能漏记录。读取失败显示成无通知，历史异常入口与首屏也不清楚。",
      "why": "在支持写排期以前固定读模型，避免运营把不可见误认为没有安排。新建歧义时刻的规则需单独确认。",
      "options": [
        {
          "label": "统一日界与查询时点，分页用稳定键",
          "gain": "多时区和跨页集合可复核，错误可单独查看",
          "loss": "需升级查询契约、明确歧义时刻",
          "cost": "约 5–9 人日"
        },
        {
          "label": "限制试点时区，按短时间窗分片加载",
          "gain": "样本小，便于先修展示",
          "loss": "仅适合临时缩小试点，不能修复日末毫秒遗漏、稳定分页及查询时间漂移。写入的不存在或重复当地时间仍需明确裁决。",
          "cost": "约 2–4 人日"
        }
      ],
      "recommend": "A",
      "reason": "读取按 UTC 瞬间唯一归类。缺失本地时刻禁止静默改到另一小时，重复时刻显示偏移。写入时选偏移还是按频道规则跳过，须另行确认。",
      "skip": "排班人员可能重复安排已占时段或漏处理异常，这次没有观察到重复上传。",
      "tasks": [
        "确定当地日初到次日日初与歧义规则",
        "校准稳定翻页、过期历史与权限复查",
        "首屏、未读总数、重试和纯键盘操作一并复测"
      ],
      "accept": "纽约、柏林、上海和相邻页的授权集合都无重漏。切换显示时区不改 UTC。无权条目不可见，服务失败不能显示空态。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "先确认读操作每个瞬间唯一、精度一致、可见性准确。写入时夏令时跳时和重复时刻取舍另确认。"
    },
    {
      "id": "Q11",
      "name": "自动上传、替补和频道交接需要哪些明确同意？",
      "area": "平台与产品",
      "level": "P1",
      "issues": [
        "REQ-001",
        "REQ-002"
      ],
      "work": [
        "3.01",
        "3.02"
      ],
      "decisions": [
        "DEC-020",
        "DEC-015"
      ],
      "needs": [],
      "modules": [
        "M09",
        "M10",
        "M11",
        "W02",
        "M01",
        "M12",
        "X06"
      ],
      "now": "仅供公司内部使用。素材使用权、频道 OAuth 与具体上传的明确同意是独立前提，正式授权尚未验证。授权数据只对相应用户或获批代理开放。",
      "problem": "片库轮排可能选入用户未具体同意的作品。内部转派也不能单凭矩阵权限读取全部平台资料。授权撤回与内部留史尚未分开。",
      "why": "影响原单需要记录哪些证据以及自动化能做到哪一步。上线前需核实 API 政策、适用合规要求和授权主体。",
      "options": [
        {
          "label": "明确可识别的片单与备选范围，先同意再自动执行",
          "gain": "减少重复人工动作，版本有据可查",
          "loss": "需核实批量粒度符合要求，超范围须停",
          "cost": "中高，先做原型与规则核对"
        },
        {
          "label": "首版逐条确认具体上传与可见性",
          "gain": "每一单的授权范围清楚，便于少量试点",
          "loss": "反复操作影响无人值守",
          "cost": "中，仍需完善撤回与数据管理"
        }
      ],
      "recommend": "A",
      "reason": "先核实 A 是否满足平台要求，未确认时不放行自动批次。必要时用 B 做受控试点。交接核代理范围，撤销时按数据来源和时限处理。",
      "skip": "自动化可能超出同意范围，记录混存将使合法留史与按期删除相互冲突。",
      "tasks": [
        "按来源划分字段与保留条件，审查平台条款",
        "定义片单版本、权限证据、可见性、旧授权撤回与重审",
        "验超范围替补、换负责人、撤销、删除请求与还原",
        "核对适用的上传设置，比较授权范围内的私密、公开和不公开列出三种可见性选项与默认私密后定时流程。超出已确认流程不自动发布和清理。"
      ],
      "accept": "无证据不执行，超出范围只暂停受影响部分。能看到频道和内容并控制标题、说明与可见性。撤权后受限字段不可再读，处理时限可追踪。 用含中文的标题 100 字符、说明 5000 UTF-8 字节及各超一的样本校验，不静默截断。独立核对可见性、结算及清理条件。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "平台政策取决于适用范围。先核资格、同意证据、收回、授权数据来源和默认可见性。不要假设已接入 OAuth 或批量授权必合规。"
    },
    {
      "id": "Q12",
      "name": "平台已接受定时后，失联期间撤权能承诺什么？",
      "area": "发布与许可",
      "level": "P1",
      "issues": [
        "REQ-003"
      ],
      "work": [
        "3.02",
        "3.03"
      ],
      "decisions": [
        "DEC-015",
        "DEC-020"
      ],
      "needs": [
        "Q11"
      ],
      "modules": [
        "M08",
        "M09",
        "M10",
        "M11",
        "M12"
      ],
      "now": "当前希望预先私密上传并由平台按时公开。撤销定时须逐视频核验。控制端失联时，已接受的定时可能仍按平台时钟执行。",
      "problem": "许可撤回后立即停新操作可以本地做到。对已交给另一系统的定时，在无网络且无可用凭据时，无法承诺一定能从远端撤销。",
      "why": "既影响上线承诺，也影响授权时段、异常升级、实际公开的核验和计数。",
      "options": [
        {
          "label": "仅对覆盖计划时点及必要余量的许可提前定时",
          "gain": "保留离线准时公开能力",
          "loss": "仍有撤权到平台确认之间的风险窗口",
          "cost": "中，需逐视频状态核查"
        },
        {
          "label": "高风险内容不提前交给平台定时",
          "gain": "临近公开仍能做在线资格判断",
          "loss": "失联会错过时段，需顺延和再次授权",
          "cost": "中高，需策略分流"
        }
      ],
      "recommend": "A",
      "reason": "一般允许的内容保留平台执行，明确撤销未确认的风险窗口。不允许这种窗口的素材采用 B 或停用自动排期，须由业务确认许可边界。",
      "skip": "可能把撤销申请误写成已撤销，或平台实际公开后无人登记与处理。",
      "tasks": [
        "定义许可覆盖截止点和不可提前定时类目",
        "明确撤销、未知、实际已公开及升级路径",
        "模拟已定时、失联撤权、异步回读与公开事实抵达"
      ],
      "accept": "撤销有逐视频证据。未知不报告成功，不因网络恢复直接重传。实际公开后有时间、来源及异常处置记录。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "平台代定时与撤销保证有不可消除的时间差。高风险节目应明示可接受的窗口与不能提前交付情形。"
    },
    {
      "id": "Q13",
      "name": "同一空位允许连续自动补选几次？",
      "area": "排期与占用",
      "level": "P1",
      "issues": [
        "REQ-004",
        "REQ-009"
      ],
      "work": [
        "3.01",
        "3.02"
      ],
      "decisions": [
        "DEC-020"
      ],
      "needs": [
        "Q11",
        "Q12"
      ],
      "modules": [
        "M07",
        "M08",
        "M10",
        "M11",
        "W02"
      ],
      "now": "已明确处理失败时补选、保留原单。原单只补一张不等于整个发布时间只补一次。原失败素材仍占用时也要可检索。",
      "problem": "A 失败补 B，B 再失败可能继续补 C。普通轮排也可能绕回同一空位，频繁尝试会占用素材、上传和许可。",
      "why": "需要在建立空位、发布单和占用模型前定上限。该项是规则推演，尚无发布执行器。",
      "options": [
        {
          "label": "同一原始空位首版最多自动替补一次",
          "gain": "规则简单，能确定终点和审计链",
          "loss": "连续失败可能留下空位",
          "cost": "小到中，增加根空位关联"
        },
        {
          "label": "按空位配置有限次数，另设连续故障暂停",
          "gain": "可提高短时利用率",
          "loss": "需要更多策略和预算判断",
          "cost": "中高，配置与并发测试增多"
        }
      ],
      "recommend": "A",
      "reason": "保留失败占用和原因筛选，普通轮排与补选共查同一个空位。只对明确失败且符合许可的候选补选。",
      "skip": "原剧处理失败后归原频道，不可重选。同一空位连续失败若无上限，可能持续消耗其他候选和平台额度。",
      "tasks": [
        "确认空位和失败占用语义",
        "统一普通轮排与替补次数检查",
        "验证 A、B 相继失败，同刻竞争，重启和跨日"
      ],
      "accept": "第二次失败不自动选 C，同一空位只有一个有效去向。明确失败、未知和可重新选择分别展示。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "失败剧不可再选已经明确。待选的是同一空位替补上限和自动轮排如何处理保留的失败占用。第二次失败不再补 C 仅对应 A。"
    },
    {
      "id": "Q14",
      "name": "平台能证明有封面，却无法证明是哪一版时如何处理？",
      "area": "发布证据",
      "level": "P1",
      "issues": [
        "REQ-005",
        "REQ-008"
      ],
      "work": [
        "2.02",
        "2.05",
        "3.03"
      ],
      "decisions": [
        "DEC-015",
        "DEC-020"
      ],
      "needs": [
        "Q11"
      ],
      "modules": [
        "M06",
        "M07",
        "M11",
        "X04",
        "M05",
        "X03",
        "D10"
      ],
      "now": "四项同版验收。既有自定义封面不能盲目覆盖。迟到的补集也可能让已上传的工作版本失效。",
      "problem": "平台“有自定义图”的布尔值不能证明是本次审核版本。无入库回执的旧 R2 对象也不具备正常公开后的清理依据。",
      "why": "需要在定义入库回执和清理资格前分开对象存在、版本核实和目标平台采纳。",
      "options": [
        {
          "label": "缺少同版证据时仅挂起受影响的动作",
          "gain": "不误覆盖、不误归因、不删除待核对象",
          "loss": "需人工处理少数长期未知项",
          "cost": "中，补证据字段与异常列表"
        },
        {
          "label": "允许受权人员明确接受现有自定义封面",
          "gain": "可以更快恢复单条发布",
          "loss": "须保留来源与批准记录，不可归为原版成功",
          "cost": "中，增加可追溯例外路径"
        }
      ],
      "recommend": "A",
      "reason": "使用已知回执和版本。缺证据不代填。失效旧对象先清点，不擅自增加自动删除时限或整桶过期规则。",
      "skip": "封面可能误标成审核版本，后续自动处理与清理会失去依据。",
      "tasks": [
        "区分已知版本、仅存在与平台自动图",
        "定义旧对象清点、引用复查和审批范围",
        "模拟丢回执、人工换图、补集与恢复后清理"
      ],
      "accept": "仅返回 true 时不会改图、冒认版本或误删。旧对象均能查到原单和留存原因，只有证据充分且符合许可时才清理。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "存在图片不能判定来源与版本。清理未入库旧对象还需单独核对版本和引用。Q11 为前置，不宜把完整 Q14 提到 Q11 之前。"
    },
    {
      "id": "Q15",
      "name": "付费创作前，要用哪些频道条件决定简繁体？",
      "area": "创作与排期",
      "level": "P1",
      "issues": [
        "REQ-006"
      ],
      "work": [
        "2.04",
        "3.01"
      ],
      "decisions": [
        "DEC-005",
        "DEC-020"
      ],
      "needs": [],
      "modules": [
        "M06",
        "M09",
        "M10",
        "D09"
      ],
      "now": "创作阶段按候选偏好选择字形，排期阶段还有方向、时长、题材等严格条件。两阶段时点不同。",
      "problem": "只有繁体默认候选却不接竖屏的一组规则，可能让符合竖屏时长的简体频道最终无法使用已付费成果。",
      "why": "方案还没有进入付费执行，先统一静态筛选能避免两套条件日后分叉。",
      "options": [
        {
          "label": "共用静态适配条件，排期再查实时资格",
          "gain": "能解释选择结果，不提前抢占时段",
          "loss": "要保存条件版本，处理后续条件变化",
          "cost": "中，复用筛选器和样例"
        },
        {
          "label": "创作只按语言和题材，排期不符再处理",
          "gain": "前期开工快",
          "loss": "付费重做率及无人接收素材风险较高",
          "cost": "小，可能增加持续费用"
        }
      ],
      "recommend": "A",
      "reason": "将内容适配与当前可排时段分开，不能因今天无空位就丢掉长期合格频道。",
      "skip": "付费产物可能没有合格频道，只能暂存等待。不得自动另做一套，另行获准重做时才新增费用。",
      "tasks": [
        "冻结静态条件与排除原因",
        "让创作和轮排读取同源规则",
        "验证横竖、时长、空位、跨字形和候选变更"
      ],
      "accept": "同一静态样本两端候选一致。无可用候选不盲调模型，条件变化有原因且不重复扣费。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "方向与时长等已知筛项和排期实时名额须区分。无候选不继续花费，不能假设允许默认付费重做。"
    },
    {
      "id": "Q16",
      "name": "怎样判断合成偏差可接受？",
      "area": "质检标准",
      "level": "P2",
      "issues": [
        "TEST-002"
      ],
      "work": [
        "2.01"
      ],
      "decisions": [
        "DEC-020",
        "DEC-018"
      ],
      "needs": [
        "Q08"
      ],
      "modules": [
        "D07",
        "D08",
        "M05"
      ],
      "now": "业务倾向少转码。独立质检需要判断时长差异、缺口与音画同步，已有媒体试验无法代表所有授权片源。 E21 五组同长，仍有错序、重复与音频缺口。240 ms 是注入量。",
      "problem": "“小幅”及“明显”缺可重复的判据。直接把单个样本的偏差写成全局阈值也不可靠。",
      "why": "在建立阶段二样例之前决定谁标注和如何处理未知，防止实现者各自选择门槛。",
      "options": [
        {
          "label": "分直接复制与重编码建立样本，实测后定界",
          "gain": "较少误退回，能复现边界",
          "loss": "需有代表性的授权样本和标注",
          "cost": "中，先做合成样本与小范围标注"
        },
        {
          "label": "先用单一严格门槛，临界值暂挂",
          "gain": "规则简单，容易重复",
          "loss": "可能放大重转码与人工复核",
          "cost": "小，首版代价低"
        }
      ],
      "recommend": "A",
      "reason": "先定能否放行的证据，再确定数值。没有样本的格式保留待核，避免无限自动返工。",
      "skip": "相同内容在不同机器上可能被相反判定，或让错误结果直接进入创作。",
      "tasks": [
        "选择生成的短样本和获权实片范围",
        "约定时基、取样点、缺音轨与临界态",
        "对复制和重编码分别做边界校准及版本回归"
      ],
      "accept": "同版样本有输入、输出和独立报告。边界前后判定一致，无法判断的不自动标合格，也不无限转码。 E21 中的等长错序、重复、缺轨与有意静音有可复算的不同判定依据。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "独立样本可证明单个指标不足，不等同于建立容差。240 ms 为人工注入值，合成与真实片源的结论边界分开。"
    },
    {
      "id": "Q17",
      "name": "恢复到旧时间点后，满足什么条件才能重新开放？",
      "area": "运维与灾备",
      "level": "P1",
      "issues": [
        "TEST-001",
        "ARCH-002"
      ],
      "work": [
        "4.01",
        "4.02"
      ],
      "decisions": [
        "DEC-001",
        "DEC-003",
        "DEC-015"
      ],
      "needs": [
        "Q01",
        "Q06",
        "Q12"
      ],
      "modules": [
        "X06",
        "X01",
        "M02",
        "M04",
        "X02",
        "D03",
        "D11"
      ],
      "now": "已有隔离恢复、重新核对、逐步开放的设计。本批验证了临时数据库还原、就绪工作流重启和无人消费的对照。业务工作流尚未接入。",
      "problem": "旧副本上的设备状态可能早于最后一次禁用。多库、对象和平台状态恢复点不同。仅看健康端点无法判断可安全继续。",
      "why": "试点前要确定可丢失窗口、最长停机时间和谁有权恢复出站。当前没有确认的 RPO 或 RTO。",
      "options": [
        {
          "label": "默认只读，按业务域逐一核账再开放",
          "gain": "能隔离不确定的操作，保留单机部署的简单性",
          "loss": "需要可验证的恢复清单和一次异机演练",
          "cost": "中高，演练与文档先行"
        },
        {
          "label": "未知时全部人工重新登记和逐单确认",
          "gain": "实现简单，适合极少量业务",
          "loss": "停机随规模增长，人工漏项风险高",
          "cost": "小，恢复成本较高"
        }
      ],
      "recommend": "A",
      "reason": "先确定可接受的恢复目标并实测，不以本轮逻辑还原耗时承诺生产指标。演练不足再评估冗余拓扑。",
      "skip": "旧机可能重新得到资格，已受理任务可能重发或清理提前启动。",
      "tasks": [
        "选定恢复目标与可信变更依据",
        "演练设备撤销、账本、工作流、对象与平台对账",
        "分批恢复读取、收证、许可、发布与清理，保留实际时刻"
      ],
      "accept": "旧资格不生效，账务不重复，已有视频 ID 不重传。每项未知均可定位，实测安全开放时点符合确认目标。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "恢复以封锁出站、核对撤销和逐单排重为前提。明确只读范围，受限资料在权限重建前不应开放。"
    },
    {
      "id": "Q18",
      "name": "验收表、阶段原稿和归档状态以哪个时点为准？",
      "area": "验收与归档",
      "level": "P2",
      "issues": [
        "DOC-001",
        "DOC-002"
      ],
      "work": [
        "1.08"
      ],
      "decisions": [
        "DEC-016",
        "DEC-014",
        "DEC-010"
      ],
      "needs": [
        "Q02"
      ],
      "modules": [
        "M02",
        "M03",
        "M04",
        "M06",
        "X05",
        "D11",
        "X06",
        "M10",
        "M11",
        "X02"
      ],
      "now": "现行 113 项表是正式验收来源。阶段原稿仍有旧表链接，账务验收有“最多扣一次”的旧说法。历史任务存在合入与验证时点差异。 T63 未注明两级并发都有余量，T104 满载时等待。",
      "problem": "一张原单只采纳一页与原单允许两次合规执行并不冲突，却可能因验收文字被误判。历史工程通过也不能替代 T 用例。",
      "why": "新一轮开发前应锁定可核实的验收语义。原稿规则与冻结文件只在明确确认后调整。",
      "options": [
        {
          "label": "保留旧表作历史，现行入口统一指向最新原表",
          "gain": "避免重复维护，换人容易复核",
          "loss": "需连同校验文件和生成页一起复查",
          "cost": "小，约 1 人日加复核"
        },
        {
          "label": "保留原件入口，统一在外层加版本提示",
          "gain": "不触及冻结文件",
          "loss": "直接打开原件仍可能用错版本",
          "cost": "小，本次只补来源和证据"
        }
      ],
      "recommend": "A",
      "reason": "继续执行已确认的计费与采纳规则。现阶段保留原件，先把范围和待修处记清楚。后续变更只在已有版本机制内完成。",
      "skip": "同一执行会按不同验收口径被重复判定，未覆盖的本地制作也可能被提前当作通过。",
      "tasks": [
        "逐条比对九项预期差别",
        "确认应更新的原稿、验证路径及验收入口",
        "维护同一原件校验与生成页，保留旧批次时间线",
        "在 T63、T85 分开核对入队时点与实际发包条件，引用 T104 的满载等待。"
      ],
      "accept": "现行路径指向同一 T 原表。旧版明确标注，T09 区分页采纳、执行和实际扣费，A4 的媒体范围另列。",
      "status": "提议中",
      "confirmed": null,
      "day": "2026-12-28",
      "caveat": "现行 113 项验收与旧表不同。历史原件和用户待确认改文事项分开。T63/T85 要先区分到点入队与满载等待。"
    }
  ],
  "tests": [
    {
      "id": "E01",
      "name": "Linux 工程全检",
      "command": "npm run check:linux",
      "result": "工作区检查、桌面与服务端构建、TS、格式、Rust Clippy、组件交互和真实页面通过。Node 六组 18、100、12、4、30、54。Rust 调试及发布配置记 130 和 50 次执行。",
      "kind": "通过",
      "limit": "发布版未装配采集时 reqwest 与 time 各有一条 unused dependency 提示。调试路径有实际调用，不建议据此直接删除依赖。通过命令不代表业务通过。",
      "records": [
        {
          "name": "linux",
          "start": "2026-12-28T22:26:44+08:00",
          "end": "2026-12-28T22:29:46+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/工程摘要.txt"
      ],
      "issues": [
        "CODE-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E02",
      "name": "Windows 原生编译与测试",
      "command": "npm.cmd run install:desktop\nnpm.cmd run check:windows\ncd desktop\nnpm.cmd run build:desktop",
      "result": "独立临时目录内离线装依赖，桌面 Web 构建、Rust MSVC、工作站与常规套件均通过。Node 100，Rust 多套件合计执行 284 次，含重复覆盖与发布版拒绝调试入口。 另在 Windows 原生目录生成未签名的调试 EXE，读取文件版本资源，产品名和 3.0.0-dev.1 均匹配。",
      "kind": "通过",
      "limit": "由洁净基线解包。未用用户窗口操作本机应用，没有签名、安装、覆盖升级或正式设备凭证。",
      "records": [
        {
          "name": "win-install",
          "start": "2026-12-28T22:42:37.2938870+08:00",
          "end": "2026-12-28T22:42:44.3796580+08:00",
          "code": 0
        },
        {
          "name": "win-gate",
          "start": "2026-12-28T22:42:44.4043861+08:00",
          "end": "2026-12-28T22:45:29.7177309+08:00",
          "code": 0
        },
        {
          "name": "win-native-direct",
          "start": "2026-12-29T00:29:56.6329779+08:00",
          "end": "2026-12-29T00:30:00.8387824+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/工程摘要.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/windows.txt"
      ],
      "issues": [],
      "days": [
        "2026-12-28",
        "2026-12-29"
      ]
    },
    {
      "id": "E03",
      "name": "共享契约、模型与依赖边界",
      "command": "npm run check:quality",
      "result": "工作区 18、共享契约 12、数据 4、服务边界 11、桌面边界 6。十组夹具一致。",
      "kind": "通过",
      "limit": "静态边界检查未替代写入权、运行时装配和事务核验。",
      "records": [
        {
          "name": "quality",
          "start": "2026-12-28T22:27:56+08:00",
          "end": "2026-12-28T22:28:03+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/工程摘要.txt"
      ],
      "issues": [
        "MOD-002",
        "MOD-003"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E04",
      "name": "基线离线文档及证据规则",
      "command": "npm run test:docs",
      "result": "Python 决策检查 6 项，Node 文档与浏览器 7 项，含管理中心与 07 看板交叉跳转。",
      "kind": "通过",
      "limit": "这里是改版前对照。文档改版后的四档视觉及交互验收单独留档。",
      "records": [
        {
          "name": "portal",
          "start": "2026-12-28T22:28:03+08:00",
          "end": "2026-12-28T22:28:14+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/工程摘要.txt"
      ],
      "issues": [
        "DOC-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E05",
      "name": "实际 Postiz 根入口与事务故障",
      "command": "scripts/postiz-tools/node_modules/.bin/node scripts/quality/postiz-audit.mjs",
      "result": "默认与 MCP_ONLY / RUN_CRON 测试开关两种启动。各 25 个显式操作、27 个未挂入口 404、9 个无证明请求 403。注入交接和目录末次写入故障均整体回滚，再试只写一次。",
      "kind": "通过",
      "limit": "验证当前暴露面与事务路径。未验证正式工作站身份、目录拒绝分支的全部故障点。",
      "records": [
        {
          "name": "postiz",
          "start": "2026-12-28T22:28:14+08:00",
          "end": "2026-12-28T22:28:23+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/工程摘要.txt"
      ],
      "issues": [
        "MOD-002",
        "MOD-003",
        "DEBT-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E06",
      "name": "隔离 PostgreSQL、换机与长标识",
      "command": "scripts/postiz-tools/node_modules/.bin/node server/scripts/matrix-collection.postgres.mjs\nnpm run test:scenarios",
      "result": "同机并发、持续禁用、旧会话、换机与无证明拒绝均通过。T04 的 40 行样本含 26 种作品标识和 3 个对照，跨 HTTP、PG、Rust 重启、SQLite、XLSX。T05 与 T09–T11 分项通过。",
      "kind": "通过",
      "limit": "测试身份与合成数据。未跑 Google、TikHub、模型或正式迁移。",
      "records": [
        {
          "name": "collection-postgres",
          "start": "2026-12-28T22:28:23+08:00",
          "end": "2026-12-28T22:28:26+08:00",
          "code": 0
        },
        {
          "name": "scenarios",
          "start": "2026-12-28T22:28:26+08:00",
          "end": "2026-12-28T22:28:37+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/工程摘要.txt"
      ],
      "issues": [
        "DATA-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E07",
      "name": "A4 真实双端隔离联调",
      "command": "npm run test:collection",
      "result": "逐行重算 37 个隔离场景全部通过，合计 100 次模拟收包。Rust 调试后台、临时 SQLite、MatrixApiModule、PostgreSQL 与 Redis 协作。",
      "kind": "通过",
      "limit": "没有加载根限流守卫，也未做 A4-09 的离线分剧、合成和质检。覆盖现有测试，不代表新增反例已修复。",
      "records": [
        {
          "name": "a4",
          "start": "2026-12-28T22:29:43+08:00",
          "end": "2026-12-28T22:30:31+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/工程摘要.txt"
      ],
      "issues": [
        "DOC-002",
        "PERF-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E08",
      "name": "目录与恢复界面回归",
      "command": "npm run test:recovery-matrix\nnpm run test:recovery-ui\nnpm run test:recovery-admin",
      "result": "目录证据 8 组、34 次模拟收包及对应断言通过。桌面与管理台分开使用临时开发环境，界面操作通过，分别 7 和 10 次模拟收包。",
      "kind": "通过",
      "limit": "验证调试入口与本机回环。不能替代正式 IPC、OAuth 或生产管理台。",
      "records": [
        {
          "name": "matrix",
          "start": "2026-12-28T22:30:31+08:00",
          "end": "2026-12-28T22:30:57+08:00",
          "code": 0
        },
        {
          "name": "desktop-ui",
          "start": "2026-12-28T22:30:57+08:00",
          "end": "2026-12-28T22:31:22+08:00",
          "code": 0
        },
        {
          "name": "admin-ui",
          "start": "2026-12-28T22:31:22+08:00",
          "end": "2026-12-28T22:32:00+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/工程摘要.txt"
      ],
      "issues": [
        "UI-001",
        "UI-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E09",
      "name": "服务端及管理台反例",
      "command": "CHROME_EXE=\"$CHROMIUM\" bash artifacts/QA/02/run.sh",
      "result": "独立临时库 19 组，38 行观察，服务端两轮与总控两轮相符。包含双站额度、并发、回滚、精确字节边界、失效、浏览器通知和调试策略。",
      "kind": "复现",
      "limit": "程序运行成功表示基线行为可复现。含内部方法、调试策略和受控响应替换，不能一概推断生产故障。 对照 run-5 与 run-6，除起止时间外观察一致。",
      "records": [
        {
          "name": "server-final",
          "start": "2026-12-28T22:36:00+08:00",
          "end": "2026-12-28T22:36:12+08:00",
          "code": 0
        },
        {
          "name": "server-again",
          "start": "2026-12-28T22:36:12+08:00",
          "end": "2026-12-28T22:36:24+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-5.jsonl.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run-6.jsonl.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/audit.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/ui.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/run.sh"
      ],
      "issues": [
        "DATA-001",
        "DATA-003",
        "BUG-010",
        "DATA-005",
        "UI-001",
        "BUG-003",
        "BUG-006",
        "DATA-006",
        "REQ-007",
        "BUG-011",
        "BUG-002",
        "DATA-004",
        "BUG-012",
        "UI-004",
        "UI-006",
        "BUG-004",
        "BUG-007",
        "BUG-008",
        "DATA-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E10",
      "name": "桌面后台、存储、页面和打包",
      "command": "bash artifacts/QA/03/replay.sh \"$PWD\"\nnode artifacts/QA/03/audit_bundle.mjs",
      "result": "守护进程 16 条、边界 15 条、Chromium 6 条、构建 2 条，共 39 条观察。两轮与空目录重跑一致，总控又独立重放。默认生产和开发构建各 29 个模块，实验模块为 0。",
      "kind": "复现",
      "limit": "网络部分为合成回环。调试时钟和模拟故障用于放大时序。网页类型异常不能推断服务端必定会发送这些值。",
      "records": [
        {
          "name": "daemon",
          "start": "2026-12-28T22:32:44+08:00",
          "end": "2026-12-28T22:33:19+08:00",
          "code": 0
        },
        {
          "name": "edges",
          "start": "2026-12-28T22:33:19+08:00",
          "end": "2026-12-28T22:33:47+08:00",
          "code": 0
        },
        {
          "name": "desktop-final",
          "start": "2026-12-28T22:49:07+08:00",
          "end": "2026-12-28T22:49:11+08:00",
          "code": 0
        },
        {
          "name": "desktop-bundle",
          "start": "2026-12-28T22:49:06+08:00",
          "end": "2026-12-28T22:49:07+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/daemon.log.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/edges.log.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/ui.log.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/bundle.log.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/replay.sh",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_daemon.py",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_edges.py",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_ui.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03/audit_bundle.mjs"
      ],
      "issues": [
        "BUG-007",
        "BUG-008",
        "BUG-003",
        "DATA-002",
        "BUG-004",
        "ARCH-001",
        "BUG-013",
        "UI-002",
        "MOD-001",
        "DATA-007",
        "BUG-011"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E11",
      "name": "独立交叉复验与新增时间窗",
      "command": "REVIEW_BASE=\"$PWD\" bash artifacts/QA/07/replay.sh",
      "result": "终版 25 条观察。复验/07 的 run-2 与独立组 run-3、总控重放 review-short 相同，SHA-256 均为 77fa5796de5d25c06397b651a839d7dff903f2099ea6edae7f8d3613b01dab47，按同一组计。run-1 是 23 条的早期记录。包含 1 包与 2 包对照、未发许可和暂停、补发拒绝、留证、回切、413、异常空页、预算上下限、时间差与滚动分页。",
      "kind": "复现",
      "limit": "真实双端或服务端按用例分别运行。补入模拟迟到页、跨毫秒时钟不代表现场频率。计费为合成预留与估算。",
      "records": [
        {
          "name": "review-short",
          "start": "2026-12-28T22:58:02+08:00",
          "end": "2026-12-28T22:58:37+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/run-2.jsonl.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/window.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/replay.sh"
      ],
      "issues": [
        "DATA-001",
        "BUG-002",
        "BUG-001",
        "BUG-005",
        "BUG-009",
        "BUG-004",
        "BUG-003",
        "BUG-007",
        "BUG-008",
        "DATA-002",
        "BUG-006",
        "BUG-011",
        "DATA-003",
        "BUG-010",
        "DATA-004"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E12",
      "name": "同时间分页、时区、日末与历史列表",
      "command": "TZ=America/New_York scripts/postiz-tools/node_modules/.bin/node --test artifacts/QA/01/calendar-audit.mjs\nTZ=Asia/Shanghai scripts/postiz-tools/node_modules/.bin/node --test artifacts/QA/01/calendar-audit.mjs\nscripts/postiz-tools/node_modules/.bin/node --test artifacts/QA/01/list-state-audit.mjs\nTZ=UTC scripts/postiz-tools/node_modules/.bin/node artifacts/QA/07/calendar.mjs",
      "result": "JSDOM 实际日历组件与内存仓储，两时区每轮 3 例，历史列表另 1 例。逐分钟核验另跑 UTC、纽约、上海三种进程环境，每轮 7200 个 UTC 分钟，五个样本日结果相同。",
      "kind": "复现",
      "limit": "覆盖展示与查询，不包括真实定时操作。跨页结论另有真实 PG 对照。",
      "records": [
        {
          "name": "cal-ny",
          "start": "2026-12-28T22:32:31+08:00",
          "end": "2026-12-28T22:32:36+08:00",
          "code": 0
        },
        {
          "name": "cal-sh",
          "start": "2026-12-28T22:32:36+08:00",
          "end": "2026-12-28T22:32:41+08:00",
          "code": 0
        },
        {
          "name": "list-check",
          "start": "2026-12-28T22:49:05+08:00",
          "end": "2026-12-28T22:49:06+08:00",
          "code": 0
        },
        {
          "name": "time-UTC",
          "start": "2026-12-28T23:09:21+08:00",
          "end": "2026-12-28T23:09:21+08:00",
          "code": 0
        },
        {
          "name": "time-New_York",
          "start": "2026-12-28T23:09:21+08:00",
          "end": "2026-12-28T23:09:22+08:00",
          "code": 0
        },
        {
          "name": "time-Shanghai",
          "start": "2026-12-28T23:09:22+08:00",
          "end": "2026-12-28T23:09:22+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-audit.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/list-state-audit.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/calendar-shanghai.log.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/list-state.log.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/calendar.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/calendar-UTC.jsonl.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/calendar-New_York.jsonl.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/07/calendar-Shanghai.jsonl.txt"
      ],
      "issues": [
        "DATA-004",
        "BUG-012",
        "UI-003",
        "UI-005"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E13",
      "name": "规则映射与上游适配边界",
      "command": "python3 -B artifacts/QA/01/check_requirements.py\nscripts/postiz-tools/node_modules/.bin/node --test artifacts/QA/01/contracts-audit.mjs",
      "result": "正式 T 表与旧表差异已逐列比较，合成候选、连续补位、时区示例可重放。目录投影与上游方法 4 组反例成立，未发网络请求。",
      "kind": "对照",
      "limit": "规则推演仅说明歧义。上游提取方法没有装配到 Matrix 业务发布路径。不能据此认定已有生产发布故障。",
      "records": [
        {
          "name": "current-sheet",
          "start": "2026-12-28T22:49:05+08:00",
          "end": "2026-12-28T22:49:05+08:00",
          "code": 0
        },
        {
          "name": "upstream",
          "start": "2026-12-28T22:32:41+08:00",
          "end": "2026-12-28T22:32:41+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/contracts.log.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/requirements.log.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/check_requirements.py",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/01/contracts-audit.mjs"
      ],
      "issues": [
        "DATA-008",
        "DOC-001",
        "REQ-006",
        "REQ-004",
        "REQ-005"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E14",
      "name": "共用出口、锁等待和容量曲线",
      "command": "scripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/probe.mjs --isolated",
      "result": "全应用 3 站交替 96 次，3 轮均 90 成功、6 次被限。独立模块 96 次均成功。组织锁实验和 0 至 5 万条的汇总测量见性能页。",
      "kind": "复现",
      "limit": "全应用替换了 Temporal 与可信身份入口，限流器保留。本地冷暖态、单分布与 CPU 共享会影响结果。",
      "records": [
        {
          "name": "capacity",
          "start": "2026-12-28T22:29:22+08:00",
          "end": "2026-12-28T22:29:50+08:00",
          "code": 0
        },
        {
          "name": "capacity2",
          "start": "2026-12-28T22:32:19+08:00",
          "end": "2026-12-28T22:32:45+08:00",
          "code": 0
        },
        {
          "name": "capacity3",
          "start": "2026-12-28T22:32:45+08:00",
          "end": "2026-12-28T22:33:10+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/probe.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity2.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/capacity3.txt"
      ],
      "issues": [
        "PERF-001",
        "PERF-002",
        "PERF-003"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E15",
      "name": "真实空闲后台的限流与恢复",
      "command": "scripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/pulses.mjs --isolated 2 186\nscripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/pulses.mjs --isolated 2 122 quiet\nscripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/stability.mjs --isolated 1 steady\nscripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/stability.mjs --isolated 2 break\nscripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/stability.mjs --isolated 2 steady",
      "result": "1、2、3 站分别 67 秒。双站持续 186 秒，370 次同步只有 90 次成功。另在 122 秒对照中令两个临时进程同时静默 64 秒，第 114 秒重新成功。 延长对照中，单站 250 秒成功 248/248。双站连续 620 秒成功 90/1234，在观测期内未再成功。另一组双站第 65 秒起只暂停第二站 90 秒，第一站第 105.8 秒恢复。两站重聚后第 226.7 秒再次出现 429。",
      "kind": "复现",
      "limit": "只停本实验启动的两个空闲子进程。未模拟正式代理和实际网速。不能据此设定生产容量。 停一站是对照而非解法。byMinute 从试验开始按 60 秒分段，末段不足一分钟，不等同于限流器窗口。",
      "records": [
        {
          "name": "pulses1",
          "start": "2026-12-28T22:52:45+08:00",
          "end": "2026-12-28T22:53:56+08:00",
          "code": 0
        },
        {
          "name": "pulses2",
          "start": "2026-12-28T22:52:30+08:00",
          "end": "2026-12-28T22:53:41+08:00",
          "code": 0
        },
        {
          "name": "pulses3",
          "start": "2026-12-28T22:52:45+08:00",
          "end": "2026-12-28T22:53:56+08:00",
          "code": 0
        },
        {
          "name": "pulses-long",
          "start": "2026-12-28T22:53:50+08:00",
          "end": "2026-12-28T22:55:55+08:00",
          "code": 0
        },
        {
          "name": "pulses-keep",
          "start": "2026-12-28T22:56:24+08:00",
          "end": "2026-12-28T22:59:33+08:00",
          "code": 0
        },
        {
          "name": "pulses-pause",
          "start": "2026-12-28T22:56:24+08:00",
          "end": "2026-12-28T22:58:29+08:00",
          "code": 0
        },
        {
          "name": "stable-return",
          "start": "2026-12-29T00:49:25+08:00",
          "end": "2026-12-29T00:54:03+08:00",
          "code": 0
        },
        {
          "name": "stable-one",
          "start": "2026-12-29T00:54:03+08:00",
          "end": "2026-12-29T00:58:16+08:00",
          "code": 0
        },
        {
          "name": "stable-both",
          "start": "2026-12-29T00:54:06+08:00",
          "end": "2026-12-29T01:04:29+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses1.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses2.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses3.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses-long.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses-keep.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/pulses-pause.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/stability.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/stability.txt"
      ],
      "issues": [
        "PERF-001",
        "ARCH-002"
      ],
      "days": [
        "2026-12-28",
        "2026-12-29"
      ]
    },
    {
      "id": "E16",
      "name": "余额刷新、锁等待跨界与分页对照",
      "command": "scripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/cross.mjs --isolated",
      "result": "两矩阵八站，余额 8000 对照有无刷新和日上限。数据库等待跨五分钟边界。201 条同刻记录翻页时只改正文。三组均复现两轮。",
      "kind": "复现",
      "limit": "C02 直接请求服务端，以真实时钟等待。桌面先查原单的路径另见 E11。",
      "records": [
        {
          "name": "cross",
          "start": "2026-12-28T22:31:13+08:00",
          "end": "2026-12-28T22:31:18+08:00",
          "code": 0
        },
        {
          "name": "budget2",
          "start": "2026-12-28T22:32:14+08:00",
          "end": "2026-12-28T22:32:19+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/cross.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/cross.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/budget2.txt"
      ],
      "issues": [
        "DATA-001",
        "BUG-002",
        "DATA-004"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E17",
      "name": "Temporal 本机重启与对照",
      "command": "scripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/temporal.mjs --isolated \"$TEMPORAL_CLI\"",
      "result": "开发服务携临时 SQLite 重启，排队探针恢复。实际 matrix-main 消费一次就绪活动，再并发 5 次，显式拒绝复用 ID 生效。无人消费的队列超时，但 /health/status 为 200。",
      "kind": "对照",
      "limit": "ID 策略由测试显式选择。未证明业务原单可靠投递、应用级去重、生产 Temporal 持久化或上传中断恢复。",
      "records": [
        {
          "name": "temporal",
          "start": "2026-12-28T22:35:52+08:00",
          "end": "2026-12-28T22:36:29+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/temporal.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/temporal.txt"
      ],
      "issues": [
        "ARCH-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E18",
      "name": "临时业务库备份还原",
      "command": "scripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/backup.mjs --isolated",
      "result": "同版本 pg_dump 与 pg_restore 两次恢复到全新临时库。两单、两执行保持，WAIT 未丢，重复 ACK 不增账，占用 4000、预留 2000、估算 1800 微美元不变。禁用 A 的对照为 403 → 200 → 403。",
      "kind": "对照",
      "limit": "只测逻辑副本。未演练异机时间点恢复、生产身份、真实对象及跨存储恢复。",
      "records": [
        {
          "name": "backup4",
          "start": "2026-12-28T22:38:17+08:00",
          "end": "2026-12-28T22:38:21+08:00",
          "code": 0
        },
        {
          "name": "backup5",
          "start": "2026-12-28T22:38:21+08:00",
          "end": "2026-12-28T22:38:24+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/backup.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/backup4.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/backup5.txt"
      ],
      "issues": [
        "TEST-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E19",
      "name": "依赖、写入与复杂度扫描",
      "command": "node artifacts/QA/04/metrics.mjs\nnode artifacts/QA/04/metrics.mjs --strip-types\npython3 artifacts/QA/04/rustmetrics.py",
      "result": "1077 份 JS / TS 和 30 份 Rust 生产目录源文件。源级与去类型依赖分别统计，结合装配、实际产物及写入入口复核。",
      "kind": "对照",
      "limit": "语法指标不是覆盖率。动态字符串、反射和运行时执行次数不在静态图中。Rust 含源文件内测试。",
      "records": [
        {
          "name": "scan",
          "start": "2026-12-28T22:40:34+08:00",
          "end": "2026-12-28T22:40:35+08:00",
          "code": 0
        },
        {
          "name": "strip",
          "start": "2026-12-28T22:40:31+08:00",
          "end": "2026-12-28T22:40:34+08:00",
          "code": 0
        },
        {
          "name": "rustmetrics",
          "start": "2026-12-28T22:40:10+08:00",
          "end": "2026-12-28T22:40:10+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/metrics.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/rustmetrics.py",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/结构摘要.txt"
      ],
      "issues": [
        "MOD-002",
        "MOD-003",
        "CODE-001",
        "DEBT-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E20",
      "name": "历史版本与归档完整性",
      "command": "python3 -B artifacts/PM-20261228-006/08-history-recheck/review.py",
      "result": "冻结 62 条既有 PM、76 个关联提交、22 份 VER、13 版正式验收表。39 项档案断言，逐次复算结果一致。",
      "kind": "对照",
      "limit": "旧任务缺精确提交时只给合入范围。复算历史原件依赖本机保留的隔离材料，不能从 Git 凭空还原。",
      "records": [
        {
          "name": "history-check",
          "start": "2026-12-28T23:11:48+08:00",
          "end": "2026-12-28T23:11:49+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/08/validation.json.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/08/review.py"
      ],
      "issues": [
        "DOC-002",
        "DOC-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E21",
      "name": "FFmpeg 合成与独立质检对照",
      "kind": "对照",
      "command": "python3 -BI probe_media.py\npython3 -BI check_media.py",
      "result": "Debian FFmpeg / FFprobe 7.1.5。原序、错序、重复、中段缺轨、有意静音均为 6.021333 秒、150 视频包。颜色标记分别识别 123、132、122，缺轨区间没有音频采样，有意静音仍有 48,000 个。另两组起止一致，事件偏移相差 240 ms。总控复跑与文字证据逐字节相同。",
      "limit": "合成数据与历史报告复算。240 ms 为人为注入的已知差，不能作为人体感知阈值。未执行安装包、真实素材和自动修复验收。",
      "records": [
        {
          "name": "probe_media + check_media 复验",
          "start": "2026-12-28T23:25:53+08:00",
          "end": "2026-12-28T23:25:55+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/09/synthetic.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/09/archive.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/09/probe_media.py.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/09/check_media.py.txt"
      ],
      "issues": [
        "TEST-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E22",
      "name": "本地 workerd 部分接收、重启与最终失联",
      "kind": "对照",
      "command": "python3 -IB boundaries.py\npython3 -IB replay.py",
      "result": "Miniflare 5.20261217.1 / workerd 1.20261217.1。1、2 GiB 各加 12,345 字节，每段 16 MiB。模拟 503 或断线后重启发送端，从接收端确认的 22,020,096 字节继续。各探查 3 次，最终回执丢失时查原会话。两组摘要一致且各完成一次。",
      "limit": "原附件与本机缓存校验后，在独立网络空间仅开放回环地址。接收线路字节数随中断变化，以确认范围为准。未测真实云环境、3 GB 用例、消费队列、凭据、配额、对象版本冲突和发布后的清理。",
      "records": [
        {
          "name": "本机历史程序复验",
          "start": "2026-12-28T23:17:08+08:00",
          "end": "2026-12-28T23:17:36+08:00",
          "code": 0
        },
        {
          "name": "总控重放",
          "start": "2026-12-28T23:33:09+08:00",
          "end": "2026-12-28T23:33:37+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/10/replay.log.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/10/boundaries.log.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/10/replay.py.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/10/boundaries.py.txt",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/10/replay-control.txt"
      ],
      "issues": [
        "REQ-008",
        "DOC-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "id": "E23",
      "name": "原页迟到 · 实际等待五分钟的三组对照",
      "kind": "复现",
      "command": "scripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/realtime.mjs --isolated",
      "result": "独立编写验证脚本，正常系统时钟、真实 Rust 进程、Nest 采集模块和临时双库。三组同时从超时开始，等足 300 秒才再次核查。许可前收到原页时只收 1 个模拟包。原页始终缺失时按许可收 2 包。许可已获且 SQLite 仍记未发送时送达原页，确认 ACK 与 REUSE 后才启动最终同步，仍收 2 包。两个执行合计预计 3600 微美元，本地仅留证。",
      "limit": "没有实扣。模拟回环提供结果，测试夹具提供可信连接。先后顺序由回调精确控制，不代表发生频率。时钟没有快进，不涵盖所有设备和外部网络。",
      "records": [
        {
          "name": "realtime",
          "start": "2026-12-29T00:09:08+08:00",
          "end": "2026-12-29T00:14:14+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/realtime.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/realtime.txt"
      ],
      "issues": [
        "BUG-001",
        "BUG-005"
      ],
      "days": [
        "2026-12-29"
      ]
    },
    {
      "id": "E24",
      "name": "同一笔预留与下一笔申请 · 七组对照",
      "kind": "对照",
      "command": "scripts/postiz-tools/node_modules/.bin/node artifacts/QA/04/holds.mjs --isolated",
      "result": "Nest 采集模块、临时双库与实际 Rust 后台。两次重建隔离环境，七组观测逐项相同。单次上界 2000 微美元。余额、日限或月限恰好 2000 时，原单已获准且落盘未发，独立心跳分别报 BALANCE、DAILY、MONTHLY，查单均为 WAIT。原许可仍发 1 包，估算 1800，占用 2000。起初只有 1999 或已暂停均无许可、零收包。签发后再暂停，心跳已报 POLICY，普通同步仍为 200，模拟端收 1 包。",
      "limit": "“再申请一笔会被拒”不能推出“已占用的这一笔应作废”。查单 WAIT 也不授予新许可。该对照验证余额、新增上限与账号暂停应分开判断的原因。已批未发的暂停生效边界仍待确认，未接真实供应商。",
      "records": [
        {
          "name": "holds",
          "start": "2026-12-29T00:28:50+08:00",
          "end": "2026-12-29T00:28:56+08:00",
          "code": 0
        },
        {
          "name": "holds2",
          "start": "2026-12-29T00:29:02+08:00",
          "end": "2026-12-29T00:29:07+08:00",
          "code": 0
        }
      ],
      "refs": [
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/holds.mjs",
        "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/holds.txt"
      ],
      "issues": [
        "BUG-009"
      ],
      "days": [
        "2026-12-29"
      ]
    }
  ],
  "roadmap": [
    [
      "先确认费用与发包边界",
      "Q01 Q02 Q03 Q04",
      "先锁定余额证据、五分钟取证和发包前的最后核对。再明确迟到证据和补发被拒如何回到原单。",
      "三项 P0 未通过反向回归前，不接真实付费或无人值守补发。",
      "原单口径和验收样例先行，双端同一裁决表，独立复跑 E11、E16。"
    ],
    [
      "恢复可连续运行的采集",
      "Q05 Q06 Q07 Q08 Q09 Q18",
      "配对 C 待定。先明确设备证明与范围，再做心跳减频、共享出口和异常恢复。正式接入前复核全部过期口径。",
      "不扩多站生产，不把模块级 A4 当作完整应用验收。",
      "可并行准备隔离数据与页面复现。正式身份、恢复、限流、写入权最后在同一根应用验收。"
    ],
    [
      "先验素材证据再启用下一阶段",
      "Q15 Q16",
      "以合成样本核实分集、缺口、质检。付费前定频道匹配。先研究同版四项回执、孤立对象和来源，平台封面证据留给下一步。",
      "未定价、未授权或未证明版本时不调用模型、不直传真实素材、不自动清理。",
      "按旧方案保留独立进程和模块分工。讨论稿 6、7 仍未派工，确认后才能启动。"
    ],
    [
      "发布前核对授权和远端事实",
      "Q10 Q11 Q12 Q13 Q14",
      "先统一日历读取，再定授权片单、代理访问、定时撤销、空位补选与封面证据。",
      "不开放正式 OAuth、定时、公开与清理。",
      "写前可靠登记，执行后查回执，跨库和平台状态不明仅挂相关单。"
    ],
    [
      "受控试点前演练恢复",
      "Q17",
      "确认允许丢失窗口、停机目标与恢复资格来源。测持久队列、异机还原、并发限额和真实长片。",
      "真实账单、平台操作和灰度环境须另行获得授权。",
      "逐单排除重复执行后小范围恢复，最后才恢复发布与清理。依据实测容量再考虑拆独立服务。"
    ]
  ],
  "flows": [
    [
      "重复提交与并发",
      "相同业务只建一单，载荷不同拒绝。多次执行分别留账。",
      "A4 有重放与冲突样本。日月上限保护有效，刷新余额另有缺口。",
      "合成实测",
      [
        "DATA-001"
      ],
      [
        "E07",
        "E16"
      ]
    ],
    [
      "同一视频重复发布",
      "以频道、剧版本、原单与视频 ID 对照。取得 ID 后只核查。",
      "上游帖子实现未接入。Matrix 没有发布写入和平台上传闭环。",
      "未实施",
      [
        "REQ-009"
      ],
      [
        "E13"
      ]
    ],
    [
      "网络中断与重连",
      "本地合格步骤可继续，付费和交付待在线。重连先同步资格。",
      "原单与回执可续。入口 429 和范围误判可阻塞同站，离线分剧未验。",
      "合成实测",
      [
        "PERF-001",
        "BUG-007"
      ],
      [
        "E07",
        "E15"
      ]
    ],
    [
      "第三方超时和后到成功",
      "先查原号。限定只读场景到期复核后最多补一次，模型未知不补。",
      "隔离复现跨界、先获许可后找回原页仍发两包，以及只留证卡住。",
      "合成实测",
      [
        "BUG-001",
        "BUG-002",
        "BUG-005"
      ],
      [
        "E11",
        "E16",
        "E23"
      ]
    ],
    [
      "登录失效、转派和暂停",
      "按权限范围停止，旧授权不能复活，已发生的结果可供核账。",
      "旧会话与禁用会拒绝，模拟账号暂停后的未发许可仍可能执行。Google 真实授权未接。",
      "部分实测",
      [
        "BUG-008",
        "BUG-009",
        "DATA-002",
        "REQ-002"
      ],
      [
        "E06",
        "E09",
        "E11",
        "E24"
      ]
    ],
    [
      "上传中程序退出",
      "保存会话与已收范围，先查接收端再从确认点恢复。",
      "本次重放历史程序，确认两个合成样本均能从 21 MiB 继续。仅重启本地发送端，未接 R2 与发布。",
      "本机重放",
      [
        "REQ-008"
      ],
      [
        "E13",
        "E22"
      ]
    ],
    [
      "平台成功，本地状态缺失",
      "先查平台、原会话和视频 ID，不凭超时重新建单。",
      "上游方法可把缺 ID 转为字符串，不能照搬。真实恢复待实施。",
      "上游对照",
      [
        "REQ-005"
      ],
      [
        "E13"
      ]
    ],
    [
      "执行中重启",
      "从本地持久记录恢复。结果不明不发第二份。",
      "守护进程能恢复多类任务，遇补发拒绝只查新号。就绪队列重启独立通过。",
      "合成实测",
      [
        "BUG-004",
        "BUG-005"
      ],
      [
        "E07",
        "E10",
        "E11",
        "E17"
      ]
    ],
    [
      "多任务并发与共用限额",
      "同账号跨矩阵也受同一余额和时段限制，其他矩阵查询不应跟着阻塞。",
      "并发预算和真实锁等待均已测，当前主要成本在同组织同步与账期汇总。",
      "合成实测",
      [
        "DATA-001",
        "PERF-002",
        "PERF-003"
      ],
      [
        "E14",
        "E16"
      ]
    ],
    [
      "用户取消、紧急暂停",
      "区分未发、已受理和结果未知。远端定时逐视频回读后才能报撤销成功。",
      "模拟暂停与禁用有对照。真实上传中止、取消与自动发布未接。",
      "部分实测",
      [
        "BUG-009",
        "REQ-003"
      ],
      [
        "E11"
      ]
    ],
    [
      "批量操作部分成功",
      "批次说明已受理与拒绝的条目，失败不使未知条目重跑。",
      "调试初始化后项无效，前项可在空配置重启后执行。批量频道配置与发布未接。",
      "部分实测",
      [
        "MOD-001"
      ],
      [
        "E10"
      ]
    ],
    [
      "故障恢复后状态不一致",
      "服务端裁决资格和采纳结果，客户端恢复文件和待办。",
      "重复 402 事件可能消失，旧分配的 402 留证能挡其他任务。旧库还原会回到禁用之前。",
      "合成实测",
      [
        "BUG-008",
        "DATA-003",
        "TEST-001"
      ],
      [
        "E09",
        "E11",
        "E18"
      ]
    ],
    [
      "数据库写入失败与短锁",
      "整笔回滚，忙锁限域退避，磁盘异常停止相应写入。",
      "交接和目录末步回滚已测。采集 SQLite 忙锁 2.2 秒可使无关 IPC 随后台退出。",
      "合成实测",
      [
        "ARCH-001",
        "MOD-002",
        "MOD-003"
      ],
      [
        "E05",
        "E10"
      ]
    ],
    [
      "外部返回异常内容",
      "拒绝无效载荷并留证。无进展不推进，不能重付同一页。",
      "错误游标和新目录有拦截，模拟旧端点空页、重复键、超限回执仍有反例。",
      "合成实测",
      [
        "BUG-006",
        "BUG-011",
        "DATA-007"
      ],
      [
        "E09",
        "E10",
        "E11"
      ]
    ],
    [
      "多时区、过期和历史列表",
      "每个瞬间只显示一次，末毫秒不丢，旧失败可回查。",
      "只读日历存在跨夏令时重漏、等时排序不稳与动态过期偏移。",
      "隔离实测",
      [
        "BUG-012",
        "DATA-004",
        "UI-003"
      ],
      [
        "E09",
        "E11",
        "E12",
        "E16"
      ]
    ],
    [
      "通知与统计",
      "通知失败不改变原业务。列表、总数和当前可见权限一致。",
      "已能按权限过滤，十条窗口与总数不一致，503 可显示成空列表。实际公开结算与运营报表未接。",
      "隔离实测",
      [
        "UI-004",
        "UI-006"
      ],
      [
        "E09"
      ]
    ],
    [
      "素材错序、重复与缺轨",
      "成片与独立清单逐项对应，缺轨和有意静音能区分。",
      "等长错序、重复与缺轨样本都能通过单一时长和包数检查。当前无生产质检任务。",
      "合成实测",
      [
        "TEST-002"
      ],
      [
        "E21"
      ]
    ]
  ],
  "checks": [
    [
      "服务端与浏览器复跑",
      "首次复制遗漏 ui.mjs，随后遇 JSDOM 销毁后的回调、过深临时路径和未注入浏览器路径。补齐测试文件、等待回调、短目录及明确 Chromium 后通过。业务断言未变。"
    ],
    [
      "Rust 与临时路径",
      "长路径曾使 Chromium 或后台启动失败。短目录复跑后完整输出与独立两轮一致。记录为测试环境约束，未据此推断正式桌面故障。"
    ],
    [
      "备份工具",
      "初稿读取了错误的 estimate 字段名。随后本机 PG17 工具输出在 PG16 拒绝 transaction_timeout。改用同一临时镜像内 PG16 工具，两次逐项对照一致。"
    ],
    [
      "语法统计",
      "本机桌面工具链的类型包未提供脚本所需解析 API。改用仓内服务端编译器，去类型复算。未调整仓库依赖。"
    ],
    [
      "Windows 基线复验",
      "原生解包首次受中文路径编码影响。改由 WSL GNU tar 将固定提交解入独占 Windows 临时目录。原生离线安装及工程检查通过。"
    ],
    [
      "离线验收补测",
      "首轮缺少新路由和阅读入口校验，修订后通过。逐页实测发现串行对照遗漏并发数，已按实测脚本补为 1。另加 E23 独立比对补发前迟到，未改变产品断言。"
    ],
    [
      "打印与阅读",
      "按篇打印初版会带入其他正文，01-03 末尾留白另多一页。拆分当前页与全册正文、收紧打印留白后，用真实 PDF 复核。"
    ],
    [
      "Windows 调试 EXE",
      "辅助进程会延长等待，另一次包装命令未取到退出码，不用于判定。以直接调用的退出码和调试文件产品信息为准。"
    ],
    [
      "延长空闲观测",
      "双站连续组首次进程提前结束（143），没有完整观测，未计作成功或用作容量依据。核对临时环境后新建独立数据重新运行，以 stable-both 的完整结果为准。"
    ]
  ],
  "negative": [
    [
      "重放与占用",
      "成功只采纳一页，同时允许合规的两次执行分别估算。查不到第二次实扣不能把预计额写成真实损失。"
    ],
    [
      "时间与可达性",
      "直接请求在锁等待中跨界与正常客户端使用晚入账的核查证据是两种路径。实体时钟只用于前一对照，另一条以受控时钟验证。"
    ],
    [
      "分页",
      "静态 201、503、2003 条有完整对照，但其他页宽或时间变化仍会漏。稳定 ID 次序无法单独处理自然过期。"
    ],
    [
      "状态与权限",
      "禁用持续拒绝、转派后旧会话无执行权、无可信身份默认拒绝均符合目标。旧分配仅留证符合规则，错误在于阻塞当前任务。"
    ],
    [
      "依赖与部署",
      "静态循环、存在上游目录、就绪信号都不能证明运行时正在使用某项功能。三组残余前端强连通分量含动态依赖。Linux 发布配置未用的 reqwest、time 在调试采集有实际用途。"
    ],
    [
      "恢复与故障",
      "旧备份反映旧时点是正常行为。风险在恢复时未核最新资格就开放出站。命名空间可达也不能保证某条队列有人处理。"
    ],
    [
      "缺席的功能",
      "未接模型、片库、批量排期、长视频与实际公开是规划缺口，不逐项冒充现成故障。检测到的异常只约束对应路径。"
    ]
  ],
  "glossary": [
    [
      "矩阵",
      "内部组织的业务与权限边界。不是一台服务器或单个 YouTube 账号。",
      "M01"
    ],
    [
      "设备、会话与分配",
      "设备身份解决“哪台机器”，会话说明“当前连接”，分配决定“现在可操作哪个博主”。在线只是心跳结果。",
      "M02"
    ],
    [
      "发现与采集",
      "工作站搜索、推荐、热榜或指定导入。服务端记录归属，已归属博主不因再次命中而转派或返回对方受限页。",
      "M03"
    ],
    [
      "原单与执行",
      "原单对应一次业务意图。原请求号用于重查。一个原单可有受控补发，每次外部调用单独留执行证据，逻辑页只采纳一次。",
      "M04"
    ],
    [
      "预算预留、预计与实扣",
      "未知不退额。成功可记估算，实际金额只取可信逐笔证据。账户汇总不能重复分摊。",
      "M04"
    ],
    [
      "仅留证",
      "证明一次执行发生过，可供核账。是否推进当前任务仍要查服务端采纳的结果和有效分配。",
      "D11"
    ],
    [
      "同版四项",
      "成片、最终封面、标题、简介须属于同一版并经服务端核验。对象存在不等于可以发布。",
      "M07"
    ],
    [
      "素材许可",
      "影响取材、制作和发布的使用范围。工作站会话、频道管理权和素材发布权要逐层核对。",
      "M08"
    ],
    [
      "自动排期",
      "把合格的剧分配给有资格的频道与时段。锁定候选后仍要检查许可、频道授权和当期限制。",
      "M10"
    ],
    [
      "公开与清理",
      "取得视频 ID 后不重传。平台接受定时、实际公开与首次核对公开是不同事件，清理另查引用、时间和许可。",
      "M11"
    ],
    [
      "临时状态与编排",
      "Redis 承担短时控制，Temporal 保存编排历史，业务库中的原单、证据和权限决定是否允许下一步。",
      "X02"
    ],
    [
      "验收口径",
      "PM 记交付工作，DEC 记决策，A4 记隔离联调，T 记正式业务验收。清单勾选、构建成功和正式验收分别计。",
      "X06"
    ]
  ],
  "agents": [
    {
      "id": "总控",
      "scope": "31 个模块、X01/X02/X06、文档与跨端",
      "checks": "E01–E24、浏览器终验",
      "files": "共用阅读资产，审计专题，文档入口与模板，复验/04",
      "work": "恢复基线、保留既有模板、补验前批、合并四组重叠问题、制订待确认议题。独立复现资金与时序问题，完成离线页面和归档。",
      "limit": "未触及业务、真实凭据与原始会话。正式执行、迁移和生产容量另验。"
    },
    {
      "id": "需求与产品",
      "scope": "M05–M08、M10、M11、X03–X05",
      "checks": "E12、E13",
      "files": "复验/01，阶段、模块与问题数据",
      "work": "核对 154 处阶段关联，九模块逐条映射。用真实日历组件和上游未装配方法的模拟响应反证。14 条原始观察。",
      "limit": "部分为未实施业务的规则推演。平台原文由总控另查。"
    },
    {
      "id": "服务端与管理台",
      "scope": "M01–M04、M09、M12、W01、W02",
      "checks": "E09，与 E05、E11、E16 对照",
      "files": "复验/02，模块与问题数据",
      "work": "两轮 19 组，18 条原始发现。核查入口、金额、分页、频道交接、通知与写入越界。对照总控复跑两轮。",
      "limit": "未接正式计费或 Google 授权，调试台修改只在隔离库观察。"
    },
    {
      "id": "桌面端",
      "scope": "D01–D11、Rust、SQLite、React 与 IPC",
      "checks": "E10，E11 复核",
      "files": "复验/03，模块与问题数据",
      "work": "39 条输出含空目录独立复跑。10 条原始发现，主要涉及范围、重新分配、补发和持久化。",
      "limit": "模拟接口，Windows 工程门禁由总控另做。媒体业务与生产接入未完成。"
    },
    {
      "id": "独立交叉复核",
      "scope": "M02–M04、D03、D11、日历、六阶段边界",
      "checks": "E11、E12，复查 E14–E16",
      "files": "复验/07，RV-01 至 RV-03 及交叉证据",
      "work": "逐项复核首批 19 条 P0 / P1，新增三项。25 组跨端与服务端输出在两轮和总控重放中逐字相同。跨时区逐分钟抽查也一致。",
      "limit": "模拟取证、迟到与调试时钟仅用于定位。不能推断实际损失和频率。"
    },
    {
      "id": "历史归档复核",
      "scope": "62 条 PM、76 个提交、22 份清单、20 个 DEC、13 版原表",
      "checks": "E20",
      "files": "复验/08、历史追溯数据",
      "work": "按 Git 父链、文件与原表核查 62 条既有 PM，确认三轮续办、历史状态和待验差异。39 项检查，三份输出经总控复跑一致。",
      "limit": "早期汇入未推断独立交付，旧 CI 缺 SHA 另列。"
    },
    {
      "id": "媒体证据复核",
      "scope": "D07、D08 与 T26–T29",
      "checks": "E21，复核历史 16 份样本记录，临时合成组重复三次，总控独立复跑。",
      "files": "复验/09 的脚本与文本由总控收录。无媒体文件。",
      "work": "用逐帧采样与解码交叉识别错序、缺音轨和静音。相同时长不足以证明完整。",
      "limit": "TEST-002 仍需确认偏差与抽检方式。未完成真实分剧、打包和质检验收。"
    },
    {
      "id": "长视频传输复核",
      "scope": "D10、M07、M10、M11、X02–X04",
      "checks": "E22，两组旧实验，分段、断点与最终回执核对。",
      "files": "复验/10 的脚本与文本由总控收录。",
      "work": "模拟发送进程重启后从接收端确认点继续。核实原稿与满载等待条件，归入 DOC-001。",
      "limit": "未实际访问 R2、YouTube 和云端 Workers。真实长视频、权限、消费与资源限制仍需专项验证。"
    },
    {
      "id": "图示复核",
      "scope": "31 个模块，七幅图",
      "checks": "离线 Chromium 三宽度和已有 draw.io 引擎解码，七页 417 处文本、39 个图标。核对 77 条引用。",
      "files": "图示/ 下 7 份 SVG 和 1 份可编辑源图由总控收录。",
      "work": "区分装配、调试桥接、目标与建议。W02 运营请求与页面入口分开，Q07、Q09 仍为提议。",
      "limit": "未实测 Windows 桌面 draw.io 编辑器和所有字体环境。"
    },
    {
      "id": "高优先级问题终审",
      "scope": "P0、P1 共 24 项，18 个提议",
      "checks": "按初稿 63bf56f6 查 84 文件、221 处证据定位，另核对模拟取证和真实时钟。只读，不重复计入业务测试。",
      "files": "各 P0/P1 的交叉对照、证据上限和各议题的复核提醒由总控并入记录。",
      "work": "三条费用风险保留，区分许可、外部发包、预计与实扣。校正 T106、Q11、Q13 与 Q14 前置顺序。",
      "limit": "未操作供应商。取证方法、正式入口的使用条件仍需确认。"
    },
    {
      "id": "模块追溯终审",
      "scope": "31 模块、6 阶段、22 清单、113 条 T",
      "checks": "固定提交逐列比对正式表、看板和勾选。追加复核发现与归属、频道列表与调试策略写表。",
      "files": "复验/13 的核对脚本与修订后读表摘要由总控留存。",
      "work": "修订 M04、M06、M09、M10、D03 与协作 T。逻辑互相读证据不等于代码导入环。五个工程发现无独立 T，保留空关联。",
      "limit": "未修改原表。关联只是检索依据，正式验收仍按原表执行。"
    }
  ],
  "origins": [
    [
      "YouTube API 开发者政策",
      "https://developers.google.com/youtube/terms/developer-policies?hl=en",
      "核对 Revocation、III.E 授权数据、访问与自动化限制。代用户自动上传需要事先具体明确的同意，须识别频道和可见性。授权数据仅能给授权用户或明确获批的代理。内部矩阵分配本身不足以证明。",
      "REQ-001 REQ-002"
    ],
    [
      "授权撤销与资料保留",
      "https://developers.google.com/youtube/terms/developer-policies?hl=en",
      "应用内撤销时立即向 Google 撤销授权，相关授权数据尽快删除且至迟 7 日。用户从 Google 权限页撤销的条款另列 30 个日历日。用户请求删除适用资料至迟 7 日。刷新与留存按字段、来源和例外逐类核对，不能把所有内部历史一刀切。",
      "REQ-002"
    ],
    [
      "最低上传功能",
      "https://developers.google.com/youtube/terms/required-minimum-functionality?hl=en",
      "Uploading videos 要求用户能设置标题、说明与公开、私密或不公开等可见性。是否可用具体批量同意仍需核验。不能从本记录推断每次上传必须手点，或一次绑定永久授权。 上传标题上限 100 字符，说明上限 5000 字节，应能选择 public、private、unlisted。需结合应用适用范围确认。",
      "REQ-001"
    ],
    [
      "定时与封面字段",
      "https://developers.google.com/youtube/v3/docs/videos?hl=en",
      "status.publishAt 要求私密且从未公开，过去时刻可能直接公开。contentDetails.hasCustomThumbnail 只能表明存在自定义封面。上线前另核受众与合成内容披露的适用条件。",
      "REQ-003 REQ-005"
    ],
    [
      "封面设置回执",
      "https://developers.google.com/youtube/v3/docs/thumbnails/set?hl=en",
      "把设置请求、目标视频及响应分开记录。存在自定义图不能证明与本地审核版本相符。",
      "REQ-005"
    ],
    [
      "断点续传",
      "https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol?hl=en",
      "先查原会话。308 的 Range 是服务端确认的闭区间，从末字节的下一字节继续。非末段按 256 KiB 的整数倍，尊重 Retry-After，区分最终 ID、未知结果与续传进度。",
      "X04"
    ],
    [
      "Cloudflare Workers 限制",
      "https://developers.cloudflare.com/workers/platform/limits/",
      "内存 128 MB，子请求、CPU 和墙钟是不同约束。分段传输需核对实际套餐、触发方式与流式背压。不能用单个 CPU 数字保证长片可发。",
      "X04"
    ],
    [
      "R2 与 S3 兼容性",
      "https://developers.cloudflare.com/r2/api/s3/api/",
      "按对象和多段操作核查支持的校验和类型。整文件摘要与分段标识需分开，不能凭 ETag 声称同版整文件已验。",
      "X03"
    ]
  ],
  "technical": [
    [
      "部署与边界",
      "保留 Windows 原生工作站与独立 Rust 后台。Web、Nest API、业务库与 Temporal 编排分开运行，首版 Linux 单机 Docker Compose 仍是建议。现有测试容器不能证明那套生产部署已落地。",
      "E01 E02 E05 E17"
    ],
    [
      "数据与写入",
      "SQLite 管本机进度和待补回执，PostgreSQL 管权限、分配、原单和金额，Redis 是临时限流。Prisma 事务是现有一致性支点。M09 到 M01、M03 到 M04 仍有两处直接写入。",
      "E03 E05 E06"
    ],
    [
      "并发与共享资源",
      "设备锁、共享账号锁与预算重查保护一致性。先减全量心跳和退避，后看是否缩锁。若要拆进程，先写清数据归属与原子提交边界。",
      "E14 E15 E16"
    ],
    [
      "任务、消息与重试",
      "现有 IPC、HTTP、心跳和 SQLite 待办已能支撑模拟采集。编排器目前只有就绪工作流。需建立“原单已提交但没有触发执行”的可回查凭据和重放规则，暂不新增独立消息系统。",
      "E07 E10 E11 E17"
    ],
    [
      "异常与日志",
      "运行日志解释为何停下，业务回执裁决是否能续。将诊断、审计和可执行凭据区分开。现有健康路由只证命名空间可达，临发资格、任务消费和外部结果另验。",
      "E10 E15 E17"
    ],
    [
      "配置与身份",
      "现有服务按配置装配，未提供正式设备证明时拒绝。可信测试身份、管理登录、工作站登录和 24 小时模型令牌是不同用途。DEC-006 尚待确认。",
      "E03 E05 E06"
    ],
    [
      "授权与一致性",
      "组织、当前成员和工作站、分配、素材权、频道授权、具体操作同意应逐层区分。平台接受后，外部状态必须靠回查，不能只用数据库回滚。",
      "E05 E09 E11 E18"
    ],
    [
      "上游功能隔离",
      "保留 Postiz 的组织与频道基础、只读日历和通知查询。当前矩阵入口没有加载通用保存帖子、自动发帖、默认 MCP 与通用付费创作。无需修未装配的旧发帖链来替代原单投递。",
      "E05 E13 E19"
    ],
    [
      "新增视频平台",
      "按增量先判断“发现源”还是“发布目标”。来源通常改 D02/D03/D05、M03/M04 与原始 ID 契约。发布目标主要涉及 M09 授权、M10 配额、M11/X04 传输及状态、W02 表单。新平台没有定时或回查能力时显式禁用该动作。",
      "E06 E12 E13"
    ],
    [
      "扩展与演进",
      "现阶段保留模块化业务核心及可独立运行的执行进程。仅在不同容量、故障域或发版节奏已被观测证实时考虑拆分。先做清晰入口、受控依赖和回执对照，避免提前泛化插件框架。",
      "E14 E15 E17"
    ]
  ],
  "bases": [
    [
      "Postiz",
      "自托管二开底座",
      "保留组织、部分权限、频道、只读日历和通知。在现有 Nest 模块里建立写入入口。",
      "不把上游发布、OAuth、MCP、Webhook 的存在当作 Matrix 已接通。AGPL-3.0 义务按实际修改与提供范围复核。",
      "M01 M09 M10 M12 W02",
      "postiz",
      "326cae9",
      "研究快照 AGPL-3.0。实际装配见 E05。提交号只指研究版本。"
    ],
    [
      "Spacedrive",
      "桌面任务与恢复参考",
      "借鉴后台工作区、文件与任务分离、持久化恢复。",
      "首版不复制完整文件索引或跨端同步系统。Windows 原生 IPC 与 SQLite 仍按本项目测试。",
      "D01 D04 D11",
      "spacedrive",
      "3a26b221f",
      "该快照按 Apache-2.0 及 NOTICE，旧版可能适用 AGPL-3.0。"
    ],
    [
      "Cap",
      "媒体与交付参考",
      "借鉴媒体管线、直传、分片与回执处理。",
      "录制器、对象上传完成与业务入库是不同边界。不能证明本项目同版四项或整文件摘要。",
      "D07 D08 D10 M07 X03",
      "cap",
      "41e0cdc8d",
      "主体按 AGPLv3，部分采集组件 MIT，原版二进制另核。"
    ],
    [
      "Trigger.dev",
      "工作流可靠性参考",
      "借鉴并发键、幂等、可重放、超时及事件观察设计。",
      "不增加第二个编排平台。当前 Temporal 仅就绪，需以账本、原单和平台回查约束副作用。",
      "M04 M11 X02",
      "trigger",
      "33ff85059",
      "根目录 Apache-2.0，研究中核心包和 SDK 为 MIT。"
    ]
  ],
  "stats": {
    "raw": [
      {
        "root": "server/apps/backend/src/main.ts",
        "nodes": 50,
        "components": []
      },
      {
        "root": "server/apps/orchestrator/src/main.ts",
        "nodes": 7,
        "components": []
      },
      {
        "root": "desktop/apps/web/src/main.tsx",
        "nodes": 53,
        "components": []
      },
      {
        "root": "server/apps/frontend/src/app/(app)/(site)/launches/page.tsx",
        "nodes": 242,
        "components": [
          [
            "server/apps/frontend/src/components/launches/missing-release.modal.tsx",
            "server/apps/frontend/src/components/launches/statistics.tsx"
          ],
          [
            "server/apps/frontend/src/components/third-parties/third-party.function.tsx",
            "server/apps/frontend/src/components/third-parties/providers/heygen.provider.tsx",
            "server/apps/frontend/src/components/third-parties/third-party.media.tsx"
          ],
          [
            "server/apps/frontend/src/components/videos/providers/seedance.provider.tsx",
            "server/apps/frontend/src/components/videos/providers/image-text-slides.provider.tsx",
            "server/apps/frontend/src/components/videos/video.render.component.tsx",
            "server/apps/frontend/src/components/launches/ai.video.tsx",
            "server/apps/frontend/src/components/media/media.component.tsx",
            "server/apps/frontend/src/components/launches/helpers/media.settings.component.tsx"
          ],
          [
            "server/apps/frontend/src/components/new-launch/manage.modal.tsx",
            "server/apps/frontend/src/components/new-launch/add.edit.modal.tsx"
          ]
        ]
      }
    ],
    "stripped": [
      {
        "root": "server/apps/backend/src/main.ts",
        "nodes": 42,
        "components": []
      },
      {
        "root": "server/apps/orchestrator/src/main.ts",
        "nodes": 7,
        "components": []
      },
      {
        "root": "desktop/apps/web/src/main.tsx",
        "nodes": 53,
        "components": []
      },
      {
        "root": "server/apps/frontend/src/app/(app)/(site)/launches/page.tsx",
        "nodes": 241,
        "components": [
          [
            "server/apps/frontend/src/components/launches/missing-release.modal.tsx",
            "server/apps/frontend/src/components/launches/statistics.tsx"
          ],
          [
            "server/apps/frontend/src/components/third-parties/third-party.function.tsx",
            "server/apps/frontend/src/components/third-parties/providers/heygen.provider.tsx",
            "server/apps/frontend/src/components/third-parties/third-party.media.tsx"
          ],
          [
            "server/apps/frontend/src/components/videos/providers/seedance.provider.tsx",
            "server/apps/frontend/src/components/videos/providers/image-text-slides.provider.tsx",
            "server/apps/frontend/src/components/videos/video.render.component.tsx",
            "server/apps/frontend/src/components/launches/ai.video.tsx",
            "server/apps/frontend/src/components/media/media.component.tsx",
            "server/apps/frontend/src/components/launches/helpers/media.settings.component.tsx"
          ]
        ]
      }
    ],
    "groups": {
      "desktop": {
        "files": 61,
        "lines": 6126,
        "any": 0,
        "nonNull": 0,
        "emptyCatch": 0,
        "console": 4,
        "suppress": 0,
        "functions": 436
      },
      "tests": {
        "files": 40,
        "lines": 6836,
        "any": 0,
        "nonNull": 0,
        "emptyCatch": 0,
        "console": 5,
        "suppress": 0,
        "functions": 697
      },
      "tool": {
        "files": 34,
        "lines": 6516,
        "any": 0,
        "nonNull": 0,
        "emptyCatch": 1,
        "console": 42,
        "suppress": 0,
        "functions": 458
      },
      "lab": {
        "files": 16,
        "lines": 2619,
        "any": 0,
        "nonNull": 0,
        "emptyCatch": 0,
        "console": 8,
        "suppress": 0,
        "functions": 308
      },
      "other": {
        "files": 872,
        "lines": 154144,
        "any": 1161,
        "nonNull": 481,
        "emptyCatch": 116,
        "console": 240,
        "suppress": 210,
        "functions": 7623
      },
      "matrix": {
        "files": 54,
        "lines": 6434,
        "any": 1,
        "nonNull": 1,
        "emptyCatch": 1,
        "console": 1,
        "suppress": 0,
        "functions": 437
      }
    },
    "rust": 5320,
    "sizes": [
      [
        {
          "scenario": "P01-guard",
          "status": {
            "200": 90,
            "429": 6
          },
          "firstRejected": 91,
          "accepted": {
            "n": 90,
            "p50": 6.57,
            "p95": 9.11,
            "max": 25.56
          },
          "rejectedByStation": [
            2,
            2,
            2
          ],
          "head429": {
            "fields": [
              "statusCode",
              "message"
            ],
            "retry": "60"
          }
        },
        {
          "scenario": "P01-standalone",
          "n": 96,
          "p50": 6.21,
          "p95": 9.89,
          "max": 13.81,
          "accepted": 96
        },
        {
          "scenario": "P02-wait",
          "sameMs": 289.1,
          "otherMs": 11.9,
          "blocked": 1
        },
        {
          "scenario": "P02-oneOrg",
          "parallel": 8,
          "n": 120,
          "p50": 10.02,
          "p95": 17.22,
          "max": 30.14,
          "rps": 462.9
        },
        {
          "scenario": "P02-differentOrgs",
          "parallel": 8,
          "n": 120,
          "p50": 4.44,
          "p95": 6.08,
          "max": 6.83,
          "rps": 1624.3
        },
        {
          "scenario": "P03-calendar",
          "size": 201,
          "rows": 201,
          "unique": 201
        },
        {
          "scenario": "P03-calendar",
          "size": 503,
          "rows": 503,
          "unique": 503
        },
        {
          "scenario": "P03-calendar",
          "size": 2003,
          "rows": 2003,
          "unique": 2003
        },
        {
          "scenario": "P04-heartbeat-0",
          "parallel": 1,
          "n": 50,
          "p50": 5.61,
          "p95": 7.57,
          "max": 11.72,
          "rps": 168.9
        },
        {
          "scenario": "P04-basic-0",
          "parallel": 1,
          "n": 50,
          "p50": 2.41,
          "p95": 3.26,
          "max": 4.36,
          "rps": 394
        },
        {
          "scenario": "P04-heartbeat-1000",
          "parallel": 1,
          "n": 50,
          "p50": 6.29,
          "p95": 7.83,
          "max": 9.93,
          "rps": 154.8
        },
        {
          "scenario": "P04-basic-1000",
          "parallel": 1,
          "n": 50,
          "p50": 2.32,
          "p95": 3.22,
          "max": 3.39,
          "rps": 416.5
        },
        {
          "scenario": "P04-heartbeat-10000",
          "parallel": 1,
          "n": 50,
          "p50": 10.66,
          "p95": 12.82,
          "max": 14.57,
          "rps": 91
        },
        {
          "scenario": "P04-basic-10000",
          "parallel": 1,
          "n": 50,
          "p50": 2.29,
          "p95": 3.24,
          "max": 4.13,
          "rps": 411
        },
        {
          "scenario": "P04-concurrent-10000",
          "parallel": 8,
          "n": 80,
          "p50": 45.93,
          "p95": 85.11,
          "max": 108.67,
          "rps": 95.5
        },
        {
          "scenario": "P04-plan",
          "total": 10000,
          "type": "Seq Scan",
          "actual": 10000,
          "hits": 371
        },
        {
          "scenario": "P04-heartbeat-50000",
          "parallel": 1,
          "n": 50,
          "p50": 29.19,
          "p95": 38.01,
          "max": 38.65,
          "rps": 33.3
        },
        {
          "scenario": "P04-basic-50000",
          "parallel": 1,
          "n": 50,
          "p50": 2.11,
          "p95": 2.92,
          "max": 3.19,
          "rps": 456.2
        },
        {
          "scenario": "P04-concurrent-50000",
          "parallel": 8,
          "n": 80,
          "p50": 124.72,
          "p95": 237.73,
          "max": 257.4,
          "rps": 34.6
        },
        {
          "scenario": "P04-plan",
          "total": 50000,
          "type": "Seq Scan",
          "actual": 50000,
          "hits": 1852
        }
      ],
      [
        {
          "scenario": "P01-guard",
          "status": {
            "200": 90,
            "429": 6
          },
          "firstRejected": 91,
          "accepted": {
            "n": 90,
            "p50": 6.47,
            "p95": 9.32,
            "max": 24.84
          },
          "rejectedByStation": [
            2,
            2,
            2
          ],
          "head429": {
            "fields": [
              "statusCode",
              "message"
            ],
            "retry": "60"
          }
        },
        {
          "scenario": "P01-standalone",
          "n": 96,
          "p50": 5.65,
          "p95": 7.6,
          "max": 12.07,
          "accepted": 96
        },
        {
          "scenario": "P02-wait",
          "sameMs": 288.1,
          "otherMs": 9.3,
          "blocked": 1
        },
        {
          "scenario": "P02-oneOrg",
          "parallel": 8,
          "n": 120,
          "p50": 8.55,
          "p95": 14.17,
          "max": 21.4,
          "rps": 567.4
        },
        {
          "scenario": "P02-differentOrgs",
          "parallel": 8,
          "n": 120,
          "p50": 3.68,
          "p95": 4.89,
          "max": 5.19,
          "rps": 1928.7
        },
        {
          "scenario": "P03-calendar",
          "size": 201,
          "rows": 201,
          "unique": 201
        },
        {
          "scenario": "P03-calendar",
          "size": 503,
          "rows": 503,
          "unique": 503
        },
        {
          "scenario": "P03-calendar",
          "size": 2003,
          "rows": 2003,
          "unique": 2003
        },
        {
          "scenario": "P04-heartbeat-0",
          "parallel": 1,
          "n": 50,
          "p50": 5.24,
          "p95": 6.38,
          "max": 6.46,
          "rps": 188.5
        },
        {
          "scenario": "P04-basic-0",
          "parallel": 1,
          "n": 50,
          "p50": 2.08,
          "p95": 2.62,
          "max": 3.73,
          "rps": 467.1
        },
        {
          "scenario": "P04-heartbeat-1000",
          "parallel": 1,
          "n": 50,
          "p50": 6.03,
          "p95": 6.76,
          "max": 7.93,
          "rps": 163.9
        },
        {
          "scenario": "P04-basic-1000",
          "parallel": 1,
          "n": 50,
          "p50": 2.03,
          "p95": 3.82,
          "max": 4.44,
          "rps": 448.6
        },
        {
          "scenario": "P04-heartbeat-10000",
          "parallel": 1,
          "n": 50,
          "p50": 10,
          "p95": 11.78,
          "max": 12.47,
          "rps": 98.6
        },
        {
          "scenario": "P04-basic-10000",
          "parallel": 1,
          "n": 50,
          "p50": 2.16,
          "p95": 3.09,
          "max": 3.86,
          "rps": 437.5
        },
        {
          "scenario": "P04-concurrent-10000",
          "parallel": 8,
          "n": 80,
          "p50": 47.69,
          "p95": 83.08,
          "max": 101.68,
          "rps": 97.8
        },
        {
          "scenario": "P04-plan",
          "total": 10000,
          "type": "Seq Scan",
          "actual": 10000,
          "hits": 371
        },
        {
          "scenario": "P04-heartbeat-50000",
          "parallel": 1,
          "n": 50,
          "p50": 26.6,
          "p95": 28.76,
          "max": 31.5,
          "rps": 37.7
        },
        {
          "scenario": "P04-basic-50000",
          "parallel": 1,
          "n": 50,
          "p50": 2.19,
          "p95": 2.6,
          "max": 3.11,
          "rps": 445.2
        },
        {
          "scenario": "P04-concurrent-50000",
          "parallel": 8,
          "n": 80,
          "p50": 118.32,
          "p95": 214.86,
          "max": 234.24,
          "rps": 36.9
        },
        {
          "scenario": "P04-plan",
          "total": 50000,
          "type": "Seq Scan",
          "actual": 50000,
          "hits": 1852
        }
      ],
      [
        {
          "scenario": "P01-guard",
          "status": {
            "200": 90,
            "429": 6
          },
          "firstRejected": 91,
          "accepted": {
            "n": 90,
            "p50": 6.17,
            "p95": 8.36,
            "max": 23.36
          },
          "rejectedByStation": [
            2,
            2,
            2
          ],
          "head429": {
            "fields": [
              "statusCode",
              "message"
            ],
            "retry": "60"
          }
        },
        {
          "scenario": "P01-standalone",
          "n": 96,
          "p50": 5.61,
          "p95": 7.76,
          "max": 11.8,
          "accepted": 96
        },
        {
          "scenario": "P02-wait",
          "sameMs": 288.5,
          "otherMs": 10.3,
          "blocked": 1
        },
        {
          "scenario": "P02-oneOrg",
          "parallel": 8,
          "n": 120,
          "p50": 8.84,
          "p95": 15.16,
          "max": 23,
          "rps": 548.1
        },
        {
          "scenario": "P02-differentOrgs",
          "parallel": 8,
          "n": 120,
          "p50": 3.72,
          "p95": 5.38,
          "max": 6.03,
          "rps": 1903.9
        },
        {
          "scenario": "P03-calendar",
          "size": 201,
          "rows": 201,
          "unique": 201
        },
        {
          "scenario": "P03-calendar",
          "size": 503,
          "rows": 503,
          "unique": 503
        },
        {
          "scenario": "P03-calendar",
          "size": 2003,
          "rows": 2003,
          "unique": 2003
        },
        {
          "scenario": "P04-heartbeat-0",
          "parallel": 1,
          "n": 50,
          "p50": 5.12,
          "p95": 5.97,
          "max": 6.77,
          "rps": 191.9
        },
        {
          "scenario": "P04-basic-0",
          "parallel": 1,
          "n": 50,
          "p50": 2.07,
          "p95": 2.56,
          "max": 3.45,
          "rps": 466.4
        },
        {
          "scenario": "P04-heartbeat-1000",
          "parallel": 1,
          "n": 50,
          "p50": 5.83,
          "p95": 7.04,
          "max": 7.77,
          "rps": 168.1
        },
        {
          "scenario": "P04-basic-1000",
          "parallel": 1,
          "n": 50,
          "p50": 1.96,
          "p95": 2.36,
          "max": 2.84,
          "rps": 495.5
        },
        {
          "scenario": "P04-heartbeat-10000",
          "parallel": 1,
          "n": 50,
          "p50": 9.26,
          "p95": 10.27,
          "max": 11.1,
          "rps": 106.9
        },
        {
          "scenario": "P04-basic-10000",
          "parallel": 1,
          "n": 50,
          "p50": 1.95,
          "p95": 2.5,
          "max": 2.97,
          "rps": 491.4
        },
        {
          "scenario": "P04-concurrent-10000",
          "parallel": 8,
          "n": 80,
          "p50": 42.73,
          "p95": 77.56,
          "max": 96.32,
          "rps": 106.4
        },
        {
          "scenario": "P04-plan",
          "total": 10000,
          "type": "Seq Scan",
          "actual": 10000,
          "hits": 371
        },
        {
          "scenario": "P04-heartbeat-50000",
          "parallel": 1,
          "n": 50,
          "p50": 25.58,
          "p95": 27.77,
          "max": 29.34,
          "rps": 38.8
        },
        {
          "scenario": "P04-basic-50000",
          "parallel": 1,
          "n": 50,
          "p50": 2.08,
          "p95": 2.69,
          "max": 3.48,
          "rps": 463.8
        },
        {
          "scenario": "P04-concurrent-50000",
          "parallel": 8,
          "n": 80,
          "p50": 121.6,
          "p95": 210.78,
          "max": 224.87,
          "rps": 37.6
        },
        {
          "scenario": "P04-plan",
          "total": 50000,
          "type": "Seq Scan",
          "actual": 50000,
          "hits": 1852
        }
      ]
    ],
    "pulses": [
      {
        "scenario": "P05-daemons",
        "n": 1,
        "requests": 67,
        "ok": 67,
        "firstDenied": null,
        "denied": [
          0
        ],
        "msAfterDeny": null,
        "alive": 1,
        "externalCalls": 0,
        "span": 67
      },
      {
        "scenario": "P05-daemons",
        "n": 2,
        "requests": 134,
        "ok": 90,
        "firstDenied": {
          "seq": 91,
          "ms": 45543
        },
        "denied": [
          22,
          22
        ],
        "msAfterDeny": null,
        "alive": 2,
        "externalCalls": 0,
        "span": 67
      },
      {
        "scenario": "P05-daemons",
        "n": 3,
        "requests": 201,
        "ok": 90,
        "firstDenied": {
          "seq": 91,
          "ms": 30375
        },
        "denied": [
          37,
          37,
          37
        ],
        "msAfterDeny": null,
        "alive": 3,
        "externalCalls": 0,
        "span": 67
      },
      {
        "scenario": "P05-daemons",
        "n": 2,
        "requests": 244,
        "ok": 90,
        "firstDenied": {
          "seq": 91,
          "ms": 45550
        },
        "denied": [
          77,
          77
        ],
        "nextAcceptedAt": null,
        "alive": 2,
        "externalCalls": 0,
        "span": 122
      },
      {
        "scenario": "P05-daemons",
        "n": 2,
        "span": 186,
        "quiet": false,
        "windows": [
          [
            45539,
            60
          ],
          [
            105811,
            60
          ],
          [
            166081,
            60
          ]
        ],
        "requests": 370,
        "ok": 90,
        "firstDenied": {
          "seq": 91,
          "ms": 45539
        },
        "denied": [
          140,
          140
        ],
        "nextAcceptedAt": null,
        "alive": 2,
        "externalCalls": 0
      },
      {
        "scenario": "P05-daemons",
        "n": 2,
        "span": 122,
        "quiet": true,
        "windows": [
          [
            45549,
            60
          ]
        ],
        "requests": 116,
        "ok": 106,
        "firstDenied": {
          "seq": 91,
          "ms": 45549
        },
        "denied": [
          5,
          5
        ],
        "nextAcceptedAt": 114045,
        "alive": 2,
        "externalCalls": 0
      }
    ],
    "samples": {
      "cross": [
        {
          "scenario": "C01-no-refresh",
          "stations": 8,
          "orgs": 2,
          "balance": 8000,
          "cap": null,
          "first": {
            "GRANTED": 4,
            "BALANCE": 4
          },
          "second": {
            "BALANCE": 8
          },
          "_sum": {
            "reserved": "8000"
          },
          "_count": 4
        },
        {
          "scenario": "C01-refresh",
          "stations": 8,
          "orgs": 2,
          "balance": 8000,
          "cap": null,
          "first": {
            "GRANTED": 4,
            "BALANCE": 4
          },
          "second": {
            "GRANTED": 4,
            "BALANCE": 4
          },
          "_sum": {
            "reserved": "16000"
          },
          "_count": 8
        },
        {
          "scenario": "C01-refresh-cap",
          "stations": 8,
          "orgs": 2,
          "balance": 8000,
          "cap": "8000",
          "first": {
            "GRANTED": 4,
            "BALANCE": 4
          },
          "second": {
            "DAILY": 8
          },
          "_sum": {
            "reserved": "8000"
          },
          "_count": 4
        },
        {
          "scenario": "C02-same-time",
          "start": 302001,
          "end": 302014,
          "checkedMs": 2,
          "result": "REVIEW",
          "attempts": 1
        },
        {
          "scenario": "C02-cross-time",
          "start": 299602,
          "end": 300264,
          "checkedMs": 2,
          "result": "GRANTED",
          "attempts": 2
        }
      ],
      "review": [
        {
          "review": "R14-S12-immediate",
          "evidenceStarted": 299999,
          "marked": 299999,
          "lookup": "REVIEW",
          "grants": 0,
          "packets": 1
        },
        {
          "review": "R14-S12-delayed",
          "evidenceStarted": 299999,
          "marked": 300001,
          "lookup": "RECOVERY_ELIGIBLE",
          "grants": 1,
          "packets": 2
        }
      ],
      "realtime": [
        {
          "test": "receipt-before-grant",
          "elapsed": 300402,
          "second": "RECOVERY_ELIGIBLE",
          "sequence": [
            "provider-1",
            "original-ACK-REUSE",
            "request-permission",
            "REUSE",
            "start-final-sync",
            "end-final-sync"
          ],
          "packets": 1,
          "states": [
            "PAGE"
          ],
          "estimateMicros": 1800,
          "originalWon": true,
          "final": "REUSE",
          "local": {
            "evidence": 0,
            "confirmed": 1
          }
        },
        {
          "test": "receipt-still-missing",
          "elapsed": 300402,
          "second": "RECOVERY_ELIGIBLE",
          "sequence": [
            "provider-1",
            "request-permission",
            "GRANTED",
            "start-final-sync",
            "end-final-sync",
            "provider-2",
            "start-final-sync",
            "end-final-sync"
          ],
          "packets": 2,
          "states": [
            "TIMEOUT_UNKNOWN",
            "PAGE"
          ],
          "estimateMicros": 1800,
          "originalWon": false,
          "final": "REUSE",
          "local": {
            "evidence": 0,
            "confirmed": 1
          }
        },
        {
          "test": "receipt-before-final-sync",
          "elapsed": 300403,
          "second": "RECOVERY_ELIGIBLE",
          "sequence": [
            "provider-1",
            "request-permission",
            "GRANTED",
            "unsent-on-disk",
            "original-ACK-REUSE",
            "start-final-sync",
            "end-final-sync",
            "provider-2"
          ],
          "packets": 2,
          "states": [
            "PAGE",
            "EVIDENCE"
          ],
          "estimateMicros": 3600,
          "originalWon": true,
          "final": "REUSE",
          "local": {
            "evidence": 1,
            "confirmed": 0
          }
        }
      ],
      "holds": [
        {
          "test": "ample",
          "grant": true,
          "probe": {
            "at": "saved-before-send",
            "next": [],
            "lookup": "WAIT"
          },
          "finalStatus": 200,
          "packets": 1,
          "attempts": 1,
          "occupied": [
            2000
          ],
          "estimated": [
            1800
          ]
        },
        {
          "test": "exact-balance",
          "grant": true,
          "probe": {
            "at": "saved-before-send",
            "next": [
              "BALANCE"
            ],
            "lookup": "WAIT"
          },
          "finalStatus": 200,
          "packets": 1,
          "attempts": 1,
          "occupied": [
            2000
          ],
          "estimated": [
            1800
          ]
        },
        {
          "test": "exact-day",
          "grant": true,
          "probe": {
            "at": "saved-before-send",
            "next": [
              "DAILY"
            ],
            "lookup": "WAIT"
          },
          "finalStatus": 200,
          "packets": 1,
          "attempts": 1,
          "occupied": [
            2000
          ],
          "estimated": [
            1800
          ]
        },
        {
          "test": "exact-month",
          "grant": true,
          "probe": {
            "at": "saved-before-send",
            "next": [
              "MONTHLY"
            ],
            "lookup": "WAIT"
          },
          "finalStatus": 200,
          "packets": 1,
          "attempts": 1,
          "occupied": [
            2000
          ],
          "estimated": [
            1800
          ]
        },
        {
          "test": "paused-after",
          "grant": true,
          "probe": {
            "at": "saved-before-send",
            "next": [
              "POLICY"
            ],
            "lookup": "WAIT"
          },
          "finalStatus": 200,
          "packets": 1,
          "attempts": 1,
          "occupied": [
            2000
          ],
          "estimated": [
            1800
          ]
        },
        {
          "test": "paused-before",
          "grant": false,
          "probe": {
            "at": "before-grant",
            "next": [
              "POLICY"
            ]
          },
          "finalStatus": null,
          "packets": 0,
          "attempts": 0,
          "occupied": [],
          "estimated": []
        },
        {
          "test": "insufficient-before",
          "grant": false,
          "probe": {
            "at": "before-grant",
            "next": [
              "BALANCE"
            ]
          },
          "finalStatus": null,
          "packets": 0,
          "attempts": 0,
          "occupied": [],
          "estimated": []
        }
      ],
      "stability": [
        {
          "scenario": "P06-stability",
          "n": 1,
          "span": 250,
          "variant": "steady",
          "marks": [],
          "requests": 248,
          "ok": 248,
          "transitions": [
            [
              51,
              200,
              1
            ]
          ],
          "byMinute": [
            [
              60,
              0
            ],
            [
              59,
              0
            ],
            [
              60,
              0
            ],
            [
              59,
              0
            ],
            [
              10,
              0
            ]
          ],
          "denied": [
            0
          ],
          "nextAcceptedAt": null,
          "alive": 1,
          "externalCalls": 0
        },
        {
          "scenario": "P06-stability",
          "n": 2,
          "span": 275,
          "variant": "break",
          "marks": [
            [
              "stop2",
              64999
            ],
            [
              "resume2",
              155000
            ]
          ],
          "requests": 458,
          "ok": 281,
          "transitions": [
            [
              47,
              200,
              1
            ],
            [
              45534,
              429,
              1
            ],
            [
              105780,
              200,
              1
            ],
            [
              226680,
              429,
              2
            ]
          ],
          "byMinute": [
            [
              90,
              30
            ],
            [
              15,
              50
            ],
            [
              84,
              0
            ],
            [
              92,
              28
            ],
            [
              0,
              69
            ]
          ],
          "denied": [
            108,
            69
          ],
          "nextAcceptedAt": 105780,
          "alive": 2,
          "externalCalls": 0
        },
        {
          "scenario": "P06-stability",
          "n": 2,
          "span": 620,
          "variant": "steady",
          "marks": [],
          "requests": 1234,
          "ok": 90,
          "transitions": [
            [
              48,
              200,
              1
            ],
            [
              45553,
              429,
              1
            ]
          ],
          "byMinute": [
            [
              90,
              30
            ],
            [
              0,
              120
            ],
            [
              0,
              118
            ],
            [
              0,
              120
            ],
            [
              0,
              120
            ],
            [
              0,
              120
            ],
            [
              0,
              118
            ],
            [
              0,
              120
            ],
            [
              0,
              120
            ],
            [
              0,
              118
            ],
            [
              0,
              40
            ]
          ],
          "denied": [
            572,
            572
          ],
          "nextAcceptedAt": null,
          "alive": 2,
          "externalCalls": 0
        }
      ]
    }
  },
  "history": [
    {
      "pm": "PM-20261225-001",
      "recordedStatus": "本地初始提交 524d353",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "导入为根提交，没有父基线。",
      "gitTrace": [
        {
          "role": "导入",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "本地标签 v2.0.15，后续历史不沿用旧通道或数据。"
    },
    {
      "pm": "PM-20261225-002",
      "recordedStatus": "已完成 · 验证记录",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/07-开发任务/worklog/WORK-20261225-cleanup.md:3"
          ]
        }
      ],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-cleanup.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-cleanup.md"
      ],
      "decisionRecords": [],
      "workingNotes": "工作记录列出旧版导入为基线，早期清理已记录。"
    },
    {
      "pm": "PM-20261225-003",
      "recordedStatus": "方案调整，已留存快照，旧业务验证未全部完成",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "有第一轮清理后及第二轮进行中的快照索引，未形成单独提交，旧业务验证未全部完成。"
    },
    {
      "pm": "PM-20261225-004",
      "recordedStatus": "已完成 · 验证记录",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "追溯旧版导入，不能据此还原当时的未提交现场",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/07-开发任务/worklog/WORK-20261225-skeleton.md:20"
          ]
        }
      ],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-skeleton.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-skeleton.md"
      ],
      "decisionRecords": [],
      "workingNotes": "骨架与旧功能参考区隔离，交付见骨架记录。"
    },
    {
      "pm": "PM-20261225-005",
      "recordedStatus": "早期调研原件留在本机 artifacts/PM-20261225-005/",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "早期调研仅在本机保管，仓内索引列字节数及摘要。"
    },
    {
      "pm": "PM-20261225-006",
      "recordedStatus": "已研究 · 实际接入见 009",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-018"
      ],
      "workingNotes": "Postiz 研究原件，后续实际接入见 009。"
    },
    {
      "pm": "PM-20261225-007",
      "recordedStatus": "已研究 · 供实现参考",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-018"
      ],
      "workingNotes": "Spacedrive 作为恢复设计参考。"
    },
    {
      "pm": "PM-20261225-008",
      "recordedStatus": "已研究 · 供实现参考",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-018"
      ],
      "workingNotes": "Cap、Trigger.dev 两份研究原件，均为参考。"
    },
    {
      "pm": "PM-20261225-009",
      "recordedStatus": "已接入 · 验证记录",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-postiz.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-postiz.md"
      ],
      "decisionRecords": [
        "DEC-002",
        "DEC-018"
      ],
      "workingNotes": "Postiz 接入，来源记录与当时工程验收分开。"
    },
    {
      "pm": "PM-20261225-010",
      "recordedStatus": "已归档 · Windows 快捷方式指向共享目录",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-020"
      ],
      "workingNotes": "迁移记录与 44 包归档清单，本机总压缩包的摘要和条目数已核对。"
    },
    {
      "pm": "PM-20261225-011",
      "recordedStatus": "已迁移 14 份文件 · 链接与离线验证",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "迁移验证集中记在项目交接，未单列 VER。"
    },
    {
      "pm": "PM-20261225-012",
      "recordedStatus": "构建隔离和工作区恢复已复核 · 工程验证 · Linux",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-desktop.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-desktop.md"
      ],
      "decisionRecords": [],
      "workingNotes": "后台基础与模拟任务工程记录，Windows 与后续 Linux 复核分别记载。"
    },
    {
      "pm": "PM-20261225-013",
      "recordedStatus": "已补齐本机目录隔离与源码可见性检查 · 审计记录 · 未提交",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/08-测试与验收/VER-20261225-workspace.md:5"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-workspace.md"
      ],
      "decisionRecords": [],
      "workingNotes": "未提交描述的是当次审计工作树，随后纳入 f40c7de。"
    },
    {
      "pm": "PM-20261225-014",
      "recordedStatus": "已确认不引入 n8n · 文档验证 · 未部署",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/08-测试与验收/VER-20261225-architecture.md:9"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-architecture.md"
      ],
      "decisionRecords": [
        "DEC-015",
        "DEC-019"
      ],
      "workingNotes": "当时确认沿用 Temporal 且不引入 n8n。部署、Pi 与边缘传输仅有技术说明。"
    },
    {
      "pm": "PM-20261225-015",
      "recordedStatus": "双端独立组件已接入，ReelFarm 数据待核对 · 验收记录",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-ui.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-ui.md"
      ],
      "decisionRecords": [],
      "workingNotes": "两端组件与界面验证，ReelFarm 当时待核。"
    },
    {
      "pm": "PM-20261225-016",
      "recordedStatus": "已导出 37 页 HTML、PDF 与 PowerPoint · 文档验证",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/08-测试与验收/VER-20261225-atlas.md:5"
          ]
        }
      ],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-atlas.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-atlas.md"
      ],
      "decisionRecords": [],
      "workingNotes": "37 页为该轮技术演示历史值，当前版本 38 页。"
    },
    {
      "pm": "PM-20261225-017",
      "recordedStatus": "已更新 HTML、PPTX 和 PDF · 演示复核",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/08-测试与验收/VER-20261225-brief.md:5"
          ]
        }
      ],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-brief.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-brief.md"
      ],
      "decisionRecords": [],
      "workingNotes": "20 页通用演示，与技术图册分开。"
    },
    {
      "pm": "PM-20261225-018",
      "recordedStatus": "已完成 · Linux 与 Windows 验证",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-desktop-identity.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-desktop-identity.md"
      ],
      "decisionRecords": [],
      "workingNotes": "桌面运行身份 0.2A，未推进正式数据迁移。"
    },
    {
      "pm": "PM-20261225-019",
      "recordedStatus": "已完成 · Linux 与 Windows 自动检查通过",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/08-测试与验收/VER-20261225-governance.md:5"
          ]
        }
      ],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-governance.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-governance.md"
      ],
      "decisionRecords": [],
      "workingNotes": "工程检查及两端协作规则，不代表上线。"
    },
    {
      "pm": "PM-20261225-020",
      "recordedStatus": "已完成 · 模块、运行入口与隔离验证",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-server-foundation.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261225-server-foundation.md"
      ],
      "decisionRecords": [],
      "workingNotes": "Server 骨架 S1、S2，旧任务与真实依赖另验。"
    },
    {
      "pm": "PM-20261226-001",
      "recordedStatus": "骨架已完成 · 隔离库及浏览器验证",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-server-access.md:3"
          ]
        }
      ],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261226-server-access.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-server-access.md"
      ],
      "decisionRecords": [],
      "workingNotes": "Server S3，身份与权限仅有隔离库和浏览器范围，设备数量旧口径由 015 调整。"
    },
    {
      "pm": "PM-20261226-002",
      "recordedStatus": "已落地 · 架构、代码示例与模块边界验证",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-engineering.md:5"
          ]
        }
      ],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261226-engineering.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-engineering.md"
      ],
      "decisionRecords": [],
      "workingNotes": "工程规范第 1 批。"
    },
    {
      "pm": "PM-20261226-003",
      "recordedStatus": "已落地 · 契约、配置与模型验证",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-data-standards.md:5"
          ]
        }
      ],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261226-data-standards.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-data-standards.md"
      ],
      "decisionRecords": [],
      "workingNotes": "工程规范第 2 批。"
    },
    {
      "pm": "PM-20261226-004",
      "recordedStatus": "五批已收尾 · 源码审计与 T04、T05 工程示范",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-reliability.md:5"
          ]
        }
      ],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261226-reliability.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-reliability.md"
      ],
      "decisionRecords": [],
      "workingNotes": "工程规范第 3 至 5 批，T04、T05 仅工程示范。"
    },
    {
      "pm": "PM-20261226-005",
      "recordedStatus": "已复核 · 双端回归、服务依赖与剩余风险",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "recordedBases": [
        {
          "role": "当时工作树 HEAD，未提交改动另见原件",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-readiness.md:9"
          ]
        }
      ],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261226-readiness.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-readiness.md"
      ],
      "decisionRecords": [],
      "workingNotes": "隔离工程开发前复核，保留真实接入缺口。"
    },
    {
      "pm": "PM-20261226-006",
      "recordedStatus": "已推送两个基线标签，已从 main 创建 develop · 接手说明",
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "三代基线",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        },
        {
          "role": "后续登记",
          "sha": "840a549b15663e22df4d76ab831ffb5d2fdf91be"
        },
        {
          "role": "权限边界",
          "sha": "e51e706ff24189f421a8b77af75d40d960af7143"
        }
      ],
      "recordedBases": [
        {
          "role": "保留的导入基线",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916",
          "citedAt": [
            "docs/项目交接.md:53"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "本地标签 v3.0.0-baseline。远端状态未联网重查。"
    },
    {
      "pm": "PM-20261226-007",
      "recordedStatus": "讨论稿 · 已核对 113 项验收索引，首批业务待实施",
      "firstLedgerCommit": "840a549b15663e22df4d76ab831ffb5d2fdf91be",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "计划",
          "sha": "840a549b15663e22df4d76ab831ffb5d2fdf91be"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:7",
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:7",
        "docs/07-开发任务/02-自动分剧与合成质检/99-开发日志.md:7",
        "docs/07-开发任务/03-AI智能创作/99-开发日志.md:7",
        "docs/07-开发任务/04-云端入库与共享片库/99-开发日志.md:7",
        "docs/07-开发任务/05-频道矩阵与运营管理/99-开发日志.md:7",
        "docs/07-开发任务/06-自动发布与异常恢复/99-开发日志.md:7"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-020"
      ],
      "workingNotes": "初始 21 份分阶段清单，A4 第 22 份后由 022 补入。"
    },
    {
      "pm": "PM-20261226-008",
      "recordedStatus": "日常开发使用 develop · 隔离验证",
      "firstLedgerCommit": "2164bd3f074bde9807ee35d0005ae4176c853737",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "规则与检查",
          "sha": "2164bd3f074bde9807ee35d0005ae4176c853737"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:13"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-012"
      ],
      "workingNotes": null
    },
    {
      "pm": "PM-20261226-009",
      "recordedStatus": "仓库设置已核实 · 记录",
      "firstLedgerCommit": "d15938db906bee19ba46484b1f213004b22fa610",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "历史开关",
          "sha": "d15938db906bee19ba46484b1f213004b22fa610"
        },
        {
          "role": "后续恢复",
          "sha": "e51e706ff24189f421a8b77af75d40d960af7143"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:17"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-012"
      ],
      "workingNotes": "仓库设置只按当期记录，未访问 GitHub。"
    },
    {
      "pm": "PM-20261226-010",
      "recordedStatus": "工作树隔离验证 · 首批尚未派工",
      "firstLedgerCommit": "e51e706ff24189f421a8b77af75d40d960af7143",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "分工与角色检查",
          "sha": "e51e706ff24189f421a8b77af75d40d960af7143"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:21"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-011",
        "DEC-012"
      ],
      "workingNotes": "首批尚未派工为任务当时状态，后续见 016、017。"
    },
    {
      "pm": "PM-20261226-011",
      "recordedStatus": "首版仅用 PowerTokens · 决策记录，待实施",
      "firstLedgerCommit": "54279f849afa355cbebf2e97b0388bf6e52c7b12",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "方案",
          "sha": "54279f849afa355cbebf2e97b0388bf6e52c7b12"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/03-AI智能创作/99-开发日志.md:13"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-005",
        "DEC-019"
      ],
      "workingNotes": "PowerTokens 唯一模型入口，待实施。"
    },
    {
      "pm": "PM-20261226-012",
      "recordedStatus": "接入路径已确认 · 决策记录，待实施",
      "firstLedgerCommit": "a9bffba5971264031c79cdf62210e02a23cbb952",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "方案",
          "sha": "a9bffba5971264031c79cdf62210e02a23cbb952"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/03-AI智能创作/99-开发日志.md:17"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-005"
      ],
      "workingNotes": "工作站直连，待实施。"
    },
    {
      "pm": "PM-20261226-013",
      "recordedStatus": "保留逐笔核验，令牌粒度由 014 调整",
      "firstLedgerCommit": "f8481789f19c1a6a93119a8550fd2155ebddabcf",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "曾确认",
          "sha": "f8481789f19c1a6a93119a8550fd2155ebddabcf"
        },
        {
          "role": "被取代",
          "sha": "d6d579cad68bb64998042b12faec3023915af9de"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/03-AI智能创作/99-开发日志.md:21"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-017"
      ],
      "workingNotes": "首轮确认原文可在 f848178 的 AI 阶段日志与交接复核。DEC-017 当时状态有误。"
    },
    {
      "pm": "PM-20261226-014",
      "recordedStatus": "24 小时有效，自动续期 · 决策记录，待实施",
      "firstLedgerCommit": "d6d579cad68bb64998042b12faec3023915af9de",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "后继方案",
          "sha": "d6d579cad68bb64998042b12faec3023915af9de"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/03-AI智能创作/99-开发日志.md:25"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-005",
        "DEC-017"
      ],
      "workingNotes": "24 小时工作站模型令牌，保留逐笔核验。"
    },
    {
      "pm": "PM-20261226-015",
      "recordedStatus": "设备事务、原单协议与验收同步，业务联调待执行",
      "firstLedgerCommit": "f11e30eaa3a4a7ab80be303b890b1b71ebe5dc7d",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "业务及协议",
          "sha": "f11e30eaa3a4a7ab80be303b890b1b71ebe5dc7d"
        },
        {
          "role": "开工前复验",
          "sha": "3c2e12acfd93ae480c6dc546899c493ca86306c4"
        }
      ],
      "recordedBases": [
        {
          "role": "变更前旧规则",
          "sha": "d6d579cad68bb64998042b12faec3023915af9de",
          "citedAt": [
            "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:15"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:29",
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:13"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-007"
      ],
      "workingNotes": "内部使用边界替代旧商业激活口径。"
    },
    {
      "pm": "PM-20261226-016",
      "recordedStatus": "查询原分配，受保护写入须再次核验。已集成并通过隔离复验，见派工状态",
      "firstLedgerCommit": "1815c16bc572695332d6662132f2f92c188b992d",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "任务提交",
          "sha": "f46c9e694c417ec191d206c8c92074fdeb9a8fe8"
        },
        {
          "role": "总控登记",
          "sha": "1815c16bc572695332d6662132f2f92c188b992d"
        },
        {
          "role": "合并",
          "sha": "d0ef7b4808c0f2d8ecc21252d61ee2140355f642"
        },
        {
          "role": "集成复验",
          "sha": "5b4aedbe6324c57a10d23fbb70da5565bd6460b9"
        }
      ],
      "recordedBases": [
        {
          "role": "A2、A3 共同派工基线",
          "sha": "3c2e12acfd93ae480c6dc546899c493ca86306c4",
          "citedAt": [
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:78",
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:82",
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:83",
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:84"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:21",
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:32"
      ],
      "taskFiles": [
        "docs/07-开发任务/并行任务/PM-20261226-016-交付报告.md",
        "docs/07-开发任务/并行任务/PM-20261226-016-任务书.md"
      ],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "A2 只读查询及写入重验。"
    },
    {
      "pm": "PM-20261226-017",
      "recordedStatus": "断线与转派后核对会话、原任务及长 UID。已集成并通过隔离复验，见派工状态",
      "firstLedgerCommit": "1815c16bc572695332d6662132f2f92c188b992d",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "任务提交",
          "sha": "dc5d081f5f96002a9e2c96766efc310b0dee7517"
        },
        {
          "role": "总控登记",
          "sha": "1815c16bc572695332d6662132f2f92c188b992d"
        },
        {
          "role": "合并",
          "sha": "4334c8cd7e8dd7dc3e47e4f7f3a143e92e2e1408"
        },
        {
          "role": "集成复验",
          "sha": "5b4aedbe6324c57a10d23fbb70da5565bd6460b9"
        }
      ],
      "recordedBases": [
        {
          "role": "A2、A3 共同派工基线",
          "sha": "3c2e12acfd93ae480c6dc546899c493ca86306c4",
          "citedAt": [
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:78",
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:82",
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:83",
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:84"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:21",
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:32"
      ],
      "taskFiles": [
        "docs/07-开发任务/并行任务/PM-20261226-017-交付报告.md",
        "docs/07-开发任务/并行任务/PM-20261226-017-任务书.md"
      ],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "A3 重连及原分配核对。"
    },
    {
      "pm": "PM-20261226-018",
      "recordedStatus": "已确认分工并同步方案、图稿与验收口径。第一阶段日志列出待验证条件，业务未接通",
      "firstLedgerCommit": "62d50cdd3ef235cf612292da16b5aa5820acbfe0",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "方案",
          "sha": "62d50cdd3ef235cf612292da16b5aa5820acbfe0"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:40"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-003",
        "DEC-004",
        "DEC-007",
        "DEC-008"
      ],
      "workingNotes": "工作站自主发现与直连。"
    },
    {
      "pm": "PM-20261226-019",
      "recordedStatus": "图 01 与源图已归档，已确认多 Key 能力，首版使用方式见 020",
      "firstLedgerCommit": "f3273a051be12d96bdfe113b02e2f71eadb490e6",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "图稿归档",
          "sha": "f3273a051be12d96bdfe113b02e2f71eadb490e6"
        },
        {
          "role": "多钥能力",
          "sha": "8e83d3c2cbbbf7e18920f5d09860a31bb45b4b40"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "台账、交接与图索引有迹可查，第一阶段日志从 018 跳至 020。"
    },
    {
      "pm": "PM-20261226-020",
      "recordedStatus": "已同步图 01、首阶段原稿和 T10。双机模拟与费用核对待实施",
      "firstLedgerCommit": "a874de02d70c4cf72a477036336342fcf18f8b5a",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "共用采集密钥",
          "sha": "a874de02d70c4cf72a477036336342fcf18f8b5a"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:47"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-004"
      ],
      "workingNotes": "首版使用规则，后续模拟见 A4，真实供应商待验。"
    },
    {
      "pm": "PM-20261226-021",
      "recordedStatus": "已完成源码与隔离复核。并行范围待确认，A4 未联调",
      "firstLedgerCommit": "cf418f3ac7921160580cd6484df98a05addd4a87",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "底座审计",
          "sha": "cf418f3ac7921160580cd6484df98a05addd4a87"
        }
      ],
      "recordedBases": [
        {
          "role": "底座复用审计对照基线",
          "sha": "a874de02d70c4cf72a477036336342fcf18f8b5a",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-collection-reuse.md:3"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:53"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-reuse.md"
      ],
      "decisionRecords": [
        "DEC-002",
        "DEC-018"
      ],
      "workingNotes": "A4 未联调为当时状态，后续见 029。"
    },
    {
      "pm": "PM-20261226-022",
      "recordedStatus": "五项规划已编制，协议待确认，未实施",
      "firstLedgerCommit": "30116936b85ab7995bf8df820fb27f49754dce40",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "规划",
          "sha": "30116936b85ab7995bf8df820fb27f49754dce40"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:59"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "增加 A4 清单与两份任务书草案。协议与派工后续见 023、024。"
    },
    {
      "pm": "PM-20261226-023",
      "recordedStatus": "已集成 7370ed47。见会话 4 交付，真实设备证明待验",
      "firstLedgerCommit": "30116936b85ab7995bf8df820fb27f49754dce40",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "初稿",
          "sha": "30116936b85ab7995bf8df820fb27f49754dce40"
        },
        {
          "role": "定版",
          "sha": "0937ec8ae8501ef4b0db394b61e2d6f7ce0310a8"
        },
        {
          "role": "派工",
          "sha": "ffdb065e79ff9677e14c6ef82921cd035dfa4267"
        },
        {
          "role": "共同契约",
          "sha": "a252a3a17dd5aeb199366c7105ebc777c478be7c"
        },
        {
          "role": "开发",
          "sha": "103392e6fb18e0b603a70fb91899d3e3420876c2"
        },
        {
          "role": "修正",
          "sha": "339d630bd52722915953facc12d10417cff92faf"
        },
        {
          "role": "初次集成",
          "sha": "a4c9007ca2de5fbcb1f4801c26b10727e39469f4"
        },
        {
          "role": "报告格式",
          "sha": "1beef09ee1681dd0c622538795305b3e8d079dcb"
        },
        {
          "role": "合并",
          "sha": "dd64a047e36cb4364a8034bf14b67adf0486a725"
        },
        {
          "role": "同号修正",
          "sha": "1f526a82dc341d2069188de3b28d7ea9afe32a3e"
        },
        {
          "role": "合并",
          "sha": "7370ed4776c8b32c110fcd397c3d26359552592e"
        },
        {
          "role": "复验",
          "sha": "7e60659734f622f6e9ab4744fad90c0079ec07d9"
        }
      ],
      "recordedBases": [
        {
          "role": "v1 派工",
          "sha": "0937ec8ae8501ef4b0db394b61e2d6f7ce0310a8",
          "citedAt": [
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:74"
          ]
        },
        {
          "role": "快进后的共同契约",
          "sha": "a252a3a17dd5aeb199366c7105ebc777c478be7c",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-collection-a4.md:9"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:88"
      ],
      "taskFiles": [
        "docs/07-开发任务/并行任务/PM-20261226-023-交付报告.md",
        "docs/07-开发任务/并行任务/PM-20261226-023-任务书.md"
      ],
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md",
        "docs/08-测试与验收/VER-20261227-creator-catalog.md"
      ],
      "decisionRecords": [],
      "workingNotes": "v1 为历史记录，续办 v2、v3、v4 分见次日 006、007、008。"
    },
    {
      "pm": "PM-20261226-024",
      "recordedStatus": "已集成 a867ed9e。见会话 5 交付，仅调试回环链路",
      "firstLedgerCommit": "30116936b85ab7995bf8df820fb27f49754dce40",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "初稿",
          "sha": "30116936b85ab7995bf8df820fb27f49754dce40"
        },
        {
          "role": "定版",
          "sha": "0937ec8ae8501ef4b0db394b61e2d6f7ce0310a8"
        },
        {
          "role": "派工",
          "sha": "ffdb065e79ff9677e14c6ef82921cd035dfa4267"
        },
        {
          "role": "共同契约",
          "sha": "a252a3a17dd5aeb199366c7105ebc777c478be7c"
        },
        {
          "role": "开发",
          "sha": "c14032641b6fe57d852a6543d1d019e2ce4dec88"
        },
        {
          "role": "修正",
          "sha": "d98e7df1922d74cf966a13069e315ccd454bcf5e"
        },
        {
          "role": "合并",
          "sha": "a867ed9effd60a557cdf8732f5b5641b8340ad8d"
        },
        {
          "role": "复验",
          "sha": "7e60659734f622f6e9ab4744fad90c0079ec07d9"
        }
      ],
      "recordedBases": [
        {
          "role": "v1 派工",
          "sha": "0937ec8ae8501ef4b0db394b61e2d6f7ce0310a8",
          "citedAt": [
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:74"
          ]
        },
        {
          "role": "快进后的共同契约",
          "sha": "a252a3a17dd5aeb199366c7105ebc777c478be7c",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-collection-a4.md:9"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:88"
      ],
      "taskFiles": [
        "docs/07-开发任务/并行任务/PM-20261226-024-交付报告.md",
        "docs/07-开发任务/并行任务/PM-20261226-024-任务书.md"
      ],
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md",
        "docs/08-测试与验收/VER-20261227-creator-catalog.md"
      ],
      "decisionRecords": [],
      "workingNotes": "v1 为历史记录，续办 v2、v3、v4 分见次日 006、007、008。"
    },
    {
      "pm": "PM-20261226-025",
      "recordedStatus": "已确认并更新规划。023、024 对应会话 4、5，T02 待验",
      "firstLedgerCommit": "8acb09a0795a89dd7e49f45dc1f85914da666da6",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "规则与编号",
          "sha": "8acb09a0795a89dd7e49f45dc1f85914da666da6"
        },
        {
          "role": "规划排版",
          "sha": "2d6bcce9961f6ef3d95dc22355daef1d246b1a24"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:64"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-008",
        "DEC-011"
      ],
      "workingNotes": "全局会话递增，三个入口仍须分别验收。"
    },
    {
      "pm": "PM-20261226-026",
      "recordedStatus": "已确认正常成功计预计费用、定期核对账号账单、异常保留预留。模拟分项已验，真实场景待验",
      "firstLedgerCommit": "49d898bc1e50a74b10b0bf8809290fdaa4fce95c",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "费用方案",
          "sha": "49d898bc1e50a74b10b0bf8809290fdaa4fce95c"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:69"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-009"
      ],
      "workingNotes": "异常重发规则由 027 调整。"
    },
    {
      "pm": "PM-20261226-027",
      "recordedStatus": "已确认先核对再限次限额补发，参数见 PM-028。模拟分项已验，真实场景待验",
      "firstLedgerCommit": "a46417ab3da2ea7bc869a286f7173dbb533f5cf0",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "恢复方案",
          "sha": "a46417ab3da2ea7bc869a286f7173dbb533f5cf0"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:74"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-010"
      ],
      "workingNotes": "限制参数由 028 明确。"
    },
    {
      "pm": "PM-20261226-028",
      "recordedStatus": "已实现并通过隔离复验，真实计费待验",
      "firstLedgerCommit": "36e7b7cb2b5bab6ce1a0b18068c6207c328487ea",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "额度与许可",
          "sha": "36e7b7cb2b5bab6ce1a0b18068c6207c328487ea"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:79"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-010"
      ],
      "workingNotes": "双端分项通过，后续在 A4 中复验，真实费用待验。"
    },
    {
      "pm": "PM-20261226-029",
      "recordedStatus": "两端契约已对齐，先 023 后 024 集成。十组隔离验证通过，已授权回收并留证",
      "firstLedgerCommit": "7e60659734f622f6e9ab4744fad90c0079ec07d9",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "隔离联调及台账",
          "sha": "7e60659734f622f6e9ab4744fad90c0079ec07d9"
        },
        {
          "role": "Windows测试修复",
          "sha": "f256ec81dc54041b3267d26d5a4be5222fb38344"
        }
      ],
      "recordedBases": [
        {
          "role": "共同契约",
          "sha": "a252a3a17dd5aeb199366c7105ebc777c478be7c",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-collection-a4.md:9"
          ]
        },
        {
          "role": "A4 同号恢复修正后的集成基线",
          "sha": "7370ed4776c8b32c110fcd397c3d26359552592e",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-collection-a4.md:15"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:96"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-007",
        "DEC-009",
        "DEC-010"
      ],
      "workingNotes": "A4 先有 10 组 31 例，次日增加协同恢复到 37 例。联调记录跨午夜入库，编号仍沿用原任务。"
    },
    {
      "pm": "PM-20261227-001",
      "recordedStatus": "讨论稿 v0.1，未派工",
      "firstLedgerCommit": "7e60659734f622f6e9ab4744fad90c0079ec07d9",
      "basisLimit": "两份任务书均为预留草案，未指定派工基线。",
      "gitTrace": [
        {
          "role": "草案",
          "sha": "7e60659734f622f6e9ab4744fad90c0079ec07d9"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [
        "docs/07-开发任务/并行任务/PM-20261227-001-任务书.md"
      ],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "仅 v0.1，未派工。7370ed4 只作工程参考，无派工基线及交付。"
    },
    {
      "pm": "PM-20261227-002",
      "recordedStatus": "讨论稿 v0.1，未派工",
      "firstLedgerCommit": "7e60659734f622f6e9ab4744fad90c0079ec07d9",
      "basisLimit": "两份任务书均为预留草案，未指定派工基线。",
      "gitTrace": [
        {
          "role": "草案",
          "sha": "7e60659734f622f6e9ab4744fad90c0079ec07d9"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [
        "docs/07-开发任务/并行任务/PM-20261227-002-任务书.md"
      ],
      "verification": [],
      "decisionRecords": [],
      "workingNotes": "仅 v0.1，未派工。7370ed4 只作工程参考，无派工基线及交付。"
    },
    {
      "pm": "PM-20261227-003",
      "recordedStatus": "A4-11 隔离验证 · 真实接入待验",
      "firstLedgerCommit": "eada30dc89ec05bef4b7a254f2144f666d12ec5c",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "协同恢复及热加载",
          "sha": "eada30dc89ec05bef4b7a254f2144f666d12ec5c"
        }
      ],
      "recordedBases": [
        {
          "role": "复验基线",
          "sha": "f256ec81dc54041b3267d26d5a4be5222fb38344",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-collection-a4.md:76"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:103"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-003",
        "DEC-014"
      ],
      "workingNotes": "A4-11，原始本机 commit 文件所在目录使用了旧号 PM-20261226-030，按提交归回本条。"
    },
    {
      "pm": "PM-20261227-004",
      "recordedStatus": "窗口与隔离联调 · 正式接入待验",
      "firstLedgerCommit": "03227464dbff7c06d48a53d100d0c82d2e9d3ad7",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "原生热加载与调试管理台",
          "sha": "03227464dbff7c06d48a53d100d0c82d2e9d3ad7"
        }
      ],
      "recordedBases": [
        {
          "role": "复验基线",
          "sha": "eada30dc89ec05bef4b7a254f2144f666d12ec5c",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-collection-a4.md:88"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:107"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-014"
      ],
      "workingNotes": null
    },
    {
      "pm": "PM-20261227-005",
      "recordedStatus": "双端视图与字形 · 隔离验证通过",
      "firstLedgerCommit": "ec2e16f00966ec7afd323791047c17129b998774",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "导航及离线字体",
          "sha": "ec2e16f00966ec7afd323791047c17129b998774"
        }
      ],
      "recordedBases": [
        {
          "role": "复验基线",
          "sha": "03227464dbff7c06d48a53d100d0c82d2e9d3ad7",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-collection-a4.md:99"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:111"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [],
      "workingNotes": "VER 有两端字体核对，DEC-014 未关联该条。"
    },
    {
      "pm": "PM-20261227-006",
      "recordedStatus": "十项复核 · 隔离通过，真实业务待验",
      "firstLedgerCommit": "69df5de0befa4bfe99acfc1d73fea78519006cbf",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "v2派工",
          "sha": "b8c26f7bbb00e8208b73623d0d078f3a0edeaa26"
        },
        {
          "role": "总控代理",
          "sha": "6bbf25556b07ecd975dd0d18ef90c99f3523a16d"
        },
        {
          "role": "服务端",
          "sha": "53124f13aed9b971b67736a68c19bf2f1d88a986"
        },
        {
          "role": "服务端合并",
          "sha": "5faffc9ede522246b9cc76125159647e80907ca9"
        },
        {
          "role": "桌面",
          "sha": "46e9387bb34d6d0063a70d7eb5779794b73c78dd"
        },
        {
          "role": "桌面合并",
          "sha": "d21c5c7a7937e1b7d55710581e97fe1f5f607e0b"
        },
        {
          "role": "复验",
          "sha": "69df5de0befa4bfe99acfc1d73fea78519006cbf"
        }
      ],
      "recordedBases": [
        {
          "role": "v2 共同派工基线",
          "sha": "b8c26f7bbb00e8208b73623d0d078f3a0edeaa26",
          "citedAt": [
            "docs/07-开发任务/01-并行任务状态与依赖清单.md:5"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:115"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-003",
        "DEC-014"
      ],
      "workingNotes": "023、024 续办 v2。69df5de 的 Windows Actions 失败记录见随后 007，不能由隔离通过推断线上通过。"
    },
    {
      "pm": "PM-20261227-007",
      "recordedStatus": "分组与路由复验",
      "firstLedgerCommit": "410a562503c14b5ff9037a1a93d05bef0897e753",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "v3分工",
          "sha": "d98dc59a2bc94edc0606631403ad4c357d7b4b03"
        },
        {
          "role": "服务端直接集成",
          "sha": "63c5368a5a61c64043dbb436b64e9a96b35ab138"
        },
        {
          "role": "桌面直接集成",
          "sha": "d4670db037390f55d7627575da4afb2df021de76"
        },
        {
          "role": "总控复验",
          "sha": "410a562503c14b5ff9037a1a93d05bef0897e753"
        }
      ],
      "recordedBases": [
        {
          "role": "v3 共同基线",
          "sha": "69df5de0befa4bfe99acfc1d73fea78519006cbf",
          "citedAt": [
            "docs/08-测试与验收/VER-20261226-collection-a4.md:135",
            "docs/08-测试与验收/VER-20261226-collection-a4.md:138",
            "docs/08-测试与验收/VER-20261226-collection-a4.md:143"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:119"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-014"
      ],
      "workingNotes": "v3 按差异直接集成，两端各四个实现文件及一份报告，没有任务分支合并提交。"
    },
    {
      "pm": "PM-20261227-008",
      "recordedStatus": "03 · 方式二 · 已集成，实单待验",
      "firstLedgerCommit": "abd0e14824322a1e0b552940c86a8f011344aec6",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "范围",
          "sha": "abd0e14824322a1e0b552940c86a8f011344aec6"
        },
        {
          "role": "v4共用样例",
          "sha": "1fc51f6c23d56308c99123584fa43e8ddfbd1b0d"
        },
        {
          "role": "总控登记",
          "sha": "ced167f0b26d4624095024116e8445a6480fda74"
        },
        {
          "role": "服务端首交",
          "sha": "62e080530b6dc17eb34b4374f61e0537f188bbee"
        },
        {
          "role": "桌面首交",
          "sha": "9f202f643741401a87fce4da12595ecab8e96566"
        },
        {
          "role": "服务端整改",
          "sha": "8f489e8e5b95c1a0334549ac79cecdf5aec880eb"
        },
        {
          "role": "桌面整改",
          "sha": "39e2b2c225941ac0633e582f26c56574f59621aa"
        },
        {
          "role": "服务端合并",
          "sha": "808d0ce8424da2ca9fb93eae5e3fe1c5b647bb3d"
        },
        {
          "role": "桌面合并",
          "sha": "c4de8244c29e19af4f6aaac3164252c9bb6e86c1"
        },
        {
          "role": "共用代理联调",
          "sha": "403b66c028eb4bfeb4297d5b25740dd67fb4f899"
        },
        {
          "role": "Tauri复验记录",
          "sha": "47c6a0647bb07d1a9e7445048ac5de05b5f93ca2"
        }
      ],
      "recordedBases": [
        {
          "role": "初始范围",
          "sha": "410a562503c14b5ff9037a1a93d05bef0897e753",
          "citedAt": [
            "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:125"
          ]
        },
        {
          "role": "v4 共同派工",
          "sha": "1fc51f6c23d56308c99123584fa43e8ddfbd1b0d",
          "citedAt": [
            "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:129"
          ]
        },
        {
          "role": "总控组合复核",
          "sha": "ced167f0b26d4624095024116e8445a6480fda74",
          "citedAt": [
            "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:133"
          ]
        },
        {
          "role": "Tauri 实机调试复核",
          "sha": "403b66c028eb4bfeb4297d5b25740dd67fb4f899",
          "citedAt": [
            "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:139"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:123"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261227-creator-catalog.md"
      ],
      "decisionRecords": [
        "DEC-008",
        "DEC-011"
      ],
      "workingNotes": "主页导入方式二的隔离演示，七项整改复验，真实供应商与整项业务未验。"
    },
    {
      "pm": "PM-20261228-001",
      "recordedStatus": "已归档图 05，汇总清单、验收与四批强化。无新增业务派工",
      "firstLedgerCommit": "02140823c8bd3ebcd43354c474f36caea1c1e751",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "进度与架构",
          "sha": "02140823c8bd3ebcd43354c474f36caea1c1e751"
        }
      ],
      "recordedBases": [
        {
          "role": "业务基线",
          "sha": "47c6a0647bb07d1a9e7445048ac5de05b5f93ca2",
          "citedAt": [
            "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:39"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:36"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-001",
        "DEC-013",
        "DEC-015",
        "DEC-019",
        "DEC-020"
      ],
      "workingNotes": "四批强化与 31 项逻辑职责，不产生新派工。"
    },
    {
      "pm": "PM-20261228-002",
      "recordedStatus": "隔离拒绝与两条事务回滚通过。两处跨模块直写待整改，未派工",
      "firstLedgerCommit": "a781a6c13733edb443442a8beeee18d46ddb2478",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "审计与工程脚本",
          "sha": "a781a6c13733edb443442a8beeee18d46ddb2478"
        }
      ],
      "recordedBases": [
        {
          "role": "业务对照基线",
          "sha": "02140823c8bd3ebcd43354c474f36caea1c1e751",
          "citedAt": [
            "docs/08-测试与验收/VER-20261228-postiz-boundaries.md:3"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:43"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261228-postiz-boundaries.md"
      ],
      "decisionRecords": [
        "DEC-001",
        "DEC-002",
        "DEC-013"
      ],
      "workingNotes": "仅完成 1.01 审计和 1.02 规范及回滚验证，两处直写仍待改。"
    },
    {
      "pm": "PM-20261228-003",
      "recordedStatus": "入口已整理。待 1.01–1.08 全部完成后由总控补图并复验",
      "firstLedgerCommit": "044d4d2e112bcb79fd65c725e25e1ec25c8e72b5",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "收尾条件",
          "sha": "044d4d2e112bcb79fd65c725e25e1ec25c8e72b5"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:47"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-013"
      ],
      "workingNotes": "旧图与索引已更新，待八项完成后依据实测补图。"
    },
    {
      "pm": "PM-20261228-004",
      "recordedStatus": "倾向方案 C，首次申请由管理员批准。待确认，未派工",
      "firstLedgerCommit": "04b44e4c9dc3598b3ecb7a26d9a8efb77cfc8b33",
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "gitTrace": [
        {
          "role": "配对讨论",
          "sha": "04b44e4c9dc3598b3ecb7a26d9a8efb77cfc8b33"
        }
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:141"
      ],
      "taskFiles": [],
      "verification": [],
      "decisionRecords": [
        "DEC-006"
      ],
      "workingNotes": "方案 C 待确认，没有业务开发交付。"
    },
    {
      "pm": "PM-20261228-005",
      "recordedStatus": "四批文档整理完成 · 离线与 Windows 复验 · 无新增业务验收",
      "firstLedgerCommit": "d37f7b100a589c778443f59d5bce59e0d584358e",
      "basisLimit": null,
      "gitTrace": [
        {
          "role": "中心与归档",
          "sha": "d37f7b100a589c778443f59d5bce59e0d584358e"
        },
        {
          "role": "格式复核",
          "sha": "20b5d6c7e2d39cf39c4d42676d99744dad90b91e"
        },
        {
          "role": "测试与历史导航",
          "sha": "635acacc77db3822f7b441eb33b15a326b452837"
        }
      ],
      "recordedBases": [
        {
          "role": "目录整理对照基线",
          "sha": "04b44e4c9dc3598b3ecb7a26d9a8efb77cfc8b33",
          "citedAt": [
            "docs/08-测试与验收/VER-20261228-documentation.md:3"
          ]
        }
      ],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:51"
      ],
      "taskFiles": [],
      "verification": [
        "docs/08-测试与验收/VER-20261228-documentation.md"
      ],
      "decisionRecords": [
        "DEC-016"
      ],
      "workingNotes": "四批文档整理。最终 CI 为本机已归档回执，不将未提交的 006 混入。"
    }
  ],
  "top": [
    "DATA-001",
    "BUG-001",
    "BUG-002",
    "PERF-001",
    "BUG-003",
    "BUG-004",
    "BUG-005",
    "BUG-006",
    "BUG-007",
    "BUG-008"
  ],
  "cases": [
    {
      "id": "T01",
      "name": "同机并发登记与设备隔离",
      "stages": [
        "01"
      ],
      "list": "01-01",
      "status": "待执行"
    },
    {
      "id": "T02",
      "name": "四种方式同时发现",
      "stages": [
        "01"
      ],
      "list": "01-03",
      "status": "待执行"
    },
    {
      "id": "T03",
      "name": "同名异人和标识缺失",
      "stages": [
        "01"
      ],
      "list": "01-03",
      "status": "待执行"
    },
    {
      "id": "T04",
      "name": "长整数丢失精度",
      "stages": [
        "01"
      ],
      "list": "01-02",
      "status": "待执行"
    },
    {
      "id": "T05",
      "name": "换机后旧任务复活",
      "stages": [
        "01"
      ],
      "list": "01-01",
      "status": "待执行"
    },
    {
      "id": "T06",
      "name": "平台剧误筛",
      "stages": [
        "01"
      ],
      "list": "01-03",
      "status": "待执行"
    },
    {
      "id": "T07",
      "name": "低流量误淘汰",
      "stages": [
        "01"
      ],
      "list": "01-03",
      "status": "待执行"
    },
    {
      "id": "T08",
      "name": "目录分页死循环",
      "stages": [
        "01"
      ],
      "list": "01-03",
      "status": "待执行"
    },
    {
      "id": "T09",
      "name": "续读和付费混淆",
      "stages": [
        "01"
      ],
      "list": "01-02",
      "status": "待执行"
    },
    {
      "id": "T10",
      "name": "账号或接口异常",
      "stages": [
        "01"
      ],
      "list": "01-03",
      "status": "待执行"
    },
    {
      "id": "T11",
      "name": "发现任务失控",
      "stages": [
        "01"
      ],
      "list": "01-03",
      "status": "待执行"
    },
    {
      "id": "T12",
      "name": "排除名单和标记",
      "stages": [
        "01"
      ],
      "list": "01-03",
      "status": "待执行"
    },
    {
      "id": "T13",
      "name": "半自动被绕过",
      "stages": [
        "01"
      ],
      "list": "01-04",
      "status": "待执行"
    },
    {
      "id": "T14",
      "name": "占住唯一博主名额",
      "stages": [
        "01",
        "02"
      ],
      "list": "01-04",
      "status": "待执行"
    },
    {
      "id": "T15",
      "name": "退回后派单循环",
      "stages": [
        "01"
      ],
      "list": "01-04",
      "status": "待执行"
    },
    {
      "id": "T16",
      "name": "跨批和限额",
      "stages": [
        "01",
        "02"
      ],
      "list": "01-04",
      "status": "待执行"
    },
    {
      "id": "T17",
      "name": "断线和单集错误混淆",
      "stages": [
        "01",
        "02"
      ],
      "list": "01-04",
      "status": "待执行"
    },
    {
      "id": "T18",
      "name": "地址过期或权限撤销",
      "stages": [
        "01"
      ],
      "list": "01-04",
      "status": "待执行"
    },
    {
      "id": "T19",
      "name": "断点文件错接",
      "stages": [
        "01"
      ],
      "list": "01-04",
      "status": "待执行"
    },
    {
      "id": "T20",
      "name": "磁盘争用和迁移",
      "stages": [
        "01",
        "02"
      ],
      "list": "01-04",
      "status": "待执行"
    },
    {
      "id": "T21",
      "name": "弱线索导致错拼",
      "stages": [
        "02"
      ],
      "list": "02-01",
      "status": "待执行"
    },
    {
      "id": "T22",
      "name": "剧名漏命中",
      "stages": [
        "02"
      ],
      "list": "02-01",
      "status": "待执行"
    },
    {
      "id": "T23",
      "name": "到期前后边界",
      "stages": [
        "02"
      ],
      "list": "02-01",
      "status": "待执行"
    },
    {
      "id": "T24",
      "name": "热榜先发现新集",
      "stages": [
        "01",
        "02"
      ],
      "list": "02-01",
      "status": "待执行"
    },
    {
      "id": "T25",
      "name": "缺集和结局混淆",
      "stages": [
        "02"
      ],
      "list": "02-01",
      "status": "待执行"
    },
    {
      "id": "T26",
      "name": "同参数音频倒退",
      "stages": [
        "02"
      ],
      "list": "02-02",
      "status": "待执行"
    },
    {
      "id": "T27",
      "name": "数量时长都相同的错拼",
      "stages": [
        "02"
      ],
      "list": "02-02",
      "status": "待执行"
    },
    {
      "id": "T28",
      "name": "画幅与音轨变化",
      "stages": [
        "02"
      ],
      "list": "02-02",
      "status": "待执行"
    },
    {
      "id": "T29",
      "name": "重合成死循环",
      "stages": [
        "02"
      ],
      "list": "02-02",
      "status": "待执行"
    },
    {
      "id": "T30",
      "name": "无匹配中文频道",
      "stages": [
        "03"
      ],
      "list": "03-01",
      "status": "待执行"
    },
    {
      "id": "T31",
      "name": "AI 结果不明",
      "stages": [
        "03"
      ],
      "list": "03-01",
      "status": "待执行"
    },
    {
      "id": "T32",
      "name": "素材自动审核与重做",
      "stages": [
        "03"
      ],
      "list": "03-02",
      "status": "待执行"
    },
    {
      "id": "T33",
      "name": "水印与许可",
      "stages": [
        "01",
        "02",
        "03",
        "04"
      ],
      "list": "04-01",
      "status": "待执行"
    },
    {
      "id": "T34",
      "name": "旧回执晚到",
      "stages": [
        "02",
        "03",
        "04"
      ],
      "list": "04-01",
      "status": "待执行"
    },
    {
      "id": "T35",
      "name": "部分文件或回执丢失",
      "stages": [
        "01",
        "03",
        "04"
      ],
      "list": "04-01",
      "status": "待执行"
    },
    {
      "id": "T36",
      "name": "共享文件与变名",
      "stages": [
        "01",
        "03",
        "04"
      ],
      "list": "04-01",
      "status": "待执行"
    },
    {
      "id": "T37",
      "name": "一剧一频道与许可争用",
      "stages": [
        "01",
        "03",
        "04",
        "05"
      ],
      "list": "04-02",
      "status": "待执行"
    },
    {
      "id": "T38",
      "name": "视频已上传但封面失败",
      "stages": [
        "01",
        "03",
        "04",
        "06"
      ],
      "list": "06-01",
      "status": "待执行"
    },
    {
      "id": "T39",
      "name": "七项分类与组合筛选",
      "stages": [
        "04"
      ],
      "list": "04-02",
      "status": "待执行"
    },
    {
      "id": "T40",
      "name": "跨频道选剧与发布状态",
      "stages": [
        "04"
      ],
      "list": "04-02",
      "status": "待执行"
    },
    {
      "id": "T41",
      "name": "取消排期与上传恢复",
      "stages": [
        "04",
        "05"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T42",
      "name": "从发布核验起算 1 小时",
      "stages": [
        "04",
        "06"
      ],
      "list": "04-03",
      "status": "待执行"
    },
    {
      "id": "T43",
      "name": "成片清理与长期保留",
      "stages": [
        "04",
        "06"
      ],
      "list": "04-03",
      "status": "待执行"
    },
    {
      "id": "T44",
      "name": "共享片库时跨运营人员排期防重",
      "stages": [
        "05"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T45",
      "name": "频道权限与采集工作站分开核验",
      "stages": [
        "05"
      ],
      "list": "05-01",
      "status": "待执行"
    },
    {
      "id": "T46",
      "name": "运营人员自行登录和授权频道",
      "stages": [
        "05"
      ],
      "list": "05-01",
      "status": "待执行"
    },
    {
      "id": "T47",
      "name": "授权失败、重复绑定与错选频道",
      "stages": [
        "05"
      ],
      "list": "05-01",
      "status": "待执行"
    },
    {
      "id": "T48",
      "name": "运营账号由本矩阵管理员创建",
      "stages": [
        "05"
      ],
      "list": "05-01",
      "status": "待执行"
    },
    {
      "id": "T49",
      "name": "首次改密前限制业务访问",
      "stages": [
        "05"
      ],
      "list": "05-01",
      "status": "待执行"
    },
    {
      "id": "T50",
      "name": "更换频道负责人，保留矩阵记录",
      "stages": [
        "05"
      ],
      "list": "05-01",
      "status": "待执行"
    },
    {
      "id": "T51",
      "name": "交接时独立核验原频道授权",
      "stages": [
        "05"
      ],
      "list": "05-01",
      "status": "待执行"
    },
    {
      "id": "T52",
      "name": "频道分组与权限隔离",
      "stages": [
        "05"
      ],
      "list": "05-02",
      "status": "待执行"
    },
    {
      "id": "T53",
      "name": "按组批量设置时复核频道范围",
      "stages": [
        "05"
      ],
      "list": "05-02",
      "status": "待执行"
    },
    {
      "id": "T54",
      "name": "新频道自动继承，独立设置可恢复",
      "stages": [
        "05"
      ],
      "list": "05-02",
      "status": "待执行"
    },
    {
      "id": "T55",
      "name": "区分分组默认值与选中频道的批量修改",
      "stages": [
        "05"
      ],
      "list": "05-02",
      "status": "待执行"
    },
    {
      "id": "T56",
      "name": "移出频道或删组后保留生效值",
      "stages": [
        "05"
      ],
      "list": "05-02",
      "status": "待执行"
    },
    {
      "id": "T57",
      "name": "直接转组与并发转组",
      "stages": [
        "05"
      ],
      "list": "05-02",
      "status": "待执行"
    },
    {
      "id": "T58",
      "name": "均匀排期与独立固定时间",
      "stages": [
        "05"
      ],
      "list": "05-02",
      "status": "待执行"
    },
    {
      "id": "T59",
      "name": "频道时区与每日名额",
      "stages": [
        "05"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T60",
      "name": "错过三部，次日优先补排",
      "stages": [
        "05"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T61",
      "name": "恢复前核对平台和原视频",
      "stages": [
        "05"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T62",
      "name": "当天有空位与并发恢复",
      "stages": [
        "05"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T63",
      "name": "按公开时刻提前 180 分钟",
      "stages": [
        "05",
        "06"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T64",
      "name": "核验素材后交给 YouTube 定时",
      "stages": [
        "05",
        "06"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T65",
      "name": "临近时段补排与超时顺延",
      "stages": [
        "05",
        "06"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T66",
      "name": "平台按时公开，服务恢复后核验",
      "stages": [
        "05",
        "06"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T67",
      "name": "普通暂停保留已设定时",
      "stages": [
        "05"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T68",
      "name": "紧急暂停逐条撤销",
      "stages": [
        "05",
        "06"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T69",
      "name": "部分撤销失败和结果不明",
      "stages": [
        "05",
        "06"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T70",
      "name": "暂停与平台回执同时发生",
      "stages": [
        "05",
        "06"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T71",
      "name": "恢复后复用原视频",
      "stages": [
        "05",
        "06"
      ],
      "list": "05-03",
      "status": "待执行"
    },
    {
      "id": "T72",
      "name": "四种视图和链接定位",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T73",
      "name": "跨时区与频道权限",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T74",
      "name": "空档新建与草稿",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T75",
      "name": "按目标格改期与提前上传",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T76",
      "name": "名额、冲突与并发改期",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T77",
      "name": "已定时视频改期与回读",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T78",
      "name": "已发布卡片与防重",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T79",
      "name": "目标 5 部，符合条件仅 3 部",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T80",
      "name": "零匹配时不放宽选剧条件",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T81",
      "name": "区分片源不足与原单顺延",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T82",
      "name": "三频道轮流分配与重启",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T83",
      "name": "跳过不能接收的频道",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T84",
      "name": "改造自动查空位",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T85",
      "name": "长剧入库与单次上传",
      "stages": [
        "04",
        "05",
        "06"
      ],
      "list": "06-01",
      "status": "待执行"
    },
    {
      "id": "T86",
      "name": "区分发布通知与公开核验",
      "stages": [
        "04",
        "05",
        "06"
      ],
      "list": "06-02",
      "status": "待执行"
    },
    {
      "id": "T87",
      "name": "按入库时间选前 5 部",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T88",
      "name": "先补原单，再轮流选最早的合格剧",
      "stages": [
        "05"
      ],
      "list": "05-04",
      "status": "待执行"
    },
    {
      "id": "T89",
      "name": "从平台确认的断点续传",
      "stages": [
        "06"
      ],
      "list": "06-01",
      "status": "待执行"
    },
    {
      "id": "T90",
      "name": "默认配置下同一发布单最多自动重试 3 次",
      "stages": [
        "06"
      ],
      "list": "06-01",
      "status": "待执行"
    },
    {
      "id": "T91",
      "name": "末段回执丢失时先查原单",
      "stages": [
        "06"
      ],
      "list": "06-01",
      "status": "待执行"
    },
    {
      "id": "T92",
      "name": "智能体查回原单的完成凭证",
      "stages": [
        "06"
      ],
      "list": "06-01",
      "status": "待执行"
    },
    {
      "id": "T93",
      "name": "相似视频和空结果转人工",
      "stages": [
        "06"
      ],
      "list": "06-01",
      "status": "待执行"
    },
    {
      "id": "T94",
      "name": "转人工后收到迟到回执",
      "stages": [
        "06"
      ],
      "list": "06-01",
      "status": "待执行"
    },
    {
      "id": "T95",
      "name": "仅重试设置同一张封面",
      "stages": [
        "06"
      ],
      "list": "06-02",
      "status": "待执行"
    },
    {
      "id": "T96",
      "name": "自动封面按原计划发布",
      "stages": [
        "06"
      ],
      "list": "06-02",
      "status": "待执行"
    },
    {
      "id": "T97",
      "name": "识别回执丢失与限制",
      "stages": [
        "06"
      ],
      "list": "06-02",
      "status": "待执行"
    },
    {
      "id": "T98",
      "name": "自动封面与成片保留",
      "stages": [
        "04",
        "06"
      ],
      "list": "06-02",
      "status": "待执行"
    },
    {
      "id": "T99",
      "name": "区分处理失败与未知结果",
      "stages": [
        "06"
      ],
      "list": "06-02",
      "status": "待执行"
    },
    {
      "id": "T100",
      "name": "保留异常原剧和诊断记录",
      "stages": [
        "04",
        "06"
      ],
      "list": "06-02",
      "status": "待执行"
    },
    {
      "id": "T101",
      "name": "同一失败单只补选一次",
      "stages": [
        "06"
      ],
      "list": "06-02",
      "status": "待执行"
    },
    {
      "id": "T102",
      "name": "补选名额与时段保护",
      "stages": [
        "06"
      ],
      "list": "06-02",
      "status": "待执行"
    },
    {
      "id": "T103",
      "name": "六项设置与权限隔离",
      "stages": [
        "05",
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    },
    {
      "id": "T104",
      "name": "提前量与每日数量分别生效",
      "stages": [
        "05",
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    },
    {
      "id": "T105",
      "name": "按发布单保留续传上限",
      "stages": [
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    },
    {
      "id": "T106",
      "name": "多执行端共用并发名额",
      "stages": [
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    },
    {
      "id": "T107",
      "name": "运行中调低、调高与暂停",
      "stages": [
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    },
    {
      "id": "T108",
      "name": "切换队列顺序与断线核对",
      "stages": [
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    },
    {
      "id": "T109",
      "name": "矩阵与频道通知隔离",
      "stages": [
        "05",
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    },
    {
      "id": "T110",
      "name": "频道交接与旧页面",
      "stages": [
        "05",
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    },
    {
      "id": "T111",
      "name": "个人未读与待处理分开",
      "stages": [
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    },
    {
      "id": "T112",
      "name": "应提醒的异常与重复消息",
      "stages": [
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    },
    {
      "id": "T113",
      "name": "站内通知失败独立恢复",
      "stages": [
        "06"
      ],
      "list": "06-03",
      "status": "待执行"
    }
  ],
  "lists": [
    {
      "id": "00-01",
      "name": "隔离环境与测试数据",
      "status": "已有基础",
      "total": 4,
      "checked": 0
    },
    {
      "id": "00-02",
      "name": "传输与工作流恢复",
      "status": "研究验证",
      "total": 4,
      "checked": 0
    },
    {
      "id": "00-03",
      "name": "六阶段联调与试点",
      "status": "未实施",
      "total": 4,
      "checked": 0
    },
    {
      "id": "01-01",
      "name": "工作站登记与任务分配",
      "status": "部分验证",
      "total": 9,
      "checked": 4
    },
    {
      "id": "01-02",
      "name": "作品标识与付费原单",
      "status": "部分验证",
      "total": 15,
      "checked": 3
    },
    {
      "id": "01-03",
      "name": "博主发现与目录增量",
      "status": "部分验证",
      "total": 12,
      "checked": 4
    },
    {
      "id": "01-04",
      "name": "归属与分集下载",
      "status": "未实施",
      "total": 5,
      "checked": 0
    },
    {
      "id": "01-05",
      "name": "A 批次联调与验收",
      "status": "部分验证",
      "total": 11,
      "checked": 10
    },
    {
      "id": "02-01",
      "name": "分剧补集与完结判断",
      "status": "未实施",
      "total": 4,
      "checked": 0
    },
    {
      "id": "02-02",
      "name": "视频合成与独立质检",
      "status": "研究验证",
      "total": 4,
      "checked": 0
    },
    {
      "id": "03-01",
      "name": "候选频道与中文创作",
      "status": "未实施",
      "total": 10,
      "checked": 0
    },
    {
      "id": "03-02",
      "name": "素材审核与局部重做",
      "status": "未实施",
      "total": 3,
      "checked": 0
    },
    {
      "id": "04-01",
      "name": "同版交付与入库回执",
      "status": "未实施",
      "total": 4,
      "checked": 0
    },
    {
      "id": "04-02",
      "name": "片库筛选与频道占用",
      "status": "未实施",
      "total": 3,
      "checked": 0
    },
    {
      "id": "04-03",
      "name": "公开核验与云端清理",
      "status": "未实施",
      "total": 3,
      "checked": 0
    },
    {
      "id": "05-01",
      "name": "成员权限与频道授权",
      "status": "已有基础",
      "total": 3,
      "checked": 0
    },
    {
      "id": "05-02",
      "name": "频道分组与配置继承",
      "status": "未实施",
      "total": 3,
      "checked": 0
    },
    {
      "id": "05-03",
      "name": "排期事务与定时撤销",
      "status": "未实施",
      "total": 4,
      "checked": 0
    },
    {
      "id": "05-04",
      "name": "运营日历与自动轮排",
      "status": "已有基础",
      "total": 3,
      "checked": 0
    },
    {
      "id": "06-01",
      "name": "分段上传与原单恢复",
      "status": "未实施",
      "total": 4,
      "checked": 0
    },
    {
      "id": "06-02",
      "name": "封面处理与发布核验",
      "status": "未实施",
      "total": 3,
      "checked": 0
    },
    {
      "id": "06-03",
      "name": "并发调度与站内通知",
      "status": "已有基础",
      "total": 4,
      "checked": 0
    }
  ]
};
