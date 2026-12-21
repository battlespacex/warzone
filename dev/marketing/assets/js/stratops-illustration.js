import backups from './stratops-illustration-assets.js';
function initStratOpsIllustration() {
 const figure = document.querySelector('.multi-domain-illustration--home');
 const scene = figure?.querySelector('.scene-live');
 if (!scene) return;

 const fallback = matchMedia('(orientation: portrait) and (max-width: 900px), (prefers-reduced-motion: reduce)');
 const clamp = n => Math.max(0, Math.min(1, n));
 const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

 const labels = [...scene.querySelectorAll('.scene-label')].map((el, i) => ({
   el,
   index: i,
   lines: [...el.querySelectorAll('text')].map((node, lineIndex) => ({
     node,
     lineIndex,
     text: (node.textContent || '').trim()
   }))
 }));

 let frame = 0;
 let current = 0;
 let last = 0;
 let peak = 0;

 function decodeText(source, progress, seed) {
   if (progress <= 0.04) return ' '.repeat(source.length);
   if (progress >= 0.999) return source;
   const count = Math.floor(progress * source.length);
   return [...source].map((ch, idx) => {
     if (/\s/.test(ch)) return ch;
     if (idx < count) return ch;
     return alphabet[(idx * 7 + seed + Math.floor(progress * 25)) % alphabet.length];
   }).join('');
 }

 function render(progress) {
   figure.style.setProperty('--scene-progress', progress.toFixed(5));
   labels.forEach(({ el, lines, index }) => {
     const style = getComputedStyle(el);
     const start = parseFloat(style.getPropertyValue('--start')) || 0;
     const end = parseFloat(style.getPropertyValue('--end')) || 1;
     const q = clamp((progress - start) / Math.max(0.0001, end - start));
     lines.forEach(({ node, text, lineIndex }) => {
       const decoded = decodeText(text, q, index * 13 + lineIndex * 5);
       if (node.textContent !== decoded) node.textContent = decoded;
     });
   });
 }

 function getTarget() {
   const r = scene.getBoundingClientRect();
   const h = window.innerHeight;
   const header = document.querySelector('.site-header');
   const top = Math.max(0, header?.getBoundingClientRect().bottom || 0);
   const height = Math.max(1, Math.min(r.height, h - top));
   figure.classList.toggle('scene-in-view', r.bottom > top && r.top < h);

   // Reset only once the entire scene is below the viewport.
   // A high-water mark prevents replay or reversal during either scroll direction.
   if (r.top >= h) {
     peak = 0;
     current = 0;
     return 0;
   }
   const entered = clamp((h - r.top) / height);
   peak = Math.max(peak, entered);
   return peak;
 }

 function tick(t) {
   frame = 0;
   if (fallback.matches) {
     last = 0;
     return;
   }
   const target = getTarget();
   const dt = last ? Math.min(t - last, 64) : 16;
   last = t;
   current += (target - current) * (1 - Math.exp(-dt / 90));
   if (Math.abs(target - current) < 0.0015) current = target;
   render(current);
   if (current !== target) request(); else last = 0;
 }

 function request() {
   if (!frame && !fallback.matches) frame = requestAnimationFrame(tick);
 }

 function mode() {
   if (fallback.matches) {
     figure.classList.remove('scene-ready');
     current = 0;
     last = 0;
     peak = 0;
     figure.classList.remove('scene-in-view');
     render(1);
     return;
   }
   render(current);
   figure.classList.add('scene-ready');
   request();
 }

 function loadAsset(el) {
   return new Promise((resolve, reject) => {
     const url = el.getAttribute('href');
     const backup = backups[url.split('/').pop()];
     const image = new Image();
     let tried = false;
     image.onload = () => {
       el.setAttribute('href', image.src);
       resolve();
     };
     image.onerror = () => {
       if (!tried && backup) {
         tried = true;
         image.src = backup;
       } else {
         reject(new Error(url));
       }
     };
     image.src = url;
   });
 }

 Promise.all([...scene.querySelectorAll('image')].map(loadAsset))
   .then(() => {
     mode();
     addEventListener('scroll', request, { passive: true });
     addEventListener('resize', request, { passive: true });
     fallback.addEventListener('change', mode);
   })
   .catch(error => console.warn('StratOps illustration fallback:', error));
}
if (document.readyState === 'loading') {
 document.addEventListener('DOMContentLoaded', initStratOpsIllustration, { once: true });
} else {
 initStratOpsIllustration();
}
