import { cloneComponentTemplate, componentField } from "./warzone-component-templates.js";
import { isSatelliteSourcePreviewUrl } from "../../../apps/shared/satellite-source-preview.js";
import { desktopWorkspace, popupPosition } from "./warzone-workspace-layout.js";

let preview, image, title, credit, owner, media, loading, unavailable, details;
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const dateTimeFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

function formatObservationDate(value) {
    if (!value) return "";
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) return "";
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? dateFormat.format(parsed) : `${dateTimeFormat.format(parsed)} UTC`;
}

export function hideSatelliteHoverPreview(anchor) {
    if (!preview || owner !== anchor) return;
    owner = null;
    preview?.classList.remove("is-visible");
}

export function showSatelliteHoverPreview(anchor, context, eventTitle, x, y, report = {}) {
    const url = [context?.previewUrl, context?.imageUrl, context?.image_url].find(isSatelliteSourcePreviewUrl);
    if (String(context?.status).toLowerCase() !== "available" || !url) {
        hideSatelliteHoverPreview(anchor);
        return;
    }
    if (!preview) {
        preview = cloneComponentTemplate("tpl-wz-satellite-hover-preview");
        title = componentField(preview, "title");
        media = preview.querySelector(".wz-satellite-hover-preview__media");
        loading = preview.querySelector(".wz-satellite-hover-preview__loader");
        unavailable = preview.querySelector(".wz-satellite-hover-preview__unavailable");
        credit = preview.querySelector(".wz-satellite-hover-preview__credit");
        details = preview.querySelector(".wz-satellite-hover-preview__details");
        document.body.append(preview);
    }
    owner = anchor;
    if (!image || image.getAttribute("src") !== url || (image.complete && !image.naturalWidth)) {
        const next = cloneComponentTemplate("tpl-wz-satellite-hover-image");
        next.style.visibility = "hidden";
        loading.hidden = false;
        unavailable.hidden = true;
        media.setAttribute("aria-busy", "true");
        const settle = ok => {
            if (image !== next) return;
            loading.hidden = true;
            unavailable.hidden = ok;
            next.style.visibility = ok ? "" : "hidden";
            media.setAttribute("aria-busy", "false");
        };
        next.addEventListener("load", () => settle(true), { once: true });
        next.addEventListener("error", () => settle(false), { once: true });
        image?.remove();
        image = next;
        media.prepend(next);
        next.src = url;
        if (next.complete) settle(next.naturalWidth > 0);
    }
    title.textContent = eventTitle || "Satellite Observation";
    details.textContent = compactReportLines(report).join("\n");
    details.hidden = !details.textContent;
    const date = formatObservationDate(context.acquisitionTime) || formatObservationDate(context.acquisitionDate) ||
        [context.acquisitionStart, context.acquisitionEnd].map(formatObservationDate).filter(Boolean).join(" – ");
    credit.textContent = [context.attribution || context.provider || "Copernicus", date || "Observation date unavailable"].join(" · ");
    const { width, height } = preview.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(preview).getPropertyValue("--wz-satellite-hover-gap")) || 12;
    const bounds = desktopWorkspace.getBounds() || { left: gap, top: gap, right: window.innerWidth - gap, bottom: window.innerHeight - gap };
    const position = popupPosition(bounds, { x, y, width, height, gap }, desktopWorkspace.getPopupObstacles());
    preview.style.left = `${position.left}px`;
    preview.style.top = `${position.top}px`;
    preview.classList.add("is-visible");
}

function compactReportLines(report = {}) {
    const location = report.locationLabel || report.display_location_label || report.location_label || report.reportedLocationLabel;
    const precision = report.locationPrecision || report.location_precision;
    const timeline = report.metadata?.timeline || {};
    const basis = report.timestampBasis || timeline.timestamp_basis;
    const published = formatObservationDate(report.publishedAt || report.published_at || timeline.published_at ||
        (basis === "source_publication" ? report.occurredAt || report.occurred_at : null));
    const occurred = basis === "source_occurrence" ? formatObservationDate(timeline.occurred_at || report.occurredAt || report.occurred_at) : "";
    const source = report.sourceName || report.display_source_name || report.source_name;
    return [location && "Reported location: " + location, precision && "Precision: " + precision,
        occurred && "Reported time: " + occurred, published && "Published: " + published, source && "Source: " + source].filter(Boolean);
}

// Report context is factual source metadata, not an image of the synthetic completion point.
export function createReplayReportContext(report = {}, reportedLocationLabel) {
    const card = document.getElementById("tpl-wz-replay-report-context").content.firstElementChild.cloneNode(true);
    const description = card.querySelector(".wz-satellite-hover-preview__details");
    description.textContent = [report.displayTitle || report.display_title || report.title,
        ...compactReportLines({...report, reportedLocationLabel})].filter(Boolean).join("\n");
    const context = report.satelliteContext || report.satellite_context;
    const url = [context?.previewUrl, context?.imageUrl, context?.image_url].find(isSatelliteSourcePreviewUrl);
    if (String(context?.status).toLowerCase() === "available" && url) {
        const media = card.querySelector(".wz-satellite-hover-preview__media");
        const loader = media.querySelector(".wz-satellite-hover-preview__loader");
        const photo = media.querySelector(".wz-satellite-hover-preview__image");
        const caption = card.querySelector(".wz-satellite-hover-preview__credit");
        loader.src = "/assets/images/web/bx_minloader.gif";
        photo.style.visibility = "hidden";
        media.hidden = false;
        caption.hidden = false;
        const acquired = formatObservationDate(context.acquisitionTime || context.acquisitionDate);
        caption.textContent = [context.attribution || context.provider || "Satellite imagery", acquired, "Context only; not evidence of the fictional impact."].filter(Boolean).join(" · ");
        const settle = ok => {
            loader.hidden = true;
            photo.style.visibility = ok ? "" : "hidden";
            if (!ok) { media.hidden = true; caption.hidden = true; }
        };
        photo.addEventListener("load", () => settle(true), {once:true});
        photo.addEventListener("error", () => settle(false), {once:true});
        photo.src = url;
        if (photo.complete) settle(photo.naturalWidth > 0);
    }
    return card;
}
