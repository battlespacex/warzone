// File Path: /assets/js/warzone-theater-panel.js
import { getTheaterDefinitions, theaterMatchesRegion } from "./warzone-theaters.js";
import { getEventTimestampMs, getReportedConflictMapTimestamp, isReportedConflictMapEvent } from "../../../apps/shared/map-event-policy.js";
let containerEl = null;
let periodEl = null;
let lastUpdate = [];
export function initTheaterPanel() {
    containerEl = document.getElementById("wz-theater-panel");
    if (!containerEl) return;
    const period = document.getElementById("wz-theater-history-period");
    if (period && period !== periodEl) {
        periodEl = period;
        periodEl.addEventListener("change", () => updateTheaterPanel(...lastUpdate));
    }
    renderEmpty("Loading regional data");
}
export function updateTheaterPanel(events = [], availabilityMessage = "", region) {
    if (!containerEl) return;
    lastUpdate = [events, availabilityMessage, region];
    const hours = Number(periodEl?.value) || 72;
    const history = selectTheaterHistory(events, hours);
    const historical = new Set(history);
    const theaters = getTheaterDefinitions().filter((theater) => theaterMatchesRegion(theater, region));
    const stats = theaters.map((t) => {
        let score = 0;
        let reports = 0;
        for (const ev of events) {
            if (ev.theater?.id === t.id) {
                if (isReportedConflictMapEvent(ev)) reports += Number(historical.has(ev));
                else score += ev.theater.score || 1;
            }
        }
        return {
            id: t.id,
            label: t.label,
            score,
            reports,
        };
    });
    render(stats, availabilityMessage, region, history.length, hours);
}
export function selectTheaterHistory(events, hours, now = Date.now()) {
    const period = [24, 72, 168].includes(hours) ? hours : 72;
    return events.filter((event) => {
        const report = isReportedConflictMapEvent(event);
        const time = report ? getReportedConflictMapTimestamp(event) : getEventTimestampMs(event);
        const cutoff = now - (report ? Math.min(72, period) : period) * 3600_000;
        return time !== null && time > cutoff && time <= now;
    });
}
function renderEmpty(message) {
    containerEl.innerHTML = '<div class="wz-theater-empty"></div>';
    containerEl.firstElementChild.textContent = message;
}
function render(stats, availabilityMessage, region, historicalCount, hours) {
    const scope = region?.id === "global" ? "Global summary" : region?.label;
    const historicalStatus = historicalCount
        ? `${historicalCount} mapped ${historicalCount === 1 ? "report" : "reports"} in the selected period`
        : "No reported mapped activity in the selected data. Regional coverage is limited or unverified.";
    const periodNote = hours > 72 ? "Conflict intelligence is retained for 72 hours." : "";
    const sorted = stats
        .filter(s => s.score > 0 || s.reports > 0)
        .sort((a, b) => b.score - a.score || b.reports - a.reports);
    if (!sorted.length) {
        renderEmpty([scope, availabilityMessage, historicalStatus, periodNote].filter(Boolean).join(" · "));
        return;
    }
    containerEl.innerHTML = sorted.map(t => {
        const level = t.score > 0 ? getRiskLevel(t.score) : { label: "Reported activity", class: "is-low" };
        return `
            <div class="wz-theater-card" data-theater="${t.id}">
                <div class="wz-theater-meta">
                    <span class="wz-theater-title">${t.label}</span>
                    <span class="wz-theater-risk ${level.class}">${level.label}</span>
                </div>
                <span class="wz-theater-score">
                    ${t.score > 0 ? Math.round(t.score) : t.reports}
                </span>
            </div>
        `;
    }).join("");
    if (scope || availabilityMessage || historicalStatus) {
        const status = document.createElement("div");
        status.className = "wz-theater-empty";
        status.textContent = [scope, availabilityMessage, historicalStatus, periodNote].filter(Boolean).join(" · ");
        containerEl.prepend(status);
    }
}
function getRiskLevel(score) {
    if (score > 40) return { label: "Active Conflict", class: "is-high" };
    if (score > 20) return { label: "Tension", class: "is-mid" };
    return { label: "Monitoring", class: "is-low" };
}
