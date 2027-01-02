import { focusWidgetTrigger } from "./warzone-widget-controls.js";
import { cloneNoticeTemplate, noticeField, noticeAction, setNoticeButtonLabel } from './warzone-notice-templates.js';
import * as Cesium from 'cesium';
import { groundPriority, readRenderPriority } from './warzone-render-priority.js';
import { onLayerChange, isLayerEnabled } from './warzone-layers.js';
import { widgetPresentation } from './warzone-widget-presentation.js';
import { desktopWorkspace } from './warzone-workspace-layout.js';
import { NOTICE_LAYERS, correlateObservation, matchesNoticeLayers, noticeGeometryParts, noticeGeometryPoints, noticeStatus, nextNoticeBoundary, noticeGeometryClassification } from '../../../apps/shared/geospatial-notices.js';
import { getAllLiveTrackSnapshots } from './warzone-live-airforce.js';
import { getAllNavalSnapshots } from './warzone-live-naval.js';
import { getActiveRegion, onRegionChange } from './warzone-region-selector.js';
import { getAssetFocusController } from './warzone-asset-focus-controller.js';
let owner = null;
export function placeNoticePreview(x, y, width, height, bounds, gap, obstacles = [], preferredSide = null, preferredTop = null) {
    const clamp = (v, min, max) => Math.max(min, Math.min(Math.max(min, max), v));
    const top = clamp(preferredTop ?? y - height / 2, bounds.top, bounds.bottom - height);
    const candidates = (preferredSide === 'right' ? [x + gap, x - gap - width] : [x - gap - width, x + gap]).flatMap(left => [top, ...obstacles.flatMap(r => [r.top - height - 8, r.bottom + 8])].map(t => ({ left, top: clamp(t, bounds.top, bounds.bottom - height) })));
    const fits = p => p.left >= bounds.left && p.left + width <= bounds.right && !obstacles.some(r => p.left < r.right && p.left + width > r.left && p.top < r.bottom && p.top + height > r.top);
    return candidates.find(fits) || {
        left: clamp(x - gap - width, bounds.left, bounds.right - width),
        top: y - gap - height >= bounds.top ? y - gap - height : y + gap + height <= bounds.bottom ? y + gap : top
    };
}
export function initNoticeLayers(viewer, { bindFloatingPanel, canRefresh = () => true, presentation = widgetPresentation, loadCapture = () => import(/* webpackChunkName: "warzone-notice-capture" */ './warzone-notice-capture.js') } = {}) {
    if (!viewer || owner?.viewer === viewer) return; owner?.dispose();
    let source = null, handler = null, timer = null, controller = null, panel = null, selected = null, generation = 0, frame = 0;
    const records = new Map();
    let pageRecords = [];
    const renderKeys = new Map();
    let panelKey = '', retryFailures = 0, scopePending = false, scopeTimer = 0, requestKey = '', pointerHeld = false, wheelActive = false, wheelTimer = 0, scenePending = null;
    let listPanel = null, listKey = '', listView = null;
    let unregisterList = null, disposeListDrag = null;
    let terminalState = false;
    let noticeFocus = null, focusButton = null;
    let previewMode = false, previewLeader = null, previewTimer = 0, expiryTimer = 0, captureSequence = 0, cancelCapture = null;
    let listTrigger = null, readerCover = false;
    let removePopupTracking = null, popupLayout = '', edgeArmed = false, popupOffset = { x: 16, y: -18 }, popupView = null, popupMeasure = '', popupSize = '', lastAnchor = null;
    let popupSide = null, popupTopOffset = null;
    const fading = new Map();
    const markerImages = new Map();
    let diagnostics = null;
    const readDiagnostics = () => {
        if (!diagnostics) return null;
        const entities = source?.entities.values || [], ids = predicate => new Set(entities.filter(predicate).map(entity => entity.__noticeId).filter(Boolean)).size;
        return {
            ...diagnostics, rendered: ids(() => true), renderedBoundaries: ids(entity => entity.polygon || entity.ellipse || entity.corridor || entity.polyline),
            renderedLocationMarkers: ids(entity => entity.billboard && !entity.ellipse), entityCount: entities.length,
            duplicateEntityIds: entities.length - new Set(entities.map(entity => entity.id)).size
        };
    };
    window.__stratopsNoticeDiagnostics = readDiagnostics;
    let popupResize = null;
    let hoverFrame = 0, hovered = null, hoverPosition = null;
    function clearNoticeHover() {
        if (hoverFrame) cancelAnimationFrame(hoverFrame); hoverFrame = 0;
        if (hovered?.billboard) hovered.billboard.scale = selected?.entity === hovered ? style.markerSelectedScale : 1;
        hovered = null;
    }
    function hoverNotice(movement) {
        hoverPosition = movement.endPosition;
        if (hoverFrame) return;
        hoverFrame = requestAnimationFrame(() => {
            hoverFrame = 0;
            const picked = viewer.scene.pick(hoverPosition)?.id;
            const next = picked?.billboard && records.has(picked.__noticeId) ? picked : null;
            if (next === hovered) return;
            clearNoticeHover(); hovered = next;
            if (hovered) hovered.billboard.scale = selected?.entity === hovered ? style.markerSelectedScale : style.markerHoverScale;
            viewer.scene.requestRender();
        });
    }
    const entityIds = new Map();
    let layerKey = NOTICE_LAYERS.filter(isLayerEnabled).join(',');
    function unfocusNotice({ restore = true } = {}) {
        const previous = noticeFocus; noticeFocus = null;
        if (focusButton) setNoticeButtonLabel(focusButton, focusButton.getAttribute('data-focus-label'));
        if (previous) syncListUnfocus();
        if (!restore || !previous || viewer.trackedEntity || getAssetFocusController().getState().assetId) return;
        viewer.camera.cancelFlight?.();
        viewer.camera.flyTo({ destination: previous.view.position, orientation: { direction: previous.view.direction, up: previous.view.up }, endTransform: Cesium.Matrix4.IDENTITY, duration: 1 });
    }
    function focusNotice(n) {
        if (viewer.trackedEntity || getAssetFocusController().getState().assetId) return;
        if (noticeFocus?.id === n.id) { unfocusNotice(); return; }
        const camera = viewer.camera; if (!camera?.positionWC || !camera.directionWC || !camera.upWC) return;
        const coords = noticeGeometryPoints(n.geometry);
        if (!coords.length) return;
        const sphere = Cesium.BoundingSphere.fromPoints(coords.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)));
        const partRadius = Math.max(0, ...noticeGeometryParts(n.geometry).map(g => g.radiusMeters || 0));
        sphere.radius = Math.max(sphere.radius + partRadius, n.geometry.type === 'Point' ? (n.metadata?.radiusNm || 0) * 1852 : 0, 250);
        const view = noticeFocus?.view || { position: Cesium.Cartesian3.clone(camera.positionWC), direction: Cesium.Cartesian3.clone(camera.directionWC), up: Cesium.Cartesian3.clone(camera.upWC) };
        noticeFocus = { id: n.id, view };
        camera.cancelFlight?.(); camera.flyToBoundingSphere(sphere, { duration: 1 });
        if (focusButton) setNoticeButtonLabel(focusButton, focusButton.getAttribute('data-unfocus-label'));
        syncListUnfocus();
    }
    // Cached presentation tokens: never parse CSS inside the render loop.
    function readStyle() {
        const css = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null;
        const value = (name, fallback) => css?.getPropertyValue('--wz-notice-' + name)?.trim() || fallback;
        const number = (name, fallback, min, max) => { const n = Number.parseFloat(value(name, '')); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback; };
        const notam = name => css?.getPropertyValue('--wz-notam-' + name)?.trim() || '';
        const notamNumber = name => Math.max(0, Number.parseFloat(notam(name)) || 0);
        const notamColor = name => Cesium.Color.fromCssColorString(notam(name)) || null;
        const color = (name, fallback) => Cesium.Color.fromCssColorString(value(name, fallback)) || Cesium.Color.ORANGE;
        return {
            line: color('line-color', '#ff9f1c'), fill: color('fill-color', '#ff9f1c'), hatch: color('hatch-color', '#ff9f1c'), critical: color('critical-color', '#ff4d4d'),
            markerWidth: notamNumber('marker-width'), markerHeight: notamNumber('marker-height'),
            markerRadius: notamNumber('marker-radius'), markerBorder: notamNumber('marker-border-width'),
            markerColor: notamColor('marker-color'), markerBackground: notamColor('marker-background'),
            markerHoverScale: notamNumber('marker-hover-scale'), markerSelectedScale: notamNumber('marker-selected-scale'),
            markerOpacity: Number.isFinite(parseFloat(notam('marker-opacity'))) ? Math.max(0, Math.min(1, parseFloat(notam('marker-opacity')))) : 1,
            connectorColor: notamColor('connector-color'), connectorMidpoint: notam('connector-fade-midpoint'), popupGap: notamNumber('popup-gap'),
            opacity: number('fill-opacity', .07, 0, 1), hatchOpacity: number('hatch-opacity', .22, 0, 1), stripes: number('hatch-repeat', 32, 2, 128),
            width: number('line-width', 2, 1, 10), height: number('height', 60, 1, 1000), point: number('marker-size', 10, 3, 32), enclosures: number('show-radius', 0, 0, 1) === 1, previewDistance: number('preview-distance', 1800000, 1000, 20000000), previewDelay: number('preview-delay', 180, 0, 2000), labelDistance: number('label-distance', 500000, 0, 20000000), labelSize: number('label-size', 12, 8, 32), hatchWidth: number('hatch-width', 1, .1, 12), hatchSpacing: number('hatch-spacing', 12, 2, 64), hatchAngle: number('hatch-angle', 45, -180, 180)
        };
    }
    let style = readStyle(), detailOpen = false;
    const materialCache = new Map(); let materialStyle = null;
    const noticeColor = n => ['high', 'critical'].includes(n.metadata?.severity) ? style.critical : style.line;
    const renderKey = n => JSON.stringify([n.geometry, n.geometrySource, n.geometryAccuracy, n.metadata?.radiusNm, n.metadata?.radiusSource, n.metadata?.corridorWidthMeters, n.metadata?.severity, style]);
    function createHatchMaterial(hatch = style.hatch, fill = style.fill) {
        const image = document.createElement('canvas'); image.width = image.height = Math.round(style.hatchSpacing);
        const ctx = image.getContext('2d'); if (!ctx) throw Error('NOTAM hatch canvas is unavailable');
        ctx.fillStyle = fill.withAlpha(style.opacity).toCssColorString(); ctx.fillRect(0, 0, image.width, image.height);
        ctx.strokeStyle = hatch.withAlpha(style.hatchOpacity).toCssColorString(); ctx.lineWidth = style.hatchWidth;
        ctx.beginPath(); ctx.moveTo(image.width / 2, 0); ctx.lineTo(image.width / 2, image.height); ctx.stroke();
        return new Cesium.ImageMaterialProperty({ image, transparent: true, repeat: new Cesium.Cartesian2(style.stripes * 12 / style.hatchSpacing, style.stripes * 12 / style.hatchSpacing) });
    }
    function markerImage(line) {
        const key = JSON.stringify([style.markerWidth, style.markerHeight, style.markerRadius, style.markerBorder, style.markerBackground, line]);
        if (!markerImages.has(key)) {
            const width = style.markerWidth, height = style.markerHeight, inset = Math.min(style.markerBorder, width, height) / 2;
            markerImages.set(key, 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width * 3}" height="${height * 3}" viewBox="0 0 ${width} ${height}"><rect x="${inset}" y="${inset}" width="${width - inset * 2}" height="${height - inset * 2}" rx="${style.markerRadius}" fill="${(style.markerBackground || Cesium.Color.TRANSPARENT).toCssColorString()}" stroke="${line.toCssColorString()}" stroke-width="${inset * 2}"/></svg>`));
        }
        return markerImages.get(key);
    }
    function polygonOutline(ring) {
        const positions = Cesium.Cartesian3.fromDegreesArray(ring.flat());
        if (positions.length && !Cesium.Cartesian3.equals(positions[0], positions[positions.length - 1])) positions.push(Cesium.Cartesian3.clone(positions[0]));
        return positions;
    }
    function graphics(n) {
        let material; const line = noticeColor(n);
        const approximate = noticeGeometryClassification(n) === 'Approximate coverage';
        const outline = approximate ? new Cesium.PolylineDashMaterialProperty({ color: line }) : line;
        if (n.geometry?.type === 'Polygon' || (n.geometry?.type === 'LineString' && n.metadata?.corridorWidthMeters) || ((style.enclosures || ['published', 'derived'].includes(n.metadata?.radiusSource)) && n.geometry?.type === 'Point' && n.metadata?.radiusNm)) {
            if (materialStyle !== style) { materialCache.clear(); materialStyle = style; }
            const key = line === style.critical ? 'critical' : 'default'; if (!materialCache.has(key)) materialCache.set(key, key === 'critical' ? createHatchMaterial(line, line) : createHatchMaterial()); material = materialCache.get(key);
            if (approximate) material = line.withAlpha(style.opacity / 2);
        }
        if (n.geometry?.type === 'Polygon') {
            const rings = n.geometry.coordinates, positions = ring => Cesium.Cartesian3.fromDegreesArray(ring.flat());
            return {
                polygon: { hierarchy: new Cesium.PolygonHierarchy(positions(rings[0]), rings.slice(1).map(r => new Cesium.PolygonHierarchy(positions(r)))), material, stRotation: style.hatchAngle * Math.PI / 180, outline: false },
                polyline: { positions: polygonOutline(rings[0]), clampToGround: true, width: style.width, material: outline }
            };
        }
        if (n.geometry?.type === 'Point') {
            const [lon, lat] = n.geometry.coordinates;
            let boundary;
            if ((style.enclosures || ['published', 'derived'].includes(n.metadata?.radiusSource)) && n.metadata?.radiusNm) {
                const geometry = Cesium.EllipseOutlineGeometry.createGeometry(new Cesium.EllipseOutlineGeometry({ center: Cesium.Cartesian3.fromDegrees(lon, lat), semiMajorAxis: n.metadata.radiusNm * 1852, semiMinorAxis: n.metadata.radiusNm * 1852, granularity: Cesium.Math.RADIANS_PER_DEGREE * 5 }));
                const values = geometry.attributes.position.values, positions = []; for (let i = 0; i < values.length; i += 3)positions.push(Cesium.Cartesian3.fromArray(values, i)); positions.push(positions[0]); boundary = { positions, clampToGround: true, width: style.width, material: outline };
            }
            return {
                position: Cesium.Cartesian3.fromDegrees(lon, lat, style.height), billboard: { image: markerImage(style.markerColor || line), color: Cesium.Color.WHITE.withAlpha(style.markerOpacity), width: style.markerWidth, height: style.markerHeight, scale: selected?.id === n.id ? style.markerSelectedScale : 1 },
                ...(boundary ? { ellipse: { semiMajorAxis: n.metadata.radiusNm * 1852, semiMinorAxis: n.metadata.radiusNm * 1852, material, stRotation: style.hatchAngle * Math.PI / 180, outline: false }, polyline: boundary } : {})
            };
        }
        if (n.geometry?.type === 'LineString') { const positions = Cesium.Cartesian3.fromDegreesArray(n.geometry.coordinates.flat()); return n.metadata?.corridorWidthMeters ? { corridor: { positions, width: n.metadata.corridorWidthMeters, material, outline: true, outlineColor: line } } : { polyline: { positions, width: style.width, material: line, clampToGround: true } }; }
        return {};
    }
    function anchor(n) {
        const points = noticeGeometryPoints(n.geometry); if (!points.length) return null;
        const sphere = Cesium.BoundingSphere.fromPoints(points.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat)));
        return Cesium.Ellipsoid.WGS84.scaleToGeodeticSurface(sphere.center);
    }
    function removeNoticeEntities(id) { for (const key of entityIds.get(id) || [id]) source?.entities.removeById(key); entityIds.delete(id); }
    function applyNoticeGraphics(n) {
        const domain = matchesNoticeLayers(n, ['military-exercises']) ? 'exercise'
            : matchesNoticeLayers(n, ['naval-warnings']) ? 'naval-warning' : 'airspace';
        const zIndex = groundPriority(`--layer-${domain}-ground`);
        const eyeOffset = new Cesium.Cartesian3(0, 0, -readRenderPriority(`--layer-${domain}-eye-priority`));
        const ids = []; noticeGeometryParts(n.geometry).forEach((geometry, i) => {
            const id = i === 0 ? n.id : n.id + '::part:' + i, part = { ...n, geometry, metadata: { ...n.metadata, ...(geometry.radiusMeters ? { radiusNm: geometry.radiusMeters / 1852, radiusSource: /^derived/i.test(n.geometrySource || '') ? 'derived' : 'published' } : {}), ...(geometry.corridorWidthMeters ? { corridorWidthMeters: geometry.corridorWidthMeters } : {}) } }, next = graphics(part), position = next.position || anchor(part);
            let entity = source.entities.getById(id); if (!entity) entity = source.entities.add({ id });
            entity.__noticeId = n.id; entity.__noticeColor = noticeColor(n); entity.position = position;
            for (const key of ['polygon', 'polyline', 'corridor', 'ellipse', 'point', 'billboard']) {
                if (next[key] && ['polygon', 'polyline', 'corridor', 'ellipse'].includes(key)) next[key].zIndex = zIndex;
                if (key === 'billboard' && next[key]) next[key].eyeOffset = eyeOffset;
                entity[key] = next[key];
            }
            if (i === 0 && style.labelDistance > 0) entity.label = {
                text: n.sourceId || n.title, font: style.labelSize + 'px sans-serif', fillColor: noticeColor(n), outlineColor: Cesium.Color.BLACK, outlineWidth: 2, style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                pixelOffset: new Cesium.Cartesian2(10, -10), eyeOffset, distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, style.labelDistance)
            };
            ids.push(id);
            if (geometry.type === 'Polygon') geometry.coordinates.slice(1).forEach((ring, hole) => {
                const holeId = id + '::hole:' + hole;
                let edge = source.entities.getById(holeId); if (!edge) edge = source.entities.add({ id: holeId });
                edge.__noticeId = n.id; edge.polyline = { positions: polygonOutline(ring), clampToGround: true, width: style.width, material: noticeColor(n), zIndex }; ids.push(holeId);
            });
        }); entityIds.set(n.id, ids);
    }
    function takeShot(n, entity) {
        const ticket = ++captureSequence; cancelCapture?.(); loadCapture().then(module => {
            if (ticket !== captureSequence || !active()) return;
            cancelCapture = module.startNoticeCapture(viewer, n, { entity: entity && source?.entities.getById(entity.id) === entity ? entity : null, onClose: () => { cancelCapture = null; } });
        }).catch(error => { if (ticket === captureSequence && active()) window.alert?.('TAKE SHOT unavailable: ' + error.message); });
    }
    function shotButton(host, n, entity) { const button = noticeAction(host, 'shot'); button.disabled = !n.geometry; button.title = n.geometry ? 'Select a screen-space screenshot rectangle' : 'No published location is available'; button.onclick = () => takeShot(n, entity); }
    function updatePreviewLeader(position) {
        if (!position || !panel?.getBoundingClientRect || !document.createElementNS) return;
        if (!previewLeader) {
            const make = tag => document.createElementNS('http://www.w3.org/2000/svg', tag);
            previewLeader = make('svg'); previewLeader.classList.add('wz-notice-preview-leader'); previewLeader.setAttribute('aria-hidden', 'true');
            const defs = make('defs'), gradient = make('linearGradient'); gradient.setAttribute('id', 'wz-notice-connector-gradient'); gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
            for (const offset of ['0%', style.connectorMidpoint, '100%']) { const stop = make('stop'); stop.setAttribute('offset', offset); gradient.append(stop); }
            defs.append(gradient); previewLeader.append(defs, make('line')); document.body.append(previewLeader);
        }
        const canvas = viewer.scene.canvas.getBoundingClientRect(), rect = panel.getBoundingClientRect(), x = canvas.left + position.x, y = canvas.top + position.y, line = previewLeader.querySelector('line');
        for (const [key, value] of Object.entries({ x1: x, y1: y, x2: Math.max(rect.left, Math.min(rect.right, x)), y2: Math.max(rect.top, Math.min(rect.bottom, y)) })) line.setAttribute(key, String(value));
        const gradient = previewLeader.querySelector('[id="wz-notice-connector-gradient"]');
        for (const key of ['x1', 'y1', 'x2', 'y2']) gradient.setAttribute(key, line.getAttribute(key));
        gradient.querySelectorAll('stop')[1].setAttribute('offset', style.connectorMidpoint);
        previewLeader.style.color = (style.connectorColor || noticeColor(selected?.notice || {})).toCssColorString();
        line.style.stroke = 'url(#wz-notice-connector-gradient)';
        previewLeader.style.display = '';
    }
    function compactPreview(n, entity, position) {
        if (!n) return; const key = 'preview:' + JSON.stringify([n.id, n.title, n.activityType, n.region, n.fir, currentStatus(n), n.effectiveUntil]);
        if (previewMode && panel && panelKey === key) { selected.notice = n; selected.signature = JSON.stringify(n); return; }
        mountPopup(n.title || n.sourceId); panelKey = key; detailOpen = true; previewMode = true; selectAnchor(n); panel.className = 'wz-popup wz-notice-popup wz-notice-preview';
        listTrigger = null;
        setReaderCover(false);
        const back = noticeAction(panel, 'return-list');
        if (back) back.hidden = true;
        const body = panel.querySelector('.wz-widget-body'); body.querySelector('ul').hidden = true;
        const view = cloneNoticeTemplate('preview');
        noticeField(view, 'category').textContent = n.activityType || n.noticeType;
        for (const [name, value] of Object.entries({
            status: currentStatus(n).toLowerCase().replace(/^./, c => c.toUpperCase()),
            area: [n.region || n.fir || n.country || 'Published location', noticeGeometryClassification(n)].join(' · '),
            validity: n.effectiveUntil || (n.metadata?.permanent ? 'Permanent' : 'Not published')
        })) {
            const field = noticeField(view, name);
            if (field) field.textContent = value;
        }
        noticeAction(view, 'more').onclick = () => details(records.get(n.id) || n, entity, position);
        shotButton(view, n, entity); body.append(...view.children);
        if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) positionNoticeAt(position);
    }
    function currentStatus(n) { return n.effectiveFrom ? noticeStatus(n) : n.status || 'unknown'; }
    function scheduleExpiry() {
        clearTimeout(expiryTimer); expiryTimer = 0; let next = Infinity, changed = false;
        for (const [id, n] of records) {
            const status = currentStatus(n); if (status !== n.status) { n.status = status; changed = true; }
            if (['live', 'active', 'upcoming'].includes(viewStatus) && ['expired', 'cancelled', 'superseded'].includes(status)) { if (noticeFocus?.id === id) unfocusNotice(); removeNoticeEntities(id); records.delete(id); renderKeys.delete(id); changed = true; continue; }
            next = Math.min(next, nextNoticeBoundary(n));
        }
        if (changed) { pageRecords = pageRecords.filter(n => records.has(n.id)); listKey = ''; showList(); viewer.scene.requestRender(); }
        if (Number.isFinite(next)) expiryTimer = setTimeout(scheduleExpiry, Math.min(2147483647, Math.max(1, next - Date.now() + 1)));
    }
    let viewStatus = 'live', militaryOnly = false, offset = 0, total = 0;
    const active = () => NOTICE_LAYERS.some(isLayerEnabled);
    const matches = n => matchesNoticeLayers(n, NOTICE_LAYERS.filter(isLayerEnabled));
    function removePanel(element, fade = false) {
        if (!element) return;
        if (!fade || !element.animate) { element.remove(); return; }
        element.style.pointerEvents = 'none'; element.inert = true; element.setAttribute('aria-hidden', 'true'); const animation = element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' });
        fading.set(element, animation); animation.finished.catch(() => { }).then(() => { element.remove(); fading.delete(element); });
    }
    function close(fade = true) {
        popupResize?.disconnect(); popupResize = null;
        restoreHighlight();
        removePopupTracking?.(); removePopupTracking = null;
        removePanel(panel, fade && detailOpen && active()); panel = null;
        selected = null; focusButton = null; detailOpen = false; previewMode = false; previewLeader?.remove(); previewLeader = null; panelKey = ''; popupLayout = ''; edgeArmed = false;
        listTrigger = null;
        setReaderCover(false);
    }
    function setReaderCover(covered) {
        if (covered === readerCover) return;
        readerCover = covered;
        if (covered) document.body.setAttribute('data-tablet-notice-reader', '');
        else document.body.removeAttribute('data-tablet-notice-reader');
        desktopWorkspace.schedule?.();
    }
    function dismissDetails(restoreListFocus = false) {
        const trigger = listTrigger;
        close();
        syncListUnfocus();
        if (restoreListFocus && trigger && presentation.get('notices') === 'expanded') {
            presentation.set('notices', 'expanded');
            presentation.render?.('notices');
            if (!listPanel?.inert) (trigger.isConnected ? trigger : listPanel)?.focus({ preventScroll: true });
        }
    }
    function syncListUnfocus() {
        const controls = listPanel?.querySelector('.wz-notice-controls');
        if (!controls) return;
        const unfocus = noticeAction(controls, 'unfocus');
        if (noticeFocus && !unfocus) controls.append(cloneNoticeTemplate('unfocus'));
        const button = noticeAction(controls, 'unfocus');
        if (noticeFocus && button) button.onclick = () => unfocusNotice();
        else button?.remove();
    }
    function restoreHighlight() { const entity = selected?.entity; if (entity?.billboard) entity.billboard.scale = 1; if (entity?.polyline) entity.polyline.material = entity.__noticeColor || style.line; if (entity?.ellipse) entity.ellipse.outlineColor = style.line; }
    function selectAnchor(n) {
        const same = selected?.id === n.id; restoreHighlight();
        selected = { id: n.id, notice: n, world: anchor(n), signature: JSON.stringify(n), entity: source?.entities.getById(n.id) }; popupLayout = ''; popupView = null;
        if (selected.entity?.billboard) selected.entity.billboard.scale = style.markerSelectedScale;
        if (!popupResize && typeof ResizeObserver !== 'undefined') {
            popupResize = new ResizeObserver(() => { popupView = null; popupMeasure = ''; viewer.scene.requestRender(); });
            for (const element of [panel, viewer.scene.canvas, ...(document.querySelectorAll?.('#wz-map-layers-pane, .wz-dock, .wz-header') || [])]) if (element) popupResize.observe(element);
        }
        if (!same) { popupSide = null; popupTopOffset = null; edgeArmed = false; popupOffset = { x: 16, y: -18 }; popupSize = ''; lastAnchor = null; }
        if (!removePopupTracking) removePopupTracking = viewer.scene.postRender?.addEventListener?.(positionPopup);
        viewer.scene.requestRender();
    }
    function positionPopup() {
        if (!detailOpen || !panel) return;
        if (previewMode && (!records.has(selected?.id) || !source?.entities.getById(selected?.id) || selected.entity?.show === false || source?.show === false)) { dismissDetails(); return; }
        if (!selected?.world) { if (!positionCompactReader()) dismissDetails(); return; }
        const scene = viewer.scene, camera = viewer.camera;
        const measure = [panel.offsetWidth, panel.offsetHeight, scene.canvas.clientWidth, scene.canvas.clientHeight, window.innerWidth, window.innerHeight, desktopWorkspace.getVersion()].join('|');
        if (camera?.viewMatrix && popupView && Cesium.Matrix4.equals(camera.viewMatrix, popupView) && measure === popupMeasure) return;
        popupView = camera?.viewMatrix ? Cesium.Matrix4.clone(camera.viewMatrix) : null; popupMeasure = measure;
        if (camera?.positionWC && !new Cesium.EllipsoidalOccluder(Cesium.Ellipsoid.WGS84, camera.positionWC).isPointVisible(selected.world)) {
            if (!positionCompactReader()) dismissDetails();
            return;
        }
        const point = Cesium.SceneTransforms.worldToWindowCoordinates(scene, selected.world);
        if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
            if (!positionCompactReader()) dismissDetails();
            return;
        }
        positionNoticeAt(point);
    }
    function positionCompactReader(point) {
        if (previewMode || !desktopWorkspace.isConstrainedLayout?.()) return false;
        const bounds = desktopWorkspace.getBounds();
        if (bounds) {
            const phone = desktopWorkspace.getMobileLayout?.();
            panel.style.minWidth = '0';
            panel.style.maxWidth = `${bounds.right - bounds.left}px`;
            panel.style.maxHeight = `min(${phone ? 80 : 64}dvh, ${bounds.bottom - bounds.top}px)`;
            panel.style.left = `${Math.max(bounds.left, (bounds.left + bounds.right - panel.offsetWidth) / 2)}px`;
            panel.style.top = `${Math.max(bounds.top, bounds.bottom - panel.offsetHeight)}px`;
            panel.style.right = 'auto';
        }
        if (point) updatePreviewLeader(point);
        else { previewLeader?.remove(); previewLeader = null; }
        return true;
    }
    function positionNoticeAt(point) {
        const map = viewer.scene.canvas.getBoundingClientRect?.() || { left: 0, top: 0 };
        const x = map.left + point.x, y = map.top + point.y;
        const mapBounds = {
            left: Math.max(0, map.left) + 11, top: Math.max(0, map.top) + 11,
            right: Math.min(window.innerWidth || 1024, map.right ?? window.innerWidth ?? 1024) - 11,
            bottom: Math.min(window.innerHeight || 768, map.bottom ?? window.innerHeight ?? 768) - 11
        };
        if (x < mapBounds.left || x > mapBounds.right || y < mapBounds.top || y > mapBounds.bottom) {
            if (!positionCompactReader()) dismissDetails();
            return;
        }
        if (positionCompactReader(point)) return;
        const workspace = desktopWorkspace.getBounds();
        const available = workspace && {
            left: Math.max(mapBounds.left, workspace.left), top: Math.max(mapBounds.top, workspace.top),
            right: Math.min(mapBounds.right, workspace.right), bottom: Math.min(mapBounds.bottom, workspace.bottom),
        };
        const bounds = available && available.right > available.left && available.bottom > available.top ? available : mapBounds;
        panel.style.minWidth = '0'; panel.style.maxWidth = Math.max(0, bounds.right - bounds.left) + 'px';
        panel.style.maxHeight = `min(55vh, ${Math.max(0, bounds.bottom - bounds.top)}px)`;
        const width = panel.offsetWidth || (previewMode ? 280 : 320), height = panel.offsetHeight || 220;
        const obstacles = workspace ? desktopWorkspace.getPopupObstacles() :
            [...(document.querySelectorAll?.('#wz-map-layers-pane, .wz-dock, .wz-header') || [])].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden').map(el => el.getBoundingClientRect());
        const placed = placeNoticePreview(x, y, width, height, bounds, style.popupGap, obstacles, popupSide, popupTopOffset === null ? null : y + popupTopOffset);
        if (placed.left + width <= x) popupSide = 'left'; else if (placed.left >= x) popupSide = 'right';
        if (popupTopOffset === null) popupTopOffset = placed.top - y;
        panel.style.left = placed.left + 'px'; panel.style.top = placed.top + 'px'; panel.style.right = 'auto';
        lastAnchor = { x, y }; updatePreviewLeader(point);
    }

    function refreshSelection() {
        if (!selected) return; const next = records.get(selected.id); if (!next || JSON.stringify(next) === selected.signature) return;
        const entity = source?.entities.getById(next.id), compact = previewMode;
        const body = panel.querySelector('.wz-widget-body'), scroll = body.scrollTop, expanded = body.querySelector('details')?.open;
        if (compact) compactPreview(next, entity); else details(next, entity);
        body.scrollTop = scroll; if (!compact) body.querySelector('details').open = expanded;
    }
    function mountPopup(title) {
        if (panel) {
            panel.querySelector('.wz-widget-body').replaceChildren(...cloneNoticeTemplate('body').children);
        } else {
            panel = cloneNoticeTemplate('panel');
            panel.id = 'warzone-notice-popup';
            panel.className = 'wz-popup';
            noticeAction(panel, 'close').onclick = () => dismissDetails(true);
            const back = noticeAction(panel, 'return-list');
            if (back) back.onclick = () => dismissDetails(true);
            for (const type of ['pointerdown', 'click', 'dblclick', 'wheel']) {
                panel.addEventListener?.(type, event => event.stopPropagation());
            }
            document.body.append(panel);
            positionDefaultPanel(panel);
        }
        panel.querySelector('h3').textContent = title;
    }
    function positionDefaultPanel(element) {
        const maxLeft = Math.max(0, (window.innerWidth || 1024) - (element.offsetWidth || 448));
        const maxTop = Math.max(0, (window.innerHeight || 768) - (element.offsetHeight || 260));
        element.style.left = Math.max(0, maxLeft - 16) + 'px';
        element.style.top = Math.min(100, maxTop) + 'px';
        element.style.right = '';
        element.style.bottom = '';
    }
    function mountList(title) {
        if (!listPanel) {
            listPanel = cloneNoticeTemplate('panel');
            listPanel.id = 'warzone-notice-panel';
            listPanel.dataset.widgetId = 'notices';
            listPanel.setAttribute('role', 'region');
            listPanel.setAttribute('aria-label', 'Published Notices');
            const closeButton = noticeAction(listPanel, 'close');
            closeButton.setAttribute('data-widget-close', '');
            closeButton.setAttribute('aria-label', 'Close Published Notices');
            listPanel.querySelector('.wz-widget-header-actions').append(cloneNoticeTemplate('collapse'));
            const host = document.querySelector?.('.warzone-ui-layer') || document.body;
            host.append(listPanel);
            unregisterList = presentation.register('notices', listPanel, {
                fixed: true,
                covered: () => Boolean(listTrigger && detailOpen && desktopWorkspace.isConstrainedLayout?.()),
                defaultPosition: () => positionDefaultPanel(listPanel),
                returnFocus: focusWidgetTrigger,
            });
            disposeListDrag = bindFloatingPanel?.(listPanel, { headerSelector: '.wz-widget-header', fixed: true });
        } else {
            listPanel.querySelector('.wz-widget-body').replaceChildren(...cloneNoticeTemplate('body').children);
        }
        listPanel.querySelector('h3').textContent = title;
        return listPanel.querySelector('.wz-widget-body');
    }
    function showState(title, message) {
        listView = { title, message };
        if (presentation.get('notices') !== 'expanded') return;
        const key = title + '|' + message;
        if (listPanel && listKey === key) return;
        const body = mountList(title);
        listKey = key;
        body.querySelector('ul').hidden = true;
        const status = cloneNoticeTemplate('state');
        status.textContent = message;
        body.append(status);
    }
    function details(n, entity, position) {
        if (panel) { panel.style.minWidth = ''; panel.style.maxWidth = ''; panel.style.maxHeight = ''; }
        if (!n?.id) return; mountPopup(n.title || n.sourceId); detailOpen = true; previewMode = false; panel.className = 'wz-popup wz-notice-popup'; selectAnchor(n); if (entity?.polyline) entity.polyline.material = Cesium.Color.WHITE; if (entity?.ellipse) entity.ellipse.outlineColor = Cesium.Color.WHITE;
        const back = noticeAction(panel, 'return-list');
        if (back) back.hidden = !listTrigger;
        setReaderCover(Boolean(listTrigger || desktopWorkspace.getMobileLayout?.()));

        const body = panel.querySelector('.wz-widget-body'), view = cloneNoticeTemplate('popup');
        body.querySelector('ul').remove();
        const list = view.querySelector('ul'), brief = noticeField(view, 'summary');
        brief.textContent = [n.activityType, n.status, n.country, n.fir, n.effectiveFrom && 'From ' + n.effectiveFrom, n.effectiveUntil && 'Until ' + n.effectiveUntil, n.summary].filter(Boolean).join(' · ');
        const actions = view.querySelector('.wz-notice-actions'); body.append(...view.children);
        shotButton(actions, n, entity);
        for (const [key, value] of Object.entries({ Category: n.noticeType, ID: n.sourceId, Issuer: n.issuer, Country: n.country, Region: n.region, FIR: n.fir, NAVAREA: n.navarea, Activity: n.activityType, Status: n.status, Issued: n.issuedAt, From: n.effectiveFrom, Until: n.effectiveUntil, Schedule: n.schedule, Altitude: [n.lowerAltitude, n.upperAltitude, n.altitudeReference].filter(Boolean).join(' / '), Coordinates: JSON.stringify(n.geometry?.coordinates || null), Radius: n.metadata?.radiusNm ? `${n.metadata.radiusNm} NM` : 'Not published', Precision: [noticeGeometryClassification(n), n.geometryAccuracy || 'Location unavailable', n.metadata?.boundaryError].filter(Boolean).join('; '), Confidence: n.geometryConfidence, Verified: n.lastVerifiedAt || 'Unverified', Fetched: n.lastFetchedAt, Summary: n.summary, 'Original notice': n.rawText, Provenance: n.provenance?.extraction })) {
            noticeField(list, key).textContent = value || 'Unknown';
        }
        for (const ref of n.sourceRecords || []) { const li = cloneNoticeTemplate('row'); noticeField(li, 'label').textContent = ref.provider; noticeField(li, 'value').textContent = ref.rawText; list.append(li); }
        if (entity) { focusButton = noticeAction(actions, 'focus'); setNoticeButtonLabel(focusButton, focusButton.getAttribute(noticeFocus?.id === n.id ? 'data-unfocus-label' : 'data-focus-label')); focusButton.onclick = () => focusNotice(n); } else noticeAction(actions, 'focus').remove();
        const copy = noticeAction(actions, 'copy');

        copy.onclick = () => {
            const points = noticeGeometryPoints(n.geometry);

            const coordinates = points
                .filter(([lon, lat]) =>
                    Number.isFinite(lon) && Number.isFinite(lat)
                )
                .map(([lon, lat]) =>
                    `${lat.toFixed(6)}, ${lon.toFixed(6)}`
                )
                .join('\n');

            if (coordinates) {
                navigator.clipboard?.writeText(coordinates);
            }
        };
        if (records.has(n.id)) {
            noticeAction(actions, 'back').onclick = () => dismissDetails(true);
        } else {
            noticeAction(actions, 'back').remove();
        }

        const correlation = noticeField(view, 'correlation');

        if (correlation) {
            if (!n.geometry) {
                correlation.textContent = 'Location unavailable';
            } else {
                const observations = [
                    ...getAllLiveTrackSnapshots(),
                    ...getAllNavalSnapshots()
                ];

                let count = 0;

                for (const row of observations) {
                    const result = correlateObservation(n, {
                        longitude: row.lon ?? row.lng ?? row.longitude,
                        latitude: row.lat ?? row.latitude,
                        observed_at:
                            row.observed_at ||
                            row.metadata?.observed_at ||
                            row.occurred_at ||
                            ''
                    });

                    if (result.geographicOverlap && result.temporalOverlap) {
                        count++;
                    }
                }

                correlation.textContent = `${count} spatial/time overlaps · Participation unverified`;
            }
        }
        if (lastAnchor) positionNoticeAt({ x: lastAnchor.x - (viewer.scene.canvas.getBoundingClientRect?.().left || 0), y: lastAnchor.y - (viewer.scene.canvas.getBoundingClientRect?.().top || 0) });
        else if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) positionNoticeAt(position);
    }

    let noticeFeedState = null;

    function showList(message = 'Published notices') {
        listView = { message };
        if (presentation.get('notices') !== 'expanded') return;
        const key = JSON.stringify([message, viewStatus, militaryOnly, offset, total, noticeFeedState, pageRecords.map(n => n.id), [...records.values()].map(n => [n.id, n.sourceId, n.status, Boolean(n.geometry)])]);
        if (listPanel && listKey === key) return;
        const heading = message === 'Published notices' && pageRecords.length
            ? `${pageRecords.length}${total > pageRecords.length ? ' of ' + total : ''} Notices`
            : message;

        const scroll = listPanel?.querySelector('.wz-widget-body').scrollTop || 0;
        const body = mountList(heading);
        listKey = key;
        body.querySelector('ul').hidden = true;
        const view = cloneNoticeTemplate('list'), geometrySummary = noticeField(view, 'summary');
        const feedStatus = noticeField(view, 'feed-status');
        const feedBadge = noticeField(view, 'feed-badge');
        const feedMessage = noticeField(view, 'feed-message');

        const isCached = noticeFeedState?.state === 'stale';
        const isPartial = Boolean(noticeFeedState?.partial);

        feedStatus.hidden = !isCached && !isPartial;

        feedBadge.textContent = isCached ? 'Cached' : 'Partial feed';

        feedMessage.textContent = isCached
            ? 'Provider temporarily unavailable.'
            : 'Complete feed currently unavailable.';

        if (isCached && isPartial) {
            feedMessage.textContent += ' Partial feed.';
        }
        geometrySummary.textContent = `Area notices: ${[...records.values()].filter(n => ['Polygon', 'MultiPolygon'].includes(n.geometry?.type) || n.metadata?.radiusSource === 'published' || n.metadata?.corridorWidthMeters).length} · Location-only notices: ${[...records.values()].filter(n => n.geometry?.type === 'Point' && n.metadata?.radiusSource !== 'published').length}`;
        const controls = view.querySelector('.wz-notice-controls'), cards = view.querySelector('.wz-notice-cards'); body.append(...view.children);
        syncListUnfocus();
        const status = noticeAction(controls, 'status'); status.value = viewStatus;
        status.onchange = () => { viewStatus = status.value; offset = 0; void refresh(); };
        const coverage = noticeAction(controls, 'coverage'); setNoticeButtonLabel(coverage, coverage.getAttribute(militaryOnly ? 'data-military-label' : 'data-all-label')); coverage.onclick = () => { militaryOnly = !militaryOnly; offset = 0; void refresh(); };
        for (const [action, next] of [['previous', offset - 200], ['next', offset + 200]]) {
            const button = noticeAction(body, action);
            if (next >= 0 && next < total) button.onclick = () => { offset = next; void refresh(); }; else button.remove();
        }
        for (const n of pageRecords) {
            const card = cloneNoticeTemplate('card');
            noticeField(card, 'title').textContent = n.sourceId || n.title;
            const status = noticeField(card, 'status');

            const statusKey = String(n.status || 'unknown')
                .trim()
                .toLowerCase()
                .replace(/[\s-]+/g, '_') || 'unknown';

            status.textContent = n.status || 'Unknown';
            status.className = `status-pill status-pill--${statusKey}`;
            const text = noticeField(card, 'summary'); text.textContent = [n.country, n.fir, n.activityType, ['Polygon', 'MultiPolygon'].includes(n.geometry?.type) ? 'Published area boundary' : ['LineString', 'MultiLineString'].includes(n.geometry?.type) ? (n.metadata?.corridorWidthMeters ? 'Published corridor' : 'Published route') : n.metadata?.radiusSource === 'published' ? 'Published circular area' : n.geometry?.type === 'Point' ? 'Location only; no valid published area boundary' : 'Location unavailable'].filter(Boolean).join(' · ');
            const button = noticeAction(card, 'view'); button.onclick = () => {
                if (desktopWorkspace.getCompactLayout?.()) listTrigger = button;
                details(records.get(n.id) || n, source?.entities.getById(n.id));
                if (listTrigger) {
                    (noticeAction(panel, 'return-list') || noticeAction(panel, 'close'))?.focus({ preventScroll: true });
                }
            };
            cards.append(card);
        }
        body.scrollTop = scroll;
    }
    function clear() { pageRecords = []; clearNoticeHover(); markerImages.clear(); for (const [element, animation] of fading) { animation.cancel(); element.remove(); } fading.clear(); ++captureSequence; cancelCapture?.(); cancelCapture = null; clearTimeout(previewTimer); previewTimer = 0; clearTimeout(expiryTimer); expiryTimer = 0; entityIds.clear(); unfocusNotice(); generation++; controller?.abort(); controller = null; requestKey = ''; scenePending = null; clearTimeout(wheelTimer); wheelTimer = 0; wheelActive = false; if (frame) cancelAnimationFrame(frame); frame = 0; clearTimeout(timer); timer = null; clearTimeout(scopeTimer); scopeTimer = 0; scopePending = false; handler?.destroy(); handler = null; close(false); if (source) { viewer.dataSources.remove(source, true); viewer.scene.requestRender(); } source = null; records.clear(); renderKeys.clear(); }
    const interactionBusy = () => pointerHeld || wheelActive;
    function queueSceneWork(work) { scenePending = work; if (interactionBusy() || frame) return; frame = requestAnimationFrame(() => { frame = 0; if (interactionBusy()) return; const next = scenePending; scenePending = null; next?.(); }); }
    async function refresh() {
        style = readStyle(); if (!active()) { clear(); return; } if (terminalState) return; if (!canRefresh() || interactionBusy()) { scopePending = true; return; } scopePending = false;
        const bounds = getActiveRegion()?.bounds || {}, query = new URLSearchParams({ ...bounds, include_map: 'true', limit: '200', offset: String(offset), layers: NOTICE_LAYERS.filter(isLayerEnabled).join(','), status: viewStatus, military: militaryOnly ? 'related' : 'all' });
        const key = query.toString(); if (controller && requestKey === key && !controller.signal.aborted) return;
        clearTimeout(timer); timer = null; controller?.abort(); controller = new AbortController(); requestKey = key; const current = ++generation;
        let pollDelay = 60000;
        if (frame) cancelAnimationFrame(frame); frame = 0;
        if (!source && !listView) showState('Loading notices', 'Retrieving published notices for the selected area.');
        try {
            const base = window.__stratopsConfig?.apiBase || ((typeof STRATOPS_API_BASE_URL === 'string' && STRATOPS_API_BASE_URL) || 'https://api.battlespacex.com');
            const response = await fetch(base.replace(/\/$/, '') + '/notices?' + query, { signal: controller.signal }); if (!response.ok) { const error = Error('Notice feed unavailable'); error.status = response.status; throw error; } const data = await response.json(); if (current !== generation) return;
            if (data.state === 'unconfigured') { terminalState = true; pollDelay = null; retryFailures = 0; if (source || handler || records.size) clear(); showState('No permitted provider configured', 'Configure an approved notice source or administrator import in the backend.'); return; }
            if (!source) { const candidate = new Cesium.CustomDataSource('published-notices'); await viewer.dataSources.add(candidate); if (current !== generation) { viewer.dataSources.remove(candidate, true); return; } source = candidate; }
            retryFailures = 0;
            // A response arriving mid-drag must not mutate the scene on the input frame.
            const apply = () => {
                if (current !== generation || !source) return;
                total = data.total || 0;
                const eligible = n => matches(n) && (!['live', 'active', 'upcoming'].includes(viewStatus) || !['expired', 'cancelled', 'superseded'].includes(currentStatus(n)));
                pageRecords = (data.notices || []).filter(eligible);
                const mapRows = Array.isArray(data.mapNotices) ? data.mapNotices : data.notices || [];
                const notices = [...new Map([...mapRows.filter(eligible), ...pageRecords].map(n => [n.id, n])).values()], ids = new Set(notices.map(n => n.id)); source.entities.suspendEvents(); try {
                    diagnostics = {
                        server: data.diagnostics || null, received: mapRows.length, pageReceived: (data.notices || []).length, filteredOut: mapRows.filter(n => !eligible(n)).length, withGeometry: notices.filter(n => n.geometry).length,
                        geometry: Object.fromEntries(['Published boundary', 'Derived boundary', 'Approximate coverage', 'Location only', 'Unavailable'].map(kind => [kind, notices.filter(n => noticeGeometryClassification(n) === kind).length])),
                        pagination: { offset, total, pageOnly: !Array.isArray(data.mapNotices), mapExcludedByPagination: Array.isArray(data.mapNotices) ? 0 : null, hasMore: data.pagination?.hasMore ?? offset + (data.notices || []).length < total }, partial: data.partial === true
                    };
                    for (const entity of source.entities.values.slice()) if (!ids.has(entity.__noticeId || entity.id)) source.entities.remove(entity);
                    for (const id of records.keys()) if (!ids.has(id)) { if (noticeFocus?.id === id) unfocusNotice(); records.delete(id); renderKeys.delete(id); entityIds.delete(id); }
                } finally { source.entities.resumeEvents(); }
                const missing = []; source.entities.suspendEvents(); try { for (const n of notices) { const key = renderKey(n); if (renderKeys.has(n.id) && renderKeys.get(n.id) !== key) { removeNoticeEntities(n.id); } renderKeys.set(n.id, key); records.set(n.id, n); if (n.geometry && !source.entities.getById(n.id)) missing.push(n); } } finally { source.entities.resumeEvents(); } let index = 0;
                const chunk = () => {
                    if (current !== generation || !source) return; if (interactionBusy()) { queueSceneWork(chunk); return; } const start = performance.now(); source.entities.suspendEvents(); try {
                        for (let count = 0; index < missing.length && count < 8; count++, index++) {
                            const n = missing[index]; if (['live', 'active', 'upcoming'].includes(viewStatus) && ['expired', 'cancelled', 'superseded'].includes(currentStatus(n))) continue; records.set(n.id, n); applyNoticeGraphics(n);
                            if (performance.now() - start >= 4) { index++; break; }
                        }
                    } finally { source.entities.resumeEvents(); } if (missing.length) viewer.scene.requestRender(); if (index < missing.length) queueSceneWork(chunk); else refreshSelection();
                }; chunk();
                if (!handler) { handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas); handler.setInputAction(click => { const entity = viewer.scene.pick(click.position)?.id; const n = entity && records.get(entity.__noticeId || entity.id); if (n) compactPreview(n, entity, click.position); }, Cesium.ScreenSpaceEventType.LEFT_CLICK); if (Cesium.ScreenSpaceEventType.MOUSE_MOVE !== undefined) handler.setInputAction(hoverNotice, Cesium.ScreenSpaceEventType.MOUSE_MOVE); }
                noticeFeedState = {
                    state: data.state,
                    partial: Boolean(data.partial)
                };

                showList(notices.length ? 'Published notices' : 'No notices in selected area');
                scheduleExpiry();
            }; queueSceneWork(apply);
        } catch (error) { if (error.name !== 'AbortError' && current === generation) { terminalState = [401, 403, 404].includes(error.status); pollDelay = terminalState ? null : Math.min(300000, 60000 * 2 ** retryFailures++); showState([401, 403].includes(error.status) ? 'Notice access denied' : 'Provider temporarily unavailable', `Notice request failed${error.status ? ' (HTTP ' + error.status + ')' : ''}. Existing trackers remain independent.`); } }
        finally { if (current === generation) { controller = null; if (active() && pollDelay !== null) timer = setTimeout(refresh, pollDelay); } }
    }
    function sync() {
        offset = 0; if (active()) {
            // Disabling one notice category must unload it immediately, even if the next request stalls.
            pageRecords = pageRecords.filter(matches);
            for (const [id, n] of records) if (!matches(n)) { if (noticeFocus?.id === id) unfocusNotice(); removeNoticeEntities(id); records.delete(id); renderKeys.delete(id); }
            if (!source && (!listView || listView.title === 'Published Notices')) {
                showState('Loading notices', 'Retrieving published notices for the selected area.');
            }
            viewer.scene.requestRender(); retryFailures = 0; void refresh();
        } else {
            clear();
            showState('Published Notices', 'Enable a notice layer in Map Layers to view notices.');
        }
    }
    const unsubscribe = onLayerChange((id) => { if (id === '*' || NOTICE_LAYERS.includes(id)) { const next = NOTICE_LAYERS.filter(isLayerEnabled).join(','); if (next !== layerKey || (id !== '*' && isLayerEnabled(id))) { terminalState = false; layerKey = next; if (detailOpen && (!active() || !matches(selected.notice))) dismissDetails(); } sync(); } });
    const unsubscribePresentation = presentation.subscribe((id, mode) => {
        if (id !== 'notices' || mode !== 'expanded') return;
        if (listView?.title) showState(listView.title, listView.message);
        else showList(listView?.message);
    });
    function resumeScope() { clearTimeout(scopeTimer); scopeTimer = 0; if (interactionBusy()) return; if (scenePending) queueSceneWork(scenePending); if (scopePending && active() && canRefresh()) { scopePending = false; void refresh(); } }
    const unsubscribeRegion = onRegionChange(() => { if (detailOpen) dismissDetails(); unfocusNotice({ restore: false }); if (!active() || terminalState) return; generation++; controller?.abort(); controller = null; scenePending = null; if (frame) cancelAnimationFrame(frame); frame = 0; clearTimeout(timer); timer = null; clearTimeout(scopeTimer); offset = 0; scopePending = true; scopeTimer = setTimeout(resumeScope, 0); });
    function dismiss(event) { if (event.type === 'pointerdown' && event.target === viewer.scene.canvas) pointerHeld = true; }
    function yieldFocus() { if (viewer.trackedEntity || getAssetFocusController().getState().assetId) unfocusNotice({ restore: false }); }
    function releasePointer() { pointerHeld = false; resumeScope(); }
    function wheel(event) { if (event.target !== viewer.scene.canvas || !active()) return; wheelActive = true; clearTimeout(wheelTimer); wheelTimer = setTimeout(() => { wheelTimer = 0; wheelActive = false; resumeScope(); }, 120); }
    function restyle() { const next = readStyle(); if (JSON.stringify(next) === JSON.stringify(style)) return; style = next; markerImages.clear(); popupView = null; popupMeasure = ""; for (const n of records.values()) { const entity = source?.entities.getById(n.id); if (!entity) continue; applyNoticeGraphics(n); renderKeys.set(n.id, renderKey(n)); } viewer.scene.requestRender(); }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('wz:asset-focus-changed', yieldFocus);
    document.addEventListener('pointerup', releasePointer);
    document.addEventListener('pointercancel', releasePointer);
    document.addEventListener('wheel', wheel, { passive: true });
    window.addEventListener?.('blur', releasePointer);
    document.addEventListener('keydown', dismiss);
    window.addEventListener?.('resize', restyle);
    let styleFrame = 0;
    const queueStyleRefresh = () => { if (!styleFrame) styleFrame = requestAnimationFrame(() => { styleFrame = 0; restyle(); }); };
    const stylesheetLoaded = event => { if (event.target?.tagName === 'LINK') queueStyleRefresh(); };
    const styleObserver = typeof MutationObserver === 'undefined' ? null : new MutationObserver(queueStyleRefresh);
    if (styleObserver) {
        styleObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
        if (document.head) styleObserver.observe(document.head, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['href', 'media', 'disabled'] });
    }
    document.addEventListener('load', stylesheetLoaded, true);
    document.addEventListener('wz:notice-style-refresh', restyle);
    document.addEventListener('wz:region-camera-settled', resumeScope);
    const removeMoveEnd = viewer.camera?.moveEnd?.addEventListener?.(resumeScope);
    owner = { viewer, dispose() { if (window.__stratopsNoticeDiagnostics === readDiagnostics) delete window.__stratopsNoticeDiagnostics; styleObserver?.disconnect(); if (styleFrame) cancelAnimationFrame(styleFrame); document.removeEventListener('load', stylesheetLoaded, true); clear(); unregisterList?.(); disposeListDrag?.(); listPanel?.remove(); unsubscribePresentation(); unsubscribe?.(); unsubscribeRegion?.(); document.removeEventListener('pointerdown', dismiss); document.removeEventListener('wz:asset-focus-changed', yieldFocus); document.removeEventListener('pointerup', releasePointer); document.removeEventListener('pointercancel', releasePointer); document.removeEventListener('wheel', wheel); window.removeEventListener?.('blur', releasePointer); document.removeEventListener('keydown', dismiss); window.removeEventListener?.('resize', restyle); document.removeEventListener('wz:notice-style-refresh', restyle); document.removeEventListener('wz:region-camera-settled', resumeScope); removeMoveEnd?.(); } }; sync();
}
export function disposeNoticeLayers() { owner?.dispose(); owner = null; }
