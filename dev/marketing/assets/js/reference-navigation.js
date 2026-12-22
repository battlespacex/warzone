/* Marketing-only section navigation. Native anchors remain usable without JS. */
(() => {
  'use strict';
  const nav = document.querySelector('.reference-nav');
  if (!nav) return;
  const toggle = nav.querySelector('.reference-nav-toggle');
  const list = nav.querySelector('ul');
  const entries = [...list.querySelectorAll('a[href^="#"]')].map(link => ({
    link, target: document.getElementById(link.getAttribute('href').slice(1))
  })).filter(item => item.target);
  if (!entries.length || !toggle) return;
  const compact = window.matchMedia('(max-width: 1279px)');
  const header = document.getElementById('site-header');
  let pending = false;
  let active = null;
  function setExpanded(expanded) {
    toggle.setAttribute('aria-expanded', String(expanded));
    list.hidden = !expanded;
  }
  function syncMode() {
    toggle.hidden = !compact.matches;
    setExpanded(!compact.matches);
    requestUpdate();
  }
  function update() {
    pending = false;
    const headerBottom = header?.getBoundingClientRect().bottom || 70;
    if (compact.matches) {
      const top = `${Math.ceil(headerBottom + 8)}px`;
      if (document.documentElement.style.getPropertyValue('--reference-nav-top') !== top) document.documentElement.style.setProperty('--reference-nav-top', top);
    }
    const offset = headerBottom + (compact.matches ? 112 : 44);
    let next = null;
    for (const item of entries) {
      if (item.target.getBoundingClientRect().top <= offset) next = item;
    }
    if (next === active) return;
    active?.link.removeAttribute('aria-current');
    next?.link.setAttribute('aria-current', 'location');
    active = next;
    // Keep the active desktop link visible inside a short sidebar, without scrolling the page.
    if (next && !compact.matches) {
      const sidebar = nav.closest('.reference-sidebar');
      if (sidebar) {
        const a = next.link.getBoundingClientRect(), b = sidebar.getBoundingClientRect();
        if (a.bottom > b.bottom) sidebar.scrollTop += a.bottom - b.bottom + 8;
        else if (a.top < b.top) sidebar.scrollTop -= b.top - a.top + 8;
      }
    }
  }
  function requestUpdate() {
    if (!pending) { pending = true; requestAnimationFrame(update); }
  }
  nav.classList.add('is-enhanced');
  toggle.addEventListener('click', () => setExpanded(list.hidden));
  // Collapse before site.js calculates the scroll destination, avoiding layout shifts on mobile.
  nav.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || !compact.matches || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    toggle.focus({preventScroll:true});
    setExpanded(false);
  }, true);
  nav.addEventListener('keydown', event => {
    if (event.key === 'Escape' && compact.matches && !list.hidden) {
      setExpanded(false); toggle.focus();
    }
  });
  if (compact.addEventListener) compact.addEventListener('change', syncMode);
  else compact.addListener(syncMode);
  window.addEventListener('scroll', requestUpdate, {passive:true});
  window.addEventListener('resize', requestUpdate, {passive:true});
  window.addEventListener('hashchange', requestUpdate);
  document.fonts?.ready.then(requestUpdate);
  syncMode();
})();
