import * as Cesium from "cesium";
import { groundPriority, readRenderPriority } from "./warzone-render-priority.js";
import { registerAnimationTask, unregisterAnimationTask } from "./warzone-animation-scheduler.js";
import { classifyEventReplay } from "./warzone-event-replay-policy.js";
import { CALIBRATION_PREVIEW_ANCHOR, replayPresentationPoint, replayPresentationAttitude } from "./warzone-replay-geography.js";
import { applyReplayModelOrientation, createReplayOrientation } from './warzone-replay-orientation.js';
import { strikeArcHeight, strikeArcDistance } from './warzone-strike-arc-profile.js';
import { getAssetFocusController } from './warzone-asset-focus-controller.js';
import { readEventLocation, isUnsafeLocationMethod } from '../../../apps/shared/event-location-policy.js';
import { REGIONS, getActiveRegion, isRegionTransitionInFlight, onRegionChange } from './warzone-region-selector.js';
import { createReportedAreaPanel, trackReportedAreaPanel } from "./warzone-replay-presentation.js";
import { createReplayReportContext } from "./warzone-satellite-hover-preview.js";
import { createImpactSurface } from "./warzone-impact-surface.js";
import { getLocationLevel, getReportedAreaBounds } from "../../../apps/shared/event-location-policy.js";

export const REPLAY_MODELS = Object.freeze({ drone: "Drone-Kamikazi.glb", cruise: "Missile-Tomahawk.glb", missile: "Missile-ICBM.glb" });
export const REPLAY_FIELDS = ["scale", "scale-min", "scale-max", "min-pixel-size", "heading", "pitch", "roll"];
const modelAvailability = new Map();
export const FICTIONAL_DEMO = Object.freeze({ lon: -35, lat: 0 });

function createReplayTrailMaterial() {
    const type = 'StratOpsReplayTrail';
    const cache = Cesium.Material._materialCache;
    if (!cache.getMaterial(type)) {
        cache.addMaterial(type, {
            fabric: {
                type, uniforms: { color: Cesium.Color.WHITE, glow: 0, tailFade: 0.42 },
                source: `
                    czm_material czm_getMaterial(czm_materialInput materialInput) {
                        czm_material material = czm_getDefaultMaterial(materialInput);
                        float edge = abs(materialInput.st.t - 0.5) * 2.0;
                        float core = 1.0 - smoothstep(0.40, 0.56, edge);
                        float halo = glow * (1.0 - smoothstep(0.32, 1.0, edge));
                        material.emission = czm_gammaCorrect(color).rgb;
                        material.alpha = max(core, halo) * color.a * smoothstep(0.0, tailFade, materialInput.st.s);
                        return material;
                    }`
            },
            translucent: true
        });
    }
    return {
        isConstant: false,
        definitionChanged: new Cesium.Event(),
        color: Cesium.Color.WHITE,
        glowPower: 0,
        tailFade: 0.42,
        getType: () => type,
        getValue(_time, result = {}) {
            result.color = this.color;
            result.glow = this.glowPower;
            result.tailFade = this.tailFade;
            return result;
        },
        equals(other) { return this === other; }
    };
}

function createReportedAreaMaterial(rectangular, settings) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext("2d");
    const center = canvas.width / 2;
    const color = settings.areaColor;
    if (rectangular) {
        ctx.lineWidth = settings.areaStroke;
        ctx.strokeStyle = color.withAlpha(settings.areaBoundary).toCssColorString();
        ctx.shadowBlur = settings.areaStroke * 3;
        ctx.shadowColor = ctx.strokeStyle;
        ctx.strokeRect(4, 4, 120, 120);
        ctx.shadowBlur = 0;
        const inset = 4 + settings.areaStroke / 2;
        const span = 128 - inset * 2;
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillRect(inset, inset, span, span);
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = settings.areaFill.toCssColorString();
        ctx.fillRect(inset, inset, span, span);
        return new Cesium.ImageMaterialProperty({ image: canvas, transparent: true });
    }
    const glow = ctx.createRadialGradient(center, center, 0, center, center, center);
    const fill = settings.areaFill;
    const edge = 1 - settings.areaGlowWidth;
    glow.addColorStop(0, fill.toCssColorString());
    glow.addColorStop(edge, fill.toCssColorString());
    glow.addColorStop(edge + (1 - edge) * 0.72, color.withAlpha(settings.areaBoundary).toCssColorString());
    glow.addColorStop(1, color.withAlpha(0).toCssColorString());
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 128, 128);
    return new Cesium.ImageMaterialProperty({ image: canvas, transparent: true });
}
function createReportedAreaLabel(text, style) {
    const lines = text.split("\n");
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const { font, lineHeight, padding, borderWidth, radius, background, color, border, offset } = style;
    ctx.font = font;
    const inset = padding + borderWidth;
    const width = Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width)) + inset * 2);
    const height = Math.ceil(lines.length * lineHeight + inset * 2);
    canvas.width = width * 2;
    canvas.height = height * 2;
    ctx.scale(2, 2);
    ctx.beginPath();
    ctx.roundRect(borderWidth / 2, borderWidth / 2, width - borderWidth, height - borderWidth, radius);
    ctx.fillStyle = background;
    ctx.fill();
    if (borderWidth > 0) {
        ctx.lineWidth = borderWidth;
        ctx.strokeStyle = border;
        ctx.stroke();
    }
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textBaseline = "middle";
    lines.forEach((line, index) => ctx.fillText(line, inset, inset + (index + 0.5) * lineHeight));
    return { image: canvas, width, height, pixelOffset: offset,
        eyeOffset: new Cesium.Cartesian3(0, 0, -readRenderPriority("--layer-reported-area-label-eye-priority")) };
}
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
export function readReplayStyle(kind, overrides = {}, scope = document.documentElement) {
    const css = getComputedStyle(scope);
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
    const cssColor = (key, fallback) => Cesium.Color.fromCssColorString(overrides[key] || css.getPropertyValue(`--warzone-replay-${key}`).trim() || fallback) || Cesium.Color.fromCssColorString(fallback);
    style.areaColor = cssColor('area-color', '#79bcb5');
    const opacity = (key, fallback) => Math.max(0, Math.min(1, read(key, fallback)));
    style.areaFill = cssColor('area-fill-color', '#79bcb5').withAlpha(opacity('area-fill-opacity', 0.1));
    style.areaGlowWidth = Math.max(0.01, opacity('area-glow-width', 0.25));
    style.areaDot = {
        color: cssColor('area-dot-color', '#79bcb5').withAlpha(opacity('area-dot-opacity', 0.55)),
        pixelSize: Math.max(0, read('area-dot-size', 5)),
        outlineColor: cssColor('area-dot-border-color', '#79bcb5').withAlpha(opacity('area-dot-border-opacity', 0)),
        outlineWidth: Math.max(0, read('area-dot-border-width', 0)),
        heightReference: Cesium.HeightReference?.CLAMP_TO_GROUND
    };
    const family = css.getPropertyValue('--warzone-replay-area-label-font-family').trim() || 'sans-serif';
    style.areaLabel = {
        font: `${read('area-label-font-weight', 500)} ${read('area-label-font-size', 11)}px ${family}`,
        lineHeight: Math.max(1, read('area-label-line-height', 15)),
        padding: Math.max(0, read('area-label-padding', 6)),
        borderWidth: Math.max(0, read('area-label-border-width', 1)),
        radius: Math.max(0, read('area-label-radius', 4)),
        background: cssColor('area-label-background', '#000').withAlpha(opacity('area-label-opacity', 0.92)).toCssColorString(),
        color: cssColor('area-label-text', '#e0e8eb').toCssColorString(),
        border: cssColor('area-label-border', '#343e48').toCssColorString(),
        offset: new Cesium.Cartesian2(read('area-label-offset-x', 0), read('area-label-offset-y', -24))
    };
    style.areaInterior = Math.max(0, Math.min(1, read('area-interior', 0.025)));
    style.areaBoundary = Math.max(0, Math.min(1, read('area-boundary', 0.45)));
    style.areaStroke = Math.max(0, read('area-stroke', 2));
    style.areaBreathMs = Math.max(1, read('area-breath-ms', 4200));
    style.areaRadius = Math.max(1, read('area-radius', 18000));
    style.areaGranularity = Cesium.Math.toRadians(Math.max(0.1, read('area-granularity-deg', 0.2)));
    style.demoObjectSize = Math.max(1, read('demo-object-size', 50));
    style.demoColor = cssColor('demo-color', '#91c6bf');
    style.demoTrailWidth = Math.max(1, read(overrides['demo-trail-width'] == null && overrides['line-width'] != null ? 'line-width' : 'demo-trail-width', style['line-width']));
    style.demoTrailColor = overrides['demo-trail-color'] == null && overrides['line-color'] != null
        ? Cesium.Color.fromCssColorString(style['line-color']) || style.demoColor
        : cssColor('demo-trail-color', style['line-color'] || '#ff0753');
    style.demoTrailGlow = Math.max(0, Math.min(1, read('demo-trail-glow', 0.12)));
    style.demoTrailTailFade = Math.max(0.01, opacity('demo-trail-tail-fade', 0.42));
    style.demoTrailLength = Math.max(0.01, opacity('demo-trail-length', 1));
    style.demoTrailOpacity = opacity(overrides['demo-trail-opacity'] == null && overrides['line-opacity'] != null ? 'line-opacity' : 'demo-trail-opacity', 0.85);
    style.demoFlight = Math.max(1, overrides['demo-flight-ms'] == null && overrides['animation-duration'] != null ? style['animation-duration'] : read('demo-flight-ms', 4000));
    style.demoHold = Math.max(0, read('demo-hold-ms', 5000));
    style.demoPulseDuration = Math.max(1, read('demo-pulse-duration-ms', 3200));
    style.demoPostPulseHold = Math.max(0, read('demo-post-pulse-hold-ms', 3500));
    style.demoPulseCount = Math.max(1, Math.min(6, Math.round(read('demo-pulse-count', 3))));
    style.demoPulseReveal = Math.max(1, read('demo-pulse-reveal-ms', 850));
    style.demoPulseWidth = Math.max(0.01, Math.min(0.4, read('demo-pulse-width', 0.07)));
    style.demoPulseOpacity = opacity('demo-pulse-opacity', 0.65);
    style.demoPulseStagger = Math.max(0.1, Math.min(1, read('demo-pulse-stagger', 0.4)));
    style.demoPulseStart = Math.max(0.2, Math.min(1, read('demo-pulse-start', 0.4)));
    style.demoFade = Math.max(1, overrides['demo-fade-ms'] == null && overrides['impact-duration'] != null ? style['impact-duration'] : read('demo-fade-ms', 750));
    style.demoSpeed = Math.max(0.1, read('demo-speed', 1));
    style.demoChaseDistance = Math.max(100, overrides['demo-chase-distance'] == null && overrides['camera-distance'] != null
        ? style['camera-distance'] : read('demo-chase-distance', 2400));
    style.demoChaseHeight = Math.max(50, read('demo-chase-height', 450));
    style.demoScale = Math.max(0.01, read('demo-model-scale', 1));
    style.demoMinPx = Math.max(1, read('demo-model-min-px', 72));
    style.demoRadius = Math.max(1, read('demo-completion-radius', 180) * style['impact-scale']);
    style.demoAerialRange = Math.max(1000, read('demo-aerial-range', 12500));
    const completion = cssColor('demo-completion-color', '#91c6bf');
    const completionFill = cssColor('demo-completion-fill-color', completion.toCssColorString());
    style.demoPulseColor = cssColor('demo-pulse-color', completion.toCssColorString());
    const completionOpacity = overrides['demo-completion-opacity'] == null && overrides['impact-opacity'] != null
        ? opacity('impact-opacity', 0.22) : opacity('demo-completion-opacity', 0.22);
    style.demoCompletion = {
        ...style, areaColor: completion, areaInterior: completionOpacity,
        areaFill: completionFill.withAlpha(completionOpacity), areaBoundary: opacity('demo-completion-glow', 0.55)
    };
    Object.assign(style, {
        "demo-pulse-stagger": style.demoPulseStagger, "demo-pulse-start": style.demoPulseStart,
        "demo-flight-ms": style.demoFlight, "demo-hold-ms": style.demoHold, "demo-fade-ms": style.demoFade,
        "demo-post-pulse-hold-ms": style.demoPostPulseHold, "demo-pulse-duration-ms": style.demoPulseDuration,
        "demo-speed": style.demoSpeed, "demo-trail-width": style.demoTrailWidth,
        "demo-trail-opacity": style.demoTrailOpacity, "demo-trail-glow": style.demoTrailGlow,
        "demo-trail-tail-fade": style.demoTrailTailFade, "demo-trail-length": style.demoTrailLength,
        "demo-chase-distance": style.demoChaseDistance, "demo-chase-height": style.demoChaseHeight,
        "demo-completion-radius": style.demoRadius, "demo-completion-color": completion.toCssColorString(),
        "demo-completion-opacity": completionOpacity, "demo-completion-glow": style.demoCompletion.areaBoundary,
    });
    style.labelBackground = cssColor('label-background', '#141b23');
    style.labelText = cssColor('label-text', '#e0e8eb');
    style.labelPadding = read('label-padding', 6);
    style.demoLabelSuffix = css.getPropertyValue('--warzone-replay-demo-label-suffix').trim() || 'DEMO';
    return style;
}

