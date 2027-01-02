/* 按清单原状态组织。审计风险是交叉引用，不回写开发状态。 */
((g) => {
  const { esc: e, icon } = g.VH;
  const { matching, url } = g.VHReport;
  const unique = (rows) => [...new Set(rows)];
  function render(data) {
    const args = new URLSearchParams(location.hash.split('?')[1] || '');
    const val = (k) => args.get(k) || '';
    const stages = data.phases.map((s) => [s.id, s.id + ' ' + s.name]);
    const states = unique(data.lists.map((r) => r.status));
    const options = [
      ['stage', '阶段', stages],
      ['module', '模块', data.modules.map((r) => [r.id, r.id + ' ' + r.name])],
      ['state', '清单状态', states],
      ['priority', '关联风险', ['P0', 'P1', 'P2', 'P3', ['none', '无直接关联']]],
    ];
    const pick = (key, name, items) =>
      `<label>${name}<select data-pick="${key}" aria-label="按${name}筛选"><option value="">全部${name}</option>${items
        .map((item) => {
          const [k, text] = Array.isArray(item) ? item : [item, item];
          return `<option value="${e(k)}"${val(key) === k ? ' selected' : ''}>${e(text)}</option>`;
        })
        .join('')}</select></label>`;
    const priorities = val('priority');
    const rows = data.lists
      .map((r) => {
        const hits = matching(r.id);
        const modules = data.modules.filter((m) => m.lists.includes(r.id));
        return { ...r, hits, modules };
      })
      .filter(
        (r) =>
          (!val('stage') || r.id.startsWith(val('stage') + '-')) &&
          (!val('module') || r.modules.some((m) => m.id === val('module'))) &&
          (!val('state') || r.status === val('state')) &&
          (!priorities ||
            (priorities === 'none'
              ? !r.hits.length
              : r.hits.some((i) => i.priority === priorities))),
      );
    const summary = `<div class="vh-board-heading"><div><h2>按清单状态查看</h2><p>业务与联调分列，其他阶段沿用原勾选。优先级按关联的审计问题筛选。</p></div>
       <a class="vh-action" href="#lists">${icon('list')}切换列表</a></div>
       <div class="rec-filters">${options.map((o) => pick(...o)).join('')}</div>
       <div class="rec-tools"><span>${rows.length} / ${data.lists.length} 份清单</span><a href="#queue">清空筛选</a></div>`;
    const card = (r) => {
      const impacts = unique(r.hits.map((h) => h.priority)).sort();
      const label = r.counts
        ? `${e(r.track)} · ${r.steps.length} 项`
        : `勾选 ${r.steps.filter(([ok]) => ok).length} / ${r.steps.length}`;
      const counts = r.counts
        ? `<div class="lane-flags lane-counts">${Object.entries(r.counts)
            .map(([state, count]) => `<small>${e(state)} <b>${count}</b></small>`)
            .join('')}</div>`
        : '';
      return `<div class="lane-item">
        <div><code>${e(r.id)}</code><small>${label}</small></div>
        <a class="lane-name" href="#lists/${e(r.id)}">${e(r.name)} ${icon('right')}</a>
        ${counts}<p>${e(r.now)}</p>
        ${impacts.length ? `<div class="lane-flags">${impacts.map((k) => `<a class="vh-pill" data-level="${k}" href="${url('issues?list=' + r.id + '&amp;priority=' + k)}">${k} · ${r.hits.filter((x) => x.priority === k).length}</a>`).join('')}</div>` : ''}
        <details><summary>前置与下一步</summary><p>${e(r.need || '参见清单原文')}</p><p>${e(r.next)}</p>
          <div class="rec-links">${r.modules.map((m) => `<a href="#modules/${m.id}">${m.id} ${e(m.name)}</a>`).join('')}</div>
        </details></div>`;
    };
    const lanes = states.map((state) => {
      const set = rows.filter((r) => r.status === state);
      if (!set.length) return '';
      return `<section class="lane"><div class="lane-top"><b>${e(state)}</b><span>${set.length} 份</span></div>${set.map(card).join('')}</section>`;
    });
    return (
      summary +
      (rows.length
        ? `<div class="vh-lanes">${lanes.join('')}</div>`
        : '<div class="empty">没有符合条件的清单。</div>')
    );
  }
  function bind(el, redraw) {
    el.addEventListener('click', (ev) => {
      if (ev.target.closest('.rec-tools a[href="#queue"]'))
        VH.resetFilters(ev, '#queue', redraw, '[data-pick="stage"]');
    });
    el.addEventListener('change', (ev) => {
      if (!ev.target.matches('[data-pick]')) return;
      const query = new URLSearchParams();
      el.querySelectorAll('[data-pick]').forEach((s) => {
        if (s.value) query.set(s.dataset.pick, s.value);
      });
      const hash = '#queue' + (query.size ? '/?' + query.toString() : '');
      g.VH.filterRoute(hash, redraw, '[data-pick="' + ev.target.dataset.pick + '"]');
    });
  }
  g.VHLanes = { render, bind };
})(window);
