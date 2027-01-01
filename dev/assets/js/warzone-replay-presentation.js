import * as Cesium from "cesium";
import { isSatelliteSourcePreviewUrl } from "../../../apps/shared/satellite-source-preview.js";
import { desktopWorkspace, popupPosition } from "./warzone-workspace-layout.js";

const utc = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

function formatDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? day.format(date) : `${utc.format(date)} UTC`;
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

export function trackReportedAreaPanel(viewer, widget, position, options = {}) {
    const { scene, camera } = viewer;
    const project = Cesium.SceneTransforms.worldToWindowCoordinates || Cesium.SceneTransforms.wgs84ToWindowCoordinates;
    const pixel = new Cesium.Cartesian2();
    const occluder = new Cesium.EllipsoidalOccluder(scene.globe.ellipsoid, camera.positionWC);
    const update = () => {
        occluder.cameraPosition = camera.positionWC;
        const anchor = typeof position === 'function' ? position() : position;
        const screen = anchor && occluder.isPointVisible(anchor) && project(scene, anchor, pixel);
        const visible = Boolean(screen && screen.x >= 0 && screen.y >= 0 &&
            screen.x <= scene.canvas.clientWidth && screen.y <= scene.canvas.clientHeight);
        widget.style.visibility = visible ? "visible" : "hidden";
        if (!visible) return;
        const canvas = scene.canvas.getBoundingClientRect();
        const width = widget.offsetWidth, height = widget.offsetHeight;
        const viewportWidth = document.documentElement.clientWidth, viewportHeight = document.documentElement.clientHeight;
        const x = screen.x + canvas.left, y = screen.y + canvas.top;
        const aboveRight = options.placement === "above-right";
        const gap = aboveRight ? 72 : 16;
        const bounds = desktopWorkspace.getBounds() || { left: 8, top: 8, right: viewportWidth - 8, bottom: viewportHeight - 8 };
        const { left, top } = popupPosition(bounds, {
            x, y, width, height, gap, top: aboveRight ? y - height - 16 : y - 16,
        }, desktopWorkspace.getPopupObstacles());
        widget.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    };
    const unsubscribe = scene.postRender.addEventListener(update);
    update();
    return unsubscribe;
}

export function reportedAreaDetails(event, info, geography, region, radius) {
    const timeline = event.metadata?.timeline || {};
    const basis = event.timestampBasis || timeline.timestamp_basis;
    const occurred = event.occurredAt || event.occurred_at;
    const published = event.publishedAt || event.published_at || timeline.published_at;
    const source = event.sourceName || event.source_name || info.sources[0]?.name;
    const confidence = event.confidence;
    return [
        ["Reported location", info.reportedLocationLabel || "Unavailable"],
        ["Event category", info.intelligence.incidentType],
        ["Reported occurrence", basis === "source_occurrence" && formatDate(timeline.occurred_at || occurred)],
        ["Published", formatDate(published || (basis === "source_publication" ? occurred : null))],
        ["Source timestamp (basis unspecified)", !basis && !published && formatDate(occurred)],
        ["Source", source || "Unavailable"],
        ["Attribution", event.attribution || event.metadata?.attribution],
        ["Reported confidence", (typeof confidence === "number" || typeof confidence === "string" && confidence.trim()) &&
            Number.isFinite(Number(confidence)) && confidence >= 0 && confidence <= 100
            ? `${confidence}%` : "Unavailable"],
        ["Geographic precision", geography.level === 'country' ? 'Country-level approximate area' : geography.precision || "Unspecified"],
        ["Geographic uncertainty", region ? "Broad geographic context. No incident point or affected area established."
            : geography.precision === 'LOCAL' ? "Approximate locality. No specific site or impact point established."
            : "The illustrative boundary does not establish an affected area."],
        ["Boundary", `${Number((radius / 1000).toFixed(2))} km illustrative radius`],
    ].filter(([, value]) => value);
}

export function createReportedAreaPanel({ event, info, geography, region, radius, onClose }) {
    const widget = document.getElementById("tpl-wz-reported-area").content.firstElementChild.cloneNode(true);
    widget.querySelector('[data-replay-action="close"]').addEventListener("click", onClose);
    const details = widget.querySelector(".wz-reported-area-details");
    for (const [label, value] of reportedAreaDetails(event, info, geography, region, radius)) {
        const row = element("div", "wz-reported-area-detail");
        row.append(element("dt", "", label), element("dd", "", String(value)));
        details.append(row);
    }
    const context = event.satelliteContext || event.satellite_context;
    const preview = [context?.previewUrl, context?.imageUrl, context?.image_url].find(isSatelliteSourcePreviewUrl);
    if (context?.status === "available" && preview) {
        const figure = widget.querySelector(".wz-reported-area-imagery");
        const image = figure.querySelector("img");
        image.src = preview;
        const acquired = formatDate(context.acquisitionTime || context.acquisitionDate) ||
            [context.acquisitionStart, context.acquisitionEnd].map(formatDate).filter(Boolean).join(" – ");
        const credit = [context.attribution || context.provider || "Copernicus", acquired || "Acquisition date unavailable"].join(" · ");
        figure.querySelector('[data-replay-field="credit"]').textContent = credit;
        figure.hidden = false;
    }
    return widget;
}
