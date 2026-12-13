import * as Cesium from "cesium";
import { registerAnimationTask, unregisterAnimationTask } from "./warzone-animation-scheduler.js";
import { classifyEventReplay } from "./warzone-event-replay-policy.js";
import { CALIBRATION_PREVIEW_ANCHOR, replayPresentationPoint, replayPresentationAttitude } from "./warzone-replay-geography.js";
import { createReplayOrientation } from './warzone-replay-orientation.js';
import { strikeArcHeight, strikeArcDistance } from './warzone-strike-arc-profile.js';
import { getAssetFocusController } from './warzone-asset-focus-controller.js';
import { readEventLocation, isUnsafeLocationMethod } from '../../../apps/shared/event-location-policy.js';
import { REGIONS, isRegionTransitionInFlight } from './warzone-region-selector.js';

export const REPLAY_MODELS = Object.freeze({ drone: "Drone-Kamikazi.glb", cruise: "Missile-Tomahawk.glb", missile: "Missile-ICBM.glb" });
export const REPLAY_FIELDS = ["scale", "scale-min", "scale-max", "min-pixel-size", "heading", "pitch", "roll"];
const modelAvailability = new Map();
export async function isReplayModelAvailable(kind) {
    if (!REPLAY_MODELS[kind]) return true;
    if (!modelAvailability.has(kind)) modelAvailability.set(kind, (async () => {
        try {
            const response = await fetch(`/assets/images/models/air/${REPLAY_MODELS[kind]}`, { signal: AbortSignal.timeout(10000) });
            if (!response.ok) return false;
            const bytes = new Uint8Array(await response.arrayBuffer());
            return bytes.length >= 20 && bytes[0] === 103 && bytes[1] === 108 && bytes[2] === 84 && bytes[3] === 70;
        } catch { return false; }
    })());
    const available = await modelAvailability.get(kind);
    if (!available) modelAvailability.delete(kind);
    return available;
}
export function readReplayStyle(kind, overrides = {}) {
    const css = getComputedStyle(document.documentElement);
    const read = (key, fallback) => {
        const raw = overrides[key] ?? css.getPropertyValue(`--warzone-replay-${key}`).trim();
        const n = parseFloat(raw); return Number.isFinite(n) ? n : fallback;
    };
    const style = {};
    for (const key of REPLAY_FIELDS) {
        const name = `${kind}-model-${key}`, global = `model-${key}`;
        style[key] = read(name, read(global, key === 'scale-max' ? 1200 : key === 'min-pixel-size' ? 24 : key === 'scale' ? 1 : 0));
    }
    style['scale-min'] = Math.max(0, style['scale-min']); style['scale-max'] = Math.max(style['scale-min'], style['scale-max']);
    style['min-pixel-size'] = Math.max(0, style['min-pixel-size']);
    style.scale = Math.max(style['scale-min'], Math.min(style['scale-max'], style.scale));
    for (const [key, fallback] of Object.entries({ 'line-width': 5, 'line-opacity': 1, 'animation-duration': 9000, 'impact-duration': 2200, 'impact-scale': 1, 'impact-opacity': 0.4 })) style[key] = read(key, fallback);
    for (const key of ['animation-duration', 'impact-duration']) {
        const raw = String(overrides[key] ?? css.getPropertyValue(`--warzone-replay-${key}`)).trim();
        if (/^[\d.]+s$/.test(raw)) style[key] *= 1000;
        style[key] = Math.max(1, style[key]);
    }
    style['line-color'] = overrides['line-color'] || css.getPropertyValue('--warzone-replay-line-color').trim();
    for (const [key, fallback] of Object.entries({ 'label-show': 0, 'path-base-height': 2000, 'impact-radius': 2500, 'impact-border-width': 2, 'impact-fill-opacity': 0.05, 'camera-clearance-ft': 3000, 'line-fade-duration': 600 })) style[key] = read(key, fallback);
    for (const [key, fallback] of Object.entries({ 'camera-back-multiplier': 2, 'camera-right-multiplier': 1 })) style[key] = read(key, fallback);
    for (const [key, fallback] of Object.entries({ 'camera-distance': 6000, 'camera-transition-duration': 1500, 'impact-camera-distance': 10000, 'post-camera-altitude-ft': 2500, 'post-camera-transition-duration': 1800, 'auto-camera-restore': 1 })) style[key] = Math.max(0, read(key, fallback));
    style.labelFont = css.getPropertyValue('--warzone-replay-label-font').trim() || '500 11px Rajdhani, sans-serif';
    return style;
}