export function isWithinReplayRegion(point, region, marginMeters = 0) {
    if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return false;
    const bounds = region?.bounds;
    if (!bounds || region.id === "global") return true;
    const latitudeMargin = marginMeters / 111000;
    const longitudeMargin = latitudeMargin / Math.max(0.01, Math.cos(point.lat * Math.PI / 180));
    const longitudeSpan = bounds.maxLon >= bounds.minLon ? bounds.maxLon - bounds.minLon : bounds.maxLon - bounds.minLon + 360;
    const longitudeOffset = (point.lon - bounds.minLon + 360) % 360;
    return point.lat >= bounds.minLat + latitudeMargin && point.lat <= bounds.maxLat - latitudeMargin &&
        longitudeOffset >= longitudeMargin && longitudeOffset <= longitudeSpan - longitudeMargin;
}

export function replayRegionCenter(region) {
    const bounds = region?.bounds;
    if (!bounds || region.id === "global") return null;
    const { minLon, minLat, maxLon, maxLat } = bounds;
    const east = maxLon < minLon ? maxLon + 360 : maxLon;
    return { lon: ((minLon + (east - minLon) / 2 + 540) % 360) - 180, lat: (minLat + maxLat) / 2 };
}

export function currentReplayStage(viewer, region = getActiveRegion()) {
    const canvas = viewer?.scene?.canvas;
    if (canvas && viewer.camera?.pickEllipsoid) {
        const position = viewer.camera.pickEllipsoid(new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2));
        if (position) {
            const location = Cesium.Cartographic.fromCartesian(position);
            const point = { lon: Cesium.Math.toDegrees(location.longitude), lat: Cesium.Math.toDegrees(location.latitude) };
            if (isWithinReplayRegion(point, region)) return point;
        }
    }
    return replayRegionCenter(region);
}
export function renderDevReportedAreaSample(scope) {
    if (typeof __STRATOPS_DEV_TOOLS__ === "undefined" || !__STRATOPS_DEV_TOOLS__) return null;
    const style = readReplayStyle("neutral", {}, scope);
    return {
        image: createReportedAreaMaterial(false, style).image.getValue(),
        radius: style.areaRadius,
        dot: style.areaDot,
        label: createReportedAreaLabel("Synthetic area\nIllustrative boundary", style.areaLabel),
    };
}

