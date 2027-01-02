/* 审计摘要通过 progress.py 从批次快照提取。与实时台账分开，旧批次仍可按编号回查。 */
(() => {
  'use strict';
  const { batches, issues, decisions, roles, trials, diagrams, progress: p } = VHIndex;
  const { esc: e, icon } = VH;
  const here = document.documentElement.dataset.docsRoot || '../';
  const board = here + '07-开发任务/index.html';
  const center = here + '00-项目管理中心/index.html';
  const batch = batches.at(-1);
  const latest = (rows) => rows.filter((r) => r.batch === batch.id);
  const page = (id) => here + batches.find((b) => b.id === id).href;
  const url = (to = '', id = batch.id) => page(id) + (to ? '#' + to : '');
  const link = (to, name, id, style = '') =>
    `<a href="${e(url(to, id))}" class="${style}">${e(name)}</a>`;
  const note = (k, level) => `<span class="vh-pill" data-level="${level || ''}">${e(k)}</span>`;
  const priorities = ['P0', 'P1', 'P2', 'P3'];
  const rows = latest(issues);
  const resolvedBy = (q) => VHIndex.resolutions[q.batch + '/' + q.id];
  const asks = latest(decisions).filter((q) => q.status === '提议中' && !resolvedBy(q));
  const pendingUrl = center + '#archive/提议///提议中//' + batch.id;
  const pendingLink = () => `<a href="${pendingUrl}">${asks.length} 项待确认</a>`;
  function nextItem(full = false) {
    const next = asks[0];
    const destination = next ? url('decisions/' + next.id) : center + '#decisions';
    const label = next ? '先议 ' + next.id : '查看决策';
    return `<a class="vh-action${full ? ' solid' : ''}" href="${destination}">${label} ${icon(full ? 'next' : 'right')}</a>`;
  }
  const critical = rows.filter((i) => i.priority === 'P0');
  const includeKeys = ({
    modules = [],
    cases = [],
    lists = [],
    work = [],
    issues = [],
    checks = [],
    proposals = [],
  }) => [...modules, ...cases, ...lists, ...work, ...issues, ...checks, ...proposals].join(' ');
  function findBooks(text) {
    const hash = '#find/' + encodeURIComponent(text.trim());
    return (
      '<div class="vh-book-links"><span>在正文中查找</span>' +
      '<a href="' +
      here +
      '00-项目管理中心/阅读.html' +
      hash +
      '">项目知识库</a>' +
      '<a href="' +
      here +
      '05-技术架构/技术手册.html' +
      hash +
      '">技术手册</a>' +
      '<a href="' +
      url('search/' + encodeURIComponent(text.trim())) +
      '">本批审计</a></div>'
    );
  }
  function resources() {
    return [
      ...batches.map((b) => ({
        kind: '质量审计',
        name: '阶段性质量审计',
        hint: b.summary,
        url: page(b.id),
        terms: b.id + ' ' + b.commit,
      })),
      ...issues.map((i) => ({
        kind: '审计问题',
        id: i.id,
        name: i.title,
        hint: i.priority + '　' + i.evidenceKind + '　' + i.status + '　' + i.modules.join('、'),
        url: url('issues/' + i.id, i.batch),
        terms: includeKeys(i),
      })),
      ...decisions.map((i) => ({
        kind: resolvedBy(i) ? '已裁决' : i.status,
        id: i.id,
        name: i.name,
        hint: i.area + '　' + i.issues.join('、'),
        url: resolvedBy(i)
          ? center + '#decision/' + resolvedBy(i)
          : url('decisions/' + i.id, i.batch),
        terms: includeKeys(i),
      })),
      ...trials.map((i) => ({
        kind: '隔离复验',
        id: i.id,
        name: i.name,
        hint: i.kind + '　' + i.issues.join('、'),
        url: url('tests/' + i.id, i.batch),
        terms: includeKeys(i),
      })),
      ...diagrams.map((i) => ({
        kind: '审计图解',
        name: i.title,
        hint: '图 ' + i.id + '　' + i.batch,
        url: url('maps/' + i.id, i.batch),
        terms: includeKeys(i),
      })),
    ];
  }
  function counts() {
    return `<div class="vh-impacts" role="group" aria-label="按优先级筛选审计问题">${priorities
      .map(
        (level) =>
          `<a href="${url('issues?priority=' + level)}">${note(level, level)}<b>${rows.filter((r) => r.priority === level).length}</b></a>`,
      )
      .join('')}</div>`;
  }
  function compact() {
    return `<section class="vh-audit-bar" aria-label="阶段性质量审计"><div><a class="vh-run" href="${url()}">${icon('pulse')}阶段审计 <span>· ${rows.length} 项问题</span></a>
        <div class="vh-audit-links">${link('tests', batch.tests + ' 组复验')}${pendingLink()}${link('roadmap', '处理顺序')}</div>
      </div>${counts()}${nextItem()}</section>`;
  }
  function main() {
    return `<section class="vh-report" aria-label="当前阶段与待审事项">
      <div class="vh-report-lead">
        <div class="vh-report-key">${icon('pulse')}<strong>阶段性质量审计</strong><span>${e(batch.id)}</span></div>
        <h1>${e(p.headline)}</h1>
        <p>${e(p.next)}</p>
        <div class="vh-row">
          ${nextItem(true)}
          ${link('', '完整报告', batch.id, 'vh-action')}
        </div>
      </div>
      <div class="vh-report-list">
        <div><b>${e(batch.gate)}</b>${note(critical.length + ' 项 P0', 'P0')}</div>
        ${critical.map((it) => `<a href="${url('issues/' + it.id)}"><code>${e(it.id)}</code><span>${e(it.title)}</span>${icon('right')}</a>`).join('')}
      </div>
      <div class="vh-report-tail">
        <div>${link('issues', '共 ' + rows.length + ' 项问题')}<span>覆盖 ${batch.modules} 个模块，${batch.proof['运行复现']} 项问题有运行复现</span></div>
        ${counts()}
        <div class="vh-audit-links">${link('tests', batch.tests + ' 组复验')}${pendingLink()}${link('roadmap', '处理顺序')}</div>
      </div>
    </section>`;
  }
  function auditNav() {
    return `<p>质量审计</p><a href="${url()}">${icon('pulse')}审计概览</a>
    <a href="${url('issues')}">${icon('risk')}问题清单<span class="count">${rows.length}</span></a>
    <a href="${pendingUrl}">${icon('flag')}待确认事项<span class="count">${asks.length}</span></a>`;
  }
  function matching(key) {
    return rows.filter((issue) =>
      ['cases', 'lists', 'modules', 'work'].some((k) => issue[k].includes(key)),
    );
  }
  function joins(key) {
    const hits = matching(key),
      role = latest(roles).find((r) => r.id === key);
    const links = hits.map((x) =>
      link('issues/' + x.id, x.priority + ' · ' + x.id, x.batch, 'vh-related'),
    );
    if (role)
      links.unshift(link('modules/' + key, '职责与证据 · ' + role.tag, role.batch, 'vh-related'));
    if (key === batch.id) links.push(link('', '报告、记录与交接', batch.id, 'vh-related'));
    return links.length
      ? `<div class="vh-joins"><strong>关联审计</strong><div>${links.join('')}</div></div>`
      : '';
  }
  window.VHReport = {
    main,
    resolvedBy,
    findBooks,
    compact,
    auditNav,
    resources,
    joins,
    matching,
    link,
    url,
    batch,
    rows,
    asks,
    roles: latest(roles),
    board,
    center,
  };
})();
