(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const { esc: e, icon } = VH,
    { progress: p } = VHIndex;
  const { batch } = VHReport;
  $('phaseNow').innerHTML =
    `<div><span class="vh-pill">阶段 ${e(p.phase.id)}</span><b>${e(p.phase.name)}</b><span>·　${e(p.phase.status)}</span></div><div>审计基线 <code>${e(batch.commit.slice(0, 7))}</code>　${e(VH.period(batch))}</div>`;
  $('audit').innerHTML = VHReport.main();
  $('listMark').textContent = '已勾选 ' + p.marked + ' / ' + p.total + ' 项';
  $('caseMark').textContent = p.pending + ' 项待执行';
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
