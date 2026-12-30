import { CONFLICT_RETENTION_MS } from "../../shared/conflict-retention.js";
import { getReportScopes, isStrategicIntelligence, summarizeIntelligenceTopic } from "../../shared/regional-intelligence.js";
import { classifyCyberRelevance, filterCyberEvent, filterCyberReport } from "../../shared/cyber-relevance.js";
import { INCIDENT_GEOGRAPHY_POLICY, isPublicNewsReport, isUnverifiedSirenReport } from "../../shared/event-location-policy.js";
import { applyGeneralEventDeliveryFilters, isArchivedNavalSignal } from "../../shared/map-event-policy.js";
import { toPublicIntelWireItem } from "./intel-source-sanitizer.js";
import { toPublicEvent } from "./public-event-normalizer.js";

const CAP = 1000;
const CACHE_MS = 5 * 60_000;
const ERROR_RETRY_MS = 30_000;
const emptyCounts = () => ({ reports: 0, strategic: 0, countryLevel: 0, regionLevel: 0, subjectContext: 0, unresolved: 0, latestPublishedAt: null });

export function listRegionalAreaReports(reports, events, now) {
    const items = reports.map(filterCyberReport).filter(row => row?.country &&
        ["administrative", "country"].includes(row.raw?._event_location?.level)).map(row => toPublicIntelWireItem(row));
    const sourceKeys = new Set(items.filter(item => item.publicUrl).map(item => `${item.publicUrl}\n${item.title}`));
    for (const candidate of events) {
        const event = filterCyberEvent(candidate);
        if (!event || !isPublicNewsReport(event) || isUnverifiedSirenReport(event) || isArchivedNavalSignal(event, now)) continue;
        const detail = toPublicEvent(event);
        const item = toPublicIntelWireItem({ id: event.id, title: detail.title, summary: detail.summary, source_name: detail.source_name,
            source_type: "event", url: detail.source_url, published_at: detail.occurred_at, category: detail.category,
            country: detail.event_country, raw: { _event_quality: detail.metadata.event_quality,
                _event_location: { ...event.metadata?.event_location, country: detail.event_country, region: detail.event_region } } });
        if (item.publicUrl && sourceKeys.has(`${item.publicUrl}\n${item.title}`)) continue;
        items.push(item);
    }
    const periods = { 24: {}, 72: {} };
    for (const item of items.sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))) {
        const time = Date.parse(item.published_at);
        if (!item.country || !["administrative", "country"].includes(item.location_level) || !Number.isFinite(time) ||
            time <= now - CONFLICT_RETENTION_MS || time > now) continue;
        const { scopes } = getReportScopes({ country: item.country });
        const { id, title, category, published_at, country, region, location_level, verification_state, raw_report_count, publicUrl } = item;
        for (const hours of [24, 72]) {
            if (time <= now - hours * 3600_000) continue;
            for (const scope of ["global", ...scopes]) {
                const list = periods[hours][scope] ||= [];
                if (list.length < 8 && !list.some(report => (id && report.id === id) || (publicUrl && report.publicUrl === publicUrl && report.title === title))) {
                    list.push({ id, title, category, published_at, country, region, location_level, verification_state, raw_report_count, publicUrl });
                }
            }
        }
    }
    return periods;
}

async function readNonPointEvents(db, now) {
    try {
        const { data, error } = await applyGeneralEventDeliveryFilters(db.from("events")
            .select("id,title,source_name,source_url,category,report_type,dedupe_key,occurred_at,summary,lat,lon,country_code,location_label,metadata")
            .is("lat", null).is("lon", null)
            .in("metadata->event_location->>level", ["administrative", "country"])
            .gt("occurred_at", new Date(now - CONFLICT_RETENTION_MS).toISOString()).lte("occurred_at", new Date(now).toISOString()))
            .order("occurred_at", { ascending: false }).order("id").limit(CAP).abortSignal(AbortSignal.timeout(3000));
        return error ? null : data;
    } catch { return null; }
}

