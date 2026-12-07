// One delegated tooltip per status widget, using the existing StratOps tooltip design.
const mounted=new WeakSet();let tip=null,active=null;
export function installCountryStatusTooltip(container){
  if(!container||mounted.has(container))return;mounted.add(container);
  const hide=()=>{tip?.hidePopover?.();if(tip)tip.style.display='none';active=null;};
  const show=badge=>{
    if(!badge)return;
    if(!tip){tip=document.createElement('span');tip.id='wz-country-status-tooltip';tip.className='wz-gnss-tooltip wz-replay-tooltip';tip.setAttribute('role','tooltip');tip.setAttribute('popover','auto');document.body.append(tip);}
    active=badge;tip.textContent=badge.dataset.countryStatusTooltip;badge.setAttribute('aria-describedby',tip.id);
    tip.style.display='block';tip.showPopover?.();const r=badge.getBoundingClientRect(),box=tip.getBoundingClientRect();
    tip.style.left=Math.max(8,Math.min(window.innerWidth-box.width-8,r.left))+'px';
    tip.style.top=Math.max(8,Math.min(window.innerHeight-box.height-8,r.bottom+8))+'px';
  };
  container.addEventListener('pointerover',event=>show(event.target.closest?.('[data-country-status-tooltip]')));
  container.addEventListener('pointerout',event=>{if(active&&!active.contains(event.relatedTarget)&&document.activeElement!==active)hide();});
  container.addEventListener('focusin',event=>show(event.target.closest?.('[data-country-status-tooltip]')));
  container.addEventListener('focusout',hide);
  container.addEventListener('keydown',event=>{if(event.key==='Escape')hide();});
  container.addEventListener('scroll',hide,{passive:true});
}
