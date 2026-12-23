import * as Cesium from 'cesium';
import { classifyEventReplay } from './warzone-event-replay-policy.js';
import { strikeArcHeight } from './warzone-strike-arc-profile.js';
import { replayPresentationPoint } from './warzone-replay-geography.js';
import './warzone-strike-arc-settings.js';

const layers = new WeakMap();
export function syncStrikeEventArcs(viewer, events) {
    if (!viewer?.scene?.canvas) return;
    let layer = layers.get(viewer); if (!layer) { layer = createStrikeArcLayer(viewer); layers.set(viewer, layer); }
    layer.setEvents(events);
}
// A single native Cesium layer; no DOM path, extra picker or animation loop.
export function createStrikeArcLayer(viewer) {
    const rows = new Map(); let visible = new Map(), disposed = false, selected = '', playing = '';
    let counts = { input: 0, eligible: 0, missingImpact: 0, missingOrigin: 0, schematic: 0 };
    const css = () => getComputedStyle(document.documentElement);
    const read = (key, fallback) => { const n = parseFloat(css().getPropertyValue(key)); return Number.isFinite(n) ? n : fallback; };
    const diagnostics = () => ({ ...counts, arcs: rows.size, showAll: read('--warzone-strike-show-all', 1) >= .5, renderer: 'Cesium Entity' });
    const previous = window.__stratopsStrikeArcDiagnostics; window.__stratopsStrikeArcDiagnostics = diagnostics;
    const ground = p => Number(viewer.scene.globe.getHeight?.(Cesium.Cartographic.fromDegrees(p.lon, p.lat)) || 0);
    // The normal event marker owns the center dot whenever it is visible.
    // The relationship layer retains a fallback dot only where that marker is absent.
    function syncDotVisibility(row) {
        if (!row.entity.point) return;
        const id = String(row.info.id);
        const normal = viewer.entities.getById?.(id + '-fill');
        const normalVisible = normal && normal.show !== false &&
            (normal.point?.show?.getValue?.() ?? normal.point?.show) === true;
        row.entity.point.show = !normalVisible && !viewer.__warzoneReportedAreaActive && viewer.__warzoneEventPresentationFocus !== id;
    }
    const refreshDots = () => { for (const row of rows.values()) syncDotVisibility(row); };
    viewer.__warzoneRefreshStrikeDots = refreshDots;
    function style(row) {
        const prefix = `--warzone-replay-arc-${row.info.arcCategory}-`, active = row.info.id === selected;
        const color = css().getPropertyValue(prefix + 'color').trim() || css().getPropertyValue('--warzone-strike-arc-color').trim() || '#ff243f';
        row.entity.show = read('--warzone-strike-show-all', 1) >= .5;
        if (row.entity.point) {
            const raw = css().getPropertyValue('--warzone-event-center-dot-color').trim();
            const fallback = row.info.intelligence.originStatus === 'Inferred' ? '#7ab6ce' : color;
            const dotColor = Cesium.Color.fromCssColorString(raw && raw !== 'currentColor' ? raw : fallback)
                || Cesium.Color.fromCssColorString(fallback);
            if (dotColor) {
                const border = css().getPropertyValue('--warzone-event-center-dot-border-color').trim();
                const borderColor = border && border !== 'currentColor'
                    ? Cesium.Color.fromCssColorString(border) || dotColor : dotColor;
                row.entity.point.pixelSize = Math.max(0, read('--warzone-event-center-dot-size', 9));
                row.entity.point.color = dotColor.withAlpha(Math.max(0, Math.min(1, read('--warzone-event-center-dot-opacity', 1))));
                row.entity.point.outlineColor = borderColor.withAlpha(Math.max(0, Math.min(1, read('--warzone-event-center-dot-border-opacity', 0.3))));
                row.entity.point.outlineWidth = Math.max(0, read('--warzone-event-center-dot-border-width', 1));
            }
            syncDotVisibility(row);
        }
        row.entity.polyline.width = Math.max(1, read(prefix + (active ? 'hover-width' : 'line-width'), active ? 7 : 5));
        const opacity = Math.max(0, Math.min(1, read(prefix + 'opacity', 1))), start = Math.max(0, Math.min(1, read('--warzone-strike-origin-opacity', 0))), end = Math.max(0, Math.min(1, read('--warzone-strike-impact-opacity', 1)));
        const materialKey = JSON.stringify([color, opacity, start, end, !!row.info.reportedOrigin]);
        if (row.materialKey !== materialKey) {
            row.materialKey = materialKey;
            if (row.info.intelligence.visualizationType === 'reported-endpoint-relationship' && Cesium.ImageMaterialProperty && document.createElement) {
                const image = document.createElement('canvas'); image.width = 256; image.height = 1; const context = image.getContext('2d'), gradient = context.createLinearGradient(0, 0, 256, 0);
                gradient.addColorStop(0, Cesium.Color.fromCssColorString(color).withAlpha(start * opacity).toCssColorString()); gradient.addColorStop(1, Cesium.Color.fromCssColorString(color).withAlpha(end * opacity).toCssColorString()); context.fillStyle = gradient; context.fillRect(0, 0, 256, 1);
                row.entity.polyline.material = new Cesium.ImageMaterialProperty({ image, transparent: true });
            } else row.entity.polyline.material = Cesium.Color.fromCssColorString(color).withAlpha(opacity);
        }
    }
    function setEvents(events = []) {
        if (disposed) return; visible = new Map(events.map(e => [String(e.id), e])); const keep = new Set();
        counts = { input: events.length, eligible: 0, missingImpact: 0, missingOrigin: 0, schematic: 0 };
        for (const event of visible.values()) {
            const info = classifyEventReplay(event); if (!info.eligible) continue; counts.eligible++;
            if (!info.available) { counts.missingImpact++; continue; } if (!info.id) continue;
            const schematic = info.intelligence.visualizationType !== 'reported-endpoint-relationship'; if (!info.reportedOrigin) counts.missingOrigin++;
            keep.add(info.id); let row = rows.get(info.id);
            if (!row) { const entity = viewer.entities.add({ id: 'strike-relationship:' + info.id, polyline: { positions: [], clampToGround: false, arcType: Cesium.ArcType.NONE } }); row = { entity }; rows.set(info.id, row); }
            row.info = info; row.entity.__strikeEvent = { ...event, strike_intelligence: info.intelligence };
            row.entity.__selectStrike = () => { selected = info.id; for (const item of rows.values()) style(item); };
            const prefix = `--warzone-replay-arc-${info.arcCategory}-`, endHeight = ground(info.impact);
            const signature = JSON.stringify([info.reportedOrigin, info.impact, endHeight, schematic, ...['height-multiplier', 'min-height', 'max-height', 'smoothness', 0, 1, 2, 3, 4, 5].map(k => css().getPropertyValue(prefix + (typeof k === 'number' ? 'band-' + k : k)))]);
            if (row.signature !== signature) {
                row.signature = signature; let positions = [];
                const count = Math.max(16, Math.min(128, Math.round(read(prefix + 'smoothness', 48))));
                if (!schematic) {
                    const origin = info.reportedOrigin;
                    const height = strikeArcHeight(origin, info.impact, info.arcCategory, (k, f) => read(prefix + k, f)), startHeight = ground(origin);
                    for (let i = 0; i <= count; i++) { const t = i / count, p = replayPresentationPoint(origin, info.impact, t, height); positions.push(Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.height + startHeight * (1 - t) + endHeight * t)); }
                }
                row.entity.polyline.positions = positions;
                row.entity.position = Cesium.Cartesian3.fromDegrees(info.impact.lon, info.impact.lat, endHeight + 20);
                row.entity.label = undefined;
                row.entity.point = schematic ? { pixelSize: 9, outlineWidth: 0 } : undefined;
            }
            style(row);
        }
        for (const [id, row] of rows) if (!keep.has(id)) { viewer.entities.remove(row.entity); rows.delete(id); }
        viewer.scene.requestRender();
    }
    let pending = false;
    const changed = () => { if (pending) return; pending = true; queueMicrotask(() => { pending = false; if (!disposed) setEvents([...visible.values()]); }); };
    const start = e => { playing = String(e.detail.id); };
    const finish = e => { if (String(e.detail.id) !== playing) return; playing = ''; if (visible.has(String(e.detail.id)) && read('--warzone-strike-restore-popup', 1) >= .5) document.dispatchEvent(new CustomEvent('wz:strike-popup-restore', { detail: visible.get(String(e.detail.id)) })); };
    const terrain = remaining => { if (!remaining) changed(); };
    viewer.scene.globe.tileLoadProgressEvent?.addEventListener(terrain);
    document.addEventListener('wz:strike-settings', changed); document.addEventListener('wz:strike-playback-start', start); document.addEventListener('wz:strike-playback-finish', finish);
    const observer = new MutationObserver(changed); observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    const dispose = () => { if (disposed) return; disposed = true; for (const row of rows.values()) viewer.entities.remove(row.entity); rows.clear(); observer.disconnect(); if (viewer.__warzoneRefreshStrikeDots === refreshDots) delete viewer.__warzoneRefreshStrikeDots; layers.delete(viewer); viewer.scene.globe.tileLoadProgressEvent?.removeEventListener(terrain); document.removeEventListener('wz:strike-settings', changed); document.removeEventListener('wz:strike-playback-start', start); document.removeEventListener('wz:strike-playback-finish', finish); window.removeEventListener('pagehide', dispose); if (window.__stratopsStrikeArcDiagnostics === diagnostics) { if (previous) window.__stratopsStrikeArcDiagnostics = previous; else delete window.__stratopsStrikeArcDiagnostics; } };
    window.addEventListener('pagehide', dispose, { once: true }); return { setEvents, dispose, getDiagnostics: diagnostics };
}
