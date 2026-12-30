import { CONFLICT_RETENTION_MS } from "../../shared/conflict-retention.js";
import { getLocationLevel, readEventLocation } from "../../shared/event-location-policy.js";
import { enrichConflictItem } from "./conflict-filter.js";
import { upsertConflictFeedItems } from "./conflict-supabase-writer.js";
import { getIntelligenceGeographyVersion } from "./offline-intelligence-geography.js";
import { classifyConflictReport, normalizeEventRowForStorage, safeDate } from "./intelligence-normalizer.js";

const BATCH = 24;
const LEGACY_PARSERS = ["rss", "telegram", "x-search", "reddit", "main"];
const NO_LEGACY_POINT = "raw_payload->stratops_location->normalization->>map_eligible.eq.false,raw_payload->metadata->normalization->>map_eligible.eq.false";
const RANKS = { unresolved: 0, country: 1, administrative: 2, city: 3, exact: 4 };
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

export async function reconcileIntelligenceGeography(db, { now = Date.now(), authorizeLegacy, logger = console } = {}) {
    const version = getIntelligenceGeographyVersion();
    if (!version) return { available: false };
    const cutoff = new Date(now - CONFLICT_RETENTION_MS).toISOString();
    const results = { available: true, reports: 0, evidence: 0, events: 0, failed: [], deferred: [] };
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
        // The existing promotion loop owns the current 72-hour window. Older retained
        // reports receive geography only and keep their original dates and lifetime.
        const rows = await readRows(db.from("conflict_feed_items").select("*")
            .eq("is_conflict_relevant", true).is("lat", null)
            .or(`published_at.lte.${cutoff},published_at.is.null`)
            .or(unreviewed("raw->>_geography_version", version))
            .order("published_at", { ascending: false, nullsFirst: false }).order("id").limit(BATCH));
        if (!rows.length) return 0;
        const update = await upsertConflictFeedItems(rows, { db, now });
        if (!update.ok) throw Error("Stored report geography could not be updated");
        return update.updated_count;
    });

    if (authorizeLegacy) await run("evidence", async () => {
        const rows = await readRows(db.from("raw_items")
            .select("id,source_name,source_type,parser,external_id,url,raw_title,raw_text,raw_payload,published_at,created_at")
            .in("parser", LEGACY_PARSERS)
            .or(NO_LEGACY_POINT)
            .or(unreviewed("raw_payload->>_geography_version", version))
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
            p_ids: rows.map(row => row.id), p_version: version,
        }));
        return reports.length;
    });

    await run("events", async () => {
        const rows = await readRows(db.from("events")
            .select("id, title, summary, category, report_type, occurred_at, source_name, source_url, country_code, location_label, metadata")
            .is("lat", null).is("lon", null)
            .or(unreviewed("metadata->normalization->>geography_reconciled_version", version))
            .order("occurred_at", { ascending: false }).order("id").limit(BATCH));
        let resolved = 0;
        for (const row of rows) {
            const event = normalizeEventRowForStorage(row);
            if (event.metadata.normalization.location_method === "resolver_unavailable") continue;
            const oldLocation = readEventLocation(row);
            const newLocation = readEventLocation(event);
            const improved = RANKS[getLocationLevel(newLocation)] > RANKS[getLocationLevel(oldLocation)];
            const selected = improved ? event : row;
            const patch = {
                metadata: { ...selected.metadata, normalization: {
                    ...selected.metadata?.normalization, geography_reconciled_version: version, retained_in_feed: true,
                } },
                ...(improved && { lat: event.lat, lon: event.lon, location_label: event.location_label, country_code: event.country_code }),
            };
            await assertSaved(db.from("events").update(patch).eq("id", row.id).is("lat", null).is("lon", null));
            if (improved && event.lat != null) resolved++;
        }
        return resolved;
    });
    return results;
}