// Shared renderer. A country-centre arc is explicitly illustrative, never an observed route.
export function createEventReplay(viewer, key) {
    let entities = [], model, ring, line, rings = [], position, style, kind = 'neutral', progress = 0, last = 0, playing = false, synthetic = false, impact = null;
    let overrides = {}, loop = false, speed = 1, showModel = true, showLine = true, showImpact = true;
    let listener = () => { };
    let route = null, routeSamples = [], locationOnly = false, incidentLabel = '', failure = null, loadingSince = null;
    const rebuildRoute = () => {
        if (!route) return;
        route.category = ['drone', 'cruise', 'ballistic', 'unknown'].includes(overrides['arc-category']) ? overrides['arc-category'] : route.defaultCategory;
        const css = getComputedStyle(document.documentElement);
        const read = (key, fallback) => {
            const value = Number.parseFloat(overrides[`arc-${route.category}-${key}`] ?? css.getPropertyValue(`--warzone-replay-arc-${route.category}-${key}`));
            return Number.isFinite(value) ? value : fallback;
        };
        route.peak = strikeArcHeight(route.start, route.end, route.category, read);
        route.count = Math.max(16, Math.min(128, Math.round(read('smoothness', 80))));
        style['line-width'] = read('line-width', style['line-width']); style['line-opacity'] = read('opacity', style['line-opacity']);
        style['line-color'] = css.getPropertyValue(`--warzone-replay-arc-${route.category}-color`).trim() || style['line-color'];
        route.baseHeight = route.synthetic ? Math.min(Math.max(0, style['path-base-height']), strikeArcDistance(route.start, route.end) * .02) : Number(viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(route.start.lon, route.start.lat)) || 0);
        routeSamples = [];
        for (let i = 0; i <= route.count; i++) { const t = i / route.count, p = replayPresentationPoint(route.start, route.end, t, route.peak); routeSamples.push(Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.height + route.baseHeight * (1 - t) + route.endHeight * t)); }
    };
    let trailPositions = [], following = false, cameraOwned = false, arrival = false, lastLoad = null, modelReady = false, cameraSnapshot = null;
    let regional = false, managedPlayback = false, framing = false, recoveryFlight = false, cameraGeneration = 0;
    const restoreCamera = (onSettled = () => {}) => {
        const owned = cameraOwned, snapshot = cameraSnapshot; cameraOwned = false; cameraSnapshot = null;
        framing = false; const generation = ++cameraGeneration; releaseCamera();
        if (!owned || viewer.trackedEntity || style['auto-camera-restore'] < .5 || !impact || !viewer.camera.flyTo) { onSettled(); return; }
        viewer.camera.cancelFlight?.();
        const settled = () => {
            if (generation !== cameraGeneration) return;
            recoveryFlight = false;
            onSettled();
        };
        const transition = { duration: style['post-camera-transition-duration'] / 1000, complete: settled, cancel: settled };
        recoveryFlight = Boolean(viewer.camera.flyTo);
        if (!synthetic && snapshot) { viewer.camera.flyTo?.({ ...snapshot, ...transition }); return; }
        const ground = Number(viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(impact.lon, impact.lat)) || 0);
        viewer.camera.flyTo?.({ destination: Cesium.Cartesian3.fromDegrees(impact.lon, impact.lat, ground + Math.max(2000, Math.min(3000, style['post-camera-altitude-ft'])) * .3048), ...transition, orientation: { heading: viewer.camera.heading || 0, pitch: -Math.PI / 4, roll: 0 } });
    };
    const releaseCamera = () => { if (!following) return; following = false; const p = viewer.camera.positionWC.clone(), d = viewer.camera.directionWC.clone(), u = viewer.camera.upWC.clone(); viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY); viewer.camera.setView({ destination: p, orientation: { direction: d, up: u } }); };
    const task = `event-replay:${key}`;
    const color = () => Cesium.Color.fromCssColorString(style['line-color'] || '#ff0753').withAlpha(Math.max(0, Math.min(1, style['line-opacity'])));
    const draw = () => {
        if (!model) return;
        if (regional) {
            const pulse = 0.5 + 0.5 * Math.sin(progress * Math.PI * 4);
            (model.ellipse || model.rectangle).material = Cesium.Color.fromCssColorString('#76d9df').withAlpha(0.32 + 0.21 * pulse);
            viewer.scene.requestRender();
            listener({ progress, playing, completed: progress >= 1 });
            return;
        }
        const elapsed = progress * (style['animation-duration'] + style['impact-duration']);
        const flight = route ? Math.min(1, elapsed / style['animation-duration']) : 1;
        const impactProgress = route ? Math.max(0, (elapsed - style['animation-duration']) / style['impact-duration']) : progress;
        if (route && flight >= 1) { const height = viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(route.end.lon, route.end.lat)); if (Number.isFinite(height)) route.endHeight = height; }
        const point = route ? replayPresentationPoint(route.start, route.end, flight, route.peak) : { ...impact, height: Number(viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(impact.lon, impact.lat)) || 0) + 20 };
        if (route) point.height += route.baseHeight * (1 - flight) + route.endHeight * flight;
        position = Cesium.Cartesian3.fromDegrees(point.lon, point.lat, point.height);
        model.position = position;
        const attitude = route ? replayPresentationAttitude(route.start, route.end, flight, route.baseHeight, route.endHeight, route.peak) : { heading: 0, pitch: 0 };
        model.orientation = createReplayOrientation(position, attitude, style, kind);
        if (model.model) Object.assign(model.model, { scale: style.scale, minimumPixelSize: style['min-pixel-size'], maximumScale: style['scale-max'] });
        model.show = locationOnly || showModel && !!route && flight < 1;
        model.label.show = locationOnly || synthetic && style['label-show'] >= 0.5; model.label.font = style.labelFont;
        ring.show = !locationOnly && showImpact && (!route || elapsed >= style['animation-duration']);
        const radius = Math.max(1, style['impact-radius'] * style['impact-scale'] * (0.2 + impactProgress));
        if (ring.ellipse) {
            if (!ring.__replayImpactAnchor) { ring.ellipse.semiMajorAxis = radius; ring.ellipse.semiMinorAxis = radius; }
            ring.ellipse.material = color().withAlpha(style['impact-fill-opacity'] * (1 - impactProgress));
        }
        rings.forEach((item, index) => {
            item.show = ring.show; const phase = (impactProgress + index / 3) % 1;
            if (item.billboard) { item.billboard.scale = style['impact-scale'] * (0.02 + 0.18 * phase); item.billboard.color = Cesium.Color.WHITE.withAlpha(Math.max(0, Math.min(1, style['impact-opacity'] * (1 - impactProgress)))); }
            const ringRadius = Math.max(1, style['impact-radius'] * style['impact-scale'] * (0.2 + phase));
            if (item.ellipse) { if (item.__replayImpactAnchor) item.__replayRadius = ringRadius; else item.ellipse.semiMajorAxis = item.ellipse.semiMinorAxis = ringRadius; item.ellipse.outline = true; item.ellipse.outlineWidth = style['impact-border-width']; item.ellipse.outlineColor = color().withAlpha(style['impact-opacity'] * (1 - impactProgress)); item.ellipse.material = color().withAlpha(style['impact-fill-opacity'] * (1 - impactProgress)); }
            if (item.polyline && item.__replayImpactAnchor) {
                const a = item.__replayImpactAnchor, r = ringRadius, points = [];
                if (item.show) { const ground = viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(a.lon, a.lat)); if (Number.isFinite(ground)) { a.height = ground + 20; item.ellipse.height = a.height; } }
                for (let i = 0; i <= 48; i++) { const angle = i * Math.PI / 24; points.push(Cesium.Cartesian3.fromDegrees(a.lon + r * Math.cos(angle) / (111320 * Math.max(.01, Math.cos(a.lat * Math.PI / 180))), a.lat + r * Math.sin(angle) / 111320, a.height)); }
                item.__replayPositions = points; item.polyline.width = style['impact-border-width']; item.polyline.material = color().withAlpha(style['impact-opacity'] * (1 - impactProgress));
            }
        });
        if (line) { line.show = showLine; line.polyline.width = style['line-width']; line.polyline.material = color().withAlpha(style['line-opacity'] * Math.min(1, elapsed / Math.max(1, style['line-fade-duration']))); trailPositions = [...routeSamples.slice(0, Math.min(route.count, Math.floor(flight * route.count) + 1)), position]; }
        if (following) { const offset = viewer.camera.position.clone(); viewer.camera.lookAtTransform(Cesium.Transforms.eastNorthUpToFixedFrame(position), offset); }
        if (route && flight >= 1 && !arrival) { arrival = true; if (cameraOwned && viewer.camera.flyToBoundingSphere) { releaseCamera(); viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(position, Math.max(1, radius)), { duration: style['camera-transition-duration'] / 1000, offset: new Cesium.HeadingPitchRange(0, -Math.PI / 4, Math.max(style['impact-camera-distance'], style['impact-radius'] * style['impact-scale'] * 6)) }); } }
        viewer.scene.requestRender();
        listener({ progress, playing, completed: progress >= 1, trailPositions });
    };
    const pause = () => { playing = false; last = 0; unregisterAnimationTask(task); };
    const clear = ({ keepRecovery = false } = {}) => { pause(); if (cameraOwned || recoveryFlight && !keepRecovery) viewer.camera?.cancelFlight?.(); framing = false; releaseCamera(); cameraOwned = false; cameraSnapshot = null; for (const e of entities) viewer.entities.remove(e); entities = []; rings = []; route = null; routeSamples = []; trailPositions = []; model = ring = line = null; progress = 0; loadingSince = null; viewer.scene.requestRender(); };
    const play = () => {
        if (!model) { if (!lastLoad) return false; load(...lastLoad); }
        if (progress >= 1) progress = 0;
        playing = true; last = 0; loadingSince = null;
        registerAnimationTask(task, now => {
            if (!playing) return false;
            // Fetching a GLB does not mean its GPU resources are ready. Hold the
            // presentation clock until Cesium's visualizer exposes a ready model.
            if (route && showModel && model.model && !modelReady && viewer.scene.primitives) {
                let ready = false; const collection = viewer.scene.primitives;
                for (let i = 0; i < collection.length; i++) { const primitive = collection.get(i); if (primitive.id === model && primitive.ready) { ready = true; break; } }
                if (!ready) {
                    loadingSince ??= now;
                    if (now - loadingSince >= 30000) { failure = 'Model initialization did not complete; no flight or impact was shown.'; pause(); restoreCamera(); for (const entity of entities) viewer.entities.remove(entity); entities = []; model = ring = line = null; rings = []; listener({progress,playing:false,failed:true,error:failure}); return false; }
                    last = 0; viewer.scene.requestRender(); return true;
                }
                modelReady = true;
            }
            if (framing && playing) { last = 0; return true; }
            // Background suspension must not advance the presentation by hours.
            if (last) progress = Math.min(1, progress + Math.min(100, Math.max(0, now - last)) * speed / (regional ? Math.max(6500, style['impact-duration']) : route ? style['animation-duration'] + style['impact-duration'] : style['impact-duration']));
            last = now; draw();
            if (progress >= 1) { if (loop) { progress = 0; arrival = false; } else { pause(); if (managedPlayback) return false; restoreCamera(); for (const entity of entities) viewer.entities.remove(entity); entities = []; model = ring = line = null; rings = []; return false; } }
            return true;
        }); return true;
    };
    let areaRange = 90000;
    const load = (nextKind, point, { preview = false, origin = null, schematic = false, effect = 'reported-impact', label = '', bounds = null, managed = false, arcCategory = nextKind === 'drone' ? 'drone' : nextKind === 'cruise' ? 'cruise' : 'unknown' } = {}) => {
        clear(); kind = nextKind; impact = point; synthetic = preview; regional = !preview && effect === 'reported-area'; locationOnly = !preview && (effect === 'reported-location' || regional); incidentLabel = label; failure = null; style = readReplayStyle(kind, overrides);
        const target = preview ? { lon: CALIBRATION_PREVIEW_ANCHOR.lon + 0.2, lat: CALIBRATION_PREVIEW_ANCHOR.lat } : bounds ? { lon: (bounds.minLon + bounds.maxLon) / 2, lat: (bounds.minLat + bounds.maxLat) / 2 } : point;
        impact = target; managedPlayback = managed; arrival = false; modelReady = false; lastLoad = [nextKind, point, { preview, origin, schematic, effect, label, bounds, managed, arcCategory }];
        route = preview ? { start: CALIBRATION_PREVIEW_ANCHOR, end: target } : !locationOnly && origin ? { start: origin, end: target } : null;
        if (route) { route.synthetic = preview; route.defaultCategory = arcCategory; const height = viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(target.lon, target.lat)); route.endHeight = Number.isFinite(height) ? height : 0; rebuildRoute(); }
        const ground = Number(viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(target.lon, target.lat)) || 0) + 20;
        const anchor = Cesium.Cartesian3.fromDegrees(target.lon, target.lat, ground);
        if (regional) {
            areaRange = bounds ? Math.max(bounds.maxLat - bounds.minLat, bounds.maxLon - bounds.minLon) * 160000 : 90000;
            model = viewer.entities.add({ id: `${task}:area`, position: anchor,
                ...(bounds ? { rectangle: { coordinates: Cesium.Rectangle.fromDegrees(bounds.minLon, bounds.minLat, bounds.maxLon, bounds.maxLat) } }
                    : { ellipse: { semiMajorAxis: 18000, semiMinorAxis: 18000 },
                        point: { pixelSize: 12, color: Cesium.Color.fromCssColorString('#76d9df'), outlineColor: Cesium.Color.BLACK, outlineWidth: 2 } }),
                label: { text: `${label}\nIllustrative area · boundary unverified`, font: style.labelFont,
                    showBackground: true, pixelOffset: new Cesium.Cartesian2(0, -24) }
            });
            entities = [model]; position = anchor; draw(); return;
        }
        model = viewer.entities.add({
            id: `${task}:model`, position: anchor, name: preview ? 'FICTIONAL SYNTHETIC PREVIEW' : 'Historical event illustration',
            ...(route && REPLAY_MODELS[kind] ? { model: { uri: `/assets/images/models/air/${REPLAY_MODELS[kind]}` } } : { point: { pixelSize: 8, color: color() } }),
            label: { text: preview ? 'FICTIONAL SYNTHETIC PREVIEW' : schematic ? 'SCHEMATIC DEMONSTRATION — LAUNCH LOCATION UNKNOWN' : origin ? 'ILLUSTRATIVE REPORTED ENDPOINTS — ACTUAL TRAJECTORY UNKNOWN' : 'HISTORICAL ILLUSTRATION — NO OBSERVED TRAJECTORY', pixelOffset: new Cesium.Cartesian2(0, 35) }
        });
        if (locationOnly) model.label.text = `${incidentLabel || 'Reported event location'} — illustrative; trajectory and interception altitude unknown`;
        rings = locationOnly ? [] : viewer.__warzone?.createReplayImpactRings?.(target.lon, target.lat) || [];
        ring = locationOnly ? {show:false} : rings[0] || viewer.entities.add({ id: `${task}:impact`, position: anchor, ellipse: { height: ground, semiMajorAxis: 1, semiMinorAxis: 1, material: color() } });
        entities = [model, ...(locationOnly ? [] : rings.length ? rings : [ring])];
        if (route) {
            line = viewer.entities.add({ id: `${task}:line`, polyline: { positions: new Cesium.CallbackProperty(() => trailPositions, false), width: style['line-width'], material: color(), clampToGround: false } }); entities.push(line);
        }
        draw();
    };
    const refresh = () => { style = readReplayStyle(kind, overrides); rebuildRoute(); draw(); };
    const visibility = () => { last = 0; loadingSince = null; };
    const yieldCamera = event => { if ((!cameraOwned && !recoveryFlight) || event?.target && event.target !== viewer.scene.canvas && !event.detail?.assetId) return; viewer.camera.cancelFlight?.(); cameraGeneration++; framing = recoveryFlight = false; releaseCamera(); cameraOwned = false; cameraSnapshot = null; };
    const yieldToReplay = event => { if (event.detail.viewer === viewer && event.detail.key !== key) yieldCamera(); };
    window.addEventListener('resize', refresh);
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('pointerdown', yieldCamera);
    document.addEventListener('wheel', yieldCamera);
    document.addEventListener('wz:asset-focus-changed', yieldCamera);
    document.addEventListener('wz:replay-camera-claimed', yieldToReplay);
    const observer = new MutationObserver(() => { if (model) refresh(); });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    return {
        load, play, pause, clear, restoreCamera, restart() { progress = 0; arrival = false; draw(); play(); }, stop() { pause(); restoreCamera(); progress = 0; arrival = false; draw(); }, seek(value) { progress = Math.max(0, Math.min(1, Number(value) || 0)); last = 0; draw(); },
        frame() {
            if (!position || !model || progress >= 1 || viewer.trackedEntity) return;
            if (typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('wz:replay-camera-claimed', { detail: { viewer, key } }));
            if (!cameraOwned && viewer.camera.positionWC && viewer.camera.directionWC && viewer.camera.upWC) cameraSnapshot = {
                destination: viewer.camera.positionWC.clone(), orientation: { direction: viewer.camera.directionWC.clone(), up: viewer.camera.upWC.clone() }
            };
            viewer.camera.cancelFlight?.();
            const generation = ++cameraGeneration;
            releaseCamera();
            cameraOwned = true;
            if (viewer.camera.flyToBoundingSphere) {
                const distance = route ? Math.max(style['camera-distance'], 1000) : Math.max(regional ? areaRange : 0, style['impact-camera-distance'], style['impact-radius'] * style['impact-scale'] * 3, locationOnly && !regional ? viewer.camera.positionCartographic?.height || 0 : 0);
                const framedModel = model;
                framing = true;
                viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(position, 1), {
                    duration: style['camera-transition-duration'] / 1000, offset: new Cesium.HeadingPitchRange(-Math.PI / 4, -Math.PI / 4, distance), cancel: () => { if (generation === cameraGeneration) framing = false; }, complete: () => {
                        if (generation !== cameraGeneration || !framing) return;
                        framing = false;
                        if (!route || !cameraOwned || model !== framedModel || arrival) return;
                        const heading = replayPresentationAttitude(route.start, route.end, 0, route.baseHeight, route.endHeight, route.peak).heading * Math.PI / 180;
                        const back = distance * .7, right = distance * .35;
                        viewer.camera.lookAt(position, new Cesium.Cartesian3(right * Math.cos(heading) - back * Math.sin(heading), -right * Math.sin(heading) - back * Math.cos(heading), distance * .5)); following = true;
                    }
                });
                return;
            }
            const clearance = Math.max(2000, Math.min(4000, style['camera-clearance-ft'])) * .3048;
            const flight = Math.min(1, progress * (style['animation-duration'] + style['impact-duration']) / style['animation-duration']);
            const heading = route ? replayPresentationAttitude(route.start, route.end, flight, route.baseHeight, route.endHeight, route.peak).heading * Math.PI / 180 : 0;
            const back = clearance * style['camera-back-multiplier'], right = clearance * style['camera-right-multiplier'];
            // ENU offset: behind and to the right of travel, independent of GLB calibration.
            viewer.camera.lookAt(position, new Cesium.Cartesian3(right * Math.cos(heading) - back * Math.sin(heading), -right * Math.sin(heading) - back * Math.cos(heading), clearance));
            following = true;
        },
        configure(values = {}) { overrides = { ...values }; refresh(); },
        presentation(options = {}) { loop = options.loop ?? loop; const n = Number(options.speed ?? speed); if (Number.isFinite(n)) speed = Math.max(0.01, n); showModel = options.model ?? showModel; showLine = options.line ?? showLine; showImpact = options.impact ?? showImpact; draw(); },
        getState() { return { progress, playing, kind, synthetic, locationOnly, error: failure }; },
        subscribe(callback) { listener = callback || (() => { }); },
        dispose() { clear(); observer.disconnect(); window.removeEventListener('resize', refresh); document.removeEventListener('visibilitychange', visibility); document.removeEventListener('pointerdown', yieldCamera); document.removeEventListener('wheel', yieldCamera); document.removeEventListener('wz:asset-focus-changed', yieldCamera); document.removeEventListener('wz:replay-camera-claimed', yieldToReplay); }
    };
}

