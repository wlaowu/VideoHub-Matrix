/* 文档快照是单批次的只读记录。问题、议题和测试都由各自唯一编号引用。 */
(() => {
  'use strict';
  const { icon, esc: e, tabTitle, blocks } = VH;
  const $ = (id) => document.getElementById(id);
  const R = VHAudit;
  const { meta: m, modules, issues, stages, tests, decisions, cases, lists } = R;
  const docs = '../../../',
    root = docs + '../';
  const board = docs + '07-开发任务/index.html',
    center = docs + '00-项目管理中心/index.html';
  const titles = {
    home: '质量审计',
    overview: '项目现状',
    requirements: '六阶段需求',
    architecture: '架构核查',
    modules: '模块边界',
    code: '代码质量',
    flows: '业务与异常',
    tests: '测试与证据',
    performance: '性能基线',
    debt: '技术债务',
    issues: '问题清单',
    roadmap: '建议顺序',
    decisions: '待确认事项',
    maps: '审计图解',
    archive: '批次归档',
    gallery: '改版对照',
    search: '搜索结果',
  };
  const by = (rows, id) => rows.find((r) => r.id === id);
  const group = (key) =>
    ({ D: '桌面工作站', M: '服务端核心', W: 'Web 管理台', X: '基础设施与执行器' })[key[0]];
  const cats = {
    DATA: '数据一致性',
    BUG: '流程缺陷',
    PERF: '性能',
    TEST: '测试与演练',
    REQ: '需求边界',
    ARCH: '架构',
    UI: '操作体验',
    MOD: '模块职责',
    DOC: '文档与归档',
    DEBT: '技术债务',
    CODE: '代码质量',
  };
  const levels = ['P0', 'P1', 'P2', 'P3'];
  const whyLevel = [
    '接入真实计费前须解决',
    '影响主要流程或启用前提',
    '随相关改造复验',
    '可随界面整理',
  ];
  const nav = [
    ['home', 'home'],
    ['issues', 'risk', issues.length],
    ['decisions', 'flag', decisions.length],
    ['范围与设计'],
    ['overview', 'doc'],
    ['requirements', 'list', stages.length],
    ['architecture', 'stack'],
    ['modules', 'board', modules.length],
    ['maps', 'map'],
    ['证据与复核'],
    ['code', 'code'],
    ['flows', 'list'],
    ['tests', 'test', tests.length],
    ['performance', 'pulse'],
    ['计划与归档'],
    ['debt', 'file'],
    ['roadmap', 'next'],
    ['archive', 'archive'],
    ['gallery', 'book'],
  ];
  $('catalog').innerHTML = nav
    .map(([id, i, n]) =>
      i
        ? `<a href="#${id}" data-tab="${id}">${icon(i)}${titles[id]}${n ? `<em>${n}</em>` : ''}</a>`
        : `<p>${id}</p>`,
    )
    .join('');
  const link = (url, label, c = '') => `<a href="${e(url)}" class="${c}">${e(label)}</a>`;
  const jump = (url, label, solid = false) =>
    `<a class="vh-action${solid ? ' solid' : ''}" href="${e(url)}">${e(label)}${icon('next')}</a>`;
  const hash = (k, id = '') => '#' + k + (id ? '/' + encodeURIComponent(id) : '');
  const pill = (text, level = '') =>
    `<span class="vh-pill" data-level="${e(level)}">${e(text)}</span>`;
  const eyebrow = (text) => `<span class="vh-mark">${e(text)}</span>`;
  const pad = (n) => String(n).padStart(2, '0');
  const title = (heading, desc, no = '', actions = '') =>
    `<div class="titlebar"><div>${eyebrow(no ? no + '　/　' + m.id : m.id)}<h1>${e(heading)}</h1>${desc ? `<p>${e(desc)}</p>` : ''}</div><div class="vh-row">${actions}</div></div>`;
  const section = (heading, body, more = '') =>
    `<section class="block"><div class="cap"><h2>${e(heading)}</h2>${more}</div>${body}</section>`;
  const ribbon = (s, level = '') =>
    `<div class="callout ${level}">${icon('info')}<span>${s}</span></div>`;
  const gap = (s = '没有符合当前条件的记录。') =>
    `<div class="no-data" role="status">${e(s)} <a href="#${primary}">清空筛选</a></div>`;
  const box = (x, klass = '') => `<div class="box ${klass}">${x}</div>`;
  const field = (name, value) => `<dt>${e(name)}</dt><dd>${value}</dd>`;
  const fields = (pairs) =>
    `<dl class="pairs">${pairs
      .filter(([, v]) => !!v)
      .map(([k, v, html]) => field(k, html ? v : e(v)))
      .join('')}</dl>`;
  const table = (headers, rows) =>
    `<div class="vh-wide" tabindex="0" role="region" aria-label="${e(headers[0])}"><table><thead><tr>${headers.map((h) => `<th scope="col">${e(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const chips = (xs, fn) => (xs?.length ? `<div class="refs">${xs.map(fn).join('')}</div>` : '');
  const mini = (href, name, title = '') =>
    `<a class="minor" href="${e(href)}" title="${e(title || name)}">${e(name)}</a>`;
  const moduleLinks = (ids, short = false) =>
    chips(ids, (id) =>
      mini(
        hash('modules', id),
        id + (short ? '' : ' ' + by(modules, id).name),
        by(modules, id).name,
      ),
    );
  const issueLinks = (ids) =>
    chips(ids, (id) => mini(hash('issues', id), id, by(issues, id)?.title));
  const testLinks = (ids) => chips(ids, (id) => mini(hash('tests', id), id, by(tests, id)?.name));
  const checklist = (ids) =>
    chips(ids, (id) => mini(board + '#lists/' + id, id + ' ' + by(lists, id)?.name));
  const itemLinks = (ids) => chips(ids, (id) => mini(board + '#work/' + id, '强化 ' + id));
  const decLinks = (ids) => chips(ids, (id) => mini(center + '#decision/' + id, id));
  const qs = (ids) =>
    chips(ids, (id) => mini(hash('decisions', id), id + ' ' + by(decisions, id).name));
  const caseLinks = (ids) =>
    chips(ids, (id) =>
      mini(board + '#cases/' + id, id, by(cases, id)?.name + ' · ' + by(cases, id)?.status),
    );
  const spec = (id) => link(board + '#cases/' + id, id + '  ' + by(cases, id)?.name);
  // The original paths and line labels stay visible, even after the application was retired.
  const retired = new Set([
    'server/apps/frontend/src/components/matrix/recovery/Finance.tsx',
    'server/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx',
    'server/scripts/recovery-console/app/api/workstation/route.ts',
  ]);
  function evidenceHref(file) {
    if (
      m.id === 'PM-20261228-006' &&
      m.commit === '635acacc77db3822f7b441eb33b15a326b452837' &&
      retired.has(file)
    )
      return docs + '04-归档说明/' + m.id + '/' + m.commit + '/' + file.split('/').at(-1) + '.txt';
    return root + file;
  }
  const paths = (refs) =>
    `<ul class="paths">${refs
      .map((p) => {
        const [f, range] = p.split(/:(?=\d+(?:-\d+)?$)/),
          local = f.includes('/' + m.id + '/');
        return `<li>${icon(local ? 'test' : 'doc')}<a href="${e(evidenceHref(f))}" target="_blank" rel="noopener">${e(local ? f.split('/' + m.id + '/').pop() : f)}</a>${range ? `<span>L${range}</span>` : ''}</li>`;
      })
      .join('')}</ul>`;
  const related = (title, xs) => section(title, issueRows(xs));
  const covering = (row, scope) => scope.filter((r) => row.includes(r.id));
  const references = (refs) =>
    section(
      '证据位置',
      box(paths(refs)),
      `<small>行号按 ${m.commit.slice(0, 7)} 或批次复验文件</small>`,
    );
  const pathRows = (rows) => fields(rows.map(([name, answer]) => [name, answer]));
  const stats = () =>
    `<div class="strata">${levels.map((k, i) => `<a href="#issues?priority=${k}" data-tone="${k}"><span>${pill(k, k)}<b>${R.summary.byPriority[k] || 0}</b></span><small>${whyLevel[i]}</small></a>`).join('')}</div>`;
  const selected = (filters = {}, actions = '') =>
    `<div class="filterbar">${Object.entries(filters)
      .map(
        ([key, [label, values]]) =>
          `<label><span>${e(label)}</span><select data-filter="${key}" aria-label="${e(label)}"><option value="">全部${e(label)}</option>${values
            .map((v) => {
              const [id, name] = Array.isArray(v) ? v : [v, v];
              return `<option value="${e(id)}"${params.get(key) === id ? ' selected' : ''}>${e(name)}</option>`;
            })
            .join('')}</select></label>`,
      )
      .join('')}${actions}</div>`;
  const issueRows = (rows) =>
    rows.length
      ? `<div class="box registry">${rows.map((r) => `<a href="#issues/${r.id}" class="issue" data-id="${r.id}">${pill(r.priority, r.priority)}<code>${r.id}</code><div><b>${e(r.title)}</b><small>${e(cats[r.category])}　·　${e(r.modules.join(' / '))}</small></div><span class="how">${e(r.evidenceKind)}</span>${icon('right')}</a>`).join('')}</div>`
      : gap();
  const facts = [
    ['阶段清单', lists.length + ' 份', '分项勾选与正式验收分开', board + '#lists'],
    ['模块复核', modules.length + ' 个', '含仅有方案的职责', '#modules'],
    [
      '问题清单',
      issues.length + ' 项',
      R.summary.byEvidence['运行复现'] + ' 项有运行对照',
      '#issues',
    ],
    ['待确认事项', decisions.length + ' 个', '按影响顺序逐项讨论', '#decisions'],
  ];
  function home() {
    const p0 = issues.filter((r) => r.priority === 'P0');
    const n = R.summary.byEvidence;
    return `<div class="audit-meta">${eyebrow(m.id)}<span>${e(VH.period(m))}　/　${m.branch} · ${m.commit.slice(0, 7)}</span></div>
      <div class="lead">
        <div class="copy">
          <h1>阶段性质量审计</h1>
          <p>${e(m.summary)}</p>
          <div class="vh-row">${jump('#decisions/Q01', '从余额预留开始', true)}${jump('#roadmap', '查看处理顺序')}</div>
        </div>
        <div class="gates"><div>${icon('flag')} 真实计费前需解决的 ${p0.length} 项问题</div>
        ${p0.map((it, i) => `<a href="#issues/${it.id}"><span>${pad(i + 1)}</span><b>${['刷新余额后仍要保留未决占用', '原页找回后，停止未发送的补单', '到期后须取得新的核查证据'][i] || e(it.title)}</b>${icon('right')}</a>`).join('')}</div>
      </div>
      <div class="facts">${facts.map(([name, value, help, url]) => `<a href="${url}"><div>${e(name)}${icon('external')}</div><strong>${value}</strong><small>${e(help)}</small></a>`).join('')}</div>
      ${section('按影响分级', stats(), link('#issues', '查看全部问题 →'))}
      <div class="explain"><span>证据口径</span>${Object.entries(n)
        .map(([k, v]) => link('#issues?kind=' + encodeURIComponent(k), k + ' ' + v))
        .join(
          '',
        )}<small>正式验收仍有 ${cases.filter((r) => r.status === '待执行').length} 项待执行。</small></div>
      ${related(
        '优先核对的十项',
        R.top.map((id) => by(issues, id)),
      )}
      ${section(
        '隔离测试与正式放行',
        box(
          pathRows([
            [
              '已经验证',
              '调试工作站可登记、导入主页、查询目录、换机续采和补报。已测组织事务、只读日历、消费者就绪和隔离逻辑还原。',
            ],
            [
              '仍需等待',
              '工作站正式配对、真实 TikHub 和 PowerTokens 扣费、R2 直传、Google 授权与公开清理都没有生产验收。',
            ],
            [
              '下一步',
              '先按原单预算和发包时点确认三项阻断条件。通过反向回归后，再复核工作站身份和多站长期运行。',
            ],
          ]),
        ),
        link('#tests', '查看测试记录 →'),
      )}`;
  }
  function register() {
    const match = issues.filter((r) =>
      [
        ['priority', r.priority],
        ['category', r.category],
        ['kind', r.evidenceKind],
        ['module', r.modules],
        ['status', r.status],
        ['case', r.cases],
        ['list', r.lists],
      ].every(
        ([k, x]) =>
          !params.get(k) ||
          (k === 'case' && params.get(k) === 'none'
            ? !x.length
            : Array.isArray(x)
              ? x.includes(params.get(k))
              : x === params.get(k)),
      ),
    );
    const facet = selected(
      {
        priority: ['优先级', levels],
        module: ['模块', modules.map((r) => [r.id, r.id + ' ' + r.name])],
        category: ['分类', Object.entries(cats)],
        kind: ['证据', Object.keys(R.summary.byEvidence)],
        list: ['清单', lists.map((r) => [r.id, r.id + ' ' + r.name])],
        case: [
          '正式验收',
          [
            ['none', '无直接 T 关联'],
            ...cases
              .filter((c) => issues.some((i) => i.cases.includes(c.id)))
              .map((c) => [c.id, c.id + ' ' + c.name]),
          ],
        ],
      },
      `<span class="total">${match.length} / ${issues.length} 项　<a href="#issues">重置</a></span>`,
    );
    return (
      title(
        '问题清单',
        '记录当前行为、对照证据和建议。确认前保持原有业务规则。',
        '10',
        jump('#decisions', '待确认事项'),
      ) +
      stats() +
      facet +
      (params.get('case') === 'none' ? ribbon('未匹配独立正式用例，详见复验及相关强化项。') : '') +
      issueRows(match) +
      section(
        '问题如何关闭',
        ribbon(
          '发现与分析 → 验证 → 等待确认 → 确认方案 → 拆解任务 → 实施 → 回归 → 验收 → 关闭与归档。后续结果追加到原编号，保留发现时的基线结论。',
        ),
      )
    );
  }
  const navEntry = (view, rows, current, label) => {
    const i = rows.indexOf(current);
    return `<div class="prev-next">${i > 0 ? link(hash(view, rows[i - 1].id), '← ' + rows[i - 1].id + ' ' + rows[i - 1][label]) : ''}${link(hash(view), '全部' + titles[view])}${i + 1 < rows.length ? link(hash(view, rows[i + 1].id), rows[i + 1].id + ' ' + rows[i + 1][label] + ' →') : ''}</div>`;
  };
  const jumpBack = (view, key) =>
    `<div class="back">${link(hash(view), '← ' + titles[view])}<span>/</span><code>${e(key)}</code></div>`;
  function issue(r) {
    return (
      jumpBack('issues', r.id) +
      `<div class="vh-row">${pill(r.priority, r.priority)}${pill(cats[r.category])}${pill(r.proof, r.proof === '已验证' ? '' : 'P1')}${pill(r.status, 'P3')}</div>
      <h1 class="long">${e(r.title)}</h1><div class="context">${moduleLinks(r.modules)}</div>` +
      `<div class="detail"><div>${box(
        fields([
          ['现有表现', r.now],
          ['预期行为', r.expect],
          ['根因', r.cause],
          ['影响范围', r.impact],
        ]),
      )}
        ${section(
          '如何复核',
          box(
            fields([
              ['证据类型', r.evidenceKind],
              ['复现或比对', r.verify],
              ['对应测试', testLinks(r.checks), true],
              ['独立复核', r.cross?.why],
              ['不能据此断言', r.cross?.limit],
            ]),
          ),
        )}
        ${section(
          '建议与回归',
          box(
            fields([
              ['建议方案', r.fix],
              ['备选方案', r.alt],
              ['前置条件', r.needs],
              ['工作量估计', r.cost],
              ['回归风险', r.risk],
              ['验收标准', r.accept],
            ]),
          ),
        )}
        ${references(r.refs)}</div>
        <div class="sideparts">
          ${section('关联讨论', qs(r.proposals))}
          ${section('开发与验收', checklist(r.lists) + itemLinks(r.work) + (caseLinks(r.cases) || '<small>尚无直接对应的正式用例，另查工程复验。</small>'))}
          ${section('处理记录', timeline(r.history))}
        </div></div>` +
      navEntry('issues', issues, r, 'title')
    );
  }
  const timeline = (steps) =>
    `<ol class="trace">${steps.map(([day, action, note]) => `<li><time>${e(day)}</time><b>${e(action)}</b><p>${e(note)}</p></li>`).join('')}</ol>`;
  const decisionRows = (rows) =>
    rows.length
      ? `<div class="box registry">${rows.map((r) => `<a class="issue choice" href="#decisions/${r.id}"><code>${r.id}</code>${pill(r.level, r.level)}<div><b>${e(r.name)}</b><small>${e(r.area)}　·　${r.issues.join(' / ')}</small></div><span class="how">${e(r.status)}</span>${icon('right')}</a>`).join('')}</div>`
      : gap();
  function agenda() {
    const rows = decisions.filter(
      (r) =>
        (!params.get('level') || r.level === params.get('level')) &&
        (!params.get('module') || r.modules.includes(params.get('module'))),
    );
    return (
      title(
        '待确认与决策事项',
        '每项都可追到现状、问题和验收条件。建议不改变已确认的技术决策。',
        '12',
        jump(center + '#decisions', '查已登记决策'),
      ) +
      ribbon(
        '先讨论 ' +
          link('#decisions/Q01', 'Q01 余额预留') +
          '。前 3 题关系到真实费用，后续按原单恢复、工作站和阶段推进。Q 编号仅用于本批提议。',
      ) +
      selected(
        {
          level: ['优先级', levels.filter((k) => decisions.some((r) => r.level === k))],
          module: [
            '模块',
            modules
              .filter((x) => decisions.some((r) => r.modules.includes(x.id)))
              .map((r) => [r.id, r.id + ' ' + r.name]),
          ],
        },
        `<span class="total">${rows.length} 项　<a href="#decisions">重置</a></span>`,
      ) +
      decisionRows(rows)
    );
  }
  // Keep the small, decision-relevant contrasts next to the proposed rule.
  // The offline test compares the rows with the individual run records.
  function comparison(id) {
    const { cross, review, realtime, holds } = R.stats.samples;
    const count = (n) => Number(n).toLocaleString('zh-CN');
    const warning = (n) => `<strong class="qa-alert">${e(n)}</strong>`;
    const display = (label, body, note, ids) =>
      section(label, `<div class="qa-sample">${body}<p>${e(note)}</p></div>`, testLinks(ids));
    if (id === 'Q01') {
      const cases = {
        'C01-no-refresh': '未刷新',
        'C01-refresh': '刷新同额',
        'C01-refresh-cap': '刷新同额，另设日限',
      };
      const rows = cross.filter((x) => x.scenario in cases);
      return display(
        '同一余额，刷新前后能批几笔？',
        table(
          ['操作', '日上限', '首轮获批', '次轮获批', '累计预留'],
          rows.map((row) => {
            const n = Number(row._sum.reserved);
            return [
              cases[row.scenario],
              row.cap ? count(row.cap) : '不限',
              row.first.GRANTED || 0,
              row.second.GRANTED || 0,
              n > row.balance ? warning(count(n)) : count(n),
            ];
          }),
        ),
        `${rows[0].orgs} 个矩阵、${rows[0].stations} 台工作站共用余额 ${count(rows[0].balance)} 微美元。两轮之间没有结清旧预留。日限在这组实验中挡住了第二批，但不能证明旧款已结。表中没有实扣。`,
        ['E16'],
      );
    }
    if (id === 'Q02') {
      return display(
        '五分钟边界前后，哪次核查有效？',
        table(
          ['取证开始', '写入证据', '查单结果', '新增许可', '模拟收包'],
          review.map((row) => [
            count(row.evidenceStarted),
            count(row.marked),
            e(row.lookup),
            row.grants ? warning(row.grants) : 0,
            row.packets,
          ]),
        ),
        '相对读超时计时，单位毫秒。用受控时钟在 300,000 毫秒前取证，稍后写入即可改变结果。另做了真实数据库锁等待对照，等待本身没有带来新证据。',
        ['E11', 'E16'],
      );
    }
    if (id === 'Q03') {
      const order = ['receipt-before-grant', 'receipt-before-final-sync', 'receipt-still-missing'];
      const rows = order.map((name) => realtime.find((row) => row.test === name));
      const cases = ['补发许可前', '许可落盘后，发送前', '仍未找回'];
      const sample = display(
        '先后顺序改变了发包数',
        table(
          ['原页找回时点', '收包', '估算合计', '最终采用', '本机结果'],
          rows.map((row, i) => [
            cases[i],
            i === 1 ? warning(row.packets) : row.packets,
            count(row.estimateMicros),
            row.originalWon ? '原页' : '补发页',
            row.local.confirmed ? '已确认' : '仅留证',
          ]),
        ),
        '三组都实际等待了至少五分钟。中间一组发送前已能查到原页。估算单位为微美元，未知费用仍须核对。',
        ['E23'],
      );
      const names = {
        'exact-balance': '余额刚好够',
        'exact-day': '日限刚好够',
        'exact-month': '月限刚好够',
        'paused-after': '许可后暂停',
        'paused-before': '申请前暂停',
        'insufficient-before': '初始余额不足',
        ample: '额度充足',
      };
      return (
        sample +
        display(
          '已有许可与新增预算要分别判断',
          table(
            ['对照条件', '已有许可', '下一笔被拦原因', '模拟收包'],
            holds.map((row) => [
              names[row.test],
              row.grant ? '有' : '无',
              e(row.probe.next.join('、') || '无'),
              row.test === 'paused-after' ? warning(row.packets) : row.packets,
            ]),
          ),
          '两轮七组结果一致。第一次预留会影响下一笔预算。建议按执行号判定当前许可，避免因本次占满额度就误停自身。',
          ['E24'],
        )
      );
    }
    return '';
  }

  function decision(d) {
    const i = decisions.indexOf(d);
    return (
      jumpBack('decisions', d.id) +
      `<div class="vh-row">${pill('提议中 · 尚未确认', 'P1')}${pill(d.area)}${eyebrow(d.day)}</div>
      <h1 class="long">${e(d.name)}</h1>` +
      ribbon(`<b>建议选 ${d.recommend}。</b>${e(d.reason)}`) +
      section(
        '需要确认的边界',
        box(
          fields([
            ['当前规则', d.now],
            ['存在的问题', d.problem],
            ['为什么现在', d.why],
            ['若不处理', d.skip],
            ['复核提醒', d.caveat],
          ]),
        ),
      ) +
      comparison(d.id) +
      section(
        '两种做法',
        `<div class="split">${d.options
          .map(
            (o, i) =>
              `<article class="option box ${d.recommend === 'AB'[i] ? 'proposed' : ''}"><h3><em>${'AB'[i]}</em>${e(o.label)}</h3>${fields(
                [
                  ['优势', o.gain],
                  ['代价', o.loss],
                  ['实施成本', o.cost],
                ],
              )}</article>`,
          )
          .join('')}</div>`,
      ) +
      section(
        '按推荐方案拆解与验收',
        box(
          `<ol class="step-plan">${d.tasks.map((t) => `<li>${e(t)}</li>`).join('')}</ol>` +
            fields([
              ['先决议题', qs(d.needs), true],
              ['最终验收', d.accept],
              ['影响模块', moduleLinks(d.modules), true],
              ['现有决策', decLinks(d.decisions), true],
              ['强化项目', itemLinks(d.work), true],
              [
                '确认结果',
                '待用户确认，未记录决策日期，未安排开发。改选其他方案时须重新核对验收标准。',
              ],
            ]),
        ),
      ) +
      related('问题与依据', covering(d.issues, issues)) +
      `<div class="prev-next">${link('#decisions', '← 待确认清单')}${i + 1 < decisions.length ? jump('#decisions/' + decisions[i + 1].id, '下一项　' + decisions[i + 1].name, true) : ''}</div>`
    );
  }

  const spanIds = (s) => s.split(/\s+/).filter(Boolean);
  const book = docs + '00-项目管理中心/阅读.html#';
  const readme = link(book + 'batch', '批次说明 ↗');
  const boardRefs = (heading, row) =>
    section(
      heading,
      box(
        fields([
          ['阶段清单', checklist(row.lists), true],
          ['正式验收', caseLinks(row.cases), true],
          ['对应模块', moduleLinks(row.modules), true],
          ['架构强化', itemLinks(row.steps), true],
        ]),
      ),
    );
  function overview() {
    const sum = (key, rs = lists) => rs.reduce((a, r) => a + r[key], 0);
    return (
      title('项目现状与审计范围', m.scope, '01', jump(board, '打开开发看板')) +
      ribbon(
        '以 ' +
          m.commit.slice(0, 7) +
          ' 的装配、隔离复跑和可追溯单据核查。开发清单勾选 ' +
          sum('checked') +
          ' / ' +
          sum('total') +
          '，正式验收 ' +
          cases.filter((t) => t.status === '待执行').length +
          ' 项待执行。',
      ) +
      section(
        '准备到交付',
        table(
          ['阶段', '清单已勾', '业务实现与验证', '待核对问题'],
          [
            {
              id: '00',
              name: '开发准备',
              implemented: '环境、跨端协议、恢复和传输机制已有独立试验。正式打包和云环境演练另验。',
              issues: [],
            },
            ...stages,
          ].map((s) => {
            const ls = lists.filter((a) => a.id.startsWith(s.id + '-'));
            return [
              s.id === '00'
                ? link(board + '#lists/00-01', '00 开发准备')
                : link(hash('requirements', s.id), s.id + ' ' + s.name),
              sum('checked', ls) + ' / ' + sum('total', ls),
              e(s.implemented),
              s.issues.length
                ? link(hash('requirements', s.id), s.issues.length + ' 项关联')
                : link('#tests', '隔离测试'),
            ];
          }),
        ),
      ) +
      section(
        '交付边界',
        box(
          pathRows([
            [
              '近期主线',
              '阶段一主页导入、目录与异常恢复。三项费用问题待定，两端正式工作站身份未接，后续入库和分剧没有新派工。',
            ],
            [
              '已有基础',
              '按组织隔离的成员与频道、只读日历、工作站和采集模拟链路。运行入口、组件及协议测试能重复，工程通过不能代替业务验收。',
            ],
            [
              '架构强化',
              '第一批 1.01、1.02 已做核账和规则梳理，仍有跨模块写入。1.03 的首次配对 C 仍待确认。后续批次按依赖推进。',
            ],
            ['历史记录', m.prior],
          ]),
        ),
        link(board + '#work', '查四批强化 →'),
      ) +
      section(
        '业务术语与使用边界',
        table(
          ['术语', '本项目中的含义', '相关职责'],
          R.glossary.map(([word, note, ref]) => [
            e(word),
            e(note),
            moduleLinks(spanIds(ref), true),
          ]),
        ),
        link('#modules', '查模块详情 →'),
      ) +
      section(
        '保留与暂停',
        box(
          pathRows([
            [
              '继续保留',
              '模块化单体与独立执行进程。可继续使用隔离环境复核。业务操作经正式入口核验，单一模块在同一事务内负责写入。',
            ],
            [
              '须等待',
              '暂停其他业务开发。放开真实付费、授权、上传、公开与清理前，逐项确认条件并复验，当前审计没有修改产品行为。',
            ],
          ]),
        ),
      )
    );
  }
  function requirements(s) {
    if (s)
      return (
        jumpBack('requirements', s.id) +
        title(s.name, s.goal, '阶段 ' + s.id) +
        box(
          fields([
            ['业务规则', s.rule],
            ['技术设计', s.design],
            ['实际实现', s.implemented],
            ['缺口与限制', s.unverified],
            ['验收依据', s.accept],
          ]),
        ) +
        boardRefs('需求与验收追溯', s) +
        related('跨阶段问题可重复关联', covering(s.issues, issues)) +
        references(s.refs) +
        navEntry('requirements', stages, s, 'name')
      );
    return (
      title(
        '六阶段需求',
        '从目标和规则查到实际实现、证据、验收和未决边界。跨阶段共同条件按同一 T 编号追溯。',
        '02',
        jump(board + '#cases', '正式验收表'),
      ) +
      `<div class="box registry">${stages.map((s) => `<a class="step-entry" href="#requirements/${s.id}"><code>${s.id}</code><div><b>${e(s.name)}</b><p>${e(s.goal)}</p></div><span>${s.cases.length} 项验收关联</span>${icon('right')}</a>`).join('')}</div>` +
      section(
        '口径与取舍',
        ribbon(
          '共有 ' +
            stages.reduce((a, s) => a + s.cases.length, 0) +
            ' 条阶段关联，去重后 ' +
            cases.length +
            ' 个正式用例。阶段问题只列直接关联 T 的记录。另有 ' +
            link(
              '#issues?case=none',
              issues.filter((i) => !i.cases.length).length + ' 个工程问题',
            ) +
            ' 没有对应 T。验收入口或费用边界有出入时，查 ' +
            link('#issues/DOC-001', 'DOC-001') +
            '，先保留原稿。',
        ),
      ) +
      section(
        '外部规则与接口边界',
        table(
          ['公开来源 ↗', '核查范围与边界', '关联项'],
          R.origins.map(([name, href, note, ids]) => [
            `<a target="_blank" rel="noreferrer" href="${e(href)}">${e(name)}</a>`,
            e(note),
            ids.startsWith('X') ? moduleLinks(spanIds(ids), true) : issueLinks(spanIds(ids)),
          ]),
        ),
        `<small>摘要离线可读，打开官方原文需联网</small>`,
      )
    );
  }
  function architecture() {
    return (
      title(
        '架构核查',
        '保留现有混合架构。优先收紧费用写入、最终发包、身份与恢复。现阶段没有新增微服务的必要。',
        '03',
        jump('#maps', '查看架构图'),
      ) +
      section(
        '核心能力与扩展成本',
        table(
          ['关注点', '现状与建议', '实证'],
          R.technical.map(([name, note, ids]) => [e(name), e(note), testLinks(spanIds(ids))]),
        ),
      ) +
      section(
        '四个项目如何复用',
        table(
          ['项目与研究原稿', '定位与许可', '取舍与边界', '涉及模块'],
          R.bases.map(([name, role, take, leave, refs, chapter, version, license]) => [
            link(book + chapter, name + ' ↗') + '<br><code>' + e(version) + '</code>',
            e(role) + '<br><span class="minor">' + e(license) + '</span>',
            e(take) + '<br>' + e(leave),
            moduleLinks(spanIds(refs), true),
          ]),
        ) +
          ribbon(
            '上游版本和许可取自本项目固定的研究快照。直接引入或分发代码前仍需按实际路径、版本和用途复核。',
          ),
      ) +
      related(
        '应先明确的写入与故障边界',
        issues.filter((r) => ['MOD', 'ARCH'].includes(r.category)),
      ) +
      section(
        '当前建议',
        box(
          pathRows([
            [
              '减少连带变更',
              '把平台特性放入适配层。新平台先补权限、外部状态映射、幂等依据和原请求查询契约，避免把平台差异写到通用界面和调度器。',
            ],
            [
              '分开验证',
              '先让采集、制作和发布能独立暂停、复核与恢复。观察真实队列长度、失败影响和部署需要，再判断是否拆进程或服务。',
            ],
            [
              '交付约束',
              '正式根入口须覆盖授权、限流、事务回滚及重启。外部调用须保留原单与回执，失败不跨域扩大。',
            ],
          ]),
        ),
      )
    );
  }
  function moduleList() {
    const groups = ['M', 'D', 'W', 'X'];
    const filtered = modules.filter(
      (r) =>
        (!params.get('phase') || r.phase.includes(params.get('phase'))) &&
        (!params.get('mode') || r.tag === params.get('mode')) &&
        (!params.get('group') || r.id.startsWith(params.get('group'))),
    );
    return (
      title(
        '模块边界',
        '按开发清单确定阶段，T 编号包含主验和协同关联。职责间的证据往返不代表源码循环依赖。',
        '04',
        jump('#maps', '查看图解'),
      ) +
      selected(
        {
          group: ['分类', groups.map((k) => [k, group(k)])],
          phase: [
            '阶段',
            [['00', '00 开发准备'], ...stages.map((s) => [s.id, s.id + ' ' + s.name])],
          ],
          mode: ['进度', [...new Set(modules.map((r) => r.tag))]],
        },
        `<span class="total">${filtered.length} / ${modules.length} 项　<a href="#modules">重置</a></span>`,
      ) +
      (filtered.length
        ? groups
            .map((k) => {
              const rows = filtered.filter((r) => r.id.startsWith(k));
              return !rows.length
                ? ''
                : section(
                    group(k),
                    `<div class="box registry">${rows.map((r) => `<a href="#modules/${r.id}" class="step-entry"><code>${r.id}</code><div><b>${e(r.name)}</b><p>${e(r.role)}</p></div>${pill(r.tag)}${icon('right')}</a>`).join('')}</div>`,
                    `<small>${rows.length} 个职责</small>`,
                  );
            })
            .join('')
        : gap())
    );
  }
  function modulePage(r) {
    return (
      jumpBack('modules', group(r.id)) +
      title(r.id + ' ' + r.name, r.value, r.tag, jump(board + '#modules/' + r.id, '看板原记录')) +
      box(
        fields([
          ['当前装配', r.actual],
          ['职责边界', r.boundary],
          ['输入与输出', r.io],
          ['数据与写入权', r.owner],
          ['业务规则', r.rule],
          ['内聚与耦合', r.design],
          ['改善建议', r.advice],
        ]),
      ) +
      section(
        '职责依赖',
        box(
          fields([
            ['依赖', moduleLinks(r.up) || '未列其他职责', true],
            ['被依赖', moduleLinks(r.from) || '未列下游职责', true],
            [
              '跨阶段协同',
              {
                M02: 'T45 用于区分设备与频道权限。',
                M07: 'T44 涉及全库与跨运营占用。',
                X06: 'T05 仅供还原后资格复核。',
              }[r.id],
            ],
          ]),
        ),
        `<small>逻辑关系，静态导入另见代码质量</small>`,
      ) +
      section(
        '如何独立验证',
        box(
          fields([
            ['现有与待补', r.tests],
            ['验收条件', r.accept],
            ['本批证据', testLinks(r.checks), true],
          ]),
        ),
      ) +
      boardRefs('清单与验收', r) +
      (r.issues.length
        ? related('发现的问题', covering(r.issues, issues))
        : ribbon('本轮没有单列问题。仅有规划的能力仍待实施和验证。')) +
      references([...new Set([...r.evidence, ...r.testRefs])]) +
      navEntry('modules', modules, r, 'name')
    );
  }

  function codeQuality() {
    const names = {
      matrix: 'Matrix 两端服务与 Web',
      desktop: '桌面前端',
      tests: '测试文件',
      tool: '质量与工程工具',
      lab: '调试与隔离桥接',
      other: '上游及其他',
    };
    const { groups: groupStats, raw, stripped, rust } = R.stats;
    const relevant = new Set(['CODE', 'DEBT', 'MOD', 'ARCH']);
    return (
      title(
        '代码质量与依赖',
        '结合源文件、去类型依赖、正式入口、数据库写入和运行证据复查。语法计数用于定位，不作质量评分。',
        '05',
        jump('#tests/E19', '扫描依据'),
      ) +
      section(
        '按入口看静态依赖',
        table(
          ['入口', '源文件可达数', '去类型可达数', '去类型后循环组'],
          stripped.map((r, i) => [
            `<code>${e(r.root)}</code>`,
            raw[i].nodes,
            r.nodes,
            r.components.length,
          ]),
        ),
      ) +
      section(
        '可达的循环组',
        stripped
          .filter((r) => r.components.length)
          .map((r) =>
            box(
              r.components
                .map(
                  (xs, i) =>
                    `<details class="exp"><summary>${e(r.root.split('/').slice(-2).join('/'))}　·　组 ${i + 1}　·　${xs.length} 个文件</summary>${paths(xs)}</details>`,
                )
                .join(''),
            ),
          )
          .join('') +
          ribbon(
            '去类型后仍含动态导入，不能据此推断页面已经加载编辑器。结合发布包和实际路由核查 ' +
              link('#issues/DEBT-001', 'DEBT-001') +
              '。',
          ),
      ) +
      section(
        'JS 与 TypeScript 统计',
        table(
          [
            '扫描范围',
            '文件',
            '行数',
            '函数',
            'any',
            '非空断言',
            '空 catch',
            'console',
            '抑制指令',
          ],
          Object.entries(groupStats).map(([k, g]) => [
            e(names[k] || k),
            g.files,
            g.lines,
            g.functions,
            g.any,
            g.nonNull,
            g.emptyCatch,
            g.console,
            g.suppress,
          ]),
        ),
      ) +
      section(
        '值得复查的入口',
        table(
          ['文件 / 函数', '实测范围', '结论与检查方向'],
          [
            [
              link(
                root + 'desktop/apps/web/src/features/recovery/Recovery.tsx',
                'Recovery · L270–573',
              ),
              '304 行，56 处分支',
              '任务、分页与异常处理集中在桌面入口。按数据流拆行为测试，先保留同一个状态来源。',
            ],
            [
              link(
                evidenceHref(
                  'server/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx',
                ),
                'RecoveryConsole · L285–529',
              ),
              '245 行，53 处分支',
              '管理台操作和诊断共用组件。先收敛失败状态的表达，再判断是否拆小。',
            ],
            [
              link(
                root + 'server/libraries/nestjs-libraries/src/matrix/collection/receipts.ts',
                'callback · L50–198',
              ),
              '149 行，34 处分支',
              '回执按执行号判断。先补迟到结果和跨事务竞争的决策表，再调整职责。',
            ],
            [
              link(
                root + 'desktop/crates/desktop-daemon/src/collection/collect.rs',
                'process · L120 起',
              ),
              '78 行，27 个判定标记',
              '处理文件、恢复和外部调用的衔接。Rust 词法规则与 JS 语法统计不能直接排名。',
            ],
          ],
        ),
      ) +
      ribbon(
        'JS / TS 范围内 3,524 条导入归一为去类型后 2,901 条。另扫 30 个 Rust 源文件、' +
          rust +
          ' 行，含内嵌测试。重复片段检测未找到满足脚本阈值的配对，不能排除逻辑重复。',
      ) +
      related(
        '分层、诊断与维护风险',
        issues.filter((r) => relevant.has(r.category)),
      ) +
      section(
        '不凭单个指标下结论',
        box(
          pathRows([
            [
              '依赖与配置',
              '发布配置下部分调试依赖有 unused 提示。调试路径有实际调用，先按构建特性验证，避免误删。',
            ],
            [
              '日志与生命周期',
              '已有进程退出、临时写锁、重放、重启及超时对照。未做跨日内存或句柄泄漏证明。保留原单与执行号，避免记录凭据或完整受限响应。',
            ],
            [
              '类型与接口',
              '按组织事务复核写入、缺字段和日期范围。类型检查与共享样例不能覆盖供应商实际变更。按数据来源分开验证缺失、未知、过期及冲突。',
            ],
          ]),
        ),
      )
    );
  }
  function flows() {
    return (
      title(
        '业务与异常恢复',
        '逐项区分应该发生的行为、真实响应和实验限制。每个场景均可回查问题或证据。',
        '06',
        jump('#maps', '流程图解'),
      ) +
      table(
        ['场景', '应该如何处理', '观察到的行为', '证据与限制'],
        R.flows.map(([name, expect, actual, kind, ids, checks]) => [
          e(name),
          e(expect),
          e(actual),
          pill(kind) + issueLinks(ids) + testLinks(checks),
        ]),
      ) +
      section('复核中排除的误判', box(pathRows(R.negative)))
    );
  }
  const testRows = (rows) =>
    rows.length
      ? `<div class="box registry">${rows.map((r) => `<a class="step-entry" href="#tests/${r.id}"><code>${r.id}</code><div><b>${e(r.name)}</b><p>${e(r.result)}</p></div>${pill(r.kind, r.kind === '复现' ? 'P1' : '')}${icon('right')}</a>`).join('')}</div>`
      : gap();
  function evidence(r) {
    if (r) {
      const rows = modules.filter((x) => x.checks.includes(r.id));
      return (
        jumpBack('tests', r.id) +
        title(r.id + ' ' + r.name, r.result, r.kind) +
        box(
          fields([
            ['边界与风险', r.limit],
            ['关联职责', moduleLinks(rows.map((x) => x.id)), true],
          ]),
        ) +
        section(
          '执行方法',
          `<div class="vh-reading"><pre><code>${e(r.command)}</code></pre></div>`,
        ) +
        (r.records.length
          ? section(
              '实测时段',
              table(
                ['执行标识', '开始', '结束', '退出码'],
                r.records.map((rec) => [e(rec.name), e(rec.start), e(rec.end), e(rec.code ?? '—')]),
              ),
            )
          : '') +
        references(r.refs) +
        (r.issues.length ? related('关联发现', covering(r.issues, issues)) : '') +
        navEntry('tests', tests, r, 'name')
      );
    }
    const rows = tests.filter((x) => !params.get('kind') || x.kind === params.get('kind'));
    return (
      title(
        '测试与证据',
        '记录实际调用、隔离运行、反例和限制。退出码为零只说明命令按预期结束，反例脚本可能成功复现业务偏差。',
        '07',
        jump(book + 'replay', '复验说明'),
      ) +
      box(
        fields([
          ['测试环境', m.platform],
          [
            '执行边界',
            '固定基线独立目录与临时数据，模拟外部服务。无真实账号、付费、上传、投递和发布。',
          ],
        ]),
      ) +
      selected(
        { kind: ['结果', [...new Set(tests.map((r) => r.kind))]] },
        `<span class="total">${rows.length} 组　<a href="#tests">重置</a></span>`,
      ) +
      testRows(rows) +
      section('过程中遇到的失败与复跑', box(pathRows(R.checks)))
    );
  }
  function performance() {
    const { sizes, pulses } = R.stats;
    const percentiles = (key) => sizes.map((round) => round.find((r) => r.scenario === key));
    const serial = (key) =>
      percentiles(key).map((r) => (r.scenario === 'P01-guard' ? r.accepted : r));
    const serialRow = (name, series) => [
      name,
      1,
      series[0].n,
      ...series.map((r) => r.p50 + ' / ' + r.p95),
      Math.max(...series.map((r) => r.max)),
    ];
    const rows = sizes[0]
      .filter((x) => x.p95 != null && x.scenario !== 'P01-standalone')
      .map((x) => {
        const series = percentiles(x.scenario);
        const name = x.scenario
          .replace('P02-oneOrg', '同一矩阵')
          .replace('P02-differentOrgs', '不同矩阵')
          .replace('P04-heartbeat-', '完整心跳 · ')
          .replace('P04-basic-', '基础对照 · ')
          .replace('P04-concurrent-', '并发心跳 · ');
        return [
          name,
          x.parallel,
          x.n,
          ...series.map((r) => r.p50 + ' / ' + r.p95),
          Math.max(...series.map((r) => r.max)),
        ];
      });
    rows.unshift(
      serialRow('根应用 · 仅成功请求', serial('P01-guard')),
      serialRow('独立模块 · 串行', serial('P01-standalone')),
    );
    const beats = rows.filter((row) => row[0].startsWith('完整心跳'));
    const median = (sample) => [...sample].sort((a, b) => a - b)[1];
    const values = beats.map((r) => median(r.slice(3, 6).map((v) => Number(v.split(' / ')[1]))));
    return (
      title(
        '性能与并发基线',
        '本机隔离数据的对照实验，记录共享出口、组织锁以及账期累计的影响。生产容量和时延目标尚未确定。',
        '08',
        jump('#tests/E14', '方法与数据'),
      ) +
      section(
        '空闲后台也会消耗共用额度',
        table(
          ['站数', '时长', '请求', '成功', '429', '首次拒绝', '恢复'],
          pulses.map((r) => [
            r.n,
            r.span + ' 秒' + (r.quiet ? '，含静默 64 秒' : ''),
            r.requests,
            r.ok,
            r.denied.reduce((a, b) => a + b, 0),
            r.firstDenied ? (r.firstDenied.ms / 1000).toFixed(1) + ' 秒' : '无',
            r.nextAcceptedAt
              ? (r.nextAcceptedAt / 1000).toFixed(1) + ' 秒'
              : r.firstDenied
                ? '观测期未恢复'
                : '—',
          ]),
        ),
        testLinks(['E15']),
      ) +
      ribbon(
        '同一出口的两台工作站在第 91 次同步时触发限流。下面用更长时间的实验区分持续请求和临时减站。建议先分开心跳与全量快照、按服务提示退避，再测试按工作站及组织分配额度。',
      ) +
      (R.stats.samples.stability
        ? section(
            '连续运行和临时减站',
            table(
              ['运行方式', '观测', '成功 / 全部', '429 次数', '状态变化 · 自启动计时'],
              R.stats.samples.stability.map((r) => [
                r.n === 1 ? '单站持续' : r.variant === 'break' ? '双站 → 单站 → 双站' : '双站持续',
                r.span + ' 秒',
                r.ok + ' / ' + r.requests,
                r.requests - r.ok,
                r.transitions
                  .map(
                    ([ms, state]) =>
                      (ms / 1000).toFixed(1) + ' 秒　' + (state === 200 ? '成功' : '限流'),
                  )
                  .join(' → '),
              ]),
            ),
            testLinks(['E15']),
          ) +
          ribbon(
            '减站组第 65 秒暂停第二站，第 155 秒重新加入。单站恢复后，双站共用出口又出现限流。这里只观察隔离环境的空闲同步，不据此确定生产容量。',
          )
        : '') +
      section(
        '账期增长与心跳开销',
        box(
          `<div class="curve">${values.map((v, i) => `<div><span>${e(beats[i][0].split(' · ')[1])} 条</span><i style="width:${(100 * v) / Math.max(...values)}%"></i><b>${v} ms</b></div>`).join('')}</div>`,
        ),
        `<small>三轮 p95 的中位数 · 单并发</small>`,
      ) +
      section(
        '三次复测明细',
        table(['负载 · 执行数', '并发', '统计样本 / 轮', '首轮', '次轮', '三轮', '最大值'], rows),
        `<small>每轮 p50 / p95，单位毫秒</small>`,
      ) +
      section(
        '交叉对照',
        box(
          fields([
            [
              '根应用与独立模块',
              '三轮均串行交替发送 96 次。隔离根应用每轮从第 91 次被拒，上表仅计 90 次成功响应。独立模块 96 次均成功。',
            ],
            [
              '组织锁',
              '控制同一组织持锁。三轮同矩阵等待 ' +
                percentiles('P02-wait')
                  .map((r) => r.sameMs)
                  .join(' / ') +
                ' ms，其他矩阵 ' +
                percentiles('P02-wait')
                  .map((r) => r.otherMs)
                  .join(' / ') +
                ' ms。',
            ],
            [
              '账期扫描',
              '隔离样本 1 万、5 万同账期记录出现顺序扫描。应先评估预聚合与校准，再判断是否加索引。',
            ],
            [
              '日历翻页',
              '在相同时间戳下 201、503、2003 条静态列表均完整。带编辑的跨页对照另见 E16。',
            ],
            ['测试边界', m.platform],
          ]),
        ),
        testLinks(['E14', 'E15', 'E16']),
      ) +
      related(
        '关联问题',
        issues.filter((r) => r.category === 'PERF'),
      )
    );
  }

  function debt() {
    const sections = [
      ['同一条业务事实由谁维护', ['MOD', 'DATA']],
      ['可靠运行与定位成本', ['ARCH', 'PERF', 'TEST']],
      ['代码和记录如何长期维护', ['DEBT', 'CODE', 'DOC']],
    ];
    return (
      title(
        '技术债务',
        '引用问题原编号，按归属、运行和维护成本归组。上线阻断项仍按问题清单优先处理。',
        '09',
        jump('#roadmap', '查看计划'),
      ) +
      ribbon(
        '先补小范围的反例、证据和单一写入入口。扩展前保留原单、权限、版本、工作流标识和回执的兼容性。',
      ) +
      sections
        .map(([heading, areas]) =>
          related(
            heading,
            issues.filter((i) => areas.includes(i.category)),
          ),
        )
        .join('') +
      section(
        '现在不值得增加的复杂度',
        box(
          pathRows([
            [
              '服务与基础设施',
              '暂不分拆整套微服务，不引入第二个工作流引擎、独立检索集群或 Kubernetes。先用实测负载说明瓶颈。',
            ],
            [
              '跨端公共层',
              '保留两端独立 UI 和构建链。共享接口样例和关键裁决表，避免直接跨端依赖。',
            ],
            [
              '长期验证',
              '按峰值工作站规模重放。比较账期大小、重连风暴、队列年龄和还原差异，结合可观测数据决定下一步。',
            ],
          ]),
        ),
      )
    );
  }
  function roadmap() {
    return (
      title(
        '建议处理顺序',
        '以下是决策后的工作拆解建议，未写成正式任务，也没有启动新的开发会话。',
        '11',
        jump('#decisions/Q01', '先讨论 Q01', true),
      ) +
      R.roadmap
        .map(([name, ids, goal, limit, check], i) =>
          section(
            pad(i + 1) + '　' + name,
            box(
              fields([
                ['建议动作', goal],
                ['前置与限制', limit],
                ['交付与验证', check],
                ['关联议题', qs(spanIds(ids)), true],
              ]),
            ),
          ),
        )
        .join('') +
      section(
        '每一轮都要复核',
        ribbon(
          '需求与底座 → 约定两端行为及页面 → 隔离反例和正例 → 双端复现 → 实际入口、核验与归档。无法执行的外部验证单列保留。',
        ),
        link(docs + '06-开发规范/workflow.md', '十项交付标准 ↗'),
      )
    );
  }
  function maps(d) {
    const rows = R.diagrams || [];
    if (!d)
      return (
        title(
          '审计图解',
          '从运行入口到费用恢复。每幅图都附关联证据，建议部分等待讨论。',
          '图集',
          jump('图示/审计图.drawio', '可编辑源图'),
        ) +
        `<div class="plates">${rows.map((r) => `<a class="box plate" href="#maps/${r.id}"><img src="图示/${r.id}.svg" alt="${e(r.title)}"><h2>${r.id}　${e(r.title)}</h2><p>${e(r.lead)}</p></a>`).join('')}</div>`
      );
    return (
      jumpBack('maps', d.id) +
      title(d.title, d.lead, d.id, jump('图示/' + d.id + '.svg', '查看原图')) +
      `<div class="figure box"><button class="js-zoom" aria-pressed="false" type="button"><img src="图示/${d.id}.svg" alt="${e(d.title)}，点击切换大小"></button></div>` +
      ribbon(e(d.note)) +
      navEntry('maps', rows, d, 'title') +
      (d.issues.length ? related('按图核对', covering(d.issues, issues)) : '') +
      references(d.refs)
    );
  }
  const formatDate = (day) => (day ? day.slice(0, 19).replace('T', ' ') : '进行中');
  function archive() {
    return (
      title('批次归档与交接', m.scope, '存档', jump(book + 'handover', '阶段性交接记录')) +
      box(
        fields([
          ['审计批次', m.id],
          ['基线', m.version + ' · Desktop ' + m.client + ' · ' + m.branch + ' · ' + m.commit],
          ['时段（北京）', formatDate(m.start) + ' 至 ' + formatDate(m.end)],
          ['工作区', m.prior],
          ['结论', m.summary],
          [
            '追溯入口',
            chips(
              [
                [book + 'batch', '批次说明'],
                [book + 'changes', '变更清单'],
                [book + 'replay', '复验指引'],
                [book + 'validation', '验收记录'],
                ['项目阶段性交接记录.md', '交接 MD'],
                [center + '#archive', '历史检索'],
                ['#gallery', '截图对照'],
              ],
              ([url, label]) => mini(url, label),
            ),
            true,
          ],
        ]),
      ) +
      section(
        '工作分工与交叉验证',
        R.agents
          .map((r) =>
            box(
              `<details class="exp"><summary>${e(r.id)}　·　${e(r.scope)}</summary>${fields([
                ['核验', r.checks],
                ['工作结论', r.work],
                ['写入范围', r.files],
                ['剩余与协同', r.limit],
              ])}</details>`,
            ),
          )
          .join(''),
      ) +
      section(
        '历史与决策记录',
        box(
          fields([
            [
              '已核对历史',
              R.history.length + ' 条既有 PM 记录。导入台账的提交、引用的基线及实际交付分开追溯。',
            ],
            ['遗留限制', '未经证据支持的历史事项保留待核实。未调整需求、正式验收和清单勾选。'],
            [
              '决策边界',
              '已确认方案查原有 DEC。Q 议题均为提议，后续确认时追加到决策原稿和问题历程。审计快照保留发现时的状态。',
            ],
            [
              '相关文件',
              chips(
                [
                  [docs + '10-讨论与决策/README.md', '决策记录'],
                  [docs + '07-开发任务/tasks.md', '任务台账'],
                  [docs + '04-归档说明/README.md', '归档规则'],
                  [docs + '项目交接.md', '全局交接'],
                ],
                ([url, label]) => mini(url, label),
              ),
              true,
            ],
          ]),
        ),
        link(center + '#archive', '查看归档 →'),
      )
    );
  }
  const pairs = [
    ['home', '文档首页'],
    ['portal', '项目管理中心'],
    ['board', '开发看板'],
    ['guide', '技术手册'],
    ['brief', '架构演示'],
    ['atlas', '技术图集'],
  ];
  function gallery() {
    return (
      title(
        '改版对照',
        '同一窗口尺寸的离线截图。可单独打开图片检查文字、间距和导航。',
        '视觉验收',
        jump(book + 'validation', '浏览器实测'),
      ) +
      pairs
        .map(([id, name]) =>
          section(
            name,
            `<div class="split">${['before', 'after'].map((key, i) => `<a href="对照/${id}-${key}.webp" class="box plate"><h3>${i ? '本次调整' : '基线 ' + m.commit.slice(0, 7)}</h3><img loading="lazy" src="对照/${id}-${key}.webp" alt="${e(name)}${i ? '调整后' : '基线'}"></a>`).join('')}</div>`,
          ),
        )
        .join('')
    );
  }
  const norm = (s) => String(s).normalize('NFKC').toLowerCase();
  const searchItems = [
    ['issues', issues],
    ['decisions', decisions],
    ['modules', modules],
    ['tests', tests],
    ['requirements', stages],
    ['maps', R.diagrams || []],
    ['cases', cases],
    ['lists', lists],
  ].flatMap(([type, rows]) =>
    rows.map((r) => ({
      type,
      r,
      url: (['lists', 'cases'].includes(type) ? board : '') + hash(type, r.id),
      name: r.title || r.name,
      index: norm(
        Object.values(r)
          .map((f) => (typeof f === 'object' ? JSON.stringify(f) : f))
          .join(' '),
      ),
    })),
  );
  function results(q) {
    const key = norm(q.trim()),
      words = key.split(/\s+/);
    const found = searchItems
      .filter((x) => words.every((w) => x.index.includes(w)))
      .sort((a, b) => Number(norm(b.r.id) === key) - Number(norm(a.r.id) === key));
    return (
      title(
        '搜索结果',
        q.trim() + '　·　' + found.length + ' 项',
        '检索',
        link('#home', '返回总览'),
      ) +
      (found.length
        ? `<div class="box registry">${found.map(({ type, r, url, name }) => `<a class="step-entry found" href="${e(url)}"><code>${e(r.id)}</code><b>${e(name)}</b>${pill(titles[type] || '开发看板')}${icon('right')}</a>`).join('')}</div>`
        : gap('没有匹配记录。可试试 T05、D01 或「转派」。'))
    );
  }
  let primary = 'home',
    params = new URLSearchParams();
  const part = $('part'),
    search = $('q');
  const renderers = {
    home,
    overview,
    requirements,
    architecture,
    modules: (r) => (r ? modulePage(r) : moduleList()),
    code: codeQuality,
    flows,
    performance,
    debt,
    roadmap,
    maps,
    issues: (r) => (r ? issue(r) : register()),
    decisions: (r) => (r ? decision(r) : agenda()),
    tests: evidence,
    archive,
    gallery,
  };
  const details = {
    requirements: stages,
    modules,
    issues,
    decisions,
    tests,
    maps: R.diagrams || [],
  };
  function paint() {
    const [path, query = ''] = location.hash.slice(1).split('?'),
      [name, segment] = path.split('/');
    const id = name === 'search' ? null : segment;
    primary = Object.hasOwn(renderers, name) ? name : 'home';
    params = new URLSearchParams(query);
    const record = by(Object.hasOwn(details, primary) ? details[primary] : [], id),
      q = search.value.trim();
    const view = q ? 'search' : primary;
    $('crumb').textContent = titles[view];
    document.querySelectorAll('#catalog a').forEach((a) => {
      if (a.dataset.tab === view) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    part.innerHTML = q
      ? results(q)
      : id && !record
        ? gap('未找到该编号，请从目录重新选择。')
        : renderers[primary](record);
    blocks(part);
    tabTitle(
      !q && record ? record.id + ' ' + (record.title || record.name) : titles[view],
      '阶段审计',
    );
    window.scrollTo(0, 0);
  }
  function refresh() {
    search.value = '';
    if (location.hash.startsWith('#search/')) {
      try {
        search.value = decodeURIComponent(location.hash.slice(8));
      } catch {
        /* Invalid fragments return home. */
      }
    }
    paint();
    part.focus({ preventScroll: true });
  }
  search.addEventListener('input', (event) => {
    if (!event.isComposing) paint();
  });
  search.addEventListener('compositionend', paint);
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      search.value = '';
      paint();
    }
    if (event.key === 'Enter' && !event.isComposing && search.value)
      part.querySelector('.found')?.click();
  });
  part.addEventListener('change', (ev) => {
    const key = ev.target.dataset.filter;
    if (!key) return;
    if (ev.target.value) params.set(key, ev.target.value);
    else params.delete(key);
    VH.filterRoute(
      '#' + primary + (params.size ? '?' + params.toString() : ''),
      paint,
      '[data-filter="' + key + '"]',
    );
  });
  part.addEventListener('click', (ev) => {
    const clear = ev.target.closest('.filterbar a, .no-data a');
    if (clear && clear.hash === '#' + primary && part.querySelector('[data-filter]')) {
      VH.resetFilters(ev, clear.hash, paint, '[data-filter]');
      return;
    }
    const btn = ev.target.closest('.js-zoom');
    if (btn) btn.setAttribute('aria-pressed', String(btn.getAttribute('aria-pressed') !== 'true'));
  });
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[href^="#"]');
    if (a && a.hash === location.hash && !ev.defaultPrevented) refresh();
  });
  window.addEventListener('hashchange', refresh);
  if (location.hash.startsWith('#search/')) refresh();
  else paint();
})();
