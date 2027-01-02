import { isProcurementHeadline, isReportedConflictMapEvent } from "../../../apps/shared/map-event-policy.js";
import { CONFLICT_RETENTION_MS } from "../../../apps/shared/conflict-retention.js";
import { syndicatedHeadlineKey } from "../../../apps/shared/source-quality-policy.js";
import { isStrategicIntelligence, summarizeIntelligenceTopic } from "../../../apps/shared/regional-intelligence.js";
import { getReportRecencyTime } from "./warzone-event-cluster-model.js";

const CATEGORY_POINTS = { alert: 5, strike: 4, military: 3, recon: 2 };
const EXCLUDED_TYPES = new Set(["signal", "flight_tracking", "aircraft_telemetry", "aircraft_tracking"]);
const CONTEXT_HEADLINE = /^(?:analysis|opinion|editorial|explainer|retrospective|on this day|how|why)\b|\b(?:anniversary|retrospective|threatens? to|plans? to|could strike|might attack)\b/i;

function reportIdentity(event, time) {
    const metadata = event.metadata || {};
    const title = String(event.title || event.display_title || "").toLowerCase().normalize("NFKC")
        .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const area = String(event.country_code || event.event_country || event.country || "").trim().toLowerCase();
    const segment = metadata.incident_segment || "";
    const day = new Date(time).toISOString().slice(0, 10);
    const syndicated = isReportedConflictMapEvent(event) ? syndicatedHeadlineKey(event) : null;
    return [event.id && `id:${event.id}`, event.dedupe_key && `dedupe:${event.dedupe_key}`,
        metadata.incident_correlation && `incident:${area}:${metadata.incident_correlation}`,
        syndicated && `edition:${area}:${segment}:${syndicated}`,
        !isReportedConflictMapEvent(event) && metadata.event_quality?.event_fingerprint && `fingerprint:${metadata.event_quality.event_fingerprint}`,
        title && `title:${area}:${segment}:${title}:${day}`].filter(Boolean);
}

