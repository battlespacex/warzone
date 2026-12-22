import { isLocalDeveloperFeatureEnabled } from "./stratops-feature-config.js";
import { renderDevEventMarkerSample } from "./warzone-globe.js";
import { createDevActivityCircle } from "./warzone-hotspots.js";
import { renderDevReportedAreaSample } from "./warzone-event-replay.js";

const severities = ["low", "medium", "high", "critical"];
const domains = ["air", "strike", "missile", "artillery", "air_defence", "maritime", "cyber", "gnss", "alert", "mixed"];
const zooms = ["regional", "local", "close"];
const field = (label, key, type = "number", max = 200, unit = "", step = 1) => ({ label, key: `--${key}`, type, max, unit, step });
const color = (label, key) => field(label, key, "color");
const fraction = (label, key) => field(label, key, "number", 1, "", 0.01);
const px = (label, key, max) => field(label, key, "number", max, "px", 0.1);
const percent = (label, key) => field(label, key, "number", 100, "%");
const groups = {
    "Event marker and dot": [
        color("Dot override", "warzone-event-marker-dot-color"), fraction("Fill opacity", "warzone-event-marker-fill-alpha"),
        field("Marker size", "event-marker-size"), fraction("Dot radius ratio", "warzone-event-marker-dot-scale"),
        color("Dot border", "warzone-event-marker-border-color"), field("Border thickness", "warzone-event-marker-border-width"),
        fraction("Border opacity", "warzone-event-marker-border-alpha"),
    ],
    "Activity circle": [
        color("Boundary", "wzhs-activity-boundary"), color("High severity boundary", "wzhs-activity-boundary-high"),
        px("Boundary thickness", "wzhs-activity-boundary-width", 32), fraction("Circle opacity", "wzhs-activity-opacity"),
        percent("Fill opacity", "wzhs-activity-fill-opacity"), px("Outer glow width", "wzhs-activity-glow", 80),
        color("Outer glow color", "wzhs-activity-glow-color"),
        percent("Glow opacity", "wzhs-activity-glow-opacity"),
        field("Minimum visual diameter", "hotspot-overlay-size-min"), field("Maximum visual diameter", "hotspot-overlay-size-max", "number", 400),
    ],
    "Conflict cluster": [
        field("Minimum marker size", "hotspot-size-min"), field("Maximum marker size", "hotspot-size-max", "number", 400),
        fraction("Disc scale", "warzone-event-marker-disc-scale"), fraction("Fill opacity", "warzone-event-marker-fill-alpha"),
        ...severities.flatMap(level => [
            field(`${level} marker ring width`, `event-marker-ring-width-${level}`, "number", 32, "", 0.1),
            field(`${level} marker ring glow`, `event-marker-ring-glow-${level}`, "number", 80, "", 0.1),
        ]),
    ],
    "Severity colors": severities.flatMap(level => [
        color(`${level} color`, `hotspot-severity-${level}-color`),
        px(`${level} border thickness`, `hotspot-severity-${level}-width`, 32),
        fraction(`${level} border opacity`, `hotspot-severity-${level}-alpha`),
        field(`${level} glow width`, `hotspot-severity-${level}-glow`, "number", 80),
    ]),
    "Category colors": domains.map(domain => color(domain.replace("_", " "), `activity-${domain === "air_defence" ? "airdefence" : domain}`)),
    "Zoom variants": [
        field("Near scale", "warzone-event-marker-scale-near", "number", 4, "", 0.01),
        field("Far scale", "warzone-event-marker-scale-far", "number", 4, "", 0.01),
        fraction("Tilt squash", "warzone-event-marker-perspective-squash"),
    ],
    "Reported Area": [
        color("Fill color", "warzone-replay-area-fill-color"), fraction("Fill opacity", "warzone-replay-area-fill-opacity"),
        color("Outer glow color", "warzone-replay-area-color"), fraction("Glow intensity", "warzone-replay-area-boundary"),
        fraction("Glow width", "warzone-replay-area-glow-width"), field("Breathing duration", "warzone-replay-area-breath-ms", "number", 20000),
        field("Area radius (meters)", "warzone-replay-area-radius", "number", 100000, "", 100),
        color("Center dot", "warzone-replay-area-dot-color"), field("Dot size", "warzone-replay-area-dot-size", "number", 32),
        fraction("Dot opacity", "warzone-replay-area-dot-opacity"), color("Dot border", "warzone-replay-area-dot-border-color"),
        field("Dot border width", "warzone-replay-area-dot-border-width", "number", 16), fraction("Dot border opacity", "warzone-replay-area-dot-border-opacity"),
    ],
    "Satellite observation": [
        color("Marker color", "warzone-satellite-imagery-icon-color"), fraction("Marker opacity", "warzone-satellite-imagery-icon-alpha"),
        field("Marker size", "warzone-satellite-imagery-marker-size-px"), field("Show ring", "warzone-satellite-imagery-ring-enabled", "number", 1),
        color("Ring color", "warzone-satellite-imagery-ring-color"), fraction("Ring opacity", "warzone-satellite-imagery-ring-alpha"),
        field("Ring size", "warzone-satellite-imagery-ring-size-px"), field("Ring width", "warzone-satellite-imagery-ring-width-px", "number", 24),
    ],
    "Count and identification labels": [
        color("Text color", "warzone-event-marker-text-color"),
        field("Count font family", "warzone-event-count-font-family", "text"),
        field("Count font weight", "warzone-event-count-font-weight", "number", 900),
        px("Count size", "warzone-event-count-font-size", 60),
        px("Two-digit count size", "warzone-event-count-font-size-10plus", 60),
        px("Three-digit count size", "warzone-event-count-font-size-100plus", 60),
        field("Identification font family", "event-marker-label-font-family", "text"),
        field("Identification weight", "event-marker-label-font-weight", "number", 900),
        px("Identification size", "event-marker-label-size", 60),
        color("Label background", "event-marker-label-background"), fraction("Label background opacity", "event-marker-label-background-opacity"),
        px("Side padding", "event-marker-label-padding-x", 48), px("Top padding", "event-marker-label-padding-top", 48),
        px("Bottom padding", "event-marker-label-padding-bottom", 48),
        color("Reported label background", "warzone-replay-area-label-background"),
        fraction("Reported label background opacity", "warzone-replay-area-label-opacity"),
        color("Reported label text", "warzone-replay-area-label-text"),
        field("Reported label font family", "warzone-replay-area-label-font-family", "text"),
        field("Reported label font size", "warzone-replay-area-label-font-size", "number", 60),
        field("Reported label font weight", "warzone-replay-area-label-font-weight", "number", 900),
        field("Reported label padding", "warzone-replay-area-label-padding", "number", 48),
        color("Reported label border", "warzone-replay-area-label-border"),
        field("Reported label border width", "warzone-replay-area-label-border-width", "number", 24),
        field("Reported label corner radius", "warzone-replay-area-label-radius", "number", 32),
    ],
    "Pulse and glow": [
        field("Strong pulse duration", "hotspot-pulse-css-duration", "number", 20000, "ms"),
        field("Subtle pulse duration", "hotspot-pulse-subtle-css-duration", "number", 20000, "ms"),
        field("Pulse peak scale", "wzhs-activity-pulse-scale", "number", 2, "", 0.01),
        fraction("Pulse peak opacity", "wzhs-activity-pulse-opacity"),
        field("Globe pulse duration", "hotspot-pulse-duration", "number", 20000),
        fraction("Strong glow opacity", "hotspot-pulse-strong-alpha"), fraction("Subtle glow opacity", "hotspot-pulse-subtle-alpha"),
        fraction("Strong globe pulse scale", "hotspot-pulse-strong-scale"), fraction("Subtle globe pulse scale", "hotspot-pulse-subtle-scale"),
        field("Pulse edge thickness", "warzone-event-pulse-line-width", "number", 32),
    ],
};
const styles = ["Marker", "Activity circle", "Conflict cluster", "Reported Area", "Satellite observation", "Count label", "Event label", "Pulse"];

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}
function optionControl(label, options) {
    const wrapper = el("label", "wz-dev-field", label);
    const select = el("select", "wz-dev-select");
    options.forEach(value => {
        const option = el("option", "", value.replaceAll("_", " "));
        option.value = value;
        select.append(option);
    });
    wrapper.append(select);
    return { wrapper, select };
}
export function formatMapVisualizationCss(defaults, changes, changedOnly = false) {
    const seen = new Set();
    const blocks = Object.entries(groups).flatMap(([group, fields]) => {
        const lines = fields.flatMap(({ key }) => {
            if (seen.has(key) || changedOnly && !changes.has(key)) return [];
            seen.add(key);
            const value = changes.get(key) ?? defaults.get(key);
            return value ? [`    ${key}: ${value};`] : [];
        });
        return lines.length ? [`    /* ${group} */\n${lines.join("\n")}`] : [];
    });
    return blocks.length ? `:root {\n${blocks.join("\n\n")}\n}` : "";
}

