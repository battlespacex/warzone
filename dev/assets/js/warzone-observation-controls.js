// Controls for the existing Satellite Observation popup; no Cesium entities or timers.
const cache = new Map(); let active = null;
export function navigableObservations(items, failed = new Set()) {
    const seen = new Set();
    return items.filter(item => {
        if (item?.status !== 'available' || !/^https:\/\//i.test(item.imageUrl || '') || failed.has(item.imageUrl)) return false;
        const key = item.uniqueKey || item.id || item.imageUrl; if (seen.has(key)) return false; seen.add(key); return true;
    });
}
export function observationAvailabilityMessage(providers = []) {
    const checked = providers.filter(provider => provider?.enabled === true);
    const empty = checked.filter(provider => provider.status === "no_imagery").length;
    if (!checked.length || !empty) return "Satellite imagery availability could not be verified.";
    if (empty < checked.length) return "No imagery found in available sources. Some sources could not be checked.";
    return "No imagery found in the sources checked.";
}
export function closeObservationControls() { if (active) { active.controller.abort(); active = null; } document.querySelector('.wz-observation-tooltip')?.remove(); }
export function mountObservationControls({ viewer, detail, context, load, render, session = null }) {
    if (!session) { closeObservationControls(); session = { controller: new AbortController(), items: context.imageUrl ? [{ ...context, providerId: context.providerId || 'copernicus' }] : [], failed: new Set(), index: 0, loading: !detail.independentObservation, error: null }; active = session; }
    if (session !== active || session.controller.signal.aborted) return session;
    const footer = viewer.querySelector('.wz-satellite-imagery-viewer__image-footer'); if (!footer) return session;
    const template = document.getElementById('tpl-wz-observation-controls'); if (!template?.content) return session;
    viewer.querySelector('.wz-observation-tooltip')?.remove();
    viewer.querySelector('.wz-observation-view-tools')?.remove();
    footer.replaceChildren(template.content.cloneNode(true)); footer.classList.add('wz-observation-toolbar');
    const selected = navigableObservations(session.items, session.failed), current = selected[session.index];
    const show = (focus = null) => { session.focus = focus; const rows = navigableObservations(session.items, session.failed); session.index = Math.min(session.index, Math.max(0, rows.length - 1)); render(rows[session.index] || { status: 'searching', provider: 'Satellite imagery', collection: '', imageUrl: '' }, session); };
    const prev = footer.querySelector('[data-observation-previous]'), next = footer.querySelector('[data-observation-next]');
    prev.addEventListener('click', () => { session.index--; show('previous'); }); next.addEventListener('click', () => { session.index++; show('next'); });
    prev.disabled = session.index <= 0; next.disabled = session.index >= selected.length - 1;
    footer.querySelector('[data-observation-navigation]').hidden = selected.length < 2;
    footer.querySelector('[data-observation-count]').textContent = `${selected.length ? session.index + 1 : 0} / ${selected.length}`;
    footer.querySelector('[data-observation-provider]').textContent = current?.provider || context.provider || '';
    footer.querySelector('[data-observation-collection]').textContent = current?.collection || context.collection || '';
    const info = footer.querySelector('[data-observation-info]'), tooltip = footer.querySelector('.wz-observation-tooltip'); viewer.append(tooltip);
    const showTip = () => { tooltip.hidden = false; const rect = info.getBoundingClientRect(); tooltip.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - tooltip.offsetWidth - 8))}px`; tooltip.style.top = `${Math.max(8, Math.min(rect.top - tooltip.offsetHeight - 8, window.innerHeight - tooltip.offsetHeight - 8))}px`; };
    info.addEventListener('mouseenter', showTip); info.addEventListener('focus', showTip); info.addEventListener('mouseleave', () => { tooltip.hidden = true; }); info.addEventListener('blur', () => { tooltip.hidden = true; }); info.addEventListener('click', () => { if (tooltip.hidden) showTip(); else tooltip.hidden = true; }); info.addEventListener('keydown', e => { if (e.key === 'Escape') tooltip.hidden = true; });
    const image = viewer.querySelector('[data-satellite-imagery-image]'), wrap = viewer.querySelector('.wz-satellite-imagery-viewer__image-wrap');
    const tools = footer.querySelector('.wz-observation-view-tools'); wrap.append(tools); tools.hidden = !current;
    let zoom = 1, x = 0, y = 0, drag = null;
    const transform = () => { image.style.transform = `translate(${x}px,${y}px) scale(${zoom})`; };
    const less = tools.querySelector('[data-observation-zoom-out]'), more = tools.querySelector('[data-observation-zoom-in]'), reset = tools.querySelector('[data-observation-reset]');
    less.addEventListener('click', () => { zoom = Math.max(1, zoom - .25); if (zoom === 1) x = y = 0; transform(); }); more.addEventListener('click', () => { zoom = Math.min(5, zoom + .25); transform(); }); reset.addEventListener('click', () => { zoom = 1; x = y = 0; transform(); });
    if (image && current) image.addEventListener('error', () => { if (active !== session || viewer.querySelector('[data-satellite-imagery-image]') !== image) return; session.failed.add(current.imageUrl); session.error = 'Satellite image could not be loaded.'; show(); }, { once: true });
    if (image) { image.draggable = false; wrap.addEventListener('pointerdown', e => { if (e.target !== image || zoom === 1) return; drag = [e.clientX - x, e.clientY - y]; image.setPointerCapture(e.pointerId); }); image.addEventListener('pointermove', e => { if (!drag) return; const maxX = wrap.clientWidth * (zoom - 1) / 2, maxY = wrap.clientHeight * (zoom - 1) / 2; x = Math.max(-maxX, Math.min(maxX, e.clientX - drag[0])); y = Math.max(-maxY, Math.min(maxY, e.clientY - drag[1])); transform(); }); image.addEventListener('pointerup', () => { drag = null; }); image.addEventListener('pointercancel', () => { drag = null; }); }
    if (session.loading && !session.started) {
        session.started = true; const key = String(detail.id || ''), hit = cache.get(key);
        const request = hit && hit.expires > Date.now() ? Promise.resolve(hit.payload) : /^[a-f0-9-]{36}$/i.test(key) ? load(key, { signal: session.controller.signal }) : Promise.resolve({ providers: [], observations: [] });
        request.then(payload => {
            if (active !== session || session.controller.signal.aborted) return; if (key) { cache.set(key, { payload, expires: Date.now() + 300000 }); if (cache.size > 20) cache.delete(cache.keys().next().value); }
            session.items = payload.observations?.length ? payload.observations : session.items;
            if (!navigableObservations(session.items, session.failed).length) {
                session.error = observationAvailabilityMessage(payload.providers);
            }
            session.loading = false; show();
        }).catch(() => { if (active !== session || session.controller.signal.aborted) return; session.loading = false; session.error = session.items.length ? null : 'Satellite imagery temporarily unavailable.'; show(); });
    }
    if (session.focus) { const target = session.focus === 'next' && !next.disabled ? next : prev.disabled ? next : prev; if (!target.disabled) target.focus(); session.focus = null; }
    return session;
}
