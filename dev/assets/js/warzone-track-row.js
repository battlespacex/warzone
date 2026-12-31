import { cloneComponentTemplate } from "./warzone-component-templates.js";

export function createTrackerRow(kind) {
    const row = cloneComponentTemplate("tpl-wz-track-row");
    const itemClass = `wz-${kind}-item`;
    row.className = itemClass;
    for (const part of ["top", "title", "time", "meta", "stats", "foot"]) {
        row.querySelector(`[data-track-part="${part}"]`).className = `${itemClass}__${part}`;
    }
    const indicator = row.querySelector('[data-track-part="indicator"]');
    indicator.className = `wz-${kind}-title__status`;
    if (kind === "naval") indicator.setAttribute("aria-hidden", "true");
    const icon = row.querySelector('[data-track-part="icon"]');
    icon.className += " " + icon.dataset[kind + "Icon"];
    row.querySelector('[data-track-part="title-text"]').className = `wz-${kind}-title__text`;
    const details = row.querySelector('[data-track-part="details"]');
    details.className = kind === "aircraft"
        ? "wz-aircraft-item__stats wz-aircraft-technical-details"
        : "wz-naval-technical-details";
    row.querySelector('[data-track-part="action"]').className += ` wz-${kind}-action`;
    row.querySelector('[data-track-part="collapse"]').dataset[kind + "DetailsToggle"] = "";
    for (const value of row.querySelectorAll(`[data-${kind}-label]`)) {
        value.dataset.label = value.dataset[kind + "Label"];
    }
    return row;
}

// Repair a missing part without replacing the reused card or its other controls.
export function ensureTrackerRowParts(card, kind) {
    let template;
    function ensure(parent, selector, before = null) {
        const existing = parent.querySelector(selector);
        if (existing) return existing;
        template ||= createTrackerRow(kind);
        const part = template.querySelector(selector).cloneNode(true);
        parent.insertBefore(part, before);
        return part;
    }
    const item = `.wz-${kind}-item`;
    const top = ensure(card, item + "__top", card.firstElementChild);
    const foot = ensure(card, item + "__foot");
    const meta = ensure(card, item + "__meta", top.nextElementSibling);
    const details = ensure(card, `.wz-${kind}-technical-details`, foot);
    const stats = ensure(card, item + "__stats", details);
    const title = ensure(top, item + "__title", top.firstElementChild);
    const time = ensure(top, item + "__time");
    const indicator = ensure(title, `.wz-${kind}-title__status`, title.firstElementChild);
    const titleText = ensure(title, `.wz-${kind}-title__text`);
    const collapse = ensure(foot, `[data-${kind}-details-toggle]`);
    const action = ensure(foot, `.wz-${kind}-action`, collapse);
    return { meta, details, stats, time, indicator, titleText, action, collapse };
}
