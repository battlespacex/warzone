// Marketing dialog presentation only. Shared modules own account and newsletter requests.
function initNewsletterDialogs() {
  const root = document.documentElement;
  const dialogs = [...document.querySelectorAll('dialog.newsletter-dialog')];
  if (!dialogs.length) return;
  let saved = null;
  const positions = new WeakMap();
  function lock(position = { x: window.scrollX, y: window.scrollY }) {
    if (saved) return;
    saved = { ...position, style: document.body.getAttribute('style') };
    const gutter = Math.max(0, window.innerWidth - root.clientWidth);
    const padding = parseFloat(getComputedStyle(document.body).paddingRight) || 0;
    root.classList.add('marketing-dialog-open');
    Object.assign(document.body.style, { position: 'fixed', top: `${-saved.y}px`, left: `${-saved.x}px`, width: '100%', boxSizing: 'border-box', paddingRight: `${padding + gutter}px` });
  }
  function unlock() {
    if (!saved || dialogs.some(dialog => dialog.open)) return;
    const previous = saved;
    saved = null;
    if (previous.style === null) document.body.removeAttribute('style');
    else document.body.setAttribute('style', previous.style);
    window.scrollTo({ left: previous.x, top: previous.y, behavior: 'instant' });
    root.classList.remove('marketing-dialog-open');
  }
  function open(dialog, trigger = document.activeElement) {
    if (!dialog || dialog.open) return;
    if (!saved) lock({ x: window.scrollX, y: window.scrollY });
    positions.set(dialog, trigger);
    try { dialog.showModal(); }
    catch (error) { unlock(); throw error; }
  }
  // Capture native opens from the shared account module before autofocus can scroll the page.
  for (const dialog of dialogs) {
    const nativeOpen = dialog.showModal.bind(dialog);
    dialog.showModal = function () {
      if (!dialog.open) {
        if (!saved) lock({ x: window.scrollX, y: window.scrollY });
        if (!positions.has(dialog)) positions.set(dialog, document.activeElement);
      }
      try { return nativeOpen(); }
      catch (error) { unlock(); throw error; }
    };
    dialog.addEventListener('close', () => {
      const trigger = positions.get(dialog);
      positions.delete(dialog);
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      unlock();
    });
  }
  const privacy = document.querySelector('#newsletter-privacy-dialog');
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href]');
    // Public links, including the footer newsletter, navigate normally to About.
    // Only the account dialog retains its privacy popup to preserve form state.
    if (!link?.closest('#stratops-account-dialog') || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !privacy) return;
    const url = new URL(link.href, location.href);
    if (url.hash !== '#audience-privacy' || ![location.origin, 'https://stratops.space'].includes(url.origin)) return;
    const inline = document.querySelector('#audience-privacy .audience-policy-content');
    const content = privacy.querySelector('.newsletter-privacy-content');
    if (inline && content && !content.childElementCount) {
      // About renders the shared policy once. Clone for account use only, with scoped IDs.
      const copy = inline.cloneNode(true);
      const ids = new Map();
      copy.querySelectorAll('[id]').forEach(el => {
        const old = el.id;
        el.id = `account-privacy-${old}`;
        ids.set(old, el.id);
      });
      copy.querySelectorAll('*').forEach(el => {
        for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) {
          if (el.hasAttribute(attr)) el.setAttribute(attr, el.getAttribute(attr).split(/\s+/).map(id => ids.get(id) || id).join(' '));
        }
        const href = el.getAttribute('href');
        if (href?.startsWith('#') && ids.has(href.slice(1))) el.setAttribute('href', '#' + ids.get(href.slice(1)));
      });
      content.replaceChildren(...copy.childNodes);
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    open(privacy, link);
  }, true);
  // Avoid background scroll chaining even on touch devices and when nested dialogs are open.
  for (const type of ['wheel', 'touchmove']) document.addEventListener(type, event => {
    if (saved && !event.target.closest?.('dialog[open] .newsletter-dialog-inner')) event.preventDefault();
  }, { passive: false, capture: true });
  const action = document.querySelector('[data-newsletter-action]');
  const actionDialog = document.querySelector('#newsletter-action-dialog');
  if (action && actionDialog) {
    const sync = () => {
      if (!action.hidden && !actionDialog.open) open(actionDialog);
      if (action.hidden && actionDialog.open) actionDialog.close();
    };
    new MutationObserver(sync).observe(action, { attributes: true, attributeFilter: ['hidden'] });
    window.addEventListener('hashchange', sync);
    sync();
  }
  const account = document.querySelector('[data-stratops-account]');
  if (account) {
    const form = account.querySelector('[data-account-form]');
    const title = account.querySelector('[data-account-title]');
    const description = account.querySelector('[data-marketing-account-description]');
    const submit = account.querySelector('[data-account-submit]');
    const sync = () => {
      const label = submit.textContent.trim().toLowerCase();
      const view = form.hidden ? 'member' : !form.elements.namedItem('name').disabled ? 'register'
        : label.includes('recovery') ? 'recover' : label.includes('verify') ? 'verify'
        : label.includes('new password') ? 'reset' : 'login';
      const copy = account.querySelector(`template[data-marketing-account-copy="${view}"]`)?.content;
      if (!copy) return;
      const nextTitle = copy.querySelector('h2').textContent;
      const nextDescription = copy.querySelector('p').textContent;
      if (title.textContent !== nextTitle) title.textContent = nextTitle;
      if (description.textContent !== nextDescription) description.textContent = nextDescription;
      for (const button of account.querySelectorAll('[data-account-view]')) {
        const action = button.dataset.accountView;
        const hidden = view === 'member' ? action !== 'logout' : view === 'login' ? !['register','recover'].includes(action) : action !== 'login';
        if (button.hidden !== hidden) button.hidden = hidden;
      }
    };
    new MutationObserver(sync).observe(form, { attributes: true, attributeFilter: ['hidden','disabled'], childList: true, characterData: true, subtree: true });
    sync();
  }
  const receipt = document.querySelector('#newsletter-receipt-dialog');
  if (!receipt) return;
  const title = receipt.querySelector('#newsletter-receipt-title');
  const description = receipt.querySelector('#newsletter-receipt-description');
  const normal = [title.textContent, description.textContent];
  const preview = receipt.querySelector('#newsletter-preview-copy').content;
  document.querySelectorAll('[data-stratops-newsletter]').forEach(container => {
    const status = container.querySelector('[data-newsletter-status]');
    if (!status) return;
    let last = '';
    const sync = () => {
      const message = status.textContent.trim();
      if (!/^Request received\./i.test(message)) { last = ''; return; }
      if (message === last) return;
      last = message;
      const local = /Local preview only/i.test(message);
      title.textContent = local ? preview.querySelector('h2').textContent : normal[0];
      description.textContent = local ? preview.querySelector('p').textContent : normal[1];
      open(receipt, container.querySelector('button[type="submit"]'));
    };
    new MutationObserver(sync).observe(status, { childList: true, subtree: true, characterData: true });
    sync();
  });
}
// site.js is deferred; initialize before shared account code can open a verification dialog.
if (document.querySelector('dialog.newsletter-dialog')) initNewsletterDialogs();
else document.addEventListener('DOMContentLoaded', initNewsletterDialogs, { once: true });
