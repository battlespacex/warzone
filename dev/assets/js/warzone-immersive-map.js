import * as Cesium from "cesium";
import { readRenderPriority } from "./warzone-render-priority.js";

const selectionTask = "immersive-selection";
let selectionImage;

export function immersiveMapEnabled() {
    return typeof window !== "undefined" && window.__stratopsConfig?.immersiveMapVisuals !== false
        && window.__stratopsReportCaptureMode !== true;
}

export function prefersImmersiveReducedMotion() {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
}

export function createImmersiveTrailMaterial(color, { selected = false, taper = true } = {}) {
    return new Cesium.PolylineGlowMaterialProperty({
        color, glowPower: selected ? 0.23 : 0.17, taperPower: taper ? 0.38 : 1,
    });
}

function getSelectionImage() {
    if (selectionImage) return selectionImage;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.arc(48, 48, 34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.shadowColor = "#fff";
    ctx.shadowBlur = 7;
    ctx.arc(48, 48, 34, -0.7, 0.45);
    ctx.stroke();
    selectionImage = canvas;
    return canvas;
}

// A screen-sized selection cue. It has no ground footprint, range or bearing data.
export function attachImmersiveSelection(viewer, focusController, getEntity, colorCss) {
    if (!immersiveMapEnabled() || !viewer?.scene?.primitives) return;
    const image = getSelectionImage();
    if (!image) return;
    const reducedMotion = prefersImmersiveReducedMotion();
    const color = Cesium.Color.fromCssColorString(colorCss) || Cesium.Color.WHITE;
    const opaqueColor = color.withAlpha(0.75);
    const collection = viewer.scene.primitives.add(new Cesium.BillboardCollection());
    const eyeOffset = new Cesium.Cartesian3(0, 0, -readRenderPriority("--layer-tracker-selection-eye-priority"));
    const cue = collection.add({ image, width: 75, height: 75, show: false, color: opaqueColor, eyeOffset });
    const scratch = new Cesium.Cartesian3();
    const tick = ({ timestamp }) => {
        if (viewer.isDestroyed?.()) return;
        const entity = getEntity();
        const position = entity?.show !== false && entity?.position?.getValue(viewer.clock.currentTime, scratch);
        const visible = Boolean(position);
        const visibilityChanged = cue.show !== visible;
        cue.show = visible;
        const moved = visible && !Cesium.Cartesian3.equals(cue.position, position);
        if (position) {
            cue.position = position;
            cue.id = entity;
            if (!reducedMotion) {
                cue.rotation = -(timestamp % 6200) / 6200 * Cesium.Math.TWO_PI;
                cue.scale = 1 + 0.07 * Math.sin(timestamp / 490);
            }
        }
        if (visibilityChanged || moved || (visible && !reducedMotion)) viewer.scene.requestRender?.();
    };
    focusController.registerCleanup(() => {
        focusController.removeTask(selectionTask);
        if (!viewer.isDestroyed?.()) {
            viewer.scene.primitives.remove(collection);
            viewer.scene.requestRender?.();
        }
    });
    focusController.registerTask(selectionTask, tick, { hz: 15 });
    tick({ timestamp: 0 });
}

export function appendObservedWake(points, { lon, lat, last_seen_at: time }, now = Date.now()) {
    if (!Number.isFinite(time) || time <= 0 || time > now ||
        !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) return points;
    const previous = points.at(-1);
    if (previous && (time <= previous.time || (lat === previous.lat && lon === previous.lon))) return points;
    const recent = previous && time - previous.time <= 10 * 60_000
        ? points.filter(point => point.time >= now - 20 * 60_000).slice(-15) : [];
    return [...recent, { lon, lat, time }];
}
