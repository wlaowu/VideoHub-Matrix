(() => {
  const $ = (id) => document.getElementById(id);
  const { brand, icon, options, position } = VH;
  const home = document.documentElement.dataset.home || '../../../index.html';
  $('brand').innerHTML = brand(home);
  const nav = $('navButton');
  nav.innerHTML = icon('menu');
  const backdrop = document.createElement('button');
  backdrop.setAttribute('aria-label', '关闭导航');
  backdrop.className = 'vh-backdrop';
  document.body.append(backdrop);
  const narrow = matchMedia('(max-width:1000px)');
  function open(show) {
    document.body.classList.toggle('fold', !narrow.matches && !show);
    document.body.classList.toggle('reveal', narrow.matches && show);
    nav.setAttribute('aria-expanded', String(show));
    document.querySelector('.vh-work').inert = narrow.matches && show;
    if (narrow.matches && show) $('rail').querySelector('a[aria-current],a')?.focus();
  }
  nav.onclick = () => open(nav.getAttribute('aria-expanded') !== 'true');
  const reset = () => open(!narrow.matches);
  narrow.addEventListener('change', reset);
  reset();
  const close = () => {
    if (narrow.matches) {
      open(false);
      nav.focus();
    }
  };
  $('rail').addEventListener('click', (e) => {
    if (e.target.closest('a')) close();
  });
  backdrop.onclick = close;
  const input = $('q');
  input.parentElement.insertAdjacentHTML('afterbegin', icon('search'));
  window.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape' && document.body.classList.contains('reveal')) {
      close();
      return;
    }
    if (
      e.key === '/' &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !e.target.closest('input,select,textarea')
    ) {
      e.preventDefault();
      close();
      input.focus();
      input.select();
    }
  });
  document.querySelector('.vh-skip').onclick = (e) => {
    e.preventDefault();
    $('part').focus();
  };
  options($('prefs'));
  position();
})();
