import { INCIDENT_GEOGRAPHY_POLICY, isPublicNewsReport } from "../../shared/event-location-policy.js";
import { createHash } from 'node:crypto';
import { CYBER_RELEVANCE_VERSION, isRecoverableCyberMisclassification } from "../../shared/cyber-relevance.js";
import { enrichConflictItem } from "./conflict-filter.js";
import { upsertConflictFeedItems } from "./conflict-supabase-writer.js";
import { getIntelligenceGeographyVersion } from "./offline-intelligence-geography.js";
import { classifyConflictReport, normalizeConflictFeedItemForStorage, normalizeEventRowForStorage, safeDate } from "./intelligence-normalizer.js";

export async function repairIncidentBySource(db, { sourceUrl, eventId, sourceEvidence, apply = false }) {
    const source = new URL(sourceUrl);
    if (source.protocol !== "https:" || source.username || source.password ||
        !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(eventId || "")) {
        throw new Error("Specify one HTTPS source URL and its event UUID");
    }
    const [events, reports] = await Promise.all([
        readRows(db.from("events").select("*").eq("id", eventId).eq("source_url", source.href).limit(1)),
        readRows(db.from("conflict_feed_items").select("*").eq("url", source.href).limit(2)),
    ]);
    const event = events[0], report = reports[0];
    if (!event || !isPublicNewsReport(event) || reports.length > 1 ||
        event.manual_override || event.manual_corrected || event.metadata?.manual_override || event.metadata?.manualOverride ||
        event.metadata?.trusted_manual_override || event.metadata?.trustedManualOverride) {
        throw new Error("The source must identify one eligible public event without manual overrides or duplicate feed rows");
    }
    const input = { ...event, ...(report && { raw: report.raw, summary: report.summary || event.summary }),
        ...(sourceEvidence && { original_source_content: sourceEvidence }) };
    const normalized = normalizeEventRowForStorage(input);
    const location = normalized?.metadata?.event_location;
    if (!location?.country || !normalized.metadata.incident_classification ||
        normalized.metadata.normalization.incident_disposition !== "reported_incident") {
        throw new Error("The available evidence did not establish a reported strike with affected-country geography");
    }
    const normalizedReport = report && normalizeConflictFeedItemForStorage({ ...report,
        ...(sourceEvidence && { original_source_content: sourceEvidence }) });
    if (report && normalizedReport?.raw?._incident_classification?.method !== normalized.metadata.incident_classification.method) {
        throw new Error("The event and its retained article do not resolve to the same attack method");
    }
    // Keep stored media, source associations, identity, history and corroboration intact.
    const patch = { lat: normalized.lat, lon: normalized.lon, location_label: normalized.location_label,
        country_code: normalized.country_code, category: normalized.category, subcategory: normalized.subcategory,
        weapon_type: normalized.weapon_type, metadata: {
            ...event.metadata, event_location: location, incident_classification: normalized.metadata.incident_classification,
            ...(sourceEvidence && { reviewed_incident_source_excerpt: sourceEvidence }),
            normalization: { ...event.metadata?.normalization, ...normalized.metadata.normalization },
        } };
    const result = { apply, eventId, reportId: report?.id || null, sourceUrl: source.href,
        before: { category: event.category, weapon: event.weapon_type, location: event.location_label },
        after: { category: patch.category, method: patch.weapon_type, location: patch.location_label, level: location.level } };
    if (!apply) return result;
    if (report) {
        const keys = ["_event_location", "_incident_geography_policy", "_geography_version", "_geography_resolution", "_incident_classification"];
        const raw = { ...report.raw, ...Object.fromEntries(keys.map(key => [key, normalizedReport.raw[key] ?? null])) };
        // Preserve the bounded reviewed passage so a later feed upsert can use the same affected-site evidence.
        if (sourceEvidence) raw._reviewed_incident_source_excerpt = sourceEvidence;
        let write = db.from("conflict_feed_items").update({ category: normalizedReport.category, country: normalizedReport.country,
            region: normalizedReport.region, lat: normalizedReport.lat, lon: normalizedReport.lon, raw })
            .eq("id", report.id).eq("url", source.href);
        if (report.fetched_at) write = write.eq("fetched_at", report.fetched_at);
        if ((await readRows(write.select("id"))).length !== 1) throw new Error("The retained source changed during repair; preview again");
    }
    let write = db.from("events").update(patch).eq("id", eventId).eq("source_url", source.href).eq("title", event.title);
    for (const key of ["lat", "lon", "category", "weapon_type", "location_label"]) {
        write = event[key] == null ? write.is(key, null) : write.eq(key, event[key]);
    }
    if ((await readRows(write.select("id"))).length !== 1) throw new Error("The event changed during repair; preview again");
    return result;
}

