/* PM 和 DEC 来自管理中心当前快照。审计数据仅取已登记的发布批次。 */
(() => {
  'use strict';
  const { esc: e, icon } = VH,
    { batches, issues, decisions: asks, traces, trials, roles } = VHIndex;
  const { board, url } = VHReport;
  const uniq = (xs) => [...new Set(xs.filter(Boolean))];
  const date = (s) => s?.match(/20\d{6}/)?.[0].replace(/(.{4})(..)(..)/, '$1-$2-$3') || '';
  const normalize = (s) => String(s).normalize('NFKC').toLowerCase().trim();
  const tag = (html, cls = '') => `<span class="${cls}">${html}</span>`;
  const ref = (url, label) => `<a href="${e(url)}">${e(label)}</a>`;
  const links = (items) =>
    `<div class="rec-links">${items.map(([u, l]) => ref(u, l)).join('')}</div>`;
  const order = [
    '版本标签',
    '开发任务',
    '技术决策',
    '审计批次',
    '问题',
    '提议',
    '隔离测试',
    '验证记录',
    '阶段日志',
  ];
  function history(data) {
    const releaseRows = new Map();
    for (const b of batches)
      for (const r of b.releases) {
        releaseRows.set(r.label + '@' + r.sha, {
          id: r.label,
          type: '版本标签',
          day: r.tagged.slice(0, 10),
          versions: [{ role: '目标提交', sha: r.sha }],
          release: r.label,
          name: r.note,
          status: '本地标签已核对',
          modules: [],
          note:
            '标签日期 ' +
            r.tagged.slice(0, 10) +
            '，目标提交日期 ' +
            r.recorded.slice(0, 10) +
            '。基线记录不代表已投产，也没有重新发布。',
          references: [
            ['阅读.html#project', '交接说明'],
            [url('archive', b.id), '核对批次'],
          ],
        });
      }
    const rows = [...releaseRows.values()];
    for (const t of data.tasks) {
      const tr = traces[t.id] || {};
      const decisions = data.decisions.filter((d) => d.tasks.includes(t.id));
      const audit = batches.find((b) => b.id === t.id);
      const files = uniq([tr.worklog, tr.stageHeaders, tr.taskFiles, tr.verification].flat()).map(
        (file) => {
          const [path, line] = file.split(':');
          return [
            '../' + path.slice(5),
            path.split('/').slice(-1)[0] + (line ? ' · L' + line : ''),
          ];
        },
      );
      const versions = [
        ...(tr.gitTrace || []),
        ...(tr.recordedBases || []).map((r) => ({ role: '基线 / ' + r.role, sha: r.sha })),
      ];
      if (audit) versions.push({ role: '审计基线', sha: audit.commit });
      if (tr.firstLedgerCommit) versions.push({ role: '首次入账', sha: tr.firstLedgerCommit });
      rows.push({
        type: '开发任务',
        id: t.id,
        day: date(t.id),
        name: t.name,
        status: t.status,
        versions,
        modules: uniq([
          ...decisions.flatMap((r) => r.modules),
          ...(audit ? roles.filter((r) => r.batch === audit.id).map((r) => r.id) : []),
        ]),
        note: [
          tr.workingNotes
            ? '按审计基线 ' + tr.baseline.slice(0, 7) + ' 回溯　' + tr.workingNotes
            : '',
          tr.basisLimit,
        ]
          .filter(Boolean)
          .join(' '),
        references: [
          [board + '#tasks/' + t.id, '台账原记录'],
          ...(audit ? [[url('', audit.id), '审计报告']] : []),
          ...decisions.map((d) => ['#decision/' + d.id, d.id]),
          ...files,
        ],
      });
    }
    for (const d of data.decisions) {
      rows.push({
        type: '技术决策',
        id: d.id,
        day: d.date,
        status: d.status,
        name: d.name,
        modules: d.modules,
        note: d.summary,
        references: [
          ['#decision/' + d.id, '查看决策'],
          [d.url, '决策原稿'],
          ...d.tasks.map((k) => [board + '#tasks/' + k, k]),
        ],
      });
    }
    for (const b of batches) {
      const base = {
        day: b.start.slice(0, 10),
        release: b.client,
        versions: [{ role: '审计基线', sha: b.commit }],
        parent: b.id,
      };
      const go = (k) => url(k, b.id);
      rows.push({
        ...base,
        days: uniq([base.day, b.end?.slice(0, 10)]),
        type: '审计批次',
        id: b.id,
        name: '阶段性质量审计',
        status: b.end ? '已留档' : '审计中',
        note: b.summary,
        modules: roles.filter((r) => r.batch === b.id).map((r) => r.id),
        references: [
          [go(''), '批次概览'],
          [go('archive'), '交接与记录'],
          [go('decisions'), '待决事项'],
          [go('gallery'), '视觉对照'],
        ],
      });
      for (const r of issues.filter((r) => r.batch === b.id))
        rows.push({
          ...base,
          type: '问题',
          id: r.id,
          name: r.title,
          status: r.status,
          modules: r.modules,
          note: [r.priority, r.evidenceKind, r.modules.join(' / ')].join('　·　'),
          references: [
            [go('issues/' + r.id), '详情与证据'],
            ...r.proposals.map((k) => [go('decisions/' + k), k]),
            ...r.checks.map((k) => [go('tests/' + k), k]),
          ],
        });
      for (const r of asks.filter((r) => r.batch === b.id)) {
        const resolution = VHReport.resolvedBy(r);
        rows.push({
          ...base,
          type: '提议',
          id: r.id,
          name: r.name,
          status: resolution ? '已裁决' : r.status,
          modules: r.modules,
          note: r.area + '　·　' + r.level,
          references: [
            ...(resolution ? [['#decision/' + resolution, resolution + ' 最新结论']] : []),
            [go('decisions/' + r.id), '原审计提议'],
            ...r.issues.map((k) => [go('issues/' + k), k]),
            ...r.decisions.filter((k) => k !== resolution).map((k) => ['#decision/' + k, k]),
          ],
        });
      }
      for (const r of trials.filter((r) => r.batch === b.id))
        rows.push({
          ...base,
          days: r.days,
          day: r.days.at(-1) || base.day,
          type: '隔离测试',
          id: r.id,
          name: r.name,
          status: r.kind,
          modules: roles
            .filter((role) => role.batch === b.id && role.checks.includes(r.id))
            .map((role) => role.id),
          note: '隔离测试结果与正式业务验收分开。',
          references: [
            [go('tests/' + r.id), '命令与记录'],
            ...r.issues.map((k) => [go('issues/' + k), k]),
          ],
        });
    }
    for (const f of data.library.filter(
      (x) => x.topic === '工程验证' || x.url.endsWith('/99-开发日志.md'),
    )) {
      const pms = data.tasks.filter((t) =>
        t.sources.some(
          ([, u]) => u.split('#')[0] === f.url || '../07-开发任务/' + u.split('#')[0] === f.url,
        ),
      );
      const stage = data.phases.find((x) => f.url.endsWith(x.log));
      rows.push({
        type: stage ? '阶段日志' : '验证记录',
        id: stage ? stage.id + ' 阶段' : f.url.split('/').at(-1).replace('.md', ''),
        name: stage ? stage.name : f.name,
        day: date(f.url),
        modules: stage
          ? data.decisions.filter((d) => d.phases.includes(stage.id)).flatMap((d) => d.modules)
          : [],
        note: f.section,
        status: stage?.status || '见原记录',
        references: [[f.url, '查看原稿'], ...pms.map((t) => [board + '#tasks/' + t.id, t.id])],
      });
    }
    return rows.sort(
      (a, b) => b.day.localeCompare(a.day) || order.indexOf(a.type) - order.indexOf(b.type),
    );
  }
  function match(row, query) {
    const text = normalize(
      [
        row.name,
        row.id,
        row.type,
        row.day,
        row.release,
        ...(row.days || []),
        row.status,
        row.note,
        row.parent,
        row.modules.join(' '),
        ...(row.versions || []).map((v) => v.sha + ' ' + v.role),
        ...row.references.map((x) => x[1]),
      ].join(' '),
    );
    return query.split(/\s+/).every((word) => text.includes(word));
  }
  function renderRows(rows) {
    return rows
      .map(
        (r) => `<details class="rec" data-key="${e(r.id)}">
      <summary><span class="rec-date">${e(r.day || '跨期记录')}</span><div><div class="rec-id">${e(r.type)}　<code>${e(r.id)}</code></div><b>${e(r.name)}</b></div>${tag(e(r.status), 'rec-status')}${icon('down')}</summary>
      <div class="rec-body">${r.note ? `<p>${e(r.note)}</p>` : ''}
        ${r.days?.length > 1 ? `<p>记录日期　${e(r.days.join('、'))}</p>` : ''}
        ${r.release ? `<p>${r.type === '版本标签' ? 'Git 标签' : '基线桌面版本'}　${e(r.release)}</p>` : ''}
        ${r.versions?.length ? `<div class="rec-versions">${r.versions.map((v) => `<span>${e(v.role)}　<code title="${e(v.sha)}">${e(v.sha.slice(0, 10))}</code></span>`).join('')}</div>` : ''}
        ${
          r.modules.length
            ? `<div class="rec-refs">关联模块　${uniq(r.modules)
                .map((k) => ref(board + '#modules/' + k, k))
                .join('　')}</div>`
            : ''
        }
        ${links(r.references)}
      </div></details>`,
      )
      .join('');
  }
  function render(data, args) {
    const rows = history(data);
    const values = [...args];
    const select = (
      index,
      label,
      ls,
    ) => `<label>${label}<select data-rec="${index}" aria-label="归档${label}"><option value="">全部${label}</option>
      ${ls.map((x) => `<option value="${e(x)}"${x === values[index] ? ' selected' : ''}>${e(x)}</option>`).join('')}</select></label>`;
    const versions = uniq([
      ...rows.map((r) => r.release),
      ...rows.flatMap((r) => r.versions?.map((v) => v.sha.slice(0, 7)) || []),
    ]);
    const fields =
      select(0, '类型', order) +
      select(
        1,
        '日期',
        uniq(rows.flatMap((x) => x.days || [x.day]))
          .sort()
          .reverse(),
      ) +
      select(
        2,
        '模块',
        data.modules.map((m) => m.id),
      ) +
      select(
        3,
        '状态',
        // Keep the pending filter selectable after the last resolution.
        uniq([
          ...rows.filter((r) => !values[0] || r.type === values[0]).map((r) => r.status),
          ...(values[0] === '提议' ? ['提议中'] : []),
        ]),
      ) +
      select(4, '版本', versions);
    return `<div class="page-head"><div><h2>历史归档</h2><p>从任务、决策、测试到问题，按记录发生的时间回查。</p></div><a class="vh-action" href="../04-归档说明/README.md">历史原件说明 ${icon('external')}</a></div>
      <div class="rec-notes">PM 日期取编号，DEC 取记录日期，问题与提议取批次开始日。复验按实际执行日查询，跨日显示末日。版本可选本地标签、桌面版本或提交。模块取已登记的关联。</div>
      <div class="rec-filters">${fields}<label>检索<input type="text" id="rec-q" data-rec="5" aria-label="检索归档" value="${e(values[5])}" placeholder="任务、问题、版本或关键词"></label></div>
      <div class="rec-tools"><span id="rec-total" aria-live="polite"></span><a href="#archive">清空筛选</a></div>
      <div id="rec-results" class="panel"></div>`;
  }
  function bind(data, redraw) {
    const rows = history(data);
    const controls = Array.from(document.querySelectorAll('[data-rec]'));
    const panel = document.getElementById('rec-results');
    function list() {
      const [type, day, mod, status, sha, q] = controls.map((el) => el.value);
      const results = rows.filter(
        (r) =>
          (!type || r.type === type) &&
          (!day || r.day === day || r.days?.includes(day)) &&
          (!mod || r.modules.includes(mod)) &&
          (!status || r.status === status) &&
          (!sha || r.release === sha || r.versions?.some((x) => x.sha.startsWith(sha))) &&
          (!q || match(r, normalize(q))),
      );
      document.getElementById('rec-total').textContent =
        results.length + ' / ' + rows.length + ' 条记录';
      const proposals = asks.filter((a) => a.batch === q);
      const resolvedBatch =
        !results.length &&
        type === '提议' &&
        status === '提议中' &&
        !day &&
        !mod &&
        !sha &&
        proposals.length > 0 &&
        proposals.every((a) => VHReport.resolvedBy(a));
      panel.innerHTML =
        renderRows(results) ||
        (resolvedBatch
          ? `<div class="empty">该批次的议题均已裁决，实施与验收进度请查看开发看板。${ref('#archive/提议///已裁决//' + encodeURIComponent(q), '查看本批决策')}</div>`
          : '<div class="empty">没有匹配的记录，请修改筛选。</div>');
    }
    list();
    document
      .querySelector('.rec-tools a')
      .addEventListener('click', (ev) => VH.resetFilters(ev, '#archive', redraw, '[data-rec="0"]'));
    controls.forEach((el, i) => {
      el.addEventListener(i === 5 ? 'input' : 'change', () => {
        if (i === 0) controls[3].value = '';
        const hash = (
          '#archive/' + controls.map((x) => encodeURIComponent(x.value)).join('/')
        ).replace(/\/+$/, '');
        if (i === 5) {
          historyReplace(hash);
          list();
        } else VH.filterRoute(hash, redraw, '[data-rec="' + i + '"]');
      });
    });
  }
  function historyReplace(hash) {
    window.history.replaceState(null, '', hash);
  }
  window.VHArchive = { render, bind };
})();