let historical;
let playGeneration = 0, activeEventId = '';
function finishHistoricalReplay(id) {
    if (activeEventId !== id) return;
    const generation = playGeneration;
    activeEventId = '';
    historical.restoreCamera(() => {
        if (generation === playGeneration) document.dispatchEvent(new CustomEvent('wz:strike-playback-finish', { detail: { id } }));
    });
    historical.clear({ keepRecovery: true });
}
const controls = new WeakMap();
export function mountReplayInformation(row) {
    const trigger = document.createElement('button'); trigger.type = 'button'; trigger.className = 'wz-replay-information';
    const icon = document.createElement('span'); icon.className = 'static-icon stratops-ico-assets-alert-1'; icon.setAttribute('aria-hidden', 'true');
    trigger.append(icon, document.createTextNode('Illustrative Visualization'));
    const tip = document.createElement('span'); tip.className = 'wz-gnss-tooltip wz-replay-tooltip'; tip.id = 'wz-replay-tip-' + Math.random().toString(36).slice(2); tip.setAttribute('role', 'tooltip'); tip.setAttribute('popover', 'auto');
    tip.textContent = 'Illustrative visualization of available reporting, not a verified reconstruction. A location indicator does not establish a ground impact or interception altitude. Unknown origins and trajectories are not reconstructed.';
    trigger.setAttribute('aria-describedby', tip.id); trigger.setAttribute('aria-expanded', 'false');
    let open = false;
    const hide = () => { open = false; tip.hidePopover?.(); tip.style.display = 'none'; trigger.setAttribute('aria-expanded', 'false'); };
    const show = () => { open = true; tip.style.display = 'block'; tip.showPopover?.(); const r = trigger.getBoundingClientRect(), box = tip.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(window.innerWidth - box.width - 8, r.left)) + 'px'; tip.style.top = Math.max(8, r.bottom + box.height + 8 <= window.innerHeight ? r.bottom + 8 : r.top - box.height - 8) + 'px'; trigger.setAttribute('aria-expanded', 'true'); };
    trigger.addEventListener('pointerenter', show); trigger.addEventListener('pointerleave', () => { if (document.activeElement !== trigger) hide(); }); trigger.addEventListener('focus', show); trigger.addEventListener('blur', hide); trigger.addEventListener('click', show); trigger.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
    tip.addEventListener('toggle', e => { if (e.newState === 'closed') { open = false; tip.style.display = 'none'; trigger.setAttribute('aria-expanded', 'false'); } });
    row.append(trigger, tip);
}
export function mountEventReplayAction(host, event, { compact = false } = {}) {
    if (!host) return;
    const previous = controls.get(host); previous?.remove();
    if (Number(event.clusterCount) > 1) { controls.delete(host); return null; }
    if (event.clusterEvents?.length === 1) event = event.clusterEvents[0];
    const info = classifyEventReplay(event, Date.now(), { allowIncidentArea: true });
    if (!info.eligible) { controls.delete(host); return; }
    const row = document.createElement('div'); row.className = 'wz-event-replay';
    host.hidden = false;
    const presentationLabel = `${info.intelligence.incidentType} | Origin: ${info.intelligence.originStatus}${info.intelligence.associatedCountry ? ' | Association: ' + info.intelligence.associatedCountry + ' (inferred)' : ''}`;
    const status = document.createElement('small'); status.textContent = presentationLabel;
    const button = document.createElement('button'); button.type = 'button';
    button.className = compact ? 'static-icon wzhs-event-replay' : 'btn-primary';
    button.title = `Visualize Event — ${info.classification}`;
    button.setAttribute('aria-label', 'Visualize Event');

    const icon = document.createElement('div');
    icon.className = 'static-icon stratops-ico-next-1';
    icon.setAttribute('aria-hidden', 'true');
    if (!compact) {
        const span = document.createElement('span');
        span.setAttribute('aria-hidden', 'true');
        button.append(span);
    }
    button.append(icon);
    if (!compact) button.append(document.createTextNode(' Visualize Event'));
    status.hidden = compact;

    if (compact) { row.addEventListener('click', e => e.stopPropagation()); row.addEventListener('keydown', e => e.stopPropagation()); }
    row.append(button); if (!compact) mountReplayInformation(row); row.append(status);
    button.addEventListener('click', () => {
        if (activeEventId) finishHistoricalReplay(activeEventId);
        const generation = ++playGeneration;
        status.textContent = presentationLabel;
        const geography = readEventLocation(event);
        const region = !info.available && geography.precision === 'REGIONAL' && !isUnsafeLocationMethod(geography.method)
            ? REGIONS.find(item => item.id !== 'global' && [item.id.replaceAll('_', ' '), item.label.toLowerCase()].includes(String(geography.event_region || '').trim().toLowerCase().replaceAll('_', ' '))) : null;
        if (!info.available && !region) {
            status.hidden = false;
            status.textContent = `${presentationLabel} | ${info.impactRegion || 'Location unavailable'} · No reliable area to plot`;
            status.animate?.([{ opacity: 0.45 }, { opacity: 1 }], { duration: 500 });
            return;
        }
        if (generation !== playGeneration || !row.isConnected) return;
        const viewer = window.__warzoneViewer; if (!viewer) return;
        historical ||= createEventReplay(viewer, 'historical');
        historical.load('neutral', info.impact, { effect: 'reported-area', managed: true, bounds: region?.bounds, label: region ? `${info.intelligence.incidentType} · ${region.label}` : info.intelligence.incidentType });
        activeEventId = info.id;
        const canFrame = !viewer.trackedEntity && !isRegionTransitionInFlight() && !getAssetFocusController().getState().assetId;
        const playback = { id: info.id, overlay: false, hidePopup: canFrame }; document.dispatchEvent(new CustomEvent('wz:strike-playback-start', { detail: playback }));
        historical.presentation({ line: !playback.overlay });
        historical.subscribe(state => {
            if (state.completed || state.failed) { status.textContent = state.failed ? state.error : `Complete — ${presentationLabel}`; queueMicrotask(() => { if(generation===playGeneration)finishHistoricalReplay(info.id); }); }
        });
        // Keep active operational tracking and its camera untouched.
        if (canFrame) historical.frame();
        else { status.hidden = false; status.textContent = `${presentationLabel} | Current camera focus retained`; }
        historical.play();
    });
    host.append(row); controls.set(host, row);
    return row;
}
globalThis.window?.addEventListener?.('pagehide', () => { playGeneration++; if (activeEventId) finishHistoricalReplay(activeEventId); historical?.dispose(); historical = null; });
globalThis.document?.addEventListener?.('keydown', event => { if (event.key === 'Escape' && activeEventId) { event.preventDefault(); playGeneration++; finishHistoricalReplay(activeEventId); } });
