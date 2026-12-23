import * as Cesium from "cesium";
import { isSatelliteSourcePreviewUrl } from "../../../apps/shared/satellite-source-preview.js";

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

function panel(title, onClose) {
    const container = element("div", "wz-widget-milbase");
    const header = element("header", "wz-widget-header");
    const kicker = element("div", "wz-widget-kicker");
    const heading = element("h2", "wz-widget-title", title);
    const actions = element("div", "wz-widget-header-actions");
    const close = element("button", "static-icon");
    const icon = element("span", "stratops-ico-close-1");
    icon.setAttribute("aria-hidden", "true");
    close.type = "button";
    close.setAttribute("aria-label", "Close Reported Area");
    close.append(icon);
    close.addEventListener("click", onClose);
    const content = element("section", "wz-widget-body");
    const titleIcon = element("span", "static-icon stratops-ico-assets-alert-1");
    kicker.append(titleIcon, heading);
    actions.append(close);
    header.append(kicker, actions);
    container.append(header, content);
    return { container, content };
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
        const side = x + width + gap + 8 <= viewportWidth ? x + gap : x - width - gap;
        const left = Math.max(8, Math.min(side, viewportWidth - width - 8));
        const top = Math.max(8, Math.min(aboveRight ? y - height - 16 : y - 16, viewportHeight - height - 8));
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
        ["Geographic precision", geography.precision || "Unspecified"],
        ["Geographic uncertainty", region ? "Broad regional context. No incident point established."
            : geography.precision === 'LOCAL' ? "Approximate locality. No specific site or impact point established."
            : "The illustrative boundary does not establish an affected area."],
        ["Boundary", region ? "Illustrative region bounds" : `${radius / 1000} km illustrative radius`],
    ].filter(([, value]) => value);
}

export function createReportedAreaPanel({ event, info, geography, region, radius, onClose }) {
    const widget = element("section", "wz-reported-area-widget");
    widget.setAttribute("aria-label", "Reported area");
    const { container, content } = panel("Reported Area", onClose);
    const details = element("dl", "wz-event-popup__meta wz-reported-area-details");
    for (const [label, value] of reportedAreaDetails(event, info, geography, region, radius)) {
        const row = element("div", "wz-reported-area-detail");
        row.append(element("dt", "", label), element("dd", "", String(value)));
        details.append(row);
    }
    content.append(details, element("p", "wz-event-popup-satellite__note", "The boundary shows geographic uncertainty. It does not establish a verified affected area."));
    const context = event.satelliteContext || event.satellite_context;
    const preview = [context?.previewUrl, context?.imageUrl, context?.image_url].find(isSatelliteSourcePreviewUrl);
    if (context?.status === "available" && preview) {
        const figure = element("figure", "wz-reported-area-imagery");
        const image = element("img");
        image.src = preview;
        image.alt = "Regional satellite context";
        const acquired = formatDate(context.acquisitionTime || context.acquisitionDate) ||
            [context.acquisitionStart, context.acquisitionEnd].map(formatDate).filter(Boolean).join(" – ");
        const credit = [context.attribution || context.provider || "Copernicus", acquired || "Acquisition date unavailable"].join(" · ");
        const caption = element("figcaption", "wz-event-popup-satellite__meta");
        caption.append(element("span", "", credit), element("span", "", "Regional imagery for context only. It does not verify this incident."));
        figure.append(image, caption);
        content.append(figure);
    }
    widget.append(container);
    return widget;
}
