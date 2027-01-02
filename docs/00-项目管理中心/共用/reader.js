// 离线阅读工具。file: 下各页不一定共享储存，拒绝储存时仅应用到本页。
(() => {
  'use strict';
  const root = document.documentElement;
  const key = 'matrix.documentation.reader.v1';
  const svg = {
    top: 'M5 11l7-7 7 7M12 4v16',
    next: 'M4 12h16m-6-6 6 6-6 6',
    external: 'M5 19 19 5M6 5h13v13',
    right: 'M9 5l7 7-7 7',
    down: 'M5 9l7 7 7-7',
    check: 'M4 12l5 5L20 6',
    print: 'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1',
    type: 'M3 7V4h18v3M12 4v16M8 20h8',
    book: 'M3 4h5q4 0 4 3 0-3 4-3h5v15h-5q-4 0-4 2 0-2-4-2H3zM12 7v14',
    search: 'M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0',
    home: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    archive: 'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
    history: 'M3 11a9 9 0 1 1 1 5M3 5v6h6m3-4v5l4 2',
    board: 'M3 4h18v16H3zM3 9h18M9 9v11M15 9v11M3 14h6m6 1h6',
    stack: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
    pulse: 'M2 13h5l3-10 4 18 3-10 2 2h3',
    test: 'M6 3h12M9 3v7l-6 9q-1 2 2 2h14q3 0 2-2l-6-9V3M7 14h10',
    flag: 'M5 21V4M5 5c6-5 9 5 15 0v10c-6 5-9-5-15 0',
    risk: 'M12 3 2 21h20zM12 9v5m0 3v.3',
    map: 'M9 3h6v5H9zM12 8v4M5 16v-4h14v4M2 16h6v5H2zM16 16h6v5h-6z',
    code: 'M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18',
    list: 'M4 5h2m4 0h11M4 12h2m4 0h11M4 19h2m4 0h11',
    doc: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h6',
    file: 'M2 6V4h8l2 2h10v14H2zM2 10h20',
    menu: 'M3 4h18v16H3zM9 4v16',
    close: 'M5 5l14 14M5 19 19 5',
    plus: 'M12 4v16M4 12h16',
    minus: 'M4 12h16',
    copy: 'M8 8h12v13H8zM4 16V3h12',
    info: 'M12 11v5m0-9v.1M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
  };
  const icon = (name) =>
    `<svg class="vh-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="${svg[name] || svg.doc}"/></svg>`;
  const logo = `<svg viewBox="0 0 42 42" aria-hidden="true">
    <rect x="1" y="1" width="40" height="40" rx="12" fill="#113d49"/>
    <path fill="#76d4bb" d="M9 9c0-2 2-2 4-1l20 11q4 2 0 4L13 34q-4 2-4-2v-7l10-4-10-4z"/>
    <path fill="#fff" d="M16 14q0-2 2-1l14 7q2 1 0 2l-14 7q-2 1-2-1z"/>
  </svg>`;
  const brand = (href) =>
    `<a class="vh-brand" href="${href}" aria-label="VideoHub Matrix 文档首页">${logo}<span>VideoHub<small>Matrix 3.0</small></span></a>`;
  const escape = (s) =>
    String(s ?? '').replace(
      /[<>&"']/g,
      (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c],
    );
  function options(target, { night = true } = {}) {
    if (!target) return;
    const fields = [
      [
        'font',
        '正文字体',
        [
          ['kai', '楷体'],
          ['sans', '系统黑体'],
        ],
      ],
      [
        'size',
        '正文字号',
        [
          ['s', '17'],
          ['m', '18'],
          ['l', '20'],
        ],
      ],
      ...(night
        ? [
            [
              'tone',
              '阅读主题',
              [
                ['day', '浅色'],
                ['evening', '深色'],
              ],
            ],
          ]
        : []),
    ];
    let values = {};
    try {
      const stored = JSON.parse(localStorage.getItem(key));
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) values = stored;
    } catch {
      /* 阅读设置不可用时仍支持本页调整。 */
    }
    const book = document.body.classList.contains('book');
    const wrap = document.createElement('div');
    wrap.className = 'vh-tools';
    wrap.innerHTML = `<button type="button" class="vh-btn" aria-expanded="false" aria-controls="vh-options" aria-label="阅读设置" title="阅读设置">${icon('type')}</button>
      <div class="vh-options" id="vh-options" hidden><strong>阅读设置</strong>
      ${fields.map(([field, name, choices]) => `<div role="group" aria-label="${name}">${choices.map(([value, label]) => `<button type="button" data-control="${field}" data-value="${value}" class="vh-${value}">${label}</button>`).join('')}</div>`).join('')}
      <div><button type="button" class="vh-print">${icon('print')}打印当前页</button>${book ? '<button type="button" class="vh-print vh-all" title="打印本册正文，保留原版附件入口">全册正文</button>' : ''}</div></div>`;
    target.append(wrap);
    const trigger = wrap.firstElementChild,
      panel = wrap.lastElementChild;
    function apply() {
      for (const [field, , choices] of fields) {
        const value = choices.some(([v]) => v === values[field])
          ? values[field]
          : { font: 'kai', size: 'm', tone: 'day' }[field];
        root.dataset[field] = value;
        wrap
          .querySelectorAll('[data-control="' + field + '"]')
          .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === value)));
      }
    }
    function toggle(open) {
      panel.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
    }
    trigger.addEventListener('click', () => toggle(panel.hidden));
    panel.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.classList.contains('vh-print')) {
        toggle(false);
        if (b.classList.contains('vh-all')) {
          document.body.classList.add('print-all');
          window.addEventListener('afterprint', () => document.body.classList.remove('print-all'), {
            once: true,
          });
        }
        window.print();
        return;
      }
      values[b.dataset.control] = b.dataset.value;
      try {
        localStorage.setItem(key, JSON.stringify(values));
      } catch {}
      apply();
    });
    document.addEventListener('click', (e) => {
      if (!wrap.contains(e.target)) toggle(false);
    });
    document.addEventListener('focusin', (e) => {
      if (!wrap.contains(e.target)) toggle(false);
    });
    window.addEventListener('hashchange', () => toggle(false));
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && !panel.hidden) {
          e.stopImmediatePropagation();
          toggle(false);
          trigger.focus();
        }
      },
      true,
    );
    apply();
  }
  function position() {
    const line = document.createElement('div');
    line.className = 'vh-line';
    line.setAttribute('aria-hidden', 'true');
    const top = document.createElement('button');
    top.type = 'button';
    top.className = 'vh-btn vh-top';
    top.title = '返回顶部';
    top.setAttribute('aria-label', '返回顶部');
    top.innerHTML = icon('top');
    top.onclick = () => {
      window.scrollTo(0, 0);
      (document.querySelector('[data-start]') || document.querySelector('main'))?.focus({
        preventScroll: true,
      });
    };
    document.body.append(line, top);
    let busy = false;
    function show() {
      if (busy) return;
      busy = true;
      requestAnimationFrame(() => {
        const all = root.scrollHeight - innerHeight;
        line.style.transform =
          'scaleX(' + (all > 0 ? Math.max(0, Math.min(1, window.scrollY / all)) : 0) + ')';
        top.hidden = scrollY < 460;
        busy = false;
      });
    }
    addEventListener('scroll', show, { passive: true });
    addEventListener('resize', show);
    new ResizeObserver(show).observe(document.body);
    show();
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
    const input = document.createElement('textarea');
    input.value = text;
    input.readOnly = true;
    input.style.position = 'fixed';
    input.style.left = '-8000px';
    document.body.append(input);
    let ok = false;
    try {
      input.select();
      ok = document.execCommand('copy');
    } catch {}
    input.remove();
    return ok;
  }
  function blocks(container) {
    container.querySelectorAll('pre').forEach((p) => {
      p.tabIndex = 0;
      if (p.previousElementSibling?.classList.contains('vh-copy')) return;
      const b = document.createElement('button');
      b.className = 'vh-copy';
      b.type = 'button';
      b.innerHTML = icon('copy') + '复制';
      b.onclick = async () => {
        const ok = await copy(p.textContent);
        b.textContent = ok ? '已复制' : '请手动复制';
        b.focus({ preventScroll: true });
        setTimeout(() => {
          b.innerHTML = icon('copy') + '复制';
        }, 2200);
      };
      p.before(b);
    });
  }
  let watch;
  function toc(article, box) {
    watch?.abort();
    watch = new AbortController();
    if (!article || !box) return;
    const headings = [...article.querySelectorAll('h2[id],h3[id]')];
    box.innerHTML = headings
      .map(
        (h) =>
          `<a class="vh-${h.tagName}" href="#${encodeURIComponent(h.id)}">${escape(h.textContent)}</a>`,
      )
      .join('');
    const links = [...box.children];
    function mark() {
      let found = 0;
      if (innerHeight + scrollY >= root.scrollHeight - 2 && scrollY > 0)
        found = headings.length - 1;
      else
        for (let i = 0; i < headings.length && headings[i].getBoundingClientRect().top < 145; i++)
          found = i;
      links.forEach((a, i) => {
        if (i === found && a.getAttribute('aria-current') !== 'location') {
          a.setAttribute('aria-current', 'location');
          const parent = box.parentElement;
          if (
            parent.scrollHeight > parent.clientHeight &&
            (a.offsetTop < parent.scrollTop + 30 ||
              a.offsetTop > parent.scrollTop + parent.clientHeight - 40)
          )
            parent.scrollTop = a.offsetTop - 80;
        } else if (i !== found) a.removeAttribute('aria-current');
      });
    }
    window.addEventListener('scroll', mark, { passive: true, signal: watch.signal });
    window.addEventListener('resize', mark, { signal: watch.signal });
    requestAnimationFrame(mark);
  }
  function tabTitle(title, context) {
    document.title = title + ' · ' + context + ' · VideoHub Matrix';
  }
  // 更改地址和筛选结果在同一次事件里完成，避免清空后下一次操作沿用旧控件。
  function filterRoute(hash, render, focusSelector) {
    if (location.hash !== hash) history.pushState(null, '', hash);
    render();
    document.querySelector(focusSelector)?.focus({ preventScroll: true });
  }
  function resetFilters(event, hash, render, first) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
      return;
    event.preventDefault();
    filterRoute(hash, render, first);
  }
  function period({start,end}) {
    const first = start.slice(0,10);
    const last = end?.slice(0,10);
    return !last || last===first ? first : first + ' 至 ' + (first.slice(0,4)===last.slice(0,4)?last.slice(5):last);
  }
  window.VH = {
    period,
    icon,
    logo,
    brand,
    esc: escape,
    options,
    position,
    blocks,
    copy,
    toc,
    tabTitle,
    filterRoute,
    resetFilters,
  };
})();