// Shared renderer. A country-centre arc is explicitly illustrative, never an observed route.
export function createEventReplay(viewer, key, { cssScope = document.documentElement } = {}) {
    let entities = [], model, ring, line, rings = [], position, style, kind = 'neutral', progress = 0, last = 0, playing = false, synthetic = false, impact = null;
    let impactIllustration = false;
    let overrides = {}, loop = false, speed = 1, showModel = true, showLine = true, showImpact = true;
    let listener = () => { };
    let route = null, routeSamples = [], locationOnly = false, incidentLabel = '', failure = null, loadingSince = null;
    let stageTransform = null, completionPosition = null, completionHeight = null;
    // Sample the vertical projection of the fictional endpoint before arrival.
    // Keep one anchor for the circle, arrival framing and report card during the reveal.
    const updateCompletionPosition = endpoint => {
        const cartographic = Cesium.Cartographic.fromCartesian(endpoint);
        const sampled = viewer.scene.globe?.getHeight?.(cartographic);
        completionHeight = Number.isFinite(sampled) ? sampled : completionHeight ?? 0;
        completionPosition = Cesium.Cartesian3.fromRadians(cartographic.longitude, cartographic.latitude, completionHeight);
        if (ring) ring.position = completionPosition;
        return completionPosition;
    };
    const stageOffset = t => {
        const curve = replayPresentationPoint(route.start, route.end, t, route.peak);
        return new Cesium.Cartesian3((t - 0.5) * 2200, 320 + 450 * Math.sin(Math.PI * t),
            260 + Math.min(900, style['path-base-height'] * 0.35) * (1 - t) + curve.height * 0.07);
    };
    const stageAttitude = t => {
        const a = stageOffset(Math.max(0, t - 0.001));
        const b = stageOffset(Math.min(1, t + 0.001));
        return {
            heading: Math.atan2(b.x - a.x, b.y - a.y) * 180 / Math.PI,
            pitch: Math.atan2(b.z - a.z, Math.hypot(b.x - a.x, b.y - a.y)) * 180 / Math.PI,
        };
    };
    const stageCameraOffset = t => {
        const heading = stageAttitude(t).heading * Math.PI / 180;
        const transition = Math.min(1, t / 0.25);
        const blend = transition * transition * (3 - 2 * transition);
        const back = style.demoChaseDistance * 0.8;
        const right = style.demoChaseDistance * (-0.15 + 0.5 * blend);
        return new Cesium.Cartesian3(right * Math.cos(heading) - back * Math.sin(heading),
            -right * Math.sin(heading) - back * Math.cos(heading), style.demoChaseHeight);
    };
    const samplePosition = t => {
        if (stageTransform) {
            // This small curve is authored in scene-local meters, independent of the report.
            return Cesium.Matrix4.multiplyByPoint(stageTransform, stageOffset(t), new Cesium.Cartesian3());
        }
        const point = replayPresentationPoint(route.start, route.end, t, route.peak);
        point.height += route.baseHeight * (1 - t) + route.endHeight * t;
        return Cesium.Cartesian3.fromDegrees(point.lon, point.lat, point.height);
    };
    const rebuildRoute = () => {
        if (!route) return;
        route.category = ['drone', 'cruise', 'ballistic', 'unknown'].includes(overrides['arc-category']) ? overrides['arc-category'] : route.defaultCategory;
        const css = getComputedStyle(cssScope);
        const read = (key, fallback) => {
            const value = Number.parseFloat(overrides[`arc-${route.category}-${key}`] ?? css.getPropertyValue(`--warzone-replay-arc-${route.category}-${key}`));
            return Number.isFinite(value) ? value : fallback;
        };
        route.peak = strikeArcHeight(route.start, route.end, route.category, read);
        route.count = Math.max(16, Math.min(128, Math.round(read('smoothness', 80))));
        style['line-width'] = read('line-width', style['line-width']); style['line-opacity'] = read('opacity', style['line-opacity']);
        if (!stageTransform) style['line-color'] = css.getPropertyValue(`--warzone-replay-arc-${route.category}-color`).trim() || style['line-color'];
        route.baseHeight = route.synthetic ? Math.min(Math.max(0, style['path-base-height']), strikeArcDistance(route.start, route.end) * .02) : Number(viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(route.start.lon, route.start.lat)) || 0);
        routeSamples = [];
        for (let i = 0; i <= route.count; i++) routeSamples.push(samplePosition(i / route.count));
    };
    let trailPositions = [], following = false, cameraOwned = false, arrival = false, lastLoad = null, modelReady = false, cameraSnapshot = null;
    let regional = false, managedPlayback = false, framing = false, recoveryFlight = false, cameraGeneration = 0;
    const restoreCamera = (onSettled = () => { }, aerial = false) => {
        const owned = cameraOwned, snapshot = cameraSnapshot; cameraOwned = false; cameraSnapshot = null;
        framing = false; const generation = ++cameraGeneration; releaseCamera();
        const requiredAreaRestore = managedPlayback && (regional || stageTransform);
        if (!owned || viewer.trackedEntity || (!requiredAreaRestore && style['auto-camera-restore'] < .5) ||
            !impact || !viewer.camera.flyTo) { onSettled(); return; }
        viewer.camera.cancelFlight?.();
        const settled = () => {
            if (generation !== cameraGeneration) return;
            recoveryFlight = false;
            onSettled();
        };
        const transition = { duration: style['post-camera-transition-duration'] / 1000, complete: settled, cancel: settled };
        recoveryFlight = Boolean(viewer.camera.flyTo);
        if (aerial && viewer.camera.flyToBoundingSphere && position) {
            viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(position, style.demoRadius), {
                ...transition, offset: new Cesium.HeadingPitchRange(viewer.camera.heading || 0, -Math.PI * 0.42, style.demoAerialRange)
            });
            return;
        }
        if ((!synthetic || managedPlayback || stageTransform) && snapshot) { viewer.camera.flyTo?.({ ...snapshot, ...transition }); return; }
        const ground = Number(viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(impact.lon, impact.lat)) || 0);
        viewer.camera.flyTo?.({ destination: Cesium.Cartesian3.fromDegrees(impact.lon, impact.lat, ground + Math.max(2000, Math.min(3000, style['post-camera-altitude-ft'])) * .3048), ...transition, orientation: { heading: viewer.camera.heading || 0, pitch: -Math.PI / 4, roll: 0 } });
    };
    const releaseCamera = () => { if (!following) return; following = false; const p = viewer.camera.positionWC.clone(), d = viewer.camera.directionWC.clone(), u = viewer.camera.upWC.clone(); viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY); viewer.camera.setView({ destination: p, orientation: { direction: d, up: u } }); };
    const task = `event-replay:${key}`;
    const isDemo = () => synthetic && (managedPlayback || stageTransform);
    const flightDuration = () => isDemo() ? style.demoFlight / style.demoSpeed : style['animation-duration'];
    const demoHoldDuration = () => stageTransform ? style.demoPulseDuration + style.demoPostPulseHold : style.demoHold;
    const playbackDuration = () => route ? flightDuration() + (isDemo() ? demoHoldDuration() + style.demoFade : style['impact-duration']) : style['impact-duration'];
    // Animate the decorative texture instead of rebuilding ellipse geometry.
    // One material avoids coplanar translucent primitives competing for depth.
    const pulseMaterial = () => {
        const type = 'StratOpsDecorativeCompletionSurface';
        const waveKeys = Array.from({ length: 6 }, (_, i) => [`waveRadius${i}`, `waveOpacity${i}`]).flat();
        const waves = Object.fromEntries(waveKeys.map(k => [k, 0]));
        const cache = Cesium.Material._materialCache;
        if (!cache.getMaterial(type)) cache.addMaterial(type, {
            fabric: {
                type,
                uniforms: {
                    color: Cesium.Color.WHITE, fillColor: Cesium.Color.WHITE, pulseColor: Cesium.Color.WHITE, fillOpacity: 0.22, boundaryOpacity: 0.55,
                    glowWidth: 0.25, reveal: 1.0, waveWidth: 0.07, ...waves
                },
                source: `
                    czm_material czm_getMaterial(czm_materialInput materialInput) {
                        czm_material material = czm_getDefaultMaterial(materialInput);
                        float r = length(materialInput.st - vec2(0.5)) * 2.0;
                        float edge = max(0.01, glowWidth);
                        float inner = max(0.0, reveal - edge * reveal);
                        float outer = reveal;
                        float softEdge = 1.0 - smoothstep(outer - edge * reveal * 0.28, outer, r);
                        float body = fillOpacity * softEdge;
                        float rim = boundaryOpacity * smoothstep(inner, outer - edge * reveal * 0.28, r) * softEdge;
                        float wave = 0.0;
                        ${Array.from({ length: 6 }, (_, i) => `wave = max(wave, waveOpacity${i} * (1.0 - smoothstep(0.0, max(0.005, waveWidth), abs(r - waveRadius${i}))));`).join('\n')}
                        wave *= 1.0 - smoothstep(0.99, 1.0, r);
                        float base = max(body, rim);
                        float waveContribution = wave * (1.0 - base);
                        float total = clamp(base + waveContribution, 0.0, 1.0);
                        vec3 baseColor = mix(czm_gammaCorrect(fillColor).rgb, czm_gammaCorrect(color).rgb,
                            rim / max(0.0001, body + rim));
                        material.emission = (baseColor * base + czm_gammaCorrect(pulseColor).rgb * waveContribution) / max(0.0001, total);
                        material.alpha = total * color.a;
                        return material;
                    }`
            }, translucent: true
        });
        return {
            isConstant: false, definitionChanged: new Cesium.Event(),
            color: style.demoCompletion.areaColor.withAlpha(1),
            fillColor: style.demoCompletion.areaFill.withAlpha(1),
            pulseColor: style.demoPulseColor.withAlpha(1),
            fillOpacity: style.demoCompletion.areaInterior,
            boundaryOpacity: style.demoCompletion.areaBoundary,
            glowWidth: Math.max(0.01, style.demoCompletion.areaGlowWidth),
            reveal: 1, waveWidth: style.demoPulseWidth, ...waves,
            getType: () => type,
            getValue(_time, result = {}) {
                for (const k of ['color', 'fillColor', 'pulseColor', 'fillOpacity', 'boundaryOpacity', 'glowWidth', 'reveal', 'waveWidth', ...waveKeys]) result[k] = this[k];
                return result;
            },
            equals(other) { return this === other; }
        };
    };
    const demoObject = () => ({ radii: new Cesium.Cartesian3(style.demoObjectSize * 2, style.demoObjectSize, style.demoObjectSize * 0.5), material: style.demoColor });
    const color = () => Cesium.Color.fromCssColorString(style['line-color'] || '#ff0753').withAlpha(Math.max(0, Math.min(1, style['line-opacity'])));
    const updateDemoLabel = () => Object.assign(model.label, {
        text: `FICTIONAL ${kind.toUpperCase()} ${style.demoLabelSuffix}`,
        backgroundColor: style.labelBackground,
        fillColor: style.labelText,
        backgroundPadding: new Cesium.Cartesian2(style.labelPadding, style.labelPadding),
    });
    const draw = () => {
        if (!model) return;
        if (regional) {
            const period = managedPlayback ? 1 : Math.max(6500, style['impact-duration']) / style.areaBreathMs;
            const pulse = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 0 :
                0.5 + 0.5 * Math.sin(progress * Math.PI * 2 * period);
            (model.ellipse || model.rectangle).material.color = Cesium.Color.WHITE.withAlpha(0.65 + 0.25 * pulse);
            viewer.scene.requestRender();
            listener({ progress, playing, completed: progress >= 1 && !managedPlayback });
            return;
        }
        const elapsed = progress * (route ? playbackDuration() : style['animation-duration'] + style['impact-duration']);
        const flight = route ? Math.min(1, elapsed / flightDuration()) : 1;
        const impactProgress = route ? Math.max(0, (elapsed - flightDuration() - (isDemo() ? demoHoldDuration() : 0)) / (isDemo() ? style.demoFade : style['impact-duration'])) : progress;
        if (route && flight >= 1 && !isDemo()) { const height = viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(route.end.lon, route.end.lat)); if (Number.isFinite(height)) route.endHeight = height; }
        position = route ? samplePosition(flight) : Cesium.Cartesian3.fromDegrees(impact.lon, impact.lat,
            Number(viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(impact.lon, impact.lat)) || 0) + 20);
        model.position = position;
        const attitude = stageTransform ? stageAttitude(flight) : route
            ? replayPresentationAttitude(route.start, route.end, flight, route.baseHeight, route.endHeight, route.peak) : { heading: 0, pitch: 0 };
        model.orientation = createReplayOrientation(position, attitude, style, kind);
        const handoffMs = Math.max(1, Math.min(flightDuration(), style['line-fade-duration']));
        const fadeBeforeContext = Boolean(stageTransform && managedPlayback);
        const handoff = fadeBeforeContext ? Math.max(0, Math.min(1, (flightDuration() - elapsed) / handoffMs)) : 1;
        const handoffAlpha = handoff * handoff * (3 - 2 * handoff);
        if (model.model) Object.assign(model.model, {
            scale: isDemo() && !stageTransform ? style.demoScale : style.scale,
            minimumPixelSize: isDemo() && !stageTransform ? style.demoMinPx : style['min-pixel-size'], maximumScale: style['scale-max'],
            ...(fadeBeforeContext && { color: Cesium.Color.WHITE.withAlpha(handoffAlpha) })
        });
        model.show = locationOnly || showModel && (impactIllustration && Boolean(model.model) || !!route && flight < 1);
        model.label.show = locationOnly || synthetic && !stageTransform && (isDemo() || style['label-show'] >= 0.5);
        model.label.font = style.labelFont;
        ring.show = !locationOnly && showImpact && (!route || flight >= 1);
        const radius = isDemo() ? style.demoRadius : Math.max(1, style['impact-radius'] * style['impact-scale'] * (0.2 + impactProgress));
        if (isDemo()) {
            const fade = Math.max(0, 1 - impactProgress);
            if (ring.billboard) ring.billboard.color = Cesium.Color.WHITE.withAlpha(fade);
            const material = ring.ellipse.material;
            if (stageTransform) {
                const after = Math.max(0, elapsed - flightDuration());
                const revealMs = Math.min(style.demoPulseReveal, style.demoPulseDuration * 0.5);
                const reveal = Math.min(1, after / revealMs);
                const ease = reveal * reveal * (3 - 2 * reveal);
                // Invert smoothstep so the stagger refers to the visible radius, not elapsed time.
                const inverseEase = x => 0.5 - Math.sin(Math.asin(1 - 2 * x) / 3);
                const firstWaveAt = revealMs * inverseEase((style.demoPulseStart - 0.2) / 0.8);
                const stagger = inverseEase(style.demoPulseStagger);
                const waveMs = (style.demoPulseDuration - firstWaveAt) / (1 + (style.demoPulseCount - 1) * stagger);
                const waveTime = after - firstWaveAt;
                material.color = style.demoCompletion.areaColor.withAlpha(fade);
                // A visible initial reveal also survives the arrival camera transition.
                material.reveal = 0.2 + 0.8 * ease;
                for (let i = 0; i < 6; i++) {
                    const t = (waveTime - i * waveMs * stagger) / waveMs;
                    const phase = Math.max(0, Math.min(1, t));
                    material[`waveRadius${i}`] = phase * phase * (3 - 2 * phase);
                    material[`waveOpacity${i}`] = ring.show && after < style.demoPulseDuration && i < style.demoPulseCount && t >= 0 && t < 1
                        ? style.demoPulseOpacity * Math.sin(Math.PI * phase) : 0;
                }
            } else material.color = Cesium.Color.WHITE.withAlpha(fade);
        }
        rings.forEach((item, index) => {
            item.show = ring.show;
            const phase = (impactProgress + index / rings.length) % 1;
            const ringRadius = Math.max(1, style['impact-radius'] * style['impact-scale'] * (0.2 + phase));
            // A wave wraps only when fully transparent, and staggered waves have distinct radii.
            const fade = (1 - impactProgress) * Math.sin(Math.PI * phase);
            item.ellipse.material.setRing(ringRadius, color(), style['impact-opacity'] * fade,
                style['impact-border-width'], style['impact-fill-opacity'] * fade);
        });
        if (line) {
            line.show = showLine;
            const opacity = style['line-opacity'] * Math.min(1, elapsed / Math.max(1, style['line-fade-duration']));
            if (isDemo()) {
                line.polyline.width = style.demoTrailWidth;
                line.polyline.material.color = style.demoTrailColor
                    .withAlpha(Math.max(0, style.demoTrailOpacity * Math.min(1, elapsed / Math.max(1, style['line-fade-duration'])) * (1 - impactProgress) * handoffAlpha));
                line.polyline.material.glowPower = style.demoTrailGlow;
                if (stageTransform) line.polyline.material.tailFade = style.demoTrailTailFade;
            } else {
                line.polyline.width = style['line-width'];
                line.polyline.material = color().withAlpha(opacity);
            }
            const first = stageTransform ? Math.max(0, Math.floor((flight - style.demoTrailLength) * route.count)) : 0;
            trailPositions = [...routeSamples.slice(first, Math.ceil(flight * route.count)), position];
            line.show = showLine && trailPositions.length > 1 && handoffAlpha > 0;
        }
        if (following) {
            const offset = stageTransform ? stageCameraOffset(flight) : viewer.camera.position.clone();
            viewer.camera.lookAtTransform(Cesium.Transforms.eastNorthUpToFixedFrame(position), offset);
        }
        if (route && flight >= 1 && !arrival) {
            arrival = true;
            if (stageTransform) updateCompletionPosition(routeSamples.at(-1));
            if (cameraOwned && viewer.camera.flyToBoundingSphere) {
                releaseCamera();
                const generation = ++cameraGeneration;
                if (isDemo()) framing = true;
                const settled = () => {
                    if (generation !== cameraGeneration) return;
                    framing = false;
                    if (fadeBeforeContext) draw();
                };
                viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(stageTransform ? completionPosition || position : position, Math.max(1, radius)), {
                    duration: style['camera-transition-duration'] / 1000,
                    offset: new Cesium.HeadingPitchRange(0, -Math.PI / 4, Math.max(
                        stageTransform ? style.demoChaseDistance : style['impact-camera-distance'],
                        (isDemo() ? radius : style['impact-radius'] * style['impact-scale']) * 6)),
                    complete: settled, cancel: settled,
                });
            }
        }
        if (fadeBeforeContext && framing) ring.show = false;
        viewer.scene.requestRender();
        listener({ progress, playing, completed: progress >= 1,
            completionVisible: Boolean((stageTransform || impactIllustration) && ring.show && impactProgress < 1), trailPositions });
    };
    const pause = () => { playing = false; last = 0; unregisterAnimationTask(task); };
    const clear = ({ keepRecovery = false } = {}) => { pause(); if (cameraOwned || recoveryFlight && !keepRecovery) viewer.camera?.cancelFlight?.(); framing = false; releaseCamera(); cameraOwned = false; cameraSnapshot = null; for (const e of entities) viewer.entities.remove(e); entities = []; rings = []; route = null; routeSamples = []; trailPositions = []; model = ring = line = null; completionPosition = completionHeight = null; progress = 0; loadingSince = null; viewer.scene.requestRender(); };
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
                    if (isDemo() && now - loadingSince >= 5000) {
                        failure = "The illustrative model could not be loaded.";
                        pause();
                        if (!managedPlayback) {
                            restoreCamera();
                            clear({ keepRecovery: true });
                        }
                        listener({ progress, playing: false, failed: true, error: failure });
                        return false;
                    } else {
                        if (now - loadingSince >= 30000) { failure = 'Model initialization did not complete; no flight or impact was shown.'; pause(); restoreCamera(); for (const entity of entities) viewer.entities.remove(entity); entities = []; model = ring = line = null; rings = []; listener({ progress, playing: false, failed: true, error: failure }); return false; }
                        last = 0; viewer.scene.requestRender(); return true;
                    }
                }
                modelReady = true;
            }
            if (framing && playing) { last = 0; return true; }
            // Background suspension must not advance the presentation by hours.
            if (last) {
                const duration = regional ? (managedPlayback ? style.areaBreathMs : Math.max(6500, style['impact-duration'])) : playbackDuration();
                const next = progress + Math.min(100, Math.max(0, now - last)) * speed / duration;
                progress = regional && managedPlayback ? next % 1 : Math.min(1, next);
            }
            last = now; draw();
            if (progress >= 1) {
                if (loop) {
                    progress = 0;
                    arrival = false;
                    if (stageTransform && cameraOwned) { draw(); renderer.frame(); }
                } else {
                    pause();
                    if (managedPlayback) return false;
                    restoreCamera();
                    for (const entity of entities) viewer.entities.remove(entity);
                    entities = []; model = ring = line = null; rings = [];
                    return false;
                }
            }
            return true;
        }); return true;
    };
    let areaRange = 90000;
    const load = (nextKind, point, { preview = false, origin = null, schematic = false, effect = 'reported-impact', label = '', bounds = null, areaRadius = null, managed = false, presentationAnchor = null, illustrationModel = null, arcCategory = nextKind === 'drone' ? 'drone' : nextKind === 'cruise' ? 'cruise' : 'unknown' } = {}) => {
        clear(); kind = nextKind; impact = point; synthetic = preview; regional = !preview && effect === 'reported-area'; locationOnly = !preview && (effect === 'reported-location' || regional); incidentLabel = label; failure = null; style = readReplayStyle(kind, overrides, cssScope);
        impactIllustration = !preview && effect === 'illustrative-impact';
        const previewAnchor = managed ? FICTIONAL_DEMO : CALIBRATION_PREVIEW_ANCHOR;
        const target = preview ? { lon: previewAnchor.lon + 0.2, lat: previewAnchor.lat } : bounds ? replayRegionCenter({ bounds }) : point;
        if (preview && presentationAnchor) {
            const { lon, lat } = presentationAnchor;
            const height = viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(lon, lat)) || 0;
            stageTransform = Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(lon, lat, height));
        } else stageTransform = null;
        impact = presentationAnchor || target; managedPlayback = managed; arrival = false; modelReady = false; lastLoad = [nextKind, point, { preview, origin, schematic, effect, label, bounds, areaRadius, managed, presentationAnchor, illustrationModel, arcCategory }];
        route = preview ? { start: previewAnchor, end: target } : !locationOnly && !impactIllustration && origin ? { start: origin, end: target } : null;
        const terrainHeight = stageTransform ? 0 : viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(target.lon, target.lat));
        const ground = Number.isFinite(terrainHeight) ? terrainHeight : 0;
        if (route) { route.synthetic = preview; route.defaultCategory = arcCategory; route.endHeight = ground; rebuildRoute(); }
        const anchor = stageTransform ? routeSamples[0] : Cesium.Cartesian3.fromDegrees(target.lon, target.lat, ground + 20);
        if (regional) {
            const radius = areaRadius ?? style.areaRadius;
            areaRange = Math.max(90000, radius * 5);
            model = viewer.entities.add({
                id: `${task}:area`, position: anchor,
                ellipse: {
                    zIndex: groundPriority("--layer-reported-area-ground"),
                    semiMajorAxis: radius, semiMinorAxis: radius,
                    granularity: style.areaGranularity, material: createReportedAreaMaterial(false, style)
                },
                point: style.areaDot.pixelSize === 0 ? undefined : style.areaDot,
                ...(!managedPlayback && { billboard: createReportedAreaLabel(`${label}\nIllustrative area · boundary unverified`, style.areaLabel) })
            });
            entities = [model]; position = anchor; draw(); return;
        }
        const modelAsset = impactIllustration ? illustrationModel : route && REPLAY_MODELS[kind];
        model = viewer.entities.add({
            id: `${task}:model`, position: anchor, name: preview ? 'FICTIONAL SYNTHETIC PREVIEW' : 'Historical event illustration',
            ...(modelAsset ? { model: { uri: `/assets/images/models/air/${modelAsset}` } }
                : isDemo() ? { ellipsoid: demoObject() } : { point: { pixelSize: 8, color: color() } }),
            label: { text: preview ? 'FICTIONAL DEMONSTRATION' : schematic ? 'SCHEMATIC DEMONSTRATION — LAUNCH LOCATION UNKNOWN' : origin ? 'ILLUSTRATIVE REPORTED ENDPOINTS — ACTUAL TRAJECTORY UNKNOWN' : 'HISTORICAL ILLUSTRATION — NO OBSERVED TRAJECTORY',
                pixelOffset: new Cesium.Cartesian2(0, 35),
                eyeOffset: new Cesium.Cartesian3(0, 0, -readRenderPriority("--layer-replay-label-eye-priority")) }
        });
        if (isDemo()) Object.assign(model.label, {
            showBackground: true,
            pixelOffset: style.areaLabel.offset
        });
        if (isDemo()) updateDemoLabel();
        if (locationOnly) model.label.text = `${incidentLabel || 'Reported event location'} — illustrative; trajectory and interception altitude unknown`;
        const maxImpactRadius = style['impact-radius'] * style['impact-scale'] * 1.2;
        rings = locationOnly || isDemo() ? [] : viewer.__warzone?.createReplayImpactRings?.(target.lon, target.lat, maxImpactRadius) ||
            [viewer.entities.add({ position: Cesium.Cartesian3.fromDegrees(target.lon, target.lat), ellipse: createImpactSurface(maxImpactRadius) })];
        ring = locationOnly ? { show: false } : rings[0] || viewer.entities.add({
            id: `${task}:impact`, position: stageTransform ? updateCompletionPosition(routeSamples.at(-1)) : anchor,
            ellipse: isDemo() ? {
                semiMajorAxis: style.demoRadius, semiMinorAxis: style.demoRadius, granularity: style.areaGranularity,
                // With no explicit height, Cesium drapes the ellipse over the terrain.
                ...(stageTransform && { classificationType: Cesium.ClassificationType?.TERRAIN }),
                material: stageTransform ? pulseMaterial() : createReportedAreaMaterial(false, style.demoCompletion)
            } : undefined,
            ...(isDemo() && !stageTransform && { billboard: createReportedAreaLabel("Fictional demonstration complete", style.areaLabel) })
        });
        entities = [model, ...(locationOnly ? [] : rings.length ? rings : [ring])];
        if (route) {
            const material = stageTransform ? createReplayTrailMaterial() : isDemo()
                ? new Cesium.PolylineGlowMaterialProperty({ color: style.demoColor, glowPower: style.demoTrailGlow, taperPower: 0.4 })
                : color();
            line = viewer.entities.add({ id: `${task}:line`, polyline: { positions: new Cesium.CallbackProperty(() => trailPositions, false), width: style['line-width'], material, clampToGround: false } }); entities.push(line);
        }
        draw();
    };
    const refresh = () => {
        const previousRadius = style && style['impact-radius'] * style['impact-scale'];
        style = readReplayStyle(kind, overrides, cssScope);
        rebuildRoute();
        const impactRadius = style['impact-radius'] * style['impact-scale'];
        if (previousRadius !== impactRadius) {
            for (const item of rings) Object.assign(item.ellipse, createImpactSurface(impactRadius * 1.2));
        }
        if (isDemo() && ring?.ellipse) {
            updateDemoLabel();
            ring.ellipse.semiMajorAxis = ring.ellipse.semiMinorAxis = style.demoRadius;
            ring.ellipse.material = stageTransform ? pulseMaterial() : createReportedAreaMaterial(false, style.demoCompletion);
            if (stageTransform && !arrival) {
                updateCompletionPosition(routeSamples.at(-1));
            }
        }
        draw();
    };
    const visibility = () => { last = 0; loadingSince = null; };
    const yieldCamera = (event, { cancelFlight = true } = {}) => {
        if ((!cameraOwned && !recoveryFlight) || event?.target && event.target !== viewer.scene.canvas && !event.detail?.assetId) return;
        if (managedPlayback && (regional || stageTransform) && event?.target === viewer.scene.canvas) return;
        if (cancelFlight) viewer.camera.cancelFlight?.();
        cameraGeneration++; framing = recoveryFlight = false; releaseCamera(); cameraOwned = false; cameraSnapshot = null;
    };
    const yieldToReplay = event => { if (event.detail.viewer === viewer && event.detail.key !== key) yieldCamera(); };
    window.addEventListener('resize', refresh);
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('pointerdown', yieldCamera);
    document.addEventListener('wheel', yieldCamera);
    document.addEventListener('wz:asset-focus-changed', yieldCamera);
    document.addEventListener('wz:replay-camera-claimed', yieldToReplay);
    const observer = new MutationObserver(() => { if (model) refresh(); });
    observer.observe(cssScope, { attributes: true, attributeFilter: ['style', 'class'] });
    const renderer = {
        load, play, pause, clear, restoreCamera, yieldCamera, getPosition: () => position, getCompletionPosition: () => completionPosition, restart() { progress = 0; arrival = false; draw(); play(); }, stop() { pause(); restoreCamera(); progress = 0; arrival = false; draw(); }, seek(value) { progress = Math.max(0, Math.min(1, Number(value) || 0)); last = 0; draw(); },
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
                let chaseOffset;
                let offset = new Cesium.HeadingPitchRange(-Math.PI / 4, -Math.PI / 4, distance);
                if (route) {
                    const heading = stageTransform ? stageAttitude(0).heading * Math.PI / 180
                        : replayPresentationAttitude(route.start, route.end, 0, route.baseHeight, route.endHeight, route.peak).heading * Math.PI / 180;
                    const back = distance * .7, right = distance * .35;
                    chaseOffset = stageTransform ? stageCameraOffset(0) : new Cesium.Cartesian3(right * Math.cos(heading) - back * Math.sin(heading),
                        -right * Math.sin(heading) - back * Math.cos(heading), distance * .5);
                    if (isDemo()) {
                        const horizontal = Math.hypot(chaseOffset.x, chaseOffset.y);
                        offset = new Cesium.HeadingPitchRange(Math.atan2(-chaseOffset.x, -chaseOffset.y),
                            -Math.atan2(chaseOffset.z, horizontal), Math.hypot(horizontal, chaseOffset.z));
                    }
                }
                framing = true;
                viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(position, 1), {
                    duration: style['camera-transition-duration'] / 1000, offset, cancel: () => { if (generation === cameraGeneration) framing = false; }, complete: () => {
                        if (generation !== cameraGeneration || !framing) return;
                        framing = false;
                        if (!route || !cameraOwned || model !== framedModel || arrival) return;
                        viewer.camera.lookAt(position, chaseOffset); following = true;
                    }
                });
                return;
            }
            if (stageTransform) { viewer.camera.lookAt(position, stageCameraOffset(Math.min(1, progress * playbackDuration() / flightDuration()))); following = true; return; }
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
    return renderer;
}

