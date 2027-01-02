(() => {
  'use strict';
  const { icon, esc: e } = VH;
  const $ = (id) => document.getElementById(id);
  const field = $('q'),
    results = $('results'),
    nav = $('chapters'),
    articles = Array.from(document.querySelectorAll('#chapters-body>article'));
  const labels = [...nav.querySelectorAll('a')],
    index = [];
  const focus = $('focus');
  const volume = $('volume').textContent;
  focus.innerHTML = icon('book');
  focus.onclick = () => {
    const reading = document.body.classList.toggle('quiet');
    focus.setAttribute('aria-pressed', String(reading));
    focus.title = reading ? '退出专注阅读' : '专注阅读';
  };
  $('navButton').addEventListener('click', () => {
    if (!document.body.classList.contains('quiet')) return;
    focus.click();
    if (!matchMedia('(max-width:1000px)').matches) {
      document.body.classList.remove('fold');
      $('navButton').setAttribute('aria-expanded', 'true');
    }
  });
  const norm = (s) => s.normalize('NFKC').toLowerCase();
  for (const article of articles) {
    article.classList.add('vh-reading');
    for (const check of article.querySelectorAll('li input[type="checkbox"][disabled]')) {
      check.setAttribute('aria-label', check.closest('li').textContent.trim());
    }
    for (const heading of article.querySelectorAll('thead th:first-child:empty')) {
      heading.textContent = '比较项';
    }
    for (const t of article.querySelectorAll('table')) {
      const before = t.parentElement;
      if (before.matches('.wide,.vh-wide')) before.classList.add('vh-wide');
      else {
        const wrap = document.createElement('div');
        wrap.className = 'vh-wide';
        wrap.tabIndex = 0;
        t.before(wrap);
        wrap.append(t);
      }
    }
    let s;
    for (const node of article.children) {
      if (/^H[1-3]$/.test(node.tagName) || !s) {
        s = {
          article: article.dataset.label,
          heading: node.textContent.trim(),
          id: node.id || article.id,
          text: '',
        };
        index.push(s);
      }
      s.text += ' ' + node.textContent.replace(/\s+/g, ' ').trim();
    }
  }
  const close = () => {
    field.value = '';
    results.replaceChildren();
    results.hidden = true;
    $('read').hidden = false;
  };
  const target = () => {
    let id;
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch {
      return null;
    }
    const node = $(id);
    return node?.closest('#chapters-body>article') ? node : null;
  };
  function show() {
    close();
    if (location.hash.startsWith('#find/'))
      history.replaceState(
        null,
        '',
        '#' + (document.querySelector('#chapters-body article.active') || articles[0]).id,
      );
    const node = target() || articles[0];
    const current = node.closest('article');
    const i = articles.indexOf(current);
    for (const article of articles) article.classList.toggle('active', article === current);
    for (const a of labels) {
      const active = a.hash === '#' + current.id;
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    VH.tabTitle(current.dataset.label, volume);
    VH.toc(current, $('toc'));
    $('outline').hidden = !$('toc').childElementCount;
    VH.blocks(current);
    const preview = current.querySelector('[data-preview]');
    document.querySelectorAll('[data-preview] iframe').forEach((frame) => {
      if (frame.parentElement !== preview) frame.remove();
    });
    if (preview && !preview.firstElementChild) {
      const frame = document.createElement('iframe');
      frame.src = preview.dataset.preview;
      frame.title = current.dataset.label + '原版';
      // These are the fixed, tracked local exhibits allowed by library.mjs.
      // They load sibling resources from file: just like the separate originals.
      frame.allowFullscreen = true;
      preview.append(frame);
    }
    $('paging').innerHTML = [articles[i - 1], articles[i + 1]]
      .map((n, j) =>
        n
          ? `<a href="#${n.id}"><small>${j ? '下一篇 →' : '← 上一篇'}</small>${e(n.dataset.label)}</a>`
          : '<span></span>',
      )
      .join('');
    const selected = labels.find((a) => a.classList.contains('active'));
    if (selected) {
      const rect = selected.getBoundingClientRect();
      const bounds = nav.getBoundingClientRect();
      if (
        rect.top < Math.max($('brand').getBoundingClientRect().bottom, bounds.top) ||
        rect.bottom > Math.min(innerHeight, bounds.bottom)
      )
        selected.scrollIntoView({ block: 'center' });
    }
    if (node !== current) {
      const scroll = () => node.scrollIntoView({ block: 'start' });
      scroll();
      if (document.fonts.status === 'loading')
        document.fonts.ready.then(() => {
          if (target() === node) scroll();
        });
    } else window.scrollTo(0, 0);
  }
  function search() {
    const q = norm(field.value.trim());
    if (!q) {
      show();
      return;
    }
    const words = q.split(/\s+/);
    const rows = index.filter((row) => words.every((w) => norm(row.text).includes(w)));
    $('read').hidden = true;
    results.hidden = false;
    results.innerHTML =
      `<div class="cap"><h1>本册找到 ${rows.length} 处</h1><button id="clear" class="vh-action" type="button">退出搜索</button></div>` +
      rows
        .map((r) => {
          const start = Math.max(norm(r.text).indexOf(words[0]) - 28, 0);
          const note =
            (start ? '…' : '') +
            r.text.slice(start, start + 106) +
            (r.text.length > start + 106 ? '…' : '');
          const slice = norm(note).indexOf(words[0]);
          const preview =
            slice < 0
              ? e(note)
              : e(note.slice(0, slice)) +
                '<mark>' +
                e(note.slice(slice, slice + words[0].length)) +
                '</mark>' +
                e(note.slice(slice + words[0].length));
          return `<a class="hit" href="#${e(r.id)}"><div><span>${e(r.article)}</span><b>${e(r.heading)}</b></div><p>${preview}</p></a>`;
        })
        .join('') +
      (!rows.length
        ? `<p>换一个关键词，或<a href="../00-项目管理中心/index.html#search/${encodeURIComponent(q)}">查全部项目资料</a>。</p>`
        : '');
    $('clear').onclick = () => {
      show();
      field.focus();
    };
    window.scrollTo(0, 0);
  }
  field.addEventListener('input', (ev) => {
    if (!ev.isComposing) search();
  });
  field.addEventListener('compositionend', search);
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[href^="#"]');
    if (a && a.hash === location.hash && !ev.defaultPrevented) {
      ev.preventDefault();
      show();
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.isComposing) return;
    if (ev.key === 'Escape') {
      if (field.value) {
        ev.preventDefault();
        show();
      } else if (document.body.classList.contains('quiet')) focus.click();
    }
    if (ev.key === 'Enter' && ev.target === field && field.value)
      results.querySelector('.hit')?.click();
  });
  function navigate() {
    if (location.hash.startsWith('#find/')) {
      let text;
      try {
        text = decodeURIComponent(location.hash.slice(6));
      } catch {
        text = '';
      }
      if (text.trim()) {
        field.value = text;
        VH.tabTitle('正文搜索', volume);
        search();
        return;
      }
    }
    show();
  }
  window.addEventListener('hashchange', navigate);
  navigate();
})();
