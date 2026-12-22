import { isSatelliteSourcePreviewUrl } from "../../../apps/shared/satellite-source-preview.js";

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
        preview = document.createElement("div");
        preview.className = "wz-satellite-hover-preview";
        preview.setAttribute("aria-hidden", "true");
        const panel = document.createElement("div");
        panel.className = "panel-container";
        const header = document.createElement("div");
        header.className = "panel-head";
        title = document.createElement("h2");
        header.append(title);
        const content = document.createElement("div");
        content.className = "panel-content";
        media = document.createElement("div");
        media.className = "wz-satellite-hover-preview__media";
        loading = document.createElement("img");
        loading.className = "wz-satellite-hover-preview__loader";
        loading.src = "/assets/images/web/bx_minloader.gif";
        loading.alt = "Loading satellite preview";
        loading.hidden = true;
        unavailable = document.createElement("span");
        unavailable.className = "wz-satellite-hover-preview__unavailable";
        unavailable.textContent = "Preview unavailable";
        unavailable.hidden = true;
        media.append(loading, unavailable);
        credit = document.createElement("small");
        credit.className = "wz-event-popup-satellite__meta wz-satellite-hover-preview__credit";
        details = document.createElement("div");
        details.className = "wz-satellite-hover-preview__details";
        content.append(media, details, credit);
        panel.append(header, content);
        preview.append(panel);
        document.body.append(preview);
    }
    owner = anchor;
    if (!image || image.getAttribute("src") !== url || (image.complete && !image.naturalWidth)) {
        const next = document.createElement("img");
        next.className = "wz-satellite-hover-preview__image";
        next.alt = "";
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
    const left = x + gap + width <= window.innerWidth - gap ? x + gap : x - gap - width;
    preview.style.left = `${Math.max(gap, Math.min(left, window.innerWidth - width - gap))}px`;
    preview.style.top = `${Math.max(gap, Math.min(y - height / 2, window.innerHeight - height - gap))}px`;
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
    const card = document.createElement("section");
    card.className = "wz-replay-report-context panel-container";
    const header = document.createElement("div");
    header.className = "panel-head";
    const heading = document.createElement("h2");
    heading.textContent = "REPORTED EVENT CONTEXT";
    const icon = document.createElement("span");
    icon.className = "static-icon stratops-ico-assets-alert-1 wz-replay-context-icon";
    icon.setAttribute("aria-hidden", "true");
    header.append(icon, heading);
    const body = document.createElement("div");
    body.className = "panel-content";
    const description = document.createElement("div");
    description.className = "wz-satellite-hover-preview__details";
    description.textContent = [report.displayTitle || report.display_title || report.title,
        ...compactReportLines({...report, reportedLocationLabel})].filter(Boolean).join("\n");
    body.append(description);
    const context = report.satelliteContext || report.satellite_context;
    const url = [context?.previewUrl, context?.imageUrl, context?.image_url].find(isSatelliteSourcePreviewUrl);
    if (String(context?.status).toLowerCase() === "available" && url) {
        const media = document.createElement("div");
        media.className = "wz-satellite-hover-preview__media";
        const loader = document.createElement("img");
        loader.className = "wz-satellite-hover-preview__loader";
        loader.src = "/assets/images/web/bx_minloader.gif";
        loader.alt = "Loading satellite preview";
        const photo = document.createElement("img");
        photo.className = "wz-satellite-hover-preview__image";
        photo.alt = "Regional satellite context";
        photo.style.visibility = "hidden";
        const caption = document.createElement("small");
        caption.className = "wz-satellite-hover-preview__credit";
        const acquired = formatObservationDate(context.acquisitionTime || context.acquisitionDate);
        caption.textContent = [context.attribution || context.provider || "Satellite imagery", acquired, "Context only; not evidence of the fictional impact."].filter(Boolean).join(" · ");
        const settle = ok => {
            loader.hidden = true;
            photo.style.visibility = ok ? "" : "hidden";
            if (!ok) { media.hidden = true; caption.hidden = true; }
        };
        photo.addEventListener("load", () => settle(true), {once:true});
        photo.addEventListener("error", () => settle(false), {once:true});
        media.append(photo, loader);
        body.append(media, caption);
        photo.src = url;
        if (photo.complete) settle(photo.naturalWidth > 0);
    }
    card.append(header, body);
    return card;
}