let stopIllustration;

export function playGlobeIllustration(viewer, kind, onFinish = () => {}) {
    const { camera, canvas, entities, scene } = viewer;
    const style = readReplayStyle(kind);
    const css = getComputedStyle(document.documentElement);
    const read = name => parseFloat(css.getPropertyValue(`--warzone-replay-overlay-${name}`));
    const duration = read('duration');
    const impactDuration = read('impact-duration');
    const impactSize = read('impact-size');
    const impactOpacity = read('impact-opacity');
    const impactWidth = read('impact-stroke');
    const impactColor = Cesium.Color.fromCssColorString(css.getPropertyValue('--warzone-replay-overlay-impact-color').trim());
    const material = createReplayTrailMaterial();
    const trailColor = Cesium.Color.fromCssColorString(css.getPropertyValue('--warzone-replay-overlay-trail-color').trim());
    material.color = trailColor.withAlpha(read('trail-opacity'));
    material.tailFade = read('trail-tail-fade');
    const impact = createImpactSurface(1).material;
    const asset = REPLAY_MODELS[kind];
    const label = entities.add({ show: false, label: {
        text: 'SIMULATION · NO MAPPED PATH OR IMPACT',
        font: style.labelFont, showBackground: true, pixelOffset: new Cesium.Cartesian2(0, 34),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
    } });
    const actor = asset ? entities.add({ show: false, model: {
        uri: `/assets/images/models/air/${asset}`,
        scale: style.scale, minimumPixelSize: style['min-pixel-size'], maximumScale: style['scale-max'],
    } }) : null;
    const trail = entities.add({ show: false, polyline: {
        width: read('trail-width'), arcType: Cesium.ArcType.NONE, material,
    } });
    const effect = entities.add({ show: false, plane: {
        plane: new Cesium.Plane(Cesium.Cartesian3.UNIT_Z, 0),
        material: impact,
    } });
    const task = 'event-replay:globe-illustration';
    const screen = new Cesium.Cartesian2();
    const ray = new Cesium.Ray();
    const reverse = new Cesium.Cartesian3();
    const basis = new Cesium.Matrix3();
    const rotation = new Cesium.Quaternion();
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    let elapsed = 0, last, loadingSince, modelReady = false, stopped = false;
    const stop = () => {
        if (stopped) return;
        stopped = true;
        unregisterAnimationTask(task);
        for (const entity of [label, actor, trail, effect]) if (entity) entities.remove(entity);
        scene.requestRender();
        onFinish();
    };
    // Only viewport fractions enter this presentation. The rays place graphics in
    // camera space and never intersect the globe or use the report's geometry.
    const at = (x, y, depth) => {
        screen.x = x * canvas.clientWidth;
        screen.y = y * canvas.clientHeight;
        camera.getPickRay(screen, ray);
        return Cesium.Ray.getPoint(ray, depth / Cesium.Cartesian3.dot(ray.direction, camera.directionWC));
    };
    const sample = (t, depth) => at(0.36 + 0.28 * t, 0.46 - 0.06 * Math.sin(Math.PI * t), depth);
    const back = () => Cesium.Cartesian3.negate(camera.directionWC, reverse);
    const orient = (x, y, z) => {
        Cesium.Matrix3.setColumn(basis, 0, x, basis);
        Cesium.Matrix3.setColumn(basis, 1, y, basis);
        Cesium.Matrix3.setColumn(basis, 2, z, basis);
        return Cesium.Quaternion.fromRotationMatrix(basis, rotation);
    };
    const frame = now => {
        if (!canvas.clientWidth || !canvas.clientHeight || scene.mode !== Cesium.SceneMode.SCENE3D) {
            stop();
            return false;
        }
        const depth = Math.max(camera.frustum.near * 4, Math.min(16000, camera.positionCartographic.height / 4));
        label.position = at(0.5, 0.54, depth);
        label.show = true;
        if (actor && !reducedMotion && !modelReady) {
            actor.position = sample(0, depth);
            actor.show = true;
            loadingSince ??= now;
            const collection = scene.primitives;
            for (let i = 0; i < collection.length; i++) {
                const primitive = collection.get(i);
                if (primitive.id === actor && primitive.ready) { modelReady = true; break; }
            }
            if (!modelReady && now - loadingSince < 5000) return true;
        }
        if (last !== undefined) elapsed += Math.min(100, Math.max(0, now - last));
        last = now;
        if (elapsed >= duration + impactDuration) { stop(); return false; }

        const flight = Math.min(1, elapsed / duration);
        const flying = flight < 1;
        if (actor) actor.show = flying && modelReady && !reducedMotion;
        trail.show = flying && flight > 0 && Boolean(asset) && !reducedMotion;
        if (trail.show) {
            const tail = Math.max(0, flight - 0.44);
            const samples = Array.from({ length: 17 }, (_, i) => sample(tail + (flight - tail) * i / 16, depth));
            trail.polyline.positions = samples;
            if (actor.show) {
                actor.position = samples[16];
                const forward = Cesium.Cartesian3.normalize(Cesium.Cartesian3.subtract(samples[16], samples[15], new Cesium.Cartesian3()), new Cesium.Cartesian3());
                const left = Cesium.Cartesian3.cross(back(), forward, new Cesium.Cartesian3());
                actor.orientation = applyReplayModelOrientation(orient(forward, left, reverse), style, kind);
            }
        }
        effect.show = !flying && !reducedMotion;
        if (effect.show) {
            const phase = (elapsed - duration) / impactDuration;
            const x = asset ? 0.64 : 0.5;
            const radius = Cesium.Cartesian3.distance(at(x + impactSize / canvas.clientWidth / 2, 0.46, depth), at(x, 0.46, depth));
            effect.position = at(x, 0.46, depth);
            effect.orientation = orient(camera.rightWC, camera.upWC, back());
            effect.plane.dimensions = new Cesium.Cartesian2(radius * 2, radius * 2);
            const fade = (1 - phase) * impactOpacity;
            impact.setRing(0.18 + 0.82 * (1 - (1 - phase) ** 2), impactColor, fade, impactWidth, fade * 0.2);
        }
        return true;
    };
    registerAnimationTask(task, now => {
        try { return frame(now); }
        catch (error) {
            stop();
            console.warn('[replay] Globe illustration stopped:', error);
            return false;
        }
    });
    return stop;
}

