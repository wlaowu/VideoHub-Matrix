globalThis.VHIndex = {
  "batches": [
    {
      "id": "PM-20261228-006",
      "commit": "635acacc77db3822f7b441eb33b15a326b452837",
      "version": "VideoHub Matrix 3.0",
      "client": "3.0.0-dev.1",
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
      ],
      "start": "2026-12-28T22:19:56+08:00",
      "end": "2026-12-29T01:12:56+08:00",
      "summary": "架构分工可以继续沿用。采集隔离流程有可复验证据，付费与无人值守恢复仍需修正。",
      "headline": "先核实采集费用与恢复条件",
      "firstLabel": "从余额预留开始",
      "gate": "真实计费前需解决",
      "href": "08-测试与验收/阶段审计/PM-20261228-006/index.html",
      "modules": 31,
      "tests": 24,
      "proof": {
        "运行复现": 33,
        "源码或文档对照": 9,
        "待定规则": 8
      }
    }
  ],
  "issues": [
    {
      "batch": "PM-20261228-006",
      "id": "DATA-001",
      "title": "余额刷新后漏计尚未结清的执行占用",
      "modules": [
        "M04"
      ],
      "category": "DATA",
      "priority": "P0",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T09",
        "T10"
      ],
      "lists": [
        "01-02",
        "01-03"
      ],
      "work": [
        "1.06",
        "1.08"
      ],
      "proposals": [
        "Q01"
      ],
      "checks": [
        "E09",
        "E11",
        "E16"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-001",
      "title": "原页在补发许可签发后、发包前找回，仍发出第二次模拟请求",
      "modules": [
        "M04",
        "D03",
        "D11"
      ],
      "category": "BUG",
      "priority": "P0",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T09"
      ],
      "lists": [
        "01-02"
      ],
      "work": [
        "1.04",
        "1.08"
      ],
      "proposals": [
        "Q03"
      ],
      "checks": [
        "E11",
        "E23"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-002",
      "title": "截止前的核查可能在五分钟后被当成有效补发依据",
      "modules": [
        "M04"
      ],
      "category": "BUG",
      "priority": "P0",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T09"
      ],
      "lists": [
        "01-02"
      ],
      "work": [
        "1.06",
        "1.08"
      ],
      "proposals": [
        "Q02"
      ],
      "checks": [
        "E09",
        "E11",
        "E16"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "PERF-001",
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
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T01",
        "T05",
        "T10"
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
      "proposals": [
        "Q06",
        "Q07"
      ],
      "checks": [
        "E07",
        "E14",
        "E15"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-003",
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
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T09",
        "T12",
        "T05"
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
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E09",
        "E10",
        "E11"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-004",
      "title": "补发申请被拒后只查未成立的新号，错过原单迟到结果",
      "modules": [
        "D11",
        "D03",
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T09",
        "T10"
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
      "proposals": [
        "Q04"
      ],
      "checks": [
        "E09",
        "E10",
        "E11"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-005",
      "title": "补发已送出后原页先确认，本机将有效任务排除，重启仍不查单",
      "modules": [
        "D11",
        "D03",
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T05",
        "T09"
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
      "proposals": [
        "Q04"
      ],
      "checks": [
        "E11",
        "E23"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-006",
      "title": "HTTP 回执在 100 KiB 处提前拒绝，缺少统一错误和恢复依据",
      "modules": [
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T08",
        "T09"
      ],
      "lists": [
        "01-03",
        "01-02"
      ],
      "work": [
        "1.08",
        "2.01"
      ],
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E09",
        "E11"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-007",
      "title": "主页或目录接口单独受限时，后台拒收整份心跳",
      "modules": [
        "D03",
        "D11",
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T10"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E10",
        "E11",
        "E09"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-008",
      "title": "旧分配故障已获留证确认，仍在本地阻止同一密钥的无关请求",
      "modules": [
        "D11",
        "D03",
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T05",
        "T10"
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
      "proposals": [
        "Q04"
      ],
      "checks": [
        "E10",
        "E11",
        "E09"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-009",
      "title": "普通许可落盘后账号暂停或凭据版本改变，最后一次同步仍放行发包",
      "modules": [
        "D03",
        "D11",
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T09",
        "T10"
      ],
      "lists": [
        "01-02",
        "01-03"
      ],
      "work": [
        "1.04",
        "1.08"
      ],
      "proposals": [
        "Q03"
      ],
      "checks": [
        "E11",
        "E24"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "DATA-002",
      "title": "分配回到原机后，旧分配未启动的同页任务吞掉新申请",
      "modules": [
        "D03",
        "D11",
        "D02",
        "M02"
      ],
      "category": "DATA",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T05",
        "T09"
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
      "proposals": [
        "Q04"
      ],
      "checks": [
        "E06",
        "E10",
        "E11",
        "E09"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "DATA-003",
      "title": "同一任务再次遭遇余额异常时从恢复队列消失",
      "modules": [
        "M04"
      ],
      "category": "DATA",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T10"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E09",
        "E11"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-010",
      "title": "恢复后的 429 沿用上一轮累计次数，提前升级为持续暂停",
      "modules": [
        "M04"
      ],
      "category": "BUG",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T10"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E09",
        "E11"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-011",
      "title": "旧目录和发现接口将带新游标的异常空页确认为成功",
      "modules": [
        "M03",
        "M04",
        "D03",
        "D11"
      ],
      "category": "BUG",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T08",
        "T09"
      ],
      "lists": [
        "01-03",
        "01-02"
      ],
      "work": [
        "1.08",
        "2.01"
      ],
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E09",
        "E10",
        "E11"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-012",
      "title": "周视图在夏令时交界重复或漏掉卡片，整点与日末还会丢毫秒",
      "modules": [
        "M10",
        "W02"
      ],
      "category": "BUG",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T59",
        "T72",
        "T73"
      ],
      "lists": [
        "05-03",
        "05-04"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E09",
        "E12"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "DATA-004",
      "title": "日历列表同刻排序与跨页时间移动都会漏项",
      "modules": [
        "W02",
        "M10",
        "X01"
      ],
      "category": "DATA",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T72",
        "T73"
      ],
      "lists": [
        "05-04"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E09",
        "E11",
        "E12",
        "E16"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "TEST-001",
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
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T05",
        "T09",
        "T66",
        "T108"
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
      "proposals": [
        "Q06",
        "Q17"
      ],
      "checks": [
        "E18"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "REQ-001",
      "title": "自动上传及失败补选的具体同意尚未形成可验收的业务规则",
      "modules": [
        "M09",
        "M10",
        "M11",
        "W02"
      ],
      "category": "REQ",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "源码或文档对照",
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
      "lists": [
        "05-01",
        "05-03",
        "06-02"
      ],
      "work": [
        "3.01",
        "3.02"
      ],
      "proposals": [
        "Q11"
      ],
      "checks": []
    },
    {
      "batch": "PM-20261228-006",
      "id": "REQ-002",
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
      "status": "待确认",
      "evidenceKind": "待定规则",
      "cases": [
        "T46",
        "T47",
        "T50",
        "T51"
      ],
      "lists": [
        "05-01"
      ],
      "work": [
        "3.01",
        "3.02"
      ],
      "proposals": [
        "Q11"
      ],
      "checks": []
    },
    {
      "batch": "PM-20261228-006",
      "id": "REQ-003",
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
      "status": "待确认",
      "evidenceKind": "源码或文档对照",
      "cases": [
        "T37",
        "T64",
        "T66",
        "T68",
        "T69",
        "T70",
        "T71"
      ],
      "lists": [
        "04-02",
        "05-03"
      ],
      "work": [
        "3.02",
        "3.03"
      ],
      "proposals": [
        "Q12"
      ],
      "checks": []
    },
    {
      "batch": "PM-20261228-006",
      "id": "REQ-004",
      "title": "每张失败单只补一张，仍可能在同一时段连续补选多部",
      "modules": [
        "M07",
        "M08",
        "M10",
        "M11"
      ],
      "category": "REQ",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "待定规则",
      "cases": [
        "T79",
        "T81",
        "T88",
        "T99",
        "T100",
        "T101",
        "T102"
      ],
      "lists": [
        "05-04",
        "06-02"
      ],
      "work": [
        "3.01",
        "3.02"
      ],
      "proposals": [
        "Q13"
      ],
      "checks": [
        "E13"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "REQ-005",
      "title": "平台已存在自定义图但无法证明具体版本时，定时与清理条件仍需明确",
      "modules": [
        "M06",
        "M07",
        "M11",
        "X04"
      ],
      "category": "REQ",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "待定规则",
      "cases": [
        "T42",
        "T64",
        "T95",
        "T96",
        "T97",
        "T98"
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
      "proposals": [
        "Q14"
      ],
      "checks": [
        "E13"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "REQ-006",
      "title": "创作前与排期时的频道匹配条件可能选出相反字形",
      "modules": [
        "M06",
        "M09",
        "M10",
        "D09"
      ],
      "category": "REQ",
      "priority": "P1",
      "status": "待确认",
      "evidenceKind": "待定规则",
      "cases": [
        "T30",
        "T39",
        "T79",
        "T80"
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
      "proposals": [
        "Q15"
      ],
      "checks": [
        "E13"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "DATA-005",
      "title": "密钥恢复只比较当前版本，旧恢复结果可再次改变已解决告警",
      "modules": [
        "M04"
      ],
      "category": "DATA",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T10"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E09"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "DATA-006",
      "title": "旧版调试策略保存可撤销另一操作已设置的暂停和费用上限",
      "modules": [
        "W01",
        "M04"
      ],
      "category": "DATA",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T10"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E09"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "UI-001",
      "title": "采集调试台把不同受限接口都标成发现，恢复动作未指定对象",
      "modules": [
        "W01",
        "M04"
      ],
      "category": "UI",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T10"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E08",
        "E09"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "UI-002",
      "title": "采集调试页对完成标志和限制条目校验不足",
      "modules": [
        "D01",
        "D02",
        "D11"
      ],
      "category": "UI",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [],
      "lists": [],
      "work": [
        "1.03",
        "1.04",
        "1.08"
      ],
      "proposals": [
        "Q05"
      ],
      "checks": [
        "E08",
        "E10"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "REQ-007",
      "title": "搜索来源仅凭认领参数登记，旧模拟目录仍可获得许可",
      "modules": [
        "M03",
        "M04"
      ],
      "category": "REQ",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "待定规则",
      "cases": [
        "T02",
        "T03",
        "T12"
      ],
      "lists": [
        "01-03"
      ],
      "work": [
        "1.08",
        "2.01"
      ],
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E09"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "BUG-013",
      "title": "V5 分页按入队先后找前页，乱序入队后卡在已确认页",
      "modules": [
        "D03",
        "D11"
      ],
      "category": "BUG",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T09"
      ],
      "lists": [
        "01-02"
      ],
      "work": [
        "1.04",
        "1.08",
        "2.01"
      ],
      "proposals": [
        "Q04"
      ],
      "checks": [
        "E10"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "MOD-001",
      "title": "批量启动失败仍保存前面的合法任务，空配置重启后会继续申请",
      "modules": [
        "D11",
        "D03",
        "D04"
      ],
      "category": "MOD",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [],
      "lists": [],
      "work": [
        "1.08",
        "2.01"
      ],
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E10"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "DATA-007",
      "title": "供应商响应内同一作品标识出现两次时静默采用末值",
      "modules": [
        "D03",
        "D11"
      ],
      "category": "DATA",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [],
      "lists": [],
      "work": [
        "1.08",
        "2.01"
      ],
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E10"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "ARCH-001",
      "title": "采集库短暂写锁被当成库异常，连同无关 IPC 任务一起退出",
      "modules": [
        "D04",
        "D11",
        "D01"
      ],
      "category": "ARCH",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [],
      "lists": [],
      "work": [
        "1.02",
        "1.06",
        "1.08"
      ],
      "proposals": [
        "Q09"
      ],
      "checks": [
        "E10"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "MOD-002",
      "title": "频道事务在成员模块外直接更新权限版本",
      "modules": [
        "M09",
        "M01"
      ],
      "category": "MOD",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "源码或文档对照",
      "cases": [
        "T47",
        "T50",
        "T51",
        "T110"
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
      "proposals": [
        "Q09"
      ],
      "checks": [
        "E03",
        "E05",
        "E19"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "MOD-003",
      "title": "目录拒绝分支越过账务模块直接更新执行状态",
      "modules": [
        "M03",
        "M04"
      ],
      "category": "MOD",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "源码或文档对照",
      "cases": [
        "T03",
        "T05",
        "T08",
        "T09"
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
      "proposals": [
        "Q09"
      ],
      "checks": [
        "E03",
        "E05",
        "E19"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "PERF-002",
      "title": "同矩阵的独立工作站同步会在组织行串行等待",
      "modules": [
        "M02",
        "M03",
        "X01"
      ],
      "category": "PERF",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T01",
        "T05",
        "T106"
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
      "proposals": [
        "Q07"
      ],
      "checks": [
        "E14"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "PERF-003",
      "title": "恢复心跳重复汇总整段账期，成本随执行量增长",
      "modules": [
        "M04",
        "M02",
        "X01"
      ],
      "category": "PERF",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T09",
        "T10",
        "T106"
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
      "proposals": [
        "Q07"
      ],
      "checks": [
        "E14"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "ARCH-002",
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
      "status": "待确认",
      "evidenceKind": "源码或文档对照",
      "cases": [
        "T05",
        "T09",
        "T10",
        "T108",
        "T113"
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
      "proposals": [
        "Q07",
        "Q17"
      ],
      "checks": [
        "E15",
        "E17"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "UI-003",
      "title": "列表无法找回计划时间已过的异常单",
      "modules": [
        "M10",
        "W02"
      ],
      "category": "UI",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T72",
        "T73",
        "T112"
      ],
      "lists": [
        "05-04",
        "06-03"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E12"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "UI-004",
      "title": "通知把读取失败显示成空列表，未读总数取了最近十条",
      "modules": [
        "W02",
        "M12"
      ],
      "category": "UI",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T109",
        "T111",
        "T110"
      ],
      "lists": [
        "06-03"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E09"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "DATA-008",
      "title": "模拟目录的六字段契约无法直接承接缺时间的原始作品与分剧线索",
      "modules": [
        "D03",
        "M03",
        "M05",
        "D06"
      ],
      "category": "DATA",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T06",
        "T08",
        "T21",
        "T22",
        "T23",
        "T24"
      ],
      "lists": [
        "01-03",
        "02-01"
      ],
      "work": [
        "1.08",
        "2.01"
      ],
      "proposals": [
        "Q08"
      ],
      "checks": [
        "E13"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "TEST-002",
      "title": "时长小幅差异与音画明显不同步尚缺可重复的通过标准",
      "modules": [
        "D07",
        "D08",
        "M05"
      ],
      "category": "TEST",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "待定规则",
      "cases": [
        "T26",
        "T27",
        "T28",
        "T29"
      ],
      "lists": [
        "02-02"
      ],
      "work": [
        "2.01"
      ],
      "proposals": [
        "Q16"
      ],
      "checks": [
        "E21"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "REQ-008",
      "title": "补集使旧版永远不能入库时，已写入 R2 的旧对象缺少处置规则",
      "modules": [
        "M05",
        "M07",
        "X03",
        "D10"
      ],
      "category": "REQ",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "待定规则",
      "cases": [
        "T34",
        "T35",
        "T42",
        "T43",
        "T100"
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
      "proposals": [
        "Q14"
      ],
      "checks": [
        "E22"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "REQ-009",
      "title": "明确处理失败的原剧仍被占用，片库五种发布状态都难以准确表达",
      "modules": [
        "M07",
        "M11",
        "W02"
      ],
      "category": "REQ",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "待定规则",
      "cases": [
        "T39",
        "T40",
        "T73",
        "T99",
        "T100",
        "T101"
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
      "proposals": [
        "Q13"
      ],
      "checks": []
    },
    {
      "batch": "PM-20261228-006",
      "id": "DOC-001",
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
      "status": "待确认",
      "evidenceKind": "源码或文档对照",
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
      "proposals": [
        "Q18"
      ],
      "checks": [
        "E13",
        "E20",
        "E22"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "DOC-002",
      "title": "续办集成与历史授权记录缺少时点和验证范围",
      "modules": [
        "M02",
        "D11",
        "X05",
        "X06"
      ],
      "category": "DOC",
      "priority": "P2",
      "status": "已补证，待复核",
      "evidenceKind": "源码或文档对照",
      "cases": [
        "T05",
        "T10",
        "T31"
      ],
      "lists": [
        "01-01",
        "01-03",
        "03-01"
      ],
      "work": [
        "1.08"
      ],
      "proposals": [
        "Q18"
      ],
      "checks": [
        "E04",
        "E07",
        "E20"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "DEBT-001",
      "title": "只读日历源码仍依赖编辑器的动态入口",
      "modules": [
        "W02",
        "M10"
      ],
      "category": "DEBT",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "源码或文档对照",
      "cases": [
        "T59",
        "T72",
        "T73"
      ],
      "lists": [
        "05-03",
        "05-04"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E05",
        "E19"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "CODE-001",
      "title": "两端采集页把多类操作和状态分支集中在主组件",
      "modules": [
        "W01",
        "D01",
        "D11"
      ],
      "category": "CODE",
      "priority": "P2",
      "status": "待确认",
      "evidenceKind": "源码或文档对照",
      "cases": [
        "T05",
        "T09",
        "T10"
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
      "proposals": [
        "Q09"
      ],
      "checks": [
        "E01",
        "E19"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "UI-005",
      "title": "宽屏首次打开进入周视图，偏离当天值班入口",
      "modules": [
        "W02",
        "M10"
      ],
      "category": "UI",
      "priority": "P3",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [
        "T72"
      ],
      "lists": [
        "05-04"
      ],
      "work": [
        "3.01",
        "3.03"
      ],
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E12"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "UI-006",
      "title": "通知铃铛无法通过常规键盘导航打开",
      "modules": [
        "W02"
      ],
      "category": "UI",
      "priority": "P3",
      "status": "待确认",
      "evidenceKind": "运行复现",
      "cases": [],
      "lists": [],
      "work": [
        "3.01",
        "3.03"
      ],
      "proposals": [
        "Q10"
      ],
      "checks": [
        "E09"
      ]
    }
  ],
  "decisions": [
    {
      "batch": "PM-20261228-006",
      "id": "Q01",
      "name": "刷新余额后，哪笔预留可以释放？",
      "status": "提议中",
      "area": "费用规则",
      "issues": [
        "DATA-001"
      ],
      "level": "P0",
      "decisions": [
        "DEC-009",
        "DEC-004"
      ],
      "modules": [
        "M04"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q02",
      "name": "五分钟到期，什么才算完成了最后一次核查？",
      "status": "提议中",
      "area": "恢复规则",
      "issues": [
        "BUG-002"
      ],
      "level": "P0",
      "decisions": [
        "DEC-010",
        "DEC-009"
      ],
      "modules": [
        "M04"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q03",
      "name": "已获许可、还没发出时，找回原页或暂停账号怎么办？",
      "status": "提议中",
      "area": "执行边界",
      "issues": [
        "BUG-001",
        "BUG-009"
      ],
      "level": "P0",
      "decisions": [
        "DEC-003",
        "DEC-004",
        "DEC-010"
      ],
      "modules": [
        "M04",
        "D03",
        "D11"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q04",
      "name": "补发被拒或只收到留证回执，工作站应继续查哪个结果？",
      "status": "提议中",
      "area": "原单与进度",
      "issues": [
        "BUG-004",
        "BUG-005",
        "BUG-008",
        "DATA-002",
        "BUG-013"
      ],
      "level": "P1",
      "decisions": [
        "DEC-003",
        "DEC-008",
        "DEC-010"
      ],
      "modules": [
        "D11",
        "D03",
        "M04",
        "D02",
        "M02"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q05",
      "name": "限制应停账号、单接口、单博主，还是整台工作站？",
      "status": "提议中",
      "area": "权限和恢复范围",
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
      "level": "P1",
      "decisions": [
        "DEC-003",
        "DEC-004",
        "DEC-007",
        "DEC-014"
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
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q06",
      "name": "新工作站首次使用是否等待管理员核对一次？",
      "status": "提议中",
      "area": "现有 DEC-006",
      "issues": [
        "PERF-001",
        "TEST-001"
      ],
      "level": "P1",
      "decisions": [
        "DEC-006",
        "DEC-007",
        "DEC-003"
      ],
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
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q07",
      "name": "同一出口多站运行，哪些请求需要即时同步？",
      "status": "提议中",
      "area": "容量与交互",
      "issues": [
        "PERF-001",
        "PERF-002",
        "PERF-003",
        "ARCH-002"
      ],
      "level": "P1",
      "decisions": [
        "DEC-003",
        "DEC-013"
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
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q08",
      "name": "目录收到异常页或超大回执，如何留证和续采？",
      "status": "提议中",
      "area": "数据契约",
      "issues": [
        "BUG-006",
        "BUG-011",
        "REQ-007",
        "DATA-007",
        "DATA-008",
        "MOD-001"
      ],
      "level": "P1",
      "decisions": [
        "DEC-008",
        "DEC-009",
        "DEC-010"
      ],
      "modules": [
        "M04",
        "M03",
        "D03",
        "D11",
        "M05",
        "D06",
        "D04"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q09",
      "name": "如何约束两处跨域写入和本机写锁故障？",
      "status": "提议中",
      "area": "工程取舍",
      "issues": [
        "MOD-002",
        "MOD-003",
        "ARCH-001",
        "CODE-001"
      ],
      "level": "P2",
      "decisions": [
        "DEC-001",
        "DEC-013",
        "DEC-014"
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
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q10",
      "name": "值班日历如何定义完整列表和当地时间？",
      "status": "提议中",
      "area": "运营体验",
      "issues": [
        "DATA-004",
        "BUG-012",
        "UI-003",
        "UI-005",
        "UI-004",
        "UI-006",
        "DEBT-001"
      ],
      "level": "P1",
      "decisions": [
        "DEC-002",
        "DEC-014"
      ],
      "modules": [
        "W02",
        "M10",
        "X01",
        "M12"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q11",
      "name": "自动上传、替补和频道交接需要哪些明确同意？",
      "status": "提议中",
      "area": "平台与产品",
      "issues": [
        "REQ-001",
        "REQ-002"
      ],
      "level": "P1",
      "decisions": [
        "DEC-020",
        "DEC-015"
      ],
      "modules": [
        "M09",
        "M10",
        "M11",
        "W02",
        "M01",
        "M12",
        "X06"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q12",
      "name": "平台已接受定时后，失联期间撤权能承诺什么？",
      "status": "提议中",
      "area": "发布与许可",
      "issues": [
        "REQ-003"
      ],
      "level": "P1",
      "decisions": [
        "DEC-015",
        "DEC-020"
      ],
      "modules": [
        "M08",
        "M09",
        "M10",
        "M11",
        "M12"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q13",
      "name": "同一空位允许连续自动补选几次？",
      "status": "提议中",
      "area": "排期与占用",
      "issues": [
        "REQ-004",
        "REQ-009"
      ],
      "level": "P1",
      "decisions": [
        "DEC-020"
      ],
      "modules": [
        "M07",
        "M08",
        "M10",
        "M11",
        "W02"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q14",
      "name": "平台能证明有封面，却无法证明是哪一版时如何处理？",
      "status": "提议中",
      "area": "发布证据",
      "issues": [
        "REQ-005",
        "REQ-008"
      ],
      "level": "P1",
      "decisions": [
        "DEC-015",
        "DEC-020"
      ],
      "modules": [
        "M06",
        "M07",
        "M11",
        "X04",
        "M05",
        "X03",
        "D10"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q15",
      "name": "付费创作前，要用哪些频道条件决定简繁体？",
      "status": "提议中",
      "area": "创作与排期",
      "issues": [
        "REQ-006"
      ],
      "level": "P1",
      "decisions": [
        "DEC-005",
        "DEC-020"
      ],
      "modules": [
        "M06",
        "M09",
        "M10",
        "D09"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q16",
      "name": "怎样判断合成偏差可接受？",
      "status": "提议中",
      "area": "质检标准",
      "issues": [
        "TEST-002"
      ],
      "level": "P2",
      "decisions": [
        "DEC-020",
        "DEC-018"
      ],
      "modules": [
        "D07",
        "D08",
        "M05"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q17",
      "name": "恢复到旧时间点后，满足什么条件才能重新开放？",
      "status": "提议中",
      "area": "运维与灾备",
      "issues": [
        "TEST-001",
        "ARCH-002"
      ],
      "level": "P1",
      "decisions": [
        "DEC-001",
        "DEC-003",
        "DEC-015"
      ],
      "modules": [
        "X06",
        "X01",
        "M02",
        "M04",
        "X02",
        "D03",
        "D11"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "Q18",
      "name": "验收表、阶段原稿和归档状态以哪个时点为准？",
      "status": "提议中",
      "area": "验收与归档",
      "issues": [
        "DOC-001",
        "DOC-002"
      ],
      "level": "P2",
      "decisions": [
        "DEC-016",
        "DEC-014",
        "DEC-010"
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
      ]
    }
  ],
  "traces": {
    "PM-20261225-001": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "导入",
          "sha": "524d35341d55a3738d8820f757c98ff0ede20916"
        }
      ],
      "basisLimit": "导入为根提交，没有父基线。",
      "workingNotes": "本地标签 v2.0.15，后续历史不沿用旧通道或数据。",
      "verification": [],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-002": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "工作记录列出旧版导入为基线，早期清理已记录。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-cleanup.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-003": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "有第一轮清理后及第二轮进行中的快照索引，未形成单独提交，旧业务验证未全部完成。",
      "verification": [],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-004": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "骨架与旧功能参考区隔离，交付见骨架记录。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-skeleton.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-005": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "早期调研仅在本机保管，仓内索引列字节数及摘要。",
      "verification": [],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-006": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "Postiz 研究原件，后续实际接入见 009。",
      "verification": [],
      "decisionRecords": [
        "DEC-018"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-007": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "Spacedrive 作为恢复设计参考。",
      "verification": [],
      "decisionRecords": [
        "DEC-018"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-008": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "Cap、Trigger.dev 两份研究原件，均为参考。",
      "verification": [],
      "decisionRecords": [
        "DEC-018"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-009": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "Postiz 接入，来源记录与当时工程验收分开。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-postiz.md"
      ],
      "decisionRecords": [
        "DEC-002",
        "DEC-018"
      ],
      "recordedBases": [],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-postiz.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-010": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "迁移记录与 44 包归档清单，本机总压缩包的摘要和条目数已核对。",
      "verification": [],
      "decisionRecords": [
        "DEC-020"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-011": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "迁移验证集中记在项目交接，未单列 VER。",
      "verification": [],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-012": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "后台基础与模拟任务工程记录，Windows 与后续 Linux 复核分别记载。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-desktop.md"
      ],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-desktop.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-013": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "未提交描述的是当次审计工作树，随后纳入 f40c7de。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-workspace.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-014": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "当时确认沿用 Temporal 且不引入 n8n。部署、Pi 与边缘传输仅有技术说明。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-architecture.md"
      ],
      "decisionRecords": [
        "DEC-015",
        "DEC-019"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-015": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "两端组件与界面验证，ReelFarm 当时待核。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-ui.md"
      ],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-ui.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-016": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "37 页为该轮技术演示历史值，当前版本 38 页。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-atlas.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-017": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "20 页通用演示，与技术图册分开。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-brief.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-018": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "桌面运行身份 0.2A，未推进正式数据迁移。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-desktop-identity.md"
      ],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-desktop-identity.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-019": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "工程检查及两端协作规则，不代表上线。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-governance.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261225-020": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": "该 PM 的专属记录未定位单独开发基线，首批统一入库。",
      "workingNotes": "Server 骨架 S1、S2，旧任务与真实依赖另验。",
      "verification": [
        "docs/08-测试与验收/VER-20261225-server-foundation.md"
      ],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [
        "docs/07-开发任务/worklog/WORK-20261225-server-foundation.md"
      ],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-001": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "Server S3，身份与权限仅有隔离库和浏览器范围，设备数量旧口径由 015 调整。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-server-access.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-002": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "工程规范第 1 批。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-engineering.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-003": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "工程规范第 2 批。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-data-standards.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-004": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "工程规范第 3 至 5 批，T04、T05 仅工程示范。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-reliability.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-005": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
      "gitTrace": [
        {
          "role": "基线汇入",
          "sha": "f40c7de56b44f617cd08ce51d4a0067639641b68"
        }
      ],
      "basisLimit": null,
      "workingNotes": "隔离工程开发前复核，保留真实接入缺口。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-readiness.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-006": {
      "firstLedgerCommit": "f40c7de56b44f617cd08ce51d4a0067639641b68",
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
      "basisLimit": null,
      "workingNotes": "本地标签 v3.0.0-baseline。远端状态未联网重查。",
      "verification": [],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-007": {
      "firstLedgerCommit": "840a549b15663e22df4d76ab831ffb5d2fdf91be",
      "gitTrace": [
        {
          "role": "计划",
          "sha": "840a549b15663e22df4d76ab831ffb5d2fdf91be"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "初始 21 份分阶段清单，A4 第 22 份后由 022 补入。",
      "verification": [],
      "decisionRecords": [
        "DEC-020"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-008": {
      "firstLedgerCommit": "2164bd3f074bde9807ee35d0005ae4176c853737",
      "gitTrace": [
        {
          "role": "规则与检查",
          "sha": "2164bd3f074bde9807ee35d0005ae4176c853737"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": null,
      "verification": [],
      "decisionRecords": [
        "DEC-012"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:13"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-009": {
      "firstLedgerCommit": "d15938db906bee19ba46484b1f213004b22fa610",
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
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "仓库设置只按当期记录，未访问 GitHub。",
      "verification": [],
      "decisionRecords": [
        "DEC-012"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:17"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-010": {
      "firstLedgerCommit": "e51e706ff24189f421a8b77af75d40d960af7143",
      "gitTrace": [
        {
          "role": "分工与角色检查",
          "sha": "e51e706ff24189f421a8b77af75d40d960af7143"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "首批尚未派工为任务当时状态，后续见 016、017。",
      "verification": [],
      "decisionRecords": [
        "DEC-011",
        "DEC-012"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:21"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-011": {
      "firstLedgerCommit": "54279f849afa355cbebf2e97b0388bf6e52c7b12",
      "gitTrace": [
        {
          "role": "方案",
          "sha": "54279f849afa355cbebf2e97b0388bf6e52c7b12"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "PowerTokens 唯一模型入口，待实施。",
      "verification": [],
      "decisionRecords": [
        "DEC-005",
        "DEC-019"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/03-AI智能创作/99-开发日志.md:13"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-012": {
      "firstLedgerCommit": "a9bffba5971264031c79cdf62210e02a23cbb952",
      "gitTrace": [
        {
          "role": "方案",
          "sha": "a9bffba5971264031c79cdf62210e02a23cbb952"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "工作站直连，待实施。",
      "verification": [],
      "decisionRecords": [
        "DEC-005"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/03-AI智能创作/99-开发日志.md:17"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-013": {
      "firstLedgerCommit": "f8481789f19c1a6a93119a8550fd2155ebddabcf",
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
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "首轮确认原文可在 f848178 的 AI 阶段日志与交接复核。DEC-017 当时状态有误。",
      "verification": [],
      "decisionRecords": [
        "DEC-017"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/03-AI智能创作/99-开发日志.md:21"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-014": {
      "firstLedgerCommit": "d6d579cad68bb64998042b12faec3023915af9de",
      "gitTrace": [
        {
          "role": "后继方案",
          "sha": "d6d579cad68bb64998042b12faec3023915af9de"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "24 小时工作站模型令牌，保留逐笔核验。",
      "verification": [],
      "decisionRecords": [
        "DEC-005",
        "DEC-017"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/03-AI智能创作/99-开发日志.md:25"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-015": {
      "firstLedgerCommit": "f11e30eaa3a4a7ab80be303b890b1b71ebe5dc7d",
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
      "basisLimit": null,
      "workingNotes": "内部使用边界替代旧商业激活口径。",
      "verification": [],
      "decisionRecords": [
        "DEC-007"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-016": {
      "firstLedgerCommit": "1815c16bc572695332d6662132f2f92c188b992d",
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
      "basisLimit": null,
      "workingNotes": "A2 只读查询及写入重验。",
      "verification": [],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-017": {
      "firstLedgerCommit": "1815c16bc572695332d6662132f2f92c188b992d",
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
      "basisLimit": null,
      "workingNotes": "A3 重连及原分配核对。",
      "verification": [],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-018": {
      "firstLedgerCommit": "62d50cdd3ef235cf612292da16b5aa5820acbfe0",
      "gitTrace": [
        {
          "role": "方案",
          "sha": "62d50cdd3ef235cf612292da16b5aa5820acbfe0"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "工作站自主发现与直连。",
      "verification": [],
      "decisionRecords": [
        "DEC-003",
        "DEC-004",
        "DEC-007",
        "DEC-008"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:40"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-019": {
      "firstLedgerCommit": "f3273a051be12d96bdfe113b02e2f71eadb490e6",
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
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "台账、交接与图索引有迹可查，第一阶段日志从 018 跳至 020。",
      "verification": [],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-020": {
      "firstLedgerCommit": "a874de02d70c4cf72a477036336342fcf18f8b5a",
      "gitTrace": [
        {
          "role": "共用采集密钥",
          "sha": "a874de02d70c4cf72a477036336342fcf18f8b5a"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "首版使用规则，后续模拟见 A4，真实供应商待验。",
      "verification": [],
      "decisionRecords": [
        "DEC-004"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:47"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-021": {
      "firstLedgerCommit": "cf418f3ac7921160580cd6484df98a05addd4a87",
      "gitTrace": [
        {
          "role": "底座审计",
          "sha": "cf418f3ac7921160580cd6484df98a05addd4a87"
        }
      ],
      "basisLimit": null,
      "workingNotes": "A4 未联调为当时状态，后续见 029。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-reuse.md"
      ],
      "decisionRecords": [
        "DEC-002",
        "DEC-018"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-022": {
      "firstLedgerCommit": "30116936b85ab7995bf8df820fb27f49754dce40",
      "gitTrace": [
        {
          "role": "规划",
          "sha": "30116936b85ab7995bf8df820fb27f49754dce40"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "增加 A4 清单与两份任务书草案。协议与派工后续见 023、024。",
      "verification": [],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:59"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-023": {
      "firstLedgerCommit": "30116936b85ab7995bf8df820fb27f49754dce40",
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
      "basisLimit": null,
      "workingNotes": "v1 为历史记录，续办 v2、v3、v4 分见次日 006、007、008。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md",
        "docs/08-测试与验收/VER-20261227-creator-catalog.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-024": {
      "firstLedgerCommit": "30116936b85ab7995bf8df820fb27f49754dce40",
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
      "basisLimit": null,
      "workingNotes": "v1 为历史记录，续办 v2、v3、v4 分见次日 006、007、008。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md",
        "docs/08-测试与验收/VER-20261227-creator-catalog.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-025": {
      "firstLedgerCommit": "8acb09a0795a89dd7e49f45dc1f85914da666da6",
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
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "全局会话递增，三个入口仍须分别验收。",
      "verification": [],
      "decisionRecords": [
        "DEC-008",
        "DEC-011"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:64"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-026": {
      "firstLedgerCommit": "49d898bc1e50a74b10b0bf8809290fdaa4fce95c",
      "gitTrace": [
        {
          "role": "费用方案",
          "sha": "49d898bc1e50a74b10b0bf8809290fdaa4fce95c"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "异常重发规则由 027 调整。",
      "verification": [],
      "decisionRecords": [
        "DEC-009"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:69"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-027": {
      "firstLedgerCommit": "a46417ab3da2ea7bc869a286f7173dbb533f5cf0",
      "gitTrace": [
        {
          "role": "恢复方案",
          "sha": "a46417ab3da2ea7bc869a286f7173dbb533f5cf0"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "限制参数由 028 明确。",
      "verification": [],
      "decisionRecords": [
        "DEC-010"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:74"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-028": {
      "firstLedgerCommit": "36e7b7cb2b5bab6ce1a0b18068c6207c328487ea",
      "gitTrace": [
        {
          "role": "额度与许可",
          "sha": "36e7b7cb2b5bab6ce1a0b18068c6207c328487ea"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "双端分项通过，后续在 A4 中复验，真实费用待验。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-010"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:79"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261226-029": {
      "firstLedgerCommit": "7e60659734f622f6e9ab4744fad90c0079ec07d9",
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
      "basisLimit": null,
      "workingNotes": "A4 先有 10 组 31 例，次日增加协同恢复到 37 例。联调记录跨午夜入库，编号仍沿用原任务。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-007",
        "DEC-009",
        "DEC-010"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261227-001": {
      "firstLedgerCommit": "7e60659734f622f6e9ab4744fad90c0079ec07d9",
      "gitTrace": [
        {
          "role": "草案",
          "sha": "7e60659734f622f6e9ab4744fad90c0079ec07d9"
        }
      ],
      "basisLimit": "两份任务书均为预留草案，未指定派工基线。",
      "workingNotes": "仅 v0.1，未派工。7370ed4 只作工程参考，无派工基线及交付。",
      "verification": [],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [
        "docs/07-开发任务/并行任务/PM-20261227-001-任务书.md"
      ],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261227-002": {
      "firstLedgerCommit": "7e60659734f622f6e9ab4744fad90c0079ec07d9",
      "gitTrace": [
        {
          "role": "草案",
          "sha": "7e60659734f622f6e9ab4744fad90c0079ec07d9"
        }
      ],
      "basisLimit": "两份任务书均为预留草案，未指定派工基线。",
      "workingNotes": "仅 v0.1，未派工。7370ed4 只作工程参考，无派工基线及交付。",
      "verification": [],
      "decisionRecords": [],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [],
      "taskFiles": [
        "docs/07-开发任务/并行任务/PM-20261227-002-任务书.md"
      ],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261227-003": {
      "firstLedgerCommit": "eada30dc89ec05bef4b7a254f2144f666d12ec5c",
      "gitTrace": [
        {
          "role": "协同恢复及热加载",
          "sha": "eada30dc89ec05bef4b7a254f2144f666d12ec5c"
        }
      ],
      "basisLimit": null,
      "workingNotes": "A4-11，原始本机 commit 文件所在目录使用了旧号 PM-20261226-030，按提交归回本条。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-003",
        "DEC-014"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261227-004": {
      "firstLedgerCommit": "03227464dbff7c06d48a53d100d0c82d2e9d3ad7",
      "gitTrace": [
        {
          "role": "原生热加载与调试管理台",
          "sha": "03227464dbff7c06d48a53d100d0c82d2e9d3ad7"
        }
      ],
      "basisLimit": null,
      "workingNotes": null,
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-014"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261227-005": {
      "firstLedgerCommit": "ec2e16f00966ec7afd323791047c17129b998774",
      "gitTrace": [
        {
          "role": "导航及离线字体",
          "sha": "ec2e16f00966ec7afd323791047c17129b998774"
        }
      ],
      "basisLimit": null,
      "workingNotes": "VER 有两端字体核对，DEC-014 未关联该条。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [],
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261227-006": {
      "firstLedgerCommit": "69df5de0befa4bfe99acfc1d73fea78519006cbf",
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
      "basisLimit": null,
      "workingNotes": "023、024 续办 v2。69df5de 的 Windows Actions 失败记录见随后 007，不能由隔离通过推断线上通过。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-003",
        "DEC-014"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261227-007": {
      "firstLedgerCommit": "410a562503c14b5ff9037a1a93d05bef0897e753",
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
      "basisLimit": null,
      "workingNotes": "v3 按差异直接集成，两端各四个实现文件及一份报告，没有任务分支合并提交。",
      "verification": [
        "docs/08-测试与验收/VER-20261226-collection-a4.md"
      ],
      "decisionRecords": [
        "DEC-014"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261227-008": {
      "firstLedgerCommit": "abd0e14824322a1e0b552940c86a8f011344aec6",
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
      "basisLimit": null,
      "workingNotes": "主页导入方式二的隔离演示，七项整改复验，真实供应商与整项业务未验。",
      "verification": [
        "docs/08-测试与验收/VER-20261227-creator-catalog.md"
      ],
      "decisionRecords": [
        "DEC-008",
        "DEC-011"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261228-001": {
      "firstLedgerCommit": "02140823c8bd3ebcd43354c474f36caea1c1e751",
      "gitTrace": [
        {
          "role": "进度与架构",
          "sha": "02140823c8bd3ebcd43354c474f36caea1c1e751"
        }
      ],
      "basisLimit": null,
      "workingNotes": "四批强化与 31 项逻辑职责，不产生新派工。",
      "verification": [],
      "decisionRecords": [
        "DEC-001",
        "DEC-013",
        "DEC-015",
        "DEC-019",
        "DEC-020"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261228-002": {
      "firstLedgerCommit": "a781a6c13733edb443442a8beeee18d46ddb2478",
      "gitTrace": [
        {
          "role": "审计与工程脚本",
          "sha": "a781a6c13733edb443442a8beeee18d46ddb2478"
        }
      ],
      "basisLimit": null,
      "workingNotes": "仅完成 1.01 审计和 1.02 规范及回滚验证，两处直写仍待改。",
      "verification": [
        "docs/08-测试与验收/VER-20261228-postiz-boundaries.md"
      ],
      "decisionRecords": [
        "DEC-001",
        "DEC-002",
        "DEC-013"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261228-003": {
      "firstLedgerCommit": "044d4d2e112bcb79fd65c725e25e1ec25c8e72b5",
      "gitTrace": [
        {
          "role": "收尾条件",
          "sha": "044d4d2e112bcb79fd65c725e25e1ec25c8e72b5"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "旧图与索引已更新，待八项完成后依据实测补图。",
      "verification": [],
      "decisionRecords": [
        "DEC-013"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/00-开发准备与联调/99-开发日志.md:47"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261228-004": {
      "firstLedgerCommit": "04b44e4c9dc3598b3ecb7a26d9a8efb77cfc8b33",
      "gitTrace": [
        {
          "role": "配对讨论",
          "sha": "04b44e4c9dc3598b3ecb7a26d9a8efb77cfc8b33"
        }
      ],
      "basisLimit": "未定位单列派工基线，提交父节点只供版本比对。",
      "workingNotes": "方案 C 待确认，没有业务开发交付。",
      "verification": [],
      "decisionRecords": [
        "DEC-006"
      ],
      "recordedBases": [],
      "worklog": [],
      "stageHeaders": [
        "docs/07-开发任务/01-片源发现与采集/99-开发日志.md:141"
      ],
      "taskFiles": [],
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    },
    "PM-20261228-005": {
      "firstLedgerCommit": "d37f7b100a589c778443f59d5bce59e0d584358e",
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
      "basisLimit": null,
      "workingNotes": "四批文档整理。最终 CI 为本机已归档回执，不将未提交的 006 混入。",
      "verification": [
        "docs/08-测试与验收/VER-20261228-documentation.md"
      ],
      "decisionRecords": [
        "DEC-016"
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
      "baseline": "635acacc77db3822f7b441eb33b15a326b452837"
    }
  },
  "resolutions": {
    "PM-20261228-006/Q17": "DEC-001",
    "PM-20261228-006/Q10": "DEC-002",
    "PM-20261228-006/Q07": "DEC-003",
    "PM-20261228-006/Q05": "DEC-003",
    "PM-20261228-006/Q03": "DEC-004",
    "PM-20261228-006/Q06": "DEC-006",
    "PM-20261228-006/Q08": "DEC-008",
    "PM-20261228-006/Q01": "DEC-009",
    "PM-20261228-006/Q04": "DEC-010",
    "PM-20261228-006/Q02": "DEC-010",
    "PM-20261228-006/Q09": "DEC-013",
    "PM-20261228-006/Q14": "DEC-015",
    "PM-20261228-006/Q12": "DEC-015",
    "PM-20261228-006/Q11": "DEC-015",
    "PM-20261228-006/Q18": "DEC-016",
    "PM-20261228-006/Q15": "DEC-020",
    "PM-20261228-006/Q16": "DEC-020",
    "PM-20261228-006/Q13": "DEC-020"
  },
  "trials": [
    {
      "batch": "PM-20261228-006",
      "id": "E01",
      "name": "Linux 工程全检",
      "kind": "通过",
      "issues": [
        "CODE-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E02",
      "name": "Windows 原生编译与测试",
      "kind": "通过",
      "issues": [],
      "days": [
        "2026-12-28",
        "2026-12-29"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E03",
      "name": "共享契约、模型与依赖边界",
      "kind": "通过",
      "issues": [
        "MOD-002",
        "MOD-003"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E04",
      "name": "基线离线文档及证据规则",
      "kind": "通过",
      "issues": [
        "DOC-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E05",
      "name": "实际 Postiz 根入口与事务故障",
      "kind": "通过",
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
      "batch": "PM-20261228-006",
      "id": "E06",
      "name": "隔离 PostgreSQL、换机与长标识",
      "kind": "通过",
      "issues": [
        "DATA-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E07",
      "name": "A4 真实双端隔离联调",
      "kind": "通过",
      "issues": [
        "DOC-002",
        "PERF-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E08",
      "name": "目录与恢复界面回归",
      "kind": "通过",
      "issues": [
        "UI-001",
        "UI-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E09",
      "name": "服务端及管理台反例",
      "kind": "复现",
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
      "batch": "PM-20261228-006",
      "id": "E10",
      "name": "桌面后台、存储、页面和打包",
      "kind": "复现",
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
      "batch": "PM-20261228-006",
      "id": "E11",
      "name": "独立交叉复验与新增时间窗",
      "kind": "复现",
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
      "batch": "PM-20261228-006",
      "id": "E12",
      "name": "同时间分页、时区、日末与历史列表",
      "kind": "复现",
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
      "batch": "PM-20261228-006",
      "id": "E13",
      "name": "规则映射与上游适配边界",
      "kind": "对照",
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
      "batch": "PM-20261228-006",
      "id": "E14",
      "name": "共用出口、锁等待和容量曲线",
      "kind": "复现",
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
      "batch": "PM-20261228-006",
      "id": "E15",
      "name": "真实空闲后台的限流与恢复",
      "kind": "复现",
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
      "batch": "PM-20261228-006",
      "id": "E16",
      "name": "余额刷新、锁等待跨界与分页对照",
      "kind": "复现",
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
      "batch": "PM-20261228-006",
      "id": "E17",
      "name": "Temporal 本机重启与对照",
      "kind": "对照",
      "issues": [
        "ARCH-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E18",
      "name": "临时业务库备份还原",
      "kind": "对照",
      "issues": [
        "TEST-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E19",
      "name": "依赖、写入与复杂度扫描",
      "kind": "对照",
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
      "batch": "PM-20261228-006",
      "id": "E20",
      "name": "历史版本与归档完整性",
      "kind": "对照",
      "issues": [
        "DOC-002",
        "DOC-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E21",
      "name": "FFmpeg 合成与独立质检对照",
      "kind": "对照",
      "issues": [
        "TEST-002"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E22",
      "name": "本地 workerd 部分接收、重启与最终失联",
      "kind": "对照",
      "issues": [
        "REQ-008",
        "DOC-001"
      ],
      "days": [
        "2026-12-28"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E23",
      "name": "原页迟到 · 实际等待五分钟的三组对照",
      "kind": "复现",
      "issues": [
        "BUG-001",
        "BUG-005"
      ],
      "days": [
        "2026-12-29"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "E24",
      "name": "同一笔预留与下一笔申请 · 七组对照",
      "kind": "对照",
      "issues": [
        "BUG-009"
      ],
      "days": [
        "2026-12-29"
      ]
    }
  ],
  "roles": [
    {
      "batch": "PM-20261228-006",
      "id": "M01",
      "name": "身份与成员权限",
      "tag": "已有入口",
      "checks": [
        "E01",
        "E03",
        "E05",
        "E09",
        "E19"
      ],
      "issues": [
        "REQ-002",
        "MOD-002"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M02",
      "name": "工作站与分配",
      "tag": "已有入口",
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
      ],
      "issues": [
        "PERF-001",
        "BUG-003",
        "DATA-002",
        "TEST-001",
        "PERF-002",
        "PERF-003",
        "DOC-001",
        "DOC-002"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M03",
      "name": "博主与采集",
      "tag": "已有入口",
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
      ],
      "issues": [
        "BUG-003",
        "BUG-011",
        "REQ-007",
        "MOD-003",
        "PERF-002",
        "DATA-008",
        "DOC-001"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M04",
      "name": "业务原单与费用",
      "tag": "已有入口",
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
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M05",
      "name": "剧目与版本",
      "tag": "方案阶段",
      "checks": [],
      "issues": [
        "DATA-008",
        "TEST-002",
        "REQ-008"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M06",
      "name": "创作与审核策略",
      "tag": "方案阶段",
      "checks": [
        "E03",
        "E13"
      ],
      "issues": [
        "REQ-005",
        "REQ-006",
        "DOC-001"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M07",
      "name": "交付与共享片库",
      "tag": "方案阶段",
      "checks": [
        "E22"
      ],
      "issues": [
        "REQ-004",
        "REQ-005",
        "REQ-008",
        "REQ-009"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M08",
      "name": "素材许可",
      "tag": "方案阶段",
      "checks": [],
      "issues": [
        "REQ-003",
        "REQ-004"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M09",
      "name": "频道与配置",
      "tag": "已有入口",
      "checks": [
        "E01",
        "E03",
        "E05",
        "E09"
      ],
      "issues": [
        "REQ-001",
        "REQ-002",
        "REQ-003",
        "REQ-006",
        "MOD-002"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M10",
      "name": "排期与轮排",
      "tag": "已有入口",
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
      ],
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
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M11",
      "name": "发布与恢复",
      "tag": "方案阶段",
      "checks": [
        "E13",
        "E22"
      ],
      "issues": [
        "REQ-001",
        "REQ-003",
        "REQ-004",
        "REQ-005",
        "REQ-009",
        "DOC-001"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "M12",
      "name": "通知与审计",
      "tag": "已有入口",
      "checks": [
        "E01",
        "E05",
        "E09"
      ],
      "issues": [
        "REQ-002",
        "REQ-003",
        "UI-004"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "D01",
      "name": "工作站运行与界面",
      "tag": "已有入口",
      "checks": [
        "E01",
        "E02",
        "E03",
        "E08",
        "E10",
        "E19",
        "E23"
      ],
      "issues": [
        "UI-002",
        "ARCH-001",
        "CODE-001"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "D02",
      "name": "发现与博主管理",
      "tag": "已有入口",
      "checks": [
        "E01",
        "E03",
        "E08",
        "E10"
      ],
      "issues": [
        "BUG-003",
        "DATA-002",
        "UI-002"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "D03",
      "name": "采集与目录",
      "tag": "已有入口",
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
      ],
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
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "D04",
      "name": "本地文件与存储",
      "tag": "已有入口",
      "checks": [
        "E01",
        "E02",
        "E10"
      ],
      "issues": [
        "MOD-001",
        "ARCH-001"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "D05",
      "name": "分集下载",
      "tag": "方案阶段",
      "checks": [],
      "issues": []
    },
    {
      "batch": "PM-20261228-006",
      "id": "D06",
      "name": "自动分剧",
      "tag": "方案阶段",
      "checks": [],
      "issues": [
        "DATA-008"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "D07",
      "name": "视频生产",
      "tag": "仅验证",
      "checks": [
        "E21"
      ],
      "issues": [
        "TEST-002"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "D08",
      "name": "独立质检",
      "tag": "仅验证",
      "checks": [
        "E21"
      ],
      "issues": [
        "TEST-002"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "D09",
      "name": "AI 创作",
      "tag": "方案阶段",
      "checks": [
        "E03",
        "E13"
      ],
      "issues": [
        "REQ-006"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "D10",
      "name": "云端交付",
      "tag": "方案阶段",
      "checks": [
        "E22"
      ],
      "issues": [
        "REQ-008"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "D11",
      "name": "本地恢复",
      "tag": "已有入口",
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
      ],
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
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "W01",
      "name": "采集管理台",
      "tag": "已有入口",
      "checks": [
        "E01",
        "E08",
        "E09",
        "E19"
      ],
      "issues": [
        "DATA-006",
        "UI-001",
        "CODE-001"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "W02",
      "name": "运营管理台",
      "tag": "已有入口",
      "checks": [
        "E01",
        "E09",
        "E12",
        "E19"
      ],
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
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "X01",
      "name": "业务数据库与限流",
      "tag": "已有入口",
      "checks": [
        "E01",
        "E14",
        "E15",
        "E16",
        "E18",
        "E23"
      ],
      "issues": [
        "PERF-001",
        "DATA-004",
        "TEST-001",
        "PERF-002",
        "PERF-003"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "X02",
      "name": "工作流与执行器",
      "tag": "仅验证",
      "checks": [
        "E01",
        "E17",
        "E22"
      ],
      "issues": [
        "TEST-001",
        "ARCH-002",
        "DOC-001"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "X03",
      "name": "对象存储与核验",
      "tag": "方案阶段",
      "checks": [
        "E22"
      ],
      "issues": [
        "REQ-008"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "X04",
      "name": "云端传输与平台",
      "tag": "仅验证",
      "checks": [
        "E13",
        "E22"
      ],
      "issues": [
        "REQ-005"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "X05",
      "name": "Pi 与模型接入",
      "tag": "方案阶段",
      "checks": [
        "E03",
        "E13"
      ],
      "issues": [
        "DOC-001",
        "DOC-002"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "X06",
      "name": "部署与运维",
      "tag": "仅验证",
      "checks": [
        "E17",
        "E18"
      ],
      "issues": [
        "TEST-001",
        "REQ-002",
        "ARCH-002",
        "DOC-002"
      ]
    }
  ],
  "diagrams": [
    {
      "batch": "PM-20261228-006",
      "id": "01",
      "title": "系统装配与接入边界",
      "issues": [
        "PERF-001",
        "BUG-003",
        "TEST-001"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "02",
      "title": "六阶段与 31 个模块的职责分布",
      "issues": [
        "MOD-002",
        "MOD-003",
        "REQ-001",
        "REQ-006",
        "TEST-002"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "03",
      "title": "两处写入越过了模块边界",
      "issues": [
        "MOD-002",
        "MOD-003"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "04",
      "title": "从主页预览到目录确认",
      "issues": [
        "BUG-003",
        "BUG-006",
        "MOD-003"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "05",
      "title": "采集原单、预算预留与回执",
      "issues": [
        "DATA-001",
        "BUG-009"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "06",
      "title": "超时补发的两处竞态",
      "issues": [
        "BUG-002",
        "BUG-001",
        "BUG-005"
      ]
    },
    {
      "batch": "PM-20261228-006",
      "id": "07",
      "title": "多站同步的现状与改进提议",
      "issues": [
        "PERF-001",
        "PERF-002",
        "PERF-003",
        "ARCH-002",
        "BUG-009"
      ]
    }
  ],
  "progress": {
    "date": "2027-01-01",
    "base": "f9ace63",
    "headline": "第一阶段 · 01-03 前 18 项已做候选联调",
    "now": "隔离候选中已实测文件分片、两级领取、人工低分继续、全矩阵查询及退回。主线尚未合入。",
    "next": "统一任务分支门禁，冻结同版候选后依次集成。保留正式平台和长期运行待验项，后续分项暂停。",
    "phase": {
      "id": "01",
      "name": "片源发现与采集",
      "status": "部分验证",
      "now": "01-02 已集成，01-03 前 18 项已合入 `develop` `2588af7` 并完成隔离验证",
      "next": "实付、真实供方、原生安装环境、长期运行和 .19 以后待验",
      "log": "01-片源发现与采集/99-开发日志.md",
      "acceptance": {
        "owned": 20,
        "related": 26,
        "passed": 0
      },
      "business": {
        "已完成": 20,
        "部分完成": 24,
        "待验证": 4,
        "未开发": 17
      },
      "joint": {
        "已完成": 3,
        "部分完成": 11,
        "待验证": 2,
        "未开发": 1
      }
    },
    "total": 149,
    "marked": 31,
    "pending": 113,
    "cases": 113
  }
};