const BATCH = 24;
const DELIVERY_REVIEW = `${INCIDENT_GEOGRAPHY_POLICY}-delivery-1`;
const LEGACY_PARSERS = ["rss", "telegram", "x-search", "reddit", "main"];
const NO_LEGACY_POINT = "raw_payload->stratops_location->normalization->>map_eligible.eq.false,raw_payload->metadata->normalization->>map_eligible.eq.false";
const retryByDatabase = new WeakMap();

function unreviewed(path, version) {
    return `${path}.is.null,${path}.neq.${version}`;
}

async function readRows(query) {
    const { data, error } = await query.abortSignal(AbortSignal.timeout(8000));
    if (error) throw error;
    return data || [];
}

async function assertSaved(query) {
    const { error } = await query.abortSignal(AbortSignal.timeout(8000));
    if (error) throw error;
}

function toLegacyReport(row) {
    try {
        const url = new URL(row.url);
        if (url.protocol !== "https:" || url.username || url.password) return null;
        return {
            source_id: "legacy-" + row.parser,
            source_name: row.source_name, source_type: row.source_type,
            title: row.raw_title, summary: row.raw_text, url: url.href, guid: row.external_id,
            published_at: safeDate(row.published_at), fetched_at: safeDate(row.created_at),
            raw: { _recovered_evidence_id: row.id, allowPublicUrl: row.parser === "rss" },
        };
    } catch {
        return null;
    }
}

