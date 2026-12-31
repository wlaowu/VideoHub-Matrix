(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const { esc: e, icon } = VH,
    { progress: p } = VHIndex;
  const states = ['已完成', '部分完成', '待验证', '未开发'];
  const sum = (counts) => states.reduce((n, state) => n + counts[state], 0);

  // The document home and management center use the same per-phase totals.
  globalThis.VHPhaseSummary = (phase, board, acceptance) => {
    if (!phase?.business || !phase.joint || !phase.acceptance) return '';
    const { owned, related, passed } = phase.acceptance;
    const track = (key, title) => {
      const count = phase[key];
      return `<a data-track="${key}" href="${e(board)}#lists/${e(phase.id)}?track=${key}">
        <strong>${title}<b>${sum(count)} 项</b></strong>
        <span class="vh-split">${states.map((name) => `<span>${name} <b>${count[name]}</b></span>`).join('')}</span>
        ${icon('right')}</a>`;
    };
    return `<section class="vh-breakdown" aria-label="阶段 ${e(phase.id)} 进度">
      <div class="vh-breakdown-head">
        <h2>阶段 ${e(phase.id)} · ${e(phase.name)}</h2>
        <span>业务、联调与正式验收分别统计。</span>
      </div>
      ${track('business', '业务开发')}
      ${track('joint', '联调验证')}
      <a data-track="acceptance" href="${e(acceptance)}/${e(phase.id)}">
        <strong>正式验收<b>${related} 项</b></strong>
        <span class="vh-split"><span>已通过 <b>${passed}</b></span>
        <span>本阶段负责 <b>${owned}</b></span><span>其他阶段负责 <b>${related - owned}</b></span></span>
        ${icon('right')}</a>
    </section>`;
  };

  // On the management center only the shared renderer is needed.
  if (!$('phaseNow')) return;
  const { batch } = VHReport;
  $('phaseNow').innerHTML = VHPhaseSummary(
    p.phase,
    '07-开发任务/index.html',
    '00-项目管理中心/index.html#acceptance',
  );
  $('auditInfo').innerHTML =
    `<div>核对日期 ${e(p.date)}　·　${e(p.phase.status)}</div><div>审计基线 <code>${e(batch.commit.slice(0, 7))}</code>　${e(VH.period(batch))}</div>`;
  $('audit').innerHTML = VHReport.main();
  $('listMark').textContent = '各阶段分项与依赖';
  $('caseMark').textContent = '全项目 ' + p.pending + ' 项待执行';
  document
    .querySelectorAll('[data-icon]')
    .forEach((a) => a.insertAdjacentHTML('afterbegin', icon(a.dataset.icon)));
  const nav = [...document.querySelectorAll('#rail a[href^="#"]')];
  function mark() {
    const hash = location.hash;
    nav.forEach((a) => {
      if (a.hash === (hash || '#start')) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    if (hash === '#past') $('past').open = true;
  }
  mark();
  const input = $('q'),
    base = '00-项目管理中心/index.html#search/';
  const index = [...document.querySelectorAll('main a[href],#rail a:not(.vh-brand)')].map((a) => ({
    name: a.textContent.trim(),
    kind: '文档入口',
    url: a.getAttribute('href'),
  }));
  index.push(
    ...VHReport.resources(),
    ...VHReport.roles.map((m) => ({
      name: m.name,
      kind: '模块边界',
      id: m.id,
      url: VHReport.url('modules/' + m.id),
    })),
  );
  const norm = (v) => v.normalize('NFKC').toLowerCase().trim();
  const keyHit = (r, key) =>
    norm(r.id || '') === key ? 0 : norm(r.name) === key ? 1 : norm(r.name).includes(key) ? 2 : 3;
  function filter() {
    const value = norm(input.value);
    $('hits').hidden = !value;
    $('start').hidden = !!value;
    if (!value) {
      $('hits').replaceChildren();
      return;
    }
    const terms = value.split(/\s+/);
    const seen = new Set();
    const rows = index
      .filter((r) =>
        terms.every((w) => norm([r.id, r.name, r.hint, r.terms].join(' ')).includes(w)),
      )
      .sort((a, b) => keyHit(a, value) - keyHit(b, value))
      .filter((r) => !seen.has(r.url) && seen.add(r.url));
    $('hits').innerHTML =
      `<div class="guide-band"><h2>快捷匹配 · ${rows.length} 项</h2><button type="button" class="vh-action" id="cancelFind">取消搜索</button></div>
    <p>按回车检索全部台账、正式验收和文档目录。Esc 返回。</p>
    <a class="vh-action solid" href="${base + encodeURIComponent(input.value.trim())}">全局搜索「${e(input.value.trim())}」${icon('next')}</a>
    ${VHReport.findBooks(input.value)}
    ${rows.map((r) => `<a class="match" href="${e(r.url)}"><span>${e(r.id || r.kind)}</span><span>${e(r.name)}</span>${icon('right')}</a>`).join('')}`;
    $('cancelFind').onclick = () => {
      clear();
      input.focus();
    };
    window.scrollTo(0, 0);
  }
  function clear() {
    input.value = '';
    filter();
  }
  input.addEventListener('input', filter);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      clear();
    }
    if (event.key === 'Enter' && input.value.trim())
      location.href = base + encodeURIComponent(input.value.trim());
  });
  window.addEventListener('hashchange', () => {
    clear();
    mark();
  });
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[href^="#"]');
    if (!a || ev.defaultPrevented) return;
    if (a.hash === '#past') $('past').open = true;
    if (input.value) clear();
  });
})();