function highlightIllustrationReportedArea(viewer, id) {
    if (!id) return () => {};
    const cards = Array.from(document.querySelectorAll('#warzone-hotspot-layer [data-cluster-id]'))
        .filter(card => card.dataset.clusterId === id || card.__clusterItems?.some(event => String(event.id) === id));
    for (const card of cards) card.classList.add('is-illustration-reported-area');
    const marker = viewer.entities.getById(`${id}-fill`)?.billboard;
    const originalColor = marker?.color;
    const time = viewer.clock.currentTime;
    if (marker?.show?.getValue(time)) {
        const glow = getComputedStyle(document.documentElement).getPropertyValue('--color-teal-glow').trim();
        marker.color = Cesium.Color.fromCssColorString(glow);
    }
    const highlightColor = marker?.color;
    return () => {
        for (const card of cards) card.classList.remove('is-illustration-reported-area');
        if (marker && highlightColor !== originalColor && marker.color === highlightColor) marker.color = originalColor;
    };
}

let historical, playbackNotice, replayReportCard;
let playGeneration = 0, activeEventId = '';
let unsubscribeAreaRegion, unsubscribeAreaPosition;
function finishHistoricalReplay(id, aerial = false) {
    if (activeEventId !== id) return;
    const generation = playGeneration;
    activeEventId = '';
    unsubscribeAreaPosition?.();
    unsubscribeAreaPosition = null;
    playbackNotice?.remove();
    playbackNotice = null;
    replayReportCard?.remove();
    replayReportCard = null;
    unsubscribeAreaRegion?.();
    unsubscribeAreaRegion = null;
    historical.restoreCamera(() => {
        if (generation === playGeneration) document.dispatchEvent(new CustomEvent('wz:strike-playback-finish', { detail: { id } }));
    }, aerial);
    historical.clear({ keepRecovery: true });
    window.__warzoneViewer?.__warzone?.setEventPresentationFocus?.("");
}
const controls = new WeakMap();
export function mountReplayInformation(row) {
    const trigger = document.createElement('button'); trigger.type = 'button'; trigger.className = 'wz-replay-information';
    const icon = document.createElement('span'); icon.className = 'static-icon stratops-ico-assets-alert-1'; icon.setAttribute('aria-hidden', 'true');
    trigger.append(icon, document.createTextNode('Illustrative Playback'));
    const tip = document.createElement('span'); tip.className = 'wz-gnss-tooltip wz-replay-tooltip'; tip.id = 'wz-replay-tip-' + Math.random().toString(36).slice(2); tip.setAttribute('role', 'tooltip'); tip.setAttribute('popover', 'auto');
    tip.textContent = 'Visualize Event plays a fictional flight demonstration. Reported Area shows available geographic context with an illustrative boundary. Neither reconstructs the incident or establishes a trajectory, ground impact or interception altitude.';
    trigger.setAttribute('aria-describedby', tip.id); trigger.setAttribute('aria-expanded', 'false');
    let open = false;
    const hide = () => { open = false; tip.hidePopover?.(); tip.style.display = 'none'; trigger.setAttribute('aria-expanded', 'false'); };
    const show = () => { open = true; tip.style.display = 'block'; tip.showPopover?.(); const r = trigger.getBoundingClientRect(), box = tip.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(window.innerWidth - box.width - 8, r.left)) + 'px'; tip.style.top = Math.max(8, r.bottom + box.height + 8 <= window.innerHeight ? r.bottom + 8 : r.top - box.height - 8) + 'px'; trigger.setAttribute('aria-expanded', 'true'); };
    trigger.addEventListener('pointerenter', show); trigger.addEventListener('pointerleave', () => { if (document.activeElement !== trigger) hide(); }); trigger.addEventListener('focus', show); trigger.addEventListener('blur', hide); trigger.addEventListener('click', show); trigger.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
    tip.addEventListener('toggle', e => { if (e.newState === 'closed') { open = false; tip.style.display = 'none'; trigger.setAttribute('aria-expanded', 'false'); } });
    row.append(trigger, tip);
}
function reportedAreaRadius(geography, level, bounds, baseRadius) {
    const localRadius = Math.min(baseRadius, 24000);
    if (level !== 'country' && level !== 'administrative') {
        return level === 'exact' || /town|district|locality/i.test(`${geography.level} ${geography.method}`)
            ? Math.min(localRadius, 8000) : localRadius;
    }
    const base = level === 'country' ? Math.min(baseRadius * 0.65, 12000) : Math.min(baseRadius * 3, 60000);
    if (!bounds) return base;
    const latitude = (bounds.minLat + bounds.maxLat) / 2;
    const lonSpan = (bounds.maxLon - bounds.minLon + 360) % 360;
    const shortSide = 111000 * Math.min(bounds.maxLat - bounds.minLat, lonSpan * Math.cos(latitude * Math.PI / 180));
    return Math.max(1, Math.min(base, shortSide * 0.35));
}

