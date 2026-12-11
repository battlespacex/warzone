// File Path: /assets/js/warzone-theater-panel.js
import { getTheaterDefinitions } from "./warzone-theaters.js";
import { isReportedConflictMapEvent } from "../../../apps/shared/map-event-policy.js";
let containerEl = null;
export function initTheaterPanel() {
    containerEl = document.getElementById("wz-theater-panel");
    if (!containerEl) return;
    renderEmpty("Loading regional data");
}
export function updateTheaterPanel(events = [], availabilityMessage = "") {
    if (!containerEl) return;
    const theaters = getTheaterDefinitions();
    const stats = theaters.map((t) => {
        let score = 0;
        let reports = 0;
        for (const ev of events) {
            if (ev.theater?.id === t.id) {
                if (isReportedConflictMapEvent(ev)) reports++;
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
    render(stats, availabilityMessage);
}
function renderEmpty(message = "No eligible reports in this view") {
    containerEl.innerHTML = '<div class="wz-theater-empty"></div>';
    containerEl.firstElementChild.textContent = message;
}
function render(stats, availabilityMessage) {
    const sorted = stats
        .filter(s => s.score > 0 || s.reports > 0)
        .sort((a, b) => b.score - a.score || b.reports - a.reports);
    if (!sorted.length) {
        renderEmpty(availabilityMessage || undefined);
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
    if (availabilityMessage) {
        const status = document.createElement("div");
        status.className = "wz-theater-empty";
        status.textContent = availabilityMessage;
        containerEl.prepend(status);
    }
}
function getRiskLevel(score) {
    if (score > 40) return { label: "Active Conflict", class: "is-high" };
    if (score > 20) return { label: "Tension", class: "is-mid" };
    return { label: "Monitoring", class: "is-low" };
}
