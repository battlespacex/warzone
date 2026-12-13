// Marketing-only presentation adapter. Existing shared audience code owns API requests.
function initNewsletterDialogs() {
  const action = document.querySelector('[data-newsletter-action]');
  const actionDialog = document.querySelector('#newsletter-action-dialog');
  const receipt = document.querySelector('#newsletter-receipt-dialog');
  if (action && actionDialog && typeof actionDialog.showModal === 'function') {
    const sync = () => {
      if (!action.hidden && /^#newsletter-(confirm|unsubscribe)=/.test(location.hash) && !actionDialog.open) actionDialog.showModal();
      if (action.hidden && actionDialog.open) actionDialog.close();
    };
    new MutationObserver(sync).observe(action, {attributes:true, attributeFilter:['hidden']});
    window.addEventListener('hashchange', sync);
    sync();
  }
  if (!receipt || typeof receipt.showModal !== 'function') return;
  document.querySelectorAll('[data-stratops-newsletter]').forEach(form => {
    let last = '';
    const sync = () => {
      const message = [...form.querySelectorAll('[role="status"], [aria-live]')].map(n=>n.textContent.trim()).find(t=>/^Request received\./i.test(t)) || '';
      if (!message) { last=''; return; }
      if (message===last) return;
      last=message;
      if (!receipt.open && !document.querySelector('dialog[open]')) receipt.showModal();
    };
    new MutationObserver(sync).observe(form,{childList:true,subtree:true,characterData:true});
  });
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',initNewsletterDialogs,{once:true}); else initNewsletterDialogs();
