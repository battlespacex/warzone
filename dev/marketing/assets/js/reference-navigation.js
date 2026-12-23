/* Marketing-only section navigation. Static groups and native anchors work without JS. */
(() => {
  'use strict';
  const nav = document.querySelector('.reference-nav');
  if (!nav) return;
  const toggle = nav.querySelector('.reference-nav-toggle');
  const body = nav.querySelector('.reference-nav-body');
  const sidebar = nav.closest('.reference-sidebar');
  if (!body || !toggle || !sidebar) return;
  const entries = [...body.querySelectorAll('a[href^="#"]')].map(link => ({
    link, target: document.getElementById(link.getAttribute('href').slice(1))
  })).filter(item => item.target);
  if (!entries.length) return;
  const desktop = window.matchMedia('(min-width: 1280px)');
  const header = document.getElementById('site-header');
  const root = document.documentElement;
  let pending = false;
  let active = null;
  let anchorTop = 90;

  function setPixel(name, number) {
    const value = `${Math.ceil(number)}px`;
    if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
  }
  function syncOffsets() {
    const headerBottom = Math.max(0, header?.getBoundingClientRect().bottom || 70);
    const top = headerBottom + (desktop.matches ? 20 : 8);
    setPixel('--reference-nav-top', top);
    // Reserve only the closed mobile bar, even when its menu is expanded.
    const style = getComputedStyle(nav);
    const barHeight = desktop.matches ? 0 : toggle.getBoundingClientRect().height +
      parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) +
      parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    anchorTop = top + barHeight + 12;
    setPixel('--reference-anchor-top', anchorTop);
  }
  function setExpanded(expanded) {
    toggle.setAttribute('aria-expanded', String(expanded));
    body.hidden = !expanded;
    syncOffsets();
    requestUpdate();
  }
  function syncMode() {
    toggle.hidden = desktop.matches;
    setExpanded(desktop.matches);
  }
  function update() {
    pending = false;
    syncOffsets();
    const offset = anchorTop + 22;
    let next = null;
    for (const item of entries) {
      if (item.target.getBoundingClientRect().top <= offset) next = item;
    }
    if (next === active) return;
    active?.link.removeAttribute('aria-current');
    next?.link.setAttribute('aria-current', 'location');
    active = next;
    // Keep the active desktop link visible without scrolling the document.
    if (next && desktop.matches) {
      const a = next.link.getBoundingClientRect(), b = sidebar.getBoundingClientRect();
      if (a.bottom > b.bottom) sidebar.scrollTop += a.bottom - b.bottom + 8;
      else if (a.top < b.top) sidebar.scrollTop -= b.top - a.top + 8;
    }
  }
  function requestUpdate() {
    if (!pending) { pending = true; requestAnimationFrame(update); }
  }
  nav.classList.add('is-enhanced');
  toggle.addEventListener('click', () => setExpanded(body.hidden));
  // Collapse the mobile menu before the existing smooth-scroll handler measures the target.
  nav.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || desktop.matches || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    toggle.focus({preventScroll: true});
    setExpanded(false);
  }, true);
  nav.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !desktop.matches && !body.hidden) {
      event.preventDefault();
      setExpanded(false);
      toggle.focus({preventScroll: true});
    }
  });
  if (desktop.addEventListener) desktop.addEventListener('change', syncMode);
  else desktop.addListener(syncMode);
  window.addEventListener('scroll', requestUpdate, {passive: true});
  window.addEventListener('resize', requestUpdate, {passive: true});
  window.addEventListener('hashchange', requestUpdate);
  if (header && typeof ResizeObserver !== 'undefined') new ResizeObserver(requestUpdate).observe(header);
  document.fonts?.ready.then(requestUpdate);
  syncMode();
})();