export function summarizeRegionalIntelligence(rows, now) {
    const periods = { 24: { global: emptyCounts() }, 48: { global: emptyCounts() }, 72: { global: emptyCounts() } };
    const seenIds = new Set();
    const seenTitles = new Map();
    for (const candidate of rows) {
        const row = filterCyberReport(candidate);
        if (!row) continue;
        const time = Date.parse(row.published_at || "");
        if (!Number.isFinite(time) || time > now || time <= now - CONFLICT_RETENTION_MS) continue;
        const title = String(row.title || "").normalize("NFKC").toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
        if (!title) continue;
        const code = String(row.country || "").trim().toLowerCase();
        const key = code + "|" + title;
        if (row.id) {
            if (seenIds.has(row.id)) continue;
            seenIds.add(row.id);
        } else {
            if (Math.abs(time - (seenTitles.get(key) ?? Infinity)) <= 12 * 3600_000) continue;
            seenTitles.set(key, time);
        }
        const { scopes, basis } = !row.country && (classifyCyberRelevance(row).cyber || Object.hasOwn(row, 'incident_policy'))
            ? { scopes: [], basis: 'unresolved' } : getReportScopes(row);
        const publishedAt = new Date(time).toISOString();
        const topic = summarizeIntelligenceTopic(row.title);
        const strategic = isStrategicIntelligence(topic) || isStrategicIntelligence(row.category);
        const coordinates = row.lat != null && row.lon != null && (Number(row.lat) !== 0 || Number(row.lon) !== 0)
            && Math.abs(Number(row.lat)) <= 90 && Math.abs(Number(row.lon)) <= 180;
        for (const hours of [24, 48, 72]) {
            if (time <= now - hours * 3600_000) continue;
            for (const scope of ["global", ...scopes]) {
                const counts = periods[hours][scope] ||= emptyCounts();
                counts.reports++;
                if (!counts.latestPublishedAt || publishedAt > counts.latestPublishedAt) counts.latestPublishedAt = publishedAt;
                if (strategic) counts.strategic++;
                if (!coordinates) {
                    if (basis === "country" && row.location_level !== "administrative") counts.countryLevel++;
                    else if (basis === "country" && row.location_level === "administrative") counts.regionLevel++;
                    else if (basis === "region") counts.regionLevel++;
                    else if (basis === "subject") counts.subjectContext++;
                    else counts.unresolved++;
                }
            }
        }
    }
    return periods;
}

async function readCollectionState(db, now) {
    try {
        const { data, error } = await db.from("stratops_conflict_health")
            .select("state,completed_at,stale_at").eq("singleton", true)
            .abortSignal(AbortSignal.timeout(3000)).maybeSingle();
        const completedAt = Date.parse(data?.completed_at);
        const staleAt = Date.parse(data?.stale_at);
        if (error || !Number.isFinite(completedAt) || !Number.isFinite(staleAt) || completedAt > now) return "unknown";
        if (staleAt <= now) return "delayed";
        if (data.state === "success") return "available";
        if (data.state === "partial") return "partial";
        if (data.state === "failed") return "unavailable";
    } catch {
        // The summary stays readable while the monitoring migration is being installed.
    }
    return "unknown";
}

export function createRegionalIntelligenceSummary({ getSupabase, clock = Date.now }) {
    let cached;
    let expiresAt = 0;
    let retryAfter = 0;
    let inFlight;
    return async (_req, res) => {
        try {
            const now = clock();
            if (retryAfter > now) return res.status(503).json({ state: "unavailable" });
            if (expiresAt <= now) {
                inFlight ||= (async () => {
                    const db = getSupabase();
                    const { data, error } = await db.from("conflict_feed_items")
                        .select("id,title,summary,country,region,published_at,fetched_at,category,lat,lon,source_id,source_name,source_type,url,raw,location_level:raw->_event_location->>level,incident_policy:raw->>_incident_geography_policy")
                        .eq("is_conflict_relevant", true)
                        .gt("published_at", new Date(now - CONFLICT_RETENTION_MS).toISOString())
                        .lte("published_at", new Date(now).toISOString())
                        .order("published_at", { ascending: false }).order("id").limit(CAP);
                    if (error) throw error;
                    const latestCollection = data.reduce((latest, row) => {
                        const fetched = Date.parse(row.fetched_at || "");
                        return fetched <= now && fetched > latest ? fetched : latest;
                    }, 0);
                    const [collectionState, events] = await Promise.all([readCollectionState(db, now), readNonPointEvents(db, now)]);
                    cached = { asOf: new Date(now).toISOString(), limited: data.length >= CAP, collectionState,
                        areaReports: listRegionalAreaReports(data, events || [], now), areaReportsPartial: !events || events.length >= CAP,
                        latestStoredFetchAt: latestCollection ? new Date(latestCollection).toISOString() : null,
                        periods: summarizeRegionalIntelligence(data.map(row => row.incident_policy === INCIDENT_GEOGRAPHY_POLICY || classifyCyberRelevance(row).verdict === 'relevant'
                            ? row : { ...row, country: null, region: null, lat: null, lon: null }), now) };
                    expiresAt = now + CACHE_MS;
                })().catch((error) => {
                    retryAfter = clock() + ERROR_RETRY_MS;
                    throw error;
                }).finally(() => { inFlight = null; });
                await inFlight;
            }
            res.setHeader("Cache-Control", "public, max-age=60");
            return res.json(cached);
        } catch {
            return res.status(503).json({ state: "unavailable" });
        }
    };
}