export function mountMapVisualizationTuner(grid) {
    if (typeof __STRATOPS_DEV_TOOLS__ === "undefined" || !__STRATOPS_DEV_TOOLS__ ||
        !isLocalDeveloperFeatureEnabled() || !grid || grid.querySelector("#wz-map-visualization-tuner")) return;
    const details = el("details", "wz-dev-accordion");
    details.id = "wz-map-visualization-tuner";
    details.dataset.wzDevSection = "map-visualization";
    const content = el("div", "wz-dev-accordion__content");
    details.append(el("summary", "wz-dev-accordion__summary", "MAP VISUALIZATION TUNER"), content);
    grid.append(details);
    const rootStyle = getComputedStyle(document.documentElement);
    const defaults = new Map(Object.values(groups).flat().map(({ key }) => [key, rootStyle.getPropertyValue(key).trim()]));
    const changes = new Map();
    const groupPicker = optionControl("Style controls", Object.keys(groups));
    const stylePicker = optionControl("Preview style", styles);
    const severity = optionControl("Severity", severities);
    const category = optionControl("Category", domains);
    const zoom = optionControl("Zoom preset", zooms);
    const countPicker = optionControl("Synthetic cluster count", ["6", "12", "120"]);
    const controls = el("div", "wz-dev-visual-controls");
    const actions = el("div", "wz-dev-visual-actions");
    const options = el("div", "wz-dev-visual-actions");
    const status = el("p", "", "");
    status.setAttribute("role", "status");
    const overlay = el("section", "wz-dev-visual-overlay");
    overlay.hidden = true;
    overlay.setAttribute("aria-label", "Synthetic map visualization preview");
    const cards = el("div", "wz-dev-visual-cards");
    overlay.append(el("h2", "", "Synthetic visualization preview"), cards);
    document.body.append(overlay);
    let showAll = false;
    let pending = 0;
    const visible = new Set(styles);
    const placeImage = (parent, source, width, height = width) => {
        const image = el("img");
        image.alt = "";
        image.src = typeof source === "string" ? source : source.toDataURL();
        image.width = Math.round(width);
        image.height = Math.round(height);
        parent.append(image);
    };
    const draw = () => {
        pending = 0;
        if (overlay.hidden) return;
        const specs = showAll ? [
            ...domains.map(domain => ({ kind: "Marker", domain, level: severity.select.value, preset: zoom.select.value })),
            ...severities.flatMap(level => zooms.flatMap(preset => ["Activity circle", "Conflict cluster"].map(kind => ({ kind, domain: category.select.value, level, preset })))),
            ...styles.slice(3).filter(kind => kind !== "Count label").map(kind => ({ kind, domain: category.select.value, level: severity.select.value, preset: zoom.select.value })),
            ...[6, 12, 120].map(count => ({ kind: "Count label", domain: category.select.value, level: severity.select.value, preset: zoom.select.value, count })),
        ] : [{ kind: stylePicker.select.value, domain: category.select.value, level: severity.select.value, preset: zoom.select.value }];
        const fragment = document.createDocumentFragment();
        for (const { kind, domain, level, preset, count: exampleCount } of specs) {
            if (!visible.has(kind)) continue;
            const card = el("div", "wz-dev-visual-card");
            card.append(el("small", "", `${kind} · ${kind === "Marker" ? domain : level} · ${preset}`));
            const stage = el("div", "wz-dev-visual-stage");
            card.append(stage);
            fragment.append(card);
            if (kind === "Reported Area") {
                const area = renderDevReportedAreaSample(overlay);
                const circle = el("div", "wz-dev-visual-area");
                const defaultRadius = Number(defaults.get("--warzone-replay-area-radius")) || area.radius;
                const diameter = Math.max(16, Math.min(240, 100 * area.radius / defaultRadius));
                placeImage(circle, area.image, diameter);
                circle.firstChild.style.setProperty("--wz-dev-sample-duration", `${Number(getComputedStyle(overlay).getPropertyValue("--warzone-replay-area-breath-ms"))}ms`);
                const dot = el("span");
                dot.style.cssText = `width:${area.dot.pixelSize}px;height:${area.dot.pixelSize}px;background:${area.dot.color.toCssColorString()};border:${area.dot.outlineWidth}px solid ${area.dot.outlineColor.toCssColorString()}`;
                circle.append(dot);
                stage.append(circle);
                placeImage(stage, area.label.image, area.label.width, area.label.height);
                continue;
            }
            if (kind === "Satellite observation") {
                const satellite = el("span", "wzhs-satellite-observation wz-dev-visual-satellite");
                satellite.append(el("span", "wzhs-satellite-observation__icon"));
                const css = getComputedStyle(overlay);
                for (const [name, value] of [["marker-size", "marker-size-px"], ["ring-size", "ring-size-px"], ["ring-width", "ring-width-px"]]) {
                    satellite.style.setProperty(`--wzhs-satellite-${name}`, `${css.getPropertyValue(`--warzone-satellite-imagery-${value}`).trim()}px`);
                }
                satellite.classList.toggle("wzhs-satellite-observation--ring", +css.getPropertyValue("--warzone-satellite-imagery-ring-enabled") >= 0.5);
                stage.append(satellite);
                continue;
            }
            const count = kind === "Conflict cluster" || kind === "Count label" ? exampleCount ?? Number(countPicker.select.value) : 1;
            const sample = renderDevEventMarkerSample(overlay, { domain, severity: level, count, zoom: preset, text: "Synthetic event" });
            if (kind === "Activity circle") {
                const circle = createDevActivityCircle(domain, level);
                stage.append(circle);
                const css = getComputedStyle(overlay);
                const min = Number(css.getPropertyValue("--hotspot-overlay-size-min"));
                const max = Number(css.getPropertyValue("--hotspot-overlay-size-max"));
                circle.style.setProperty("--wzhs-radius-size", `${preset === "regional" ? min : preset === "close" ? max : (min + max) / 2}px`);
            } else if (kind === "Event label") {
                placeImage(stage, sample.label.image, sample.label.width, sample.label.height);
            } else if (kind === "Pulse") {
                const pulse = el("div", "wz-dev-visual-pulse");
                placeImage(pulse, sample.pulse, sample.size);
                if (sample.pulseSettings.enabled) {
                    pulse.firstChild.style.setProperty("--wz-dev-sample-duration", `${sample.pulseSettings.durationMs}ms`);
                    pulse.firstChild.style.setProperty("--wz-dev-sample-scale", 1 + sample.pulseSettings.radiusScale);
                    pulse.firstChild.style.setProperty("--wz-dev-sample-opacity", sample.pulseSettings.alphaScale);
                    pulse.classList.add("is-animated");
                }
                stage.append(pulse);
            } else {
                const marker = el("div", "wz-dev-visual-marker");
                placeImage(marker, sample.marker, sample.size, sample.size * sample.squash);
                marker.firstChild.style.aspectRatio = `1 / ${sample.squash}`;
                if (sample.countLabel) {
                    const label = el("span", "", sample.countLabel.text);
                    label.style.font = sample.countLabel.font;
                    label.style.color = sample.countLabel.fillColor.toCssColorString();
                    marker.append(label);
                }
                stage.append(marker);
            }
        }
        cards.replaceChildren(fragment);
    };
    const schedule = () => { if (!pending && !overlay.hidden) pending = requestAnimationFrame(draw); };
    const apply = (key, value) => {
        if (!value || value === defaults.get(key)) {
            changes.delete(key);
            overlay.style.removeProperty(key);
        } else {
            changes.set(key, value);
            overlay.style.setProperty(key, value);
        }
        schedule();
    };
    const renderControls = () => {
        controls.replaceChildren();
        for (const def of groups[groupPicker.select.value]) {
            const row = el("label", "wz-dev-visual-field", def.label);
            const input = el("input");
            input.type = def.type;
            const current = changes.get(def.key) ?? defaults.get(def.key);
            const parse = value => Number.parseFloat(value) || 0;
            if (def.type === "number") {
                const slider = el("input");
                slider.type = "range";
                for (const control of [input, slider]) {
                    control.min = 0; control.max = def.max; control.step = def.step;
                    control.value = current.endsWith("rem") ? parse(current) * parse(rootStyle.fontSize) : parse(current);
                    control.setAttribute("aria-label", def.label);
                    control.addEventListener("input", () => {
                        if (!control.value || !control.validity.valid) return;
                        input.value = slider.value = control.value;
                        apply(def.key, `${control.value}${def.unit}`);
                    });
                }
                row.append(slider, input);
            } else {
                if (def.type === "color") {
                    const ctx = document.createElement("canvas").getContext("2d");
                    ctx.fillStyle = current;
                    input.value = /^#[a-f0-9]{6}$/i.test(ctx.fillStyle) ? ctx.fillStyle : "#ffffff";
                } else input.value = current;
                input.addEventListener("input", () => {
                    const value = input.value.trim();
                    if (!value || def.type === "color" || CSS.supports("font-family", value) && !/[{};\n]|\/\*|\*\//.test(value)) {
                        apply(def.key, value);
                    }
                });
                row.append(input);
            }
            controls.append(row);
        }
    };
    const button = (label, handler) => {
        const node = el("button", "wz-dev-btn", label);
        node.type = "button";
        node.addEventListener("click", handler);
        actions.append(node);
    };
    const copy = async changedOnly => {
        const css = formatMapVisualizationCss(defaults, changes, changedOnly);
        if (!css) { status.textContent = "No changed CSS."; return; }
        try { await navigator.clipboard.writeText(css); status.textContent = "CSS copied."; }
        catch { status.textContent = "Clipboard access is unavailable."; }
    };
    const open = all => { showAll = all; overlay.hidden = false; schedule(); };
    button("Show Preview", () => open(false));
    button("Show All Styles", () => open(true));
    button("Hide Preview", () => { overlay.hidden = true; });
    button("Copy CSS", () => copy(false));
    button("Copy Changed CSS", () => copy(true));
    button("Reset Selected", () => { groups[groupPicker.select.value].forEach(({ key }) => apply(key, "")); renderControls(); });
    button("Reset All", () => { [...changes.keys()].forEach(key => apply(key, "")); renderControls(); });
    groupPicker.select.addEventListener("change", renderControls);
    stylePicker.select.addEventListener("change", () => { showAll = false; schedule(); });
    for (const picker of [severity, category, zoom, countPicker]) picker.select.addEventListener("change", schedule);
    for (const kind of styles) {
        const label = el("label");
        const toggle = el("input");
        toggle.type = "checkbox";
        toggle.checked = true;
        toggle.addEventListener("change", () => { if (toggle.checked) visible.add(kind); else visible.delete(kind); schedule(); });
        label.append(toggle, document.createTextNode(kind));
        options.append(label);
    }
    details.addEventListener("toggle", () => { if (!details.open) overlay.hidden = true; });
    content.append(groupPicker.wrapper, stylePicker.wrapper, severity.wrapper, category.wrapper, zoom.wrapper, countPicker.wrapper, actions, options, controls, status);
    renderControls();
}
