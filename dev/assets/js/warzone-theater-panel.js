// File Path: /assets/js/warzone-theater-panel.js
import { getTheaterDefinitions, theaterMatchesRegion } from "./warzone-theaters.js";
import { getEventTimestampMs, getReportedConflictMapTimestamp, isReportedConflictMapEvent } from "../../../apps/shared/map-event-policy.js";
let containerEl = null;
let periodEl = null;
let lastUpdate = [];
let reportSummary;
let reportSummaryFailed = false;
let refreshAfter = 0;
let pendingSummary = false;

export function refreshTheaterReportSummary(loadSummary, onRefresh) {
    if (!containerEl || pendingSummary || Date.now() < refreshAfter) return;
    pendingSummary = true;
    Promise.resolve().then(loadSummary).then((result) => {
        if (!result?.periods) throw new Error("Regional report totals unavailable");
        reportSummary = result;
        reportSummaryFailed = false;
    }).catch(() => {
        reportSummaryFailed = true;
    }).finally(() => {
        refreshAfter = Date.now() + 5 * 60_000;
        pendingSummary = false;
        updateTheaterPanel(...lastUpdate);
        onRefresh?.();
    });
}
export function getReportCollectionMessage() {
    if (reportSummaryFailed) return "Regional report totals unavailable";
    switch (reportSummary?.collectionState) {
        case "unavailable": return "Conflict collection unavailable";
        case "delayed": return "Conflict collection delayed";
        case "partial": return "Conflict collection is partial";
        default: return "";
    }
}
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
    render(stats, availabilityMessage, region, history.filter(isReportedConflictMapEvent).length, hours);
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
function renderAreaReports(reports = []) {
    for (const report of reports) {
        const card = document.createElement("div");
        card.className = "wz-theater-card";
        const meta = document.createElement("div");
        meta.className = "wz-theater-meta";
        const title = document.createElement(report.publicUrl ? "a" : "span");
        title.className = "wz-theater-title";
        title.textContent = report.title;
        if (report.publicUrl) {
            title.href = report.publicUrl;
            title.target = "_blank";
            title.rel = "noopener noreferrer";
        }
        const context = document.createElement("span");
        context.className = "wz-theater-risk is-low";
        const place = report.location_level === "administrative"
            ? [report.region, report.country].filter(Boolean).join(", ") + " (approximate region)"
            : `${report.country} (country level)`;
        const verification = String(report.verification_state || "reported").replaceAll("_", " ").toLowerCase();
        context.textContent = `${place} · ${report.raw_report_count === 1 ? "single source · " : ""}${verification}`;
        meta.append(title, context);
        card.append(meta);
        containerEl.append(card);
    }
}
function render(stats, availabilityMessage, region, historicalCount, hours) {
    const scope = region?.id === "global" ? "Global summary" : region?.label;
    const historicalStatus = historicalCount
        ? `${historicalCount} mapped ${historicalCount === 1 ? "report" : "reports"} in the selected period`
        : availabilityMessage ? "" : "No reported mapped activity in the selected data. Regional coverage is limited or unverified.";
    const age = Date.now() - Date.parse(reportSummary?.asOf || "");
    const usableSummary = reportSummary && (!reportSummaryFailed || (age >= 0 && age < 15 * 60_000));
    const totals = usableSummary ? reportSummary.periods[hours === 24 ? 24 : 72]?.[region?.id || "global"] : null;
    const now = Date.now();
    const areaReports = ((usableSummary && reportSummary.areaReports?.[hours === 24 ? 24 : 72]?.[region?.id || "global"]) || []).filter(report => {
        const timestamp = Date.parse(report.published_at);
        return timestamp > now - Math.min(hours, 72) * 3600_000 && timestamp <= now;
    });
    const latestPublished = Date.parse(totals?.latestPublishedAt || "");
    const totalsStatus = totals
        ? (reportSummaryFailed ? "Stale report summary: " : "") + (reportSummary.limited ? "Latest report sample: " : "")
            + totals.reports + " regional reports"
            + (totals?.strategic ? " · " + totals.strategic + " strategic" : "")
            + (totals?.countryLevel ? " · " + totals.countryLevel + " country-level" : "")
            + (totals?.regionLevel ? " · " + totals.regionLevel + " region-level" : "")
            + (totals?.subjectContext ? " · " + totals.subjectContext + " strategic context without an incident location" : "")
            + (totals?.unresolved ? " · " + totals.unresolved + " with unresolved incident location" : "")
            + (Number.isFinite(latestPublished) ? " · Latest publication " + new Date(latestPublished).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "")
        : reportSummaryFailed ? "Regional report totals unavailable."
            : usableSummary && !areaReports.length ? "No regional reports in this sample. Coverage is unverified." : "";
    const reportStatus = [getReportCollectionMessage(), totalsStatus,
        usableSummary && reportSummary.areaReportsPartial ? "Area reports are partial" : ""].filter(Boolean).join(" · ");
    const periodNote = hours > 72 ? "Conflict intelligence is retained for 72 hours." : "";
    const sorted = stats
        .filter(s => s.score > 0 || s.reports > 0)
        .sort((a, b) => b.score - a.score || b.reports - a.reports);
    if (!sorted.length) {
        renderEmpty([scope, availabilityMessage, reportStatus, historicalStatus, periodNote].filter(Boolean).join(" · "));
        renderAreaReports(areaReports);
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
        status.textContent = [scope, availabilityMessage, reportStatus, historicalStatus, periodNote].filter(Boolean).join(" · ");
        containerEl.prepend(status);
    }
    renderAreaReports(areaReports);
}
function getRiskLevel(score) {
    if (score > 40) return { label: "Active Conflict", class: "is-high" };
    if (score > 20) return { label: "Tension", class: "is-mid" };
    return { label: "Monitoring", class: "is-low" };
}