export function assessRegionalActivity(events, { mappedCount = 0, approximateMappedCount = null, delivery = "loading", collection = "unknown",
    retainedReports = null, reportSampleLimited = false, now = Date.now() } = {}) {
    const counts = { relevant: 0, mapped: mappedCount, approximateMapped: approximateMappedCount, reported: 0, corroborated: 0, confirmed: 0,
        high: 0, critical: 0, eligible: 0, publicationOnly: 0 };
    const excluded = { context: 0, telemetry: 0, outsideWindow: 0, missingTime: 0, duplicates: 0, disputed: 0 };
    const candidates = [];
    for (const event of events) {
        const report = isReportedConflictMapEvent(event);
        const disposition = event.metadata?.incident_disposition || event.metadata?.normalization?.incident_disposition;
        const category = String(event.category || "").toLowerCase();
        const severity = String(event.severity || "").toLowerCase();
        const closed = category === "airspace" && event.airspace_status === "closed";
        const time = getReportRecencyTime(event);
        if (EXCLUDED_TYPES.has(event.report_type)) { excluded.telemetry++; continue; }
        if ((disposition && disposition !== "reported_incident") || event.raw?._context_only === true ||
            isProcurementHeadline(event.title) || CONTEXT_HEADLINE.test(event.title || "") ||
            (!disposition && isStrategicIntelligence(summarizeIntelligenceTopic(event.title, event.summary))) ||
            !(Object.hasOwn(CATEGORY_POINTS, category) || closed || disposition === "reported_incident")) {
            excluded.context++;
            continue;
        }
        counts.relevant++;
        if (severity === "high") counts.high++;
        if (severity === "critical") counts.critical++;
        if (!Number.isFinite(time)) { excluded.missingTime++; continue; }
        if (time > now || time <= now - CONFLICT_RETENTION_MS) { excluded.outsideWindow++; continue; }
        const state = String(event.metadata?.event_quality?.corroboration_state || event.corroboration_state || "").toUpperCase();
        if (state === "DISPUTED") { excluded.disputed++; continue; }
        const confidence = state === "CONFIRMED" ? 2 : state === "CORROBORATED" ? 1 : 0;
        const timeline = event.metadata?.timeline;
        const knownOccurrence = (timeline?.timestamp_basis === "source_occurrence" && Number.isFinite(Date.parse(timeline.occurred_at || event.occurred_at || ""))) ||
            (!report && !timeline?.timestamp_basis && !!event.occurred_at);
        const points = (CATEGORY_POINTS[category] || 0) + (closed ? 8 : 0) + (severity === "critical" ? 12 : severity === "high" ? 6 : 0);
        candidates.push({ keys: reportIdentity(event, time), confidence, knownOccurrence, points,
            score: knownOccurrence && (confidence || !report) ? points : 0 });
    }

    const groups = new Set();
    const identities = new Map();
    for (const incident of candidates) {
        const group = { ...incident, keys: new Set(incident.keys) };
        for (const match of new Set(incident.keys.map((key) => identities.get(key)).filter(Boolean))) {
            groups.delete(match);
            match.keys.forEach((key) => group.keys.add(key));
            group.confidence = Math.max(group.confidence, match.confidence);
            group.knownOccurrence ||= match.knownOccurrence;
            group.points = Math.max(group.points, match.points);
            group.score = Math.max(group.score, match.score);
        }
        groups.add(group);
        group.keys.forEach((key) => identities.set(key, group));
    }

    counts.reported = groups.size;
    excluded.duplicates = candidates.length - groups.size;
    let rawScore = 0;
    for (const group of groups) {
        if (group.confidence === 2) counts.confirmed++;
        if (group.confidence === 1) counts.corroborated++;
        if (!group.knownOccurrence) counts.publicationOnly++;
        if (group.score > 0) counts.eligible++;
        rawScore += group.score;
    }

    let score = null;
    let state;
    let label;
    if (delivery === "loading") [state, label] = ["loading", "Loading regional data"];
    else if (["unavailable", "failed"].includes(delivery)) [state, label] = ["unavailable", "Regional assessment unavailable"];
    else if (delivery === "stale" || collection === "delayed") [state, label] = ["stale", "Assessment data is stale"];
    else if (delivery === "partial" || collection === "partial") [state, label] = ["partial", "Partial regional intelligence coverage"];
    else if (collection === "unavailable") [state, label] = ["unavailable", "Conflict collection unavailable"];
    else if (!counts.reported && retainedReports > 0) [state, label] = ["limited", "Regional reports available, no qualifying incident evidence"];
    else if (!counts.eligible && counts.reported) {
        state = "limited";
        label = counts.confirmed || counts.corroborated ? "Corroborated reporting, limited incident timing"
            : [...groups].some((group) => group.points >= 10) || counts.reported >= 3 ? "Significant reported activity, limited corroboration" : "Reported activity, limited corroboration";
    } else if (!counts.eligible && (collection !== "available" || reportSampleLimited || excluded.missingTime || excluded.disputed)) {
        [state, label] = ["limited", "Insufficient regional intelligence coverage"];
    } else {
        score = Math.min(200, rawScore);
        state = score ? "scored" : "empty";
        const rating = score >= 160 ? "Extreme" : score >= 120 ? "Critical" : score >= 80 ? "High" : score >= 45 ? "Elevated" : "Moderate";
        label = score ? `${rating} assessed activity` : "No qualifying activity observed";
    }
    if (score !== null && counts.reported - counts.eligible >= 3) label += " · additional reports have limited evidence";
    const level = score === null ? null : score >= 160 ? 1 : score >= 120 ? 2 : score >= 80 ? 3 : score >= 45 ? 4 : 5;
    return { state, label, score, level, collection, counts, excluded };
}
