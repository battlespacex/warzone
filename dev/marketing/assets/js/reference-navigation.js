/* Marketing-only section navigation. Static groups and native anchors work without JS. */
(() => {
  'use strict';
  const nav = document.querySelector('.reference-nav');
  if (!nav) return;
  const toggle = nav.querySelector('.reference-nav-toggle');
  const body = nav.querySelector('.reference-nav-body');
  const sidebar = nav.closest('.reference-sidebar');
  const panel = nav.querySelector('.reference-nav-panel');
  if (!body || !toggle || !sidebar || !panel) return;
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
  let jumpTimer = 0;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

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
    const sideStyle = getComputedStyle(sidebar);
    const barHeight = desktop.matches ? 0 : toggle.getBoundingClientRect().height +
      parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) +
      parseFloat(sideStyle.borderTopWidth) + parseFloat(sideStyle.borderBottomWidth);
    anchorTop = top + barHeight + 12;
    setPixel('--reference-anchor-top', anchorTop);
  }
  function setExpanded(expanded) {
    toggle.setAttribute('aria-expanded', String(expanded));
    panel.classList.toggle('is-disclosure-collapsed', !expanded);
    body.inert = !expanded;
    body.setAttribute('aria-hidden', String(!expanded));
    syncOffsets();
    requestUpdate();
  }
  function syncMode() {
    clearTimeout(jumpTimer);
    if (desktop.matches && toggle === document.activeElement) {
      setExpanded(true);
      body.querySelector('a')?.focus({preventScroll: true});
    }
    if (!desktop.matches && body.contains(document.activeElement)) {
      toggle.hidden = false;
      toggle.focus({preventScroll: true});
    }
    panel.classList.remove('is-disclosure-animated');
    toggle.hidden = desktop.matches;
    setExpanded(desktop.matches);
    // Commit the responsive state before enabling animation to avoid initial flashes.
    void panel.offsetHeight;
    panel.classList.toggle('is-disclosure-animated', !desktop.matches);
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
  toggle.addEventListener('click', () => {
    clearTimeout(jumpTimer);
    setExpanded(toggle.getAttribute('aria-expanded') !== 'true');
  });
  // Let the closing panel finish its height transition before scrolling to an anchor.
  nav.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || desktop.matches || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const target = document.getElementById(link.getAttribute('href').slice(1));
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    clearTimeout(jumpTimer);
    toggle.focus({preventScroll: true});
    setExpanded(false);
    const jump = () => {
      syncOffsets();
      target.scrollIntoView({behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'start'});
      history.replaceState(null, '', link.getAttribute('href'));
      requestUpdate();
    };
    if (reducedMotion.matches) jump();
    else jumpTimer = window.setTimeout(jump, 420);
  }, true);
  nav.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !desktop.matches && toggle.getAttribute('aria-expanded') === 'true') {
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
