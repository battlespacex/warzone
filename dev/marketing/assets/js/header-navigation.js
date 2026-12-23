// Disclosure navigation: real links remain independently usable; touch and keyboard use buttons.
(() => {
  const nav = document.getElementById('site-navigation');
  if (!nav) return;
  const groups = [...nav.querySelectorAll('.nav-group')];
  const desktop = matchMedia('(min-width: 981px) and (hover: hover) and (pointer: fine)');
  const header = document.getElementById('site-header');
  function set(group, open) {
    const button = group.querySelector('.nav-submenu-toggle');
    const panel = group.querySelector('.nav-submenu');
    group.classList.toggle('is-open', open);
    button.setAttribute('aria-expanded', String(open));
    panel.inert = !open;
  }
  function closeAll(except) { groups.forEach(g => { if (g !== except) set(g, false); }); }
  function open(group) { closeAll(group); set(group, true); }
  groups.forEach(group => {
    const button = group.querySelector('.nav-submenu-toggle');
    set(group, false);
    button.addEventListener('click', () => group.classList.contains('is-open') ? set(group, false) : open(group));
    group.addEventListener('pointerenter', e => { if (desktop.matches && e.pointerType !== 'touch') open(group); });
    group.addEventListener('pointerleave', e => {
      if (desktop.matches && e.pointerType !== 'touch' && !group.contains(document.activeElement)) set(group, false);
    });
    group.addEventListener('focusout', e => { if (!group.contains(e.relatedTarget)) set(group, false); });
    group.addEventListener('keydown', e => {
      if (e.key === 'Escape' && group.classList.contains('is-open')) {
        e.stopPropagation(); set(group, false); button.focus();
      } else if (e.key === 'ArrowDown' && (e.target === button || e.target === group.querySelector('.nav-group-heading > a'))) {
        e.preventDefault(); open(group); group.querySelector('.nav-submenu a')?.focus();
      }
    });
  });
  nav.classList.add('has-disclosures');
  document.addEventListener('pointerdown', e => { if (!nav.contains(e.target)) closeAll(); });
  desktop.addEventListener('change', () => closeAll());
  if (header) new MutationObserver(() => { if (!header.classList.contains('is-open') && matchMedia('(max-width: 980px)').matches) closeAll(); }).observe(header, {attributes:true,attributeFilter:['class']});
})();
