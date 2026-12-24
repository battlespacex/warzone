/* Mobile footer disclosure. Desktop and no-JS keep the original native links visible. */
(() => {
  const footer = document.querySelector('.footer-top');
  if (!footer) return;
  const mobile = window.matchMedia('(max-width: 640px)');
  const groups = [...footer.querySelectorAll('.footer-disclosure-trigger')].map(button => {
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    return { button, panel, content: panel?.querySelector('.disclosure-content') };
  }).filter(group => group.panel && group.content);
  if (!groups.length) return;

  function setOpen(group, open) {
    group.button.setAttribute('aria-expanded', String(open));
    group.panel.classList.toggle('is-disclosure-collapsed', !open);
    group.content.inert = !open;
    group.content.setAttribute('aria-hidden', String(!open));
  }

  function syncMode() {
    for (const group of groups) {
      group.panel.classList.remove('is-disclosure-animated');
      if (mobile.matches && group.content.contains(document.activeElement)) {
        group.button.hidden = false;
        group.button.focus({preventScroll: true});
      } else if (!mobile.matches && group.button === document.activeElement) {
        // Set the panel open before moving focus to a desktop link.
        setOpen(group, true);
        group.content.querySelector('a')?.focus({preventScroll: true});
      }
      group.button.hidden = !mobile.matches;
      setOpen(group, !mobile.matches);
    }
    footer.classList.toggle('is-footer-enhanced', mobile.matches);
    void footer.offsetHeight;
    for (const group of groups) group.panel.classList.toggle('is-disclosure-animated', mobile.matches);
  }

  for (const group of groups) {
    group.button.addEventListener('click', () => {
      if (mobile.matches) setOpen(group, group.button.getAttribute('aria-expanded') !== 'true');
    });
    group.panel.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !mobile.matches) return;
      event.preventDefault();
      group.button.focus({preventScroll: true});
      setOpen(group, false);
    });
  }
  if (mobile.addEventListener) mobile.addEventListener('change', syncMode);
  else mobile.addListener(syncMode);
  syncMode();
})();