export async function reconcileIntelligenceGeography(db, { now = Date.now(), authorizeLegacy, logger = console, dryRun = false, batchSize = BATCH } = {}) {
    const version = getIntelligenceGeographyVersion();
    if (!version) return { available: false };
    const evidenceReview = createHash('sha256').update(`${version}:${DELIVERY_REVIEW}`).digest('hex').slice(0, 16);
    const results = { available: true, policy: DELIVERY_REVIEW, reports: 0, evidence: 0, events: 0, recovered: 0, failed: [], deferred: [] };
    const retries = retryByDatabase.get(db) || new Map();
    retryByDatabase.set(db, retries);
    const run = async (stage, work) => {
        const last = retries.get(stage);
        if (last?.next > now) { results.deferred.push(stage); return; }
        try {
            results[stage] = await work();
            retries.delete(stage);
        }
        catch (error) {
            const failures = (last?.failures || 0) + 1;
            retries.set(stage, { failures, next: now + Math.min(6 * 60, 15 * 2 ** Math.min(5, failures - 1)) * 60_000 });
            results.failed.push(stage);
            logger.warn?.("[intelligence] Geography reconciliation incomplete", stage, error?.code || "worker_error");
        }
    };

    await run("reports", async () => {
        const rows = await readRows(db.from("conflict_feed_items").select("*")
            .or(unreviewed("raw->>_incident_delivery_review", DELIVERY_REVIEW))
            .order("published_at", { ascending: false, nullsFirst: false }).order("id").limit(batchSize));
        let reviewed = 0;
        for (const row of rows) {
            const misclassified = isRecoverableCyberMisclassification(row);
            const classification = classifyConflictReport(row);
            const recovery = !row.is_conflict_relevant && !row.raw?._context_only &&
                ((misclassified && classification.eventEligible) || (classification.eventEligible && enrichConflictItem(row).is_conflict_relevant));
            const reviewedCategory = classification.category;
            const restored = { ...row, ...(recovery && { is_conflict_relevant: true }),
                category: recovery || /^(?:military|general|strike|air_activity|naval_activity|ground_activity)$/i.test(row.category || '')
                    ? reviewedCategory : row.category };
            const item = normalizeConflictFeedItemForStorage(restored);
            if (item.raw?._event_location?.method === 'resolver_unavailable') continue;
            if (!dryRun) {
                let write = db.from('conflict_feed_items').update({ lat: item.lat, lon: item.lon,
                    country: item.country, region: item.region, category: item.category,
                    ...(recovery && item.is_conflict_relevant && { is_conflict_relevant: true }),
                    raw: { ...row.raw, _incident_delivery_review: DELIVERY_REVIEW,
                        _incident_classification: item.raw._incident_classification || null,
                        ...(recovery && misclassified && { cyber_relevance: { version: CYBER_RELEVANCE_VERSION, verdict: 'outside-domain', reason: null } }),
                        _incident_geography_policy: INCIDENT_GEOGRAPHY_POLICY, _geography_version: version,
                        _geography_resolution: item.raw._geography_resolution || null,
                        _geography_provenance: item.raw._geography_provenance || null, _event_location: item.raw._event_location,
                    } }).eq('id', row.id);
                if (row.fetched_at) write = write.eq('fetched_at', row.fetched_at);
                await assertSaved(write);
            }
            reviewed++;
            if (recovery && item.is_conflict_relevant) results.recovered++;
        }
        return reviewed;
    });

    if (authorizeLegacy && !dryRun) await run("evidence", async () => {
        const rows = await readRows(db.from("raw_items")
            .select("id,source_name,source_type,parser,external_id,url,raw_title,raw_text,raw_payload,published_at,created_at")
            .in("parser", LEGACY_PARSERS)
            .or(NO_LEGACY_POINT)
            .or(unreviewed("raw_payload->>_geography_version", evidenceReview))
            .order("published_at", { ascending: false, nullsFirst: false }).order("id").limit(BATCH));
        const reports = [];
        for (const row of rows) {
            const candidate = toLegacyReport(row);
            if (!candidate?.published_at || !await authorizeLegacy(row.source_name)) continue;
            const report = enrichConflictItem(candidate);
            if (report.is_conflict_relevant || classifyConflictReport(report).eventEligible) {
                reports.push({ ...report, is_conflict_relevant: true });
            }
        }
        if (reports.length && !(await upsertConflictFeedItems(reports, { db, now })).ok) {
            throw Error("Legacy intelligence could not be saved");
        }
        if (rows.length) await assertSaved(db.rpc("stratops_mark_intelligence_geo_review", {
            p_ids: rows.map(row => row.id), p_version: evidenceReview,
        }));
        return reports.length;
    });

    await run("events", async () => {
        const rows = await readRows(db.from("events")
            .select("id, title, summary, category, report_type, occurred_at, published_at, source_name, source_url, country_code, location_label, metadata, lat, lon, dedupe_key")
            .or('report_type.in.(news,osint,conflict,reddit,strike),source_name.eq.GDELT,metadata->>intelligence_pipeline.eq.conflict,dedupe_key.like.conflict-feed:*,metadata->normalization->>geography_reconciled_version.in.(incident-v2,incident-v3)')
            .or(unreviewed("metadata->normalization->>incident_delivery_review", DELIVERY_REVIEW))
            .order("occurred_at", { ascending: false }).order("id").limit(batchSize));
        let reviewed = 0;
        for (const row of rows) {
            if (!isPublicNewsReport(row)) continue;
            const { data, error } = row.source_url ? await db.from('conflict_feed_items').select('title,summary,raw,source_id,source_type,published_at')
                .eq('url', row.source_url).limit(1).abortSignal(AbortSignal.timeout(8000)) : { data: [] };
            if (error) throw error;
            const evidence = data?.[0];
            const source = { ...row, ...evidence, title: row.title || evidence?.title,
                summary: row.summary || evidence?.summary,
                raw: evidence && { ...evidence.raw, summary: evidence.summary, title: evidence.title } };
            const recovered = isRecoverableCyberMisclassification(source);
            if (recovered && source.category === 'cyber') source.category = classifyConflictReport(source).category;
            const event = normalizeEventRowForStorage(source);
            if (event?.metadata.normalization.location_method === 'resolver_unavailable') continue;
            const normalization = event?.metadata.normalization || row.metadata?.normalization;
            const patch = {
                metadata: { ...row.metadata, ...(event && { event_location: event.metadata.event_location, event_quality: event.metadata.event_quality,
                    incident_classification: event.metadata.incident_classification || null }),
                    ...(recovered && { cyber_relevance: { version: CYBER_RELEVANCE_VERSION, verdict: 'outside-domain', reason: null } }), normalization: {
                    ...normalization, geography_reconciled_version: INCIDENT_GEOGRAPHY_POLICY, incident_delivery_review: DELIVERY_REVIEW, retained_in_feed: true,
                } },
                ...(event && { lat: event.lat, lon: event.lon, location_label: event.location_label, country_code: event.country_code }),
                ...(event && { category: event.category, subcategory: event.subcategory, weapon_type: event.weapon_type }),
            };
            if (!dryRun) {
                let write = db.from('events').update(patch).eq('id', row.id).eq('title', row.title);
                if (row.summary != null) write = write.eq('summary', row.summary);
                await assertSaved(write);
            }
            reviewed++;
        }
        return reviewed;
    });
    return results;
}
