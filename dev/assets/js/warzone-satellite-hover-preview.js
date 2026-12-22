import { isSatelliteSourcePreviewUrl } from "../../../apps/shared/satellite-source-preview.js";

let preview, image, title, credit, owner, media, loading, unavailable;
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

export function showSatelliteHoverPreview(anchor, context, eventTitle, x, y) {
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
        content.append(media, credit);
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