export function mountEventReplayAction(host, event, { compact = false } = {}) {
    if (!host) return;
    const previous = controls.get(host); previous?.remove();
    if (Number(event.clusterCount) > 1) { controls.delete(host); return null; }
    if (event.clusterEvents?.length === 1) event = event.clusterEvents[0];
    const info = classifyEventReplay(event, Date.now(), { allowIncidentArea: true });
    const animationKind = info.animationKind;
    if (!info.eligible || (compact && !animationKind && !info.illustrationKind)) { controls.delete(host); return; }
    const geography = readEventLocation(event);
    const level = getLocationLevel(geography);
    const bounds = !info.available && !isUnsafeLocationMethod(geography.method) ? getReportedAreaBounds(geography) : null;
    const region = !info.available && level !== 'unresolved' && geography.precision === 'REGIONAL' && !isUnsafeLocationMethod(geography.method)
        ? bounds ? { label: info.reportedLocationLabel || geography.event_region || geography.event_country,
            bounds: { minLon: bounds[0], minLat: bounds[1], maxLon: bounds[2], maxLat: bounds[3] } }
            : REGIONS.find(item => item.id !== 'global' && [item.id.replaceAll('_', ' '), item.label.toLowerCase()].includes(String(geography.event_region || '').trim().toLowerCase().replaceAll('_', ' '))) : null;
    // Render only actions that pass the existing geographic checks.
    const canShowArea = () => Boolean((info.available || region) &&
        isWithinReplayRegion(info.impact || replayRegionCenter(region), getActiveRegion()));
    const canPlay = () => Boolean(info.available && animationKind && canShowArea());
    const canVisualize = canPlay() || Boolean(info.illustrationKind);
    const canReportArea = !compact && (canShowArea() || Boolean(info.illustrationKind && info.reportedLocationLabel));
    if (!canVisualize && !canReportArea) { controls.delete(host); return null; }
    const row = document.createElement('div'); row.className = 'wz-event-replay';
    host.hidden = false;
    const presentationLabel = `${info.intelligence.incidentType} | Origin: ${info.intelligence.originStatus}${info.intelligence.associatedCountry ? ' | Association: ' + info.intelligence.associatedCountry + ' (inferred)' : ''}`;
    const status = document.createElement('small'); status.textContent = presentationLabel;
    const button = document.createElement('button'); button.type = 'button';
    button.className = compact ? 'static-icon wzhs-event-replay' : 'btn-primary';
    button.title = `Play illustrative ${info.intelligence.incidentType.toLowerCase()}`;
    button.setAttribute('aria-label', button.title);
    const icon = document.createElement('span');
    icon.className = 'stratops-ico-next-1';
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
    if (!compact) button.append(document.createTextNode(info.illustrationKind ? 'Play illustration' : 'Play'));
    status.hidden = compact;

    if (compact) { row.addEventListener('click', e => e.stopPropagation()); row.addEventListener('keydown', e => e.stopPropagation()); }
    if (canVisualize) row.append(button);
    const openArea = () => {
        const viewer = window.__warzoneViewer;
        if (!viewer || activeEventId) return;
        if (viewer.trackedEntity || isRegionTransitionInFlight() || getAssetFocusController().getState().assetId) {
            status.hidden = false;
            status.textContent = 'Finish the current camera focus or region transition to view the reported area.';
            return;
        }
        const activeRegion = getActiveRegion();
        const point = info.impact || replayRegionCenter(region);
        if (!isWithinReplayRegion(point, activeRegion)) {
            status.hidden = false;
            status.textContent = 'The reported area is outside the selected monitoring region.';
            return;
        }
        playGeneration++;
        stopIllustration?.();
        historical ||= createEventReplay(viewer, 'reported-area');
        const radius = reportedAreaRadius(geography, level, region?.bounds, readReplayStyle('neutral').areaRadius);
        historical.load('neutral', info.impact, {
            effect: 'reported-area', managed: true,
            bounds: region?.bounds, areaRadius: radius, label: info.intelligence.incidentType
        });
        activeEventId = info.id;
        playbackNotice = createReportedAreaPanel({
            event, info, geography: { ...geography, level }, region,
            radius, onClose: () => finishHistoricalReplay(info.id)
        });
        document.body.append(playbackNotice);
        unsubscribeAreaPosition = trackReportedAreaPanel(viewer, playbackNotice, historical.getPosition());
        viewer.__warzone?.setEventPresentationFocus?.(info.id, { reportedArea: true });
        document.dispatchEvent(new CustomEvent('wz:strike-playback-start', { detail: { id: info.id, overlay: false, hidePopup: true } }));

        historical.frame();
        historical.play();
        unsubscribeAreaRegion = onRegionChange(({ region: nextRegion }) => {
            if (nextRegion?.id === activeRegion?.id) return;
            historical.yieldCamera(null, { cancelFlight: false });
            finishHistoricalReplay(info.id);
        });
    };
    if (canVisualize) button.addEventListener('click', () => {
        const viewer = window.__warzoneViewer;
        if (!viewer || activeEventId) return;
        const warn = message => { status.hidden = false; status.textContent = message; };
        if (info.illustrationKind) {
            const kind = info.illustrationKind === "kamikaze" ? "drone" : info.illustrationKind;
            stopIllustration?.();
            const clearHighlight = highlightIllustrationReportedArea(viewer, info.id);
            warn('Simulation only. The report does not establish a flight path or impact location.');
            stopIllustration = playGlobeIllustration(viewer, kind, () => {
                clearHighlight();
                stopIllustration = null;
            });
            return;
        }
        if (viewer.trackedEntity || isRegionTransitionInFlight() || getAssetFocusController().getState().assetId) {
            warn('Finish the current camera focus or region transition to start playback.');
            return;
        }
        const activeRegion = getActiveRegion();
        const point = info.impact || replayRegionCenter(region);
        if (!point) { warn('Playback needs an approved reported area to frame.'); return; }
        if (!isWithinReplayRegion(point, activeRegion)) {
            warn('The reported area is outside the selected monitoring region.');
            return;
        }
        const kind = animationKind === 'kamikaze' ? 'drone' : animationKind === 'airstrike' ? 'neutral' : animationKind;
        const illustrationModel = animationKind === 'drone' ? 'Drone-MQ9.glb' : REPLAY_MODELS[kind] || null;
        stopIllustration?.();
        const generation = ++playGeneration;
        historical ||= createEventReplay(viewer, 'historical');
        historical.load(kind, point, { effect: 'illustrative-impact', managed: true, illustrationModel });
        activeEventId = info.id;
        playbackNotice = document.getElementById('tpl-wz-replay-playback-notice').content.firstElementChild.cloneNode(true);
        playbackNotice.querySelector('.wz-widget-title').textContent =
            `Illustrative ${info.intelligence.incidentType.replace(/^Reported /, '')} — no verified impact point or flight path`;
        const reportContext = createReplayReportContext(event, info.reportedLocationLabel);
        reportContext.hidden = true;
        const pause = playbackNotice.querySelector('[data-replay-action="pause"]');
        pause.addEventListener('click', () => {
            if (historical.getState().playing) { historical.pause(); pause.textContent = 'Resume'; }
            else { historical.play(); pause.textContent = 'Pause'; }
        });
        playbackNotice.querySelector('[data-replay-action="replay"]').addEventListener('click', () => { historical.restart(); historical.frame(); pause.textContent = 'Pause'; });
        playbackNotice.querySelector('[data-replay-action="close"]').addEventListener('click', () => finishHistoricalReplay(info.id));
        document.body.append(playbackNotice);
        document.body.append(reportContext);
        replayReportCard = reportContext;
        viewer.__warzone?.setEventPresentationFocus?.(info.id);
        document.dispatchEvent(new CustomEvent('wz:strike-playback-start', { detail: { id: info.id, overlay: false, hidePopup: true } }));
        historical.subscribe(state => {
            if (state.completionVisible && reportContext.hidden) {
                reportContext.hidden = false;
                unsubscribeAreaPosition?.();
                unsubscribeAreaPosition = trackReportedAreaPanel(viewer, reportContext, () => historical?.getPosition(), { placement: 'above-right' });
            } else if (!state.completionVisible && !reportContext.hidden) {
                reportContext.hidden = true;
                unsubscribeAreaPosition?.();
                unsubscribeAreaPosition = null;
            }
            if (state.failed) warn(state.error);
            if (state.failed || state.completed) queueMicrotask(() => {
                if (generation === playGeneration && (state.failed || historical.getState().progress >= 1)) finishHistoricalReplay(info.id);
            });
        });
        unsubscribeAreaRegion = onRegionChange(({ region: nextRegion }) => {
            if (nextRegion?.id === activeRegion?.id) return;
            historical.yieldCamera(null, { cancelFlight: false });
            finishHistoricalReplay(info.id);
        });
        historical.frame();
        historical.play();
    });
    if (canReportArea) {
        const area = document.createElement('button');
        area.type = 'button';
        area.className = 'btn-secondary white';
        area.textContent = 'Reported Area';
        area.addEventListener('click', () => {
            if (info.available || region) openArea();
            else {
                status.hidden = false;
                status.textContent = info.reportedLocationLabel
                    ? `Reported location: ${info.reportedLocationLabel}. No validated location is available to draw a boundary.`
                    : 'Reported location unavailable.';
            }
        });
        row.append(area);
    }
    if (!compact && canVisualize) mountReplayInformation(row);
    row.append(status);
    host.append(row); controls.set(host, row);
    return row;
}
globalThis.window?.addEventListener?.('pagehide', () => { stopIllustration?.(); playGeneration++; if (activeEventId) finishHistoricalReplay(activeEventId); historical?.dispose(); historical = null; });
globalThis.document?.addEventListener?.('keydown', event => {
    if (event.key !== 'Escape') return;
    stopIllustration?.();
    if (activeEventId) { event.preventDefault(); playGeneration++; finishHistoricalReplay(activeEventId); }
});
