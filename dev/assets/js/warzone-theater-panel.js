// File Path: /assets/js/warzone-theater-panel.js
import { cloneComponentTemplate } from "./warzone-component-templates.js";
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
export function getReportCollectionState() {
    return reportSummaryFailed ? (reportSummary ? "delayed" : "unknown") : reportSummary?.collectionState || "unknown";
}
export function getTheaterReportCoverage(region) {
    const totals = reportSummary?.periods?.[72];
    if (!totals || reportSummaryFailed) return {};
    return { retainedReports: totals[region?.id || "global"]?.reports ?? 0,
        reportSampleLimited: reportSummary.limited === true };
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
export function updateTheaterPanel(events = [], availabilityMessage = "", region, assessment) {
    if (!containerEl) return;
    lastUpdate = [events, availabilityMessage, region, assessment];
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
    render(stats, availabilityMessage, region, history.filter(isReportedConflictMapEvent).length, hours, assessment);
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
    const empty = cloneComponentTemplate("tpl-wz-theater-empty");
    empty.textContent = message;
    containerEl.replaceChildren(empty);
}
function render(stats, availabilityMessage, region, historicalCount, hours, assessment) {
    const scope = region?.id === "global" ? "Global summary" : region?.label;
    const historicalStatus = historicalCount
        ? `${historicalCount} mapped ${historicalCount === 1 ? "report" : "reports"} in the selected period`
        : availabilityMessage ? "" : "No reported mapped activity in the selected data. Regional coverage is limited or unverified.";
    const age = Date.now() - Date.parse(reportSummary?.asOf || "");
    const usableSummary = reportSummary && (!reportSummaryFailed || (age >= 0 && age < 15 * 60_000));
    const totals = usableSummary ? reportSummary.periods[hours === 24 ? 24 : 72]?.[region?.id || "global"] : null;
    const latestPublished = Date.parse(totals?.latestPublishedAt || "");
    const totalsStatus = totals
        ? (reportSummaryFailed ? "Stale report summary: " : "") + (reportSummary.limited ? "Latest report sample: " : "")
            + totals.reports + " regional reports"
            + (totals?.strategic ? " · " + totals.strategic + " strategic" : "")
            + (totals?.verifiedLocation ? " · " + totals.verifiedLocation + " with verified locations" : "")
            + (totals?.approximateLocality ? " · " + totals.approximateLocality + " with approximate localities" : "")
            + (totals?.countryLevel ? " · " + totals.countryLevel + " country-level" : "")
            + (totals?.regionLevel ? " · " + totals.regionLevel + " region-level" : "")
            + (totals?.subjectContext ? " · " + totals.subjectContext + " strategic context without an incident location" : "")
            + (totals?.unresolved ? " · " + totals.unresolved + " with unresolved incident location" : "")
            + (totals?.syndicatedCopies ? " · " + totals.syndicatedCopies + " syndicated copies grouped" : "")
            + (Number.isFinite(latestPublished) ? " · Latest publication " + new Date(latestPublished).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "")
        : reportSummaryFailed ? "Regional report totals unavailable."
            : usableSummary && !reportSummary.limited && getReportCollectionState() === "available"
                ? "No retained reports in this region and period."
                : usableSummary ? "No regional reports in this sample. Coverage is incomplete." : "";
    const reportStatus = [getReportCollectionMessage(), totalsStatus].filter(Boolean).join(" · ");
    const periodNote = hours > 72 ? "Conflict intelligence is retained for 72 hours." : "";
    const assessmentNote = assessment ? `Escalation Meter: ${assessment.counts.reported} unique incidents in 72 hours, ${assessment.counts.eligible} eligible for scoring. Theater totals count articles in the selected period, including context and articles without a map location.` : "";
    const sorted = stats
        .filter(s => s.score > 0 || s.reports > 0)
        .sort((a, b) => b.score - a.score || b.reports - a.reports);
    if (!sorted.length) {
        renderEmpty([scope, availabilityMessage, reportStatus, historicalStatus, periodNote, assessmentNote].filter(Boolean).join(" · "));
        return;
    }
    const cards = sorted.map(theater => {
        const level = theater.score > 0 ? getRiskLevel(theater.score) : { label: "Reported activity", class: "is-low" };
        const card = cloneComponentTemplate("tpl-wz-theater-card");
        card.dataset.theater = theater.id;
        card.querySelector(".wz-theater-title").textContent = theater.label;
        const risk = card.querySelector(".wz-theater-risk");
        risk.classList.add(level.class);
        risk.textContent = level.label;
        card.querySelector(".wz-theater-score").textContent = theater.score > 0 ? Math.round(theater.score) : theater.reports;
        return card;
    });
    containerEl.replaceChildren(...cards);
    if (scope || availabilityMessage || historicalStatus) {
        const status = cloneComponentTemplate("tpl-wz-theater-empty");
        status.textContent = [scope, availabilityMessage, reportStatus, historicalStatus, periodNote, assessmentNote].filter(Boolean).join(" · ");
        containerEl.prepend(status);
    }
}
function getRiskLevel(score) {
    if (score > 40) return { label: "Active Conflict", class: "is-high" };
    if (score > 20) return { label: "Tension", class: "is-mid" };
    return { label: "Monitoring", class: "is-low" };
}
