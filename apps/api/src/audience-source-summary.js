import { readFileSync } from "node:fs";
import { SOURCE_REJECTION_LABELS } from "../../shared/source-coverage-metrics.js";
import { readResearchSnapshots } from "./research-snapshots.js";
import { getReportRegionCountries } from "../../shared/regional-intelligence.js";
import { COLLECTION_FAILURE_STAGES, safeCollectionFailureMessage } from "../../shared/collection-failure-details.js";
import { collectionHold, publicSourceUrl, readManagedSourceRegistry, SOURCE_LIMIT, sourceKey, sourceUrlKey } from "../../shared/managed-source-registry.js";

const TTL_MS = 5 * 60_000;
const HOUR = 3_600_000;
const REPORT_LIMIT = 1000;
const INVENTORY_LIMIT = SOURCE_LIMIT;
const WORKER_BODY_LIMIT = 4 * 1024 * 1024;
const reviewedCandidates = JSON.parse(readFileSync(new URL("./conflict-source-review-2026-12-31.json", import.meta.url), "utf8"))
    .map(candidate => ({ ...candidate, enabled: false }));
const failures = new Set(["quota_hold", "rate_limit", "access_denied", "unavailable_configuration", "endpoint_unavailable", "storage",
    "not_acceptable", "unprocessable_request", "timeout", "tls", "http", "parse", "network", "unclassified",
    "quota_configuration", "quota_storage", "local_io", "worker_error", "normalization"]);
const outcomes = new Set(["fetched", "empty", "completed", "cached", "failed", "cooldown"]);
const label = (value) => typeof value === "string" && /^[\p{L}\p{N} ._&()/'’-]{1,100}$/u.test(value) &&
    !value.includes("//") ? value : null;
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
const date = (value) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const trackerStates = new Set(["DISABLED", "HEALTHY", "DEGRADED", "BACKOFF", "UNAVAILABLE"]);
const trackerFailureReasons = new Set(["access_denied", "rate_limit", "http", "invalid_response", "collection_failure"]);
const trackerDisabledReasons = new Set(["DISABLED_BY_CONFIG", "INVALID_ACCESS_CONFIGURATION", "MISSING_CREDENTIALS"]);
const trackerScopes = new Set(["receiver-dependent worldwide", "static identity only; no positions",
    "identity enrichment; no guaranteed live coverage", "configured subscription bounding boxes", "Finnish/Baltic receiver coverage",
    "Norwegian public AIS coverage", "Norwegian maritime coverage"]);

export function sanitizeTrackerDiagnostics(snapshot) {
    if (!snapshot) return null;
    return Object.fromEntries(["aircraft", "naval"].flatMap((domain) => {
        const tracker = snapshot[domain];
        if (typeof tracker?.enabled !== "boolean" || !Array.isArray(tracker.providers)) return [];
        const cycle = tracker.last_cycle;
        const providers = tracker.providers.slice(0, 32).flatMap((entry) => {
            if (typeof entry?.id !== "string" || !/^[a-z0-9_-]{1,32}$/.test(entry.id) || !trackerStates.has(entry.status)) return [];
            const http = entry.last_status_code;
            const disabledReason = trackerDisabledReasons.has(entry.disabled_reason) ? entry.disabled_reason : null;
            return [{ id: entry.id, enabled: entry.enabled === true, status: entry.status, disabledReason,
                scope: trackerScopes.has(entry.scope) ? entry.scope : "Coverage depends on the provider and authorized account",
                lastAttemptAt: date(entry.last_attempt_at), lastSuccessAt: date(entry.last_success_at),
                lastFailureAt: date(entry.last_failure_at), nextRetryAt: date(entry.next_retry_at),
                lastFailureReason: trackerFailureReasons.has(entry.last_failure_reason) ? entry.last_failure_reason : null,
                auth: disabledReason === "MISSING_CREDENTIALS" ? "Missing credentials" : [401, 403].includes(http) ? "Access denied"
                    : http === 200 ? "Last collection accepted" : "Unverified",
                rateLimited: http === 429, observations: count(entry.last_observation_count),
                latestObservationAt: date(entry.latest_observation_at),
                freshness: ["recent", "stale"].includes(entry.freshness) ? entry.freshness : "unknown" }];
        });
        return [[domain, { enabled: tracker.enabled, providers, cycle: cycle ? { completedAt: date(cycle.completed_at),
            failed: cycle.failed === true, raw: count(cycle.raw), accepted: count(cycle.accepted), delivered: count(cycle.upserted_tracks) } : null }]];
    }));
}
function publicSourceEndpoint(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password ? url.origin + url.pathname : null;
    } catch { return null; }
}
function publicReuseDocumentation(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password &&
            ![...url.searchParams.keys()].some(name => /key|token|secret|auth|pass|sig/i.test(name)) ? url.href : null;
    } catch { return null; }
}
const key = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const regionNames = new Map(Object.entries({
    global: "Global", worldwide: "Global", world: "Global", middleeast: "Middle East",
    mideast: "Middle East", middleeastandgulf: "Middle East & Gulf", southasia: "South Asia",
    southernasia: "South Asia", southeastasia: "Southeast Asia", southeasternasia: "Southeast Asia",
    eastasia: "East Asia", easternasia: "East Asia", centralasia: "Central Asia", northamerica: "North America",
    latinamerica: "Latin America", southamerica: "South America", oceania: "Oceania",
    asiapacific: "Asia-Pacific", asiaindopacific: "Asia-Pacific", indopacific: "Indo-Pacific",
}));
const metricFields = ["fetched", "parsed", "evaluated", "duplicates", "rejected", "accepted", "stored", "expired", "deferred", "mapEligible", "intelWire"];

function regionName(value) {
    const valid = label(value);
    if (!valid) return null;
    return regionNames.get(key(valid)) || valid.toLowerCase().replace(/[-_]+/g, " ").replace(/\b[a-z]/g, letter => letter.toUpperCase());
}

export async function readWorkerSnapshot(port, fetchImpl) {
    if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return null;
    const response = await fetchImpl(`http://127.0.0.1:${port}/diagnostics/health`, {
        signal: AbortSignal.timeout(3000), redirect: "error",
    });
    if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("application/json")) return null;
    const parts = [];
    let bytes = 0;
    for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > WORKER_BODY_LIMIT) return null;
        parts.push(chunk);
    }
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

async function readRows(query) {
    const { data, error } = await query.abortSignal(AbortSignal.timeout(4000));
    return !error && Array.isArray(data) ? data : null;
}

function sourceRows(inventory, worker, reports, now) {
    const windows = [24, 48, 72];
    const sharedIds = new Set();
    const seenPublishers = new Set();
    for (const source of inventory) {
        if (source.job !== "conflict") continue;
        const articleId = label(source.articleSourceId) || label(source.id);
        if (!articleId) continue;
        if (source.sharedArticleId || seenPublishers.has(articleId)) sharedIds.add(articleId);
        seenPublishers.add(articleId);
    }
    const complete = hours => reports && (reports.length < REPORT_LIMIT ||
        Date.parse(reports.at(-1).published_at) <= now - hours * HOUR);
    const bySource = new Map();
    for (const row of reports || []) {
        if (!row.source_id) continue;
        const counts = bySource.get(row.source_id) || { 24: 0, 48: 0, 72: 0 };
        const publishedAt = Date.parse(row.published_at);
        for (const hours of windows) if (publishedAt > now - hours * HOUR) counts[hours]++;
        bySource.set(row.source_id, counts);
    }
    return inventory.slice(0, INVENTORY_LIMIT).flatMap((source) => {
        const publisher = source.configuration ? String(source.publisher || "").slice(0, 100) : label(source.publisher);
        const id = source.configuration ? String(source.id || "").slice(0, 100) : label(source.id);
        if (!publisher || !id) return [];
        const operations = worker?.service?.sourceHealth?.[source.job];
        const candidates = Array.isArray(operations) ? operations.filter(operation => operation.provider === id &&
            (!source.type || !operation.operation || operation.operation === source.type) &&
            (!source.scope || !operation.scope || regionName(operation.scope) === regionName(source.scope))) : [];
        candidates.sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
        const latest = candidates[0];
        const lastSuccessAt = date(latest?.lastSuccessAt);
        const lastFailureAt = date(latest?.lastFailureAt);
        const outcome = outcomes.has(latest?.outcome) ? latest.outcome : null;
        const observedAt = date(latest?.observedAt);
        const freshness = !lastSuccessAt ? "unknown" : now - Date.parse(lastSuccessAt) <= 24 * HOUR ? "within 24h" : "older than 24h";
        const configured = typeof source.activation?.configured === "boolean" ? source.activation.configured : null;
        const usageApproved = typeof source.activation?.approved === "boolean" ? source.activation.approved : null;
        const requestedEnabled = typeof source.activation?.requested === "boolean" ? source.activation.requested : null;
        const availability = !source.enabled ?
            requestedEnabled && usageApproved === false ? "approval required" :
                requestedEnabled && configured === false ? "not configured" : "disabled" : !observedAt ? "unobserved" :
            now - Date.parse(observedAt) > 24 * HOUR ? "stale" :
            (outcome === "failed" || outcome === "cooldown") && latest?.lastFailure === "unavailable_configuration" ? "not configured" :
            (outcome === "failed" || outcome === "cooldown") && latest?.lastFailure === "access_denied" ? "restricted" :
            outcome === "failed" || outcome === "cooldown" ? outcome :
            lastSuccessAt && freshness === "within 24h" ? "healthy" : "unconfirmed";
        const articleSourceId = source.job === "conflict" ? label(source.articleSourceId) || id : null;
        const shared = Boolean(source.sharedArticleId || sharedIds.has(articleSourceId));
        const reportCounts = bySource.get(articleSourceId);
        const reports72h = articleSourceId && !shared && complete(72) ? reportCounts?.[72] ?? 0 : null;
        const productivity = !source.enabled || reports72h == null ? null :
            reports72h > 0 ? "productive" : availability === "healthy" ? "healthy without retained reports" : null;
        return [{ id, publisher, publisherKey: label(source.publisherKey) || key(publisher) || id, job: label(source.job),
            region: regionName(source.scope || latest?.scope),
            category: label(source.category), type: label(source.type),
            endpoint: publicSourceEndpoint(source.endpoint),
            reuseDocumentation: publicReuseDocumentation(source.reuseDocumentation),
            ...(source.configuration || {}),
            latestPublication: date(latest?.latestPublication),
            ...(source.job === "conflict" && source.sourceControl && { sourceControl: {
                manageable: source.sourceControl.manageable === true,
                testable: source.sourceControl.testable === true,
                requiresProbe: source.sourceControl.requiresProbe === true,
                probeReady: source.sourceControl.probeReady === true,
            } }),
            disabledReason: source.enabled === false ? source.configuration?.disabledReason || label(source.disabledReason) : null,
            enabled: source.enabled === true, configured, usageApproved, requestedEnabled, freshness, availability, productivity, observedAt, outcome, lastSuccessAt, lastFailureAt,
            lastFailure: failures.has(latest?.lastFailure) ? latest.lastFailure : null,
            lastFailureStage: COLLECTION_FAILURE_STAGES.has(latest?.lastFailureStage) ? latest.lastFailureStage : null,
            lastFailureMessage: safeCollectionFailureMessage(latest?.lastFailureMessage),
            download: ["fetched", "shared"].includes(latest?.download) ? latest.download : null,
            lastDownloadAt: date(latest?.lastDownloadAt),
            httpStatus: count(latest?.lastFailureHttpStatus),
            dependencyStatus: count(latest?.lastFailureDependencyStatus),
            ...Object.fromEntries(windows.map(hours => [`reports${hours}h`, articleSourceId && !shared && complete(hours) ? reportCounts?.[hours] ?? 0 : null])),
            publisherReports: shared && sharedIds.has(articleSourceId) ?
                Object.fromEntries(windows.map(hours => [hours, complete(hours) ? reportCounts?.[hours] ?? 0 : null])) : null,
            publicationWindows: Object.fromEntries(windows.map(hours => [hours, count(latest?.windows?.[hours])])),
            rejectionReasons: Object.entries(SOURCE_REJECTION_LABELS).flatMap(([key, reason]) =>
                count(latest?.rejections?.[key]) > 0 ? [{ reason, count: latest.rejections[key] }] : []),
            sharedArticleId: shared, reused: latest?.reused === true,
            cycleCounts: Object.fromEntries(metricFields.map(field => [field,
                shared && ["stored", "intelWire"].includes(field) ? null : count(latest?.counts?.[field])])),
            invalidItems: count(latest?.invalidItems), relevanceRejected: count(latest?.relevanceRejected) }];
    });
}

function mergeManagementInventory(inventory, databaseRows, managed) {
    const entries = new Map();
    const names = new Set();
    const urls = new Set();
    for (const row of inventory) {
        entries.set(sourceKey(row), row);
        names.add(key(row.publisher));
        const url = sourceUrlKey(row.publicEndpoint);
        if (url) urls.add(url);
    }
    for (const row of databaseRows || []) {
        if (!names.has(key(row.source_name))) {
            const entry = { job: "general", id: row.source_key || row.source_name, publisher: row.source_name,
                name: row.source_name, type: row.source_type, enabled: row.enabled === true, origin: "database adapter",
                category: row.category_default };
            entries.set(sourceKey(entry), entry);
        }
    }
    for (const row of reviewedCandidates) {
        if (!urls.has(sourceUrlKey(row.endpoint))) entries.set(`conflict/${row.id}`, {
            job: "conflict", id: row.id, publisher: row.publisher, name: row.publisher, scope: row.region,
            publicEndpoint: row.endpoint, type: "candidate", enabled: false, origin: "review",
            permission: row.permission === "restricted" ? "restricted" : "unconfirmed",
            reuseDocumentation: row.evidence, notes: row.reason, disabledReason: row.reason,
        });
    }
    for (const patch of managed.rows) {
        const id = sourceKey(patch);
        const before = entries.get(id);
        if (!before && patch.runtimeMode !== "managed") continue;
        entries.set(id, {
            ...before, ...patch, enabled: patch.runtimeMode === "managed" ? patch.enabled === true && !collectionHold(patch) :
                before?.sourceControl?.manageable && typeof patch.enabled === "boolean" ? patch.enabled : before?.enabled,
            scope: patch.region || before?.scope, publicEndpoint: patch.endpoint ?? before?.publicEndpoint,
            disabledReason: patch.runtimeMode === "managed" ? collectionHold(patch) || "Disabled by an administrator" : before?.disabledReason,
            origin: "database",
        });
    }
    return [...entries.values()].map(row => ({ ...row, configuration: {
        name: row.name || row.publisher, family: row.family || null, country: row.country || null, language: row.language || null,
        category: row.category || null,
        endpoint: publicSourceUrl(row.publicEndpoint), origin: row.origin || "static",
        permission: row.permission || (row.activation?.approved === false ? "unconfirmed" : row.contextReuseHold ?
            "unconfirmed" : row.enabled ? "existing integration" : "unconfirmed"),
        reuseDocumentation: publicReuseDocumentation(row.reuseDocumentation), attributionRequirements: row.attributionRequirements || null,
        validation: row.validation || null, lastTest: row.lastTest || null,
        validationStatus: row.lastTest?.ok === false ? "Connection failed" : row.validation?.ok ? "Validated" : row.validation ?
            "Connection failed" : row.sourceControl?.probeReady ? "Validated" : row.enabled ? "Existing integration" : "Awaiting validation",
        contextOnly: row.runtimeMode === "managed" || row.contextOnly === true,
        mapEligible: row.runtimeMode === "managed" ? false : row.mapEligible ?? null,
        official: row.official ?? null, interval: row.runtimeMode === "managed" ? "At most once per hour" : row.interval || null,
        notes: row.notes || null, disabledReason: row.disabledReason, articlePath: row.articlePath || null,
        canManageEndpoint: row.canManageEndpoint === true,
        runtimeMode: row.runtimeMode || (row.origin === "review" ? "managed" : "static"),
        editable: row.runtimeMode === "managed" || row.origin === "review" ? "Managed" : "Metadata only",
    } }));
}

export function createAudienceSourceSummary({ port = process.env.STRATOPS_ADMIN_WORKER_PORT || "", fetchImpl = fetch, clock = Date.now } = {}) {
    let cached;
    let pending;
    async function load(db) {
        const now = clock();
        const asOf = new Date(now).toISOString();
        const attempt = (fn) => Promise.resolve().then(fn).catch(() => null);
        const [worker, reports, usage, managed, research] = await Promise.all([
            attempt(() => readWorkerSnapshot(port, fetchImpl)),
            attempt(() => readRows(db.from("conflict_feed_items").select("source_id,published_at")
                .eq("is_conflict_relevant", true)
                .gt("published_at", new Date(now - 72 * HOUR).toISOString()).lte("published_at", asOf)
                .order("published_at", { ascending: false }).limit(REPORT_LIMIT))),
            attempt(() => readRows(db.from("copernicus_usage_daily")
                .select("catalog_requests_attempted,process_requests_attempted,estimated_processing_units")
                .eq("utc_date", asOf.slice(0, 10)).limit(1))),
            attempt(() => readManagedSourceRegistry(db)),
            attempt(() => readResearchSnapshots(db, { now })),
        ]);
        const workerInventory = Array.isArray(worker?.sourceInventory);
        const registry = workerInventory && !managed ? null : await attempt(() => readRows(db.from("source_registry")
            .select("source_key,source_name,source_type,category_default,enabled").order("source_name").limit(INVENTORY_LIMIT + 1)));
        const inventory = workerInventory ? worker.sourceInventory : (registry || []).map(row => ({
            job: "general", id: row.source_name, publisher: row.source_name, category: row.category_default,
            type: row.source_type, enabled: row.enabled === true,
        }));
        const combined = managed ? mergeManagementInventory(inventory, workerInventory ? registry : null, managed) : inventory;
        const sources = sourceRows(combined, worker, reports, now);
        if (managed) for (const row of sources) {
            row.registryStatus = row.permission === "restricted" ? "Permission restricted" :
                row.availability === "approval required" ? "Permission unconfirmed" :
                row.configured === false ? "Credentials required" :
                row.availability === "failed" || row.availability === "cooldown" || row.validationStatus === "Connection failed" ? "Connection failed" :
                row.enabled ? row.productivity === "healthy without retained reports" ? "Healthy without retained reports" : "Active" :
                row.runtimeMode === "managed" ? collectionHold(row, { fresh: true }) || "Ready to enable" :
                row.sourceControl?.requiresProbe && !row.sourceControl.probeReady ? "Awaiting validation" : "Disabled";
            row.fetched = row.cycleCounts.fetched;
            row.collectionMetrics = Object.entries(row.cycleCounts).filter(([, value]) => value != null)
                .map(([field, value]) => `${field} ${value}`).join(", ");
        }
        const coverage = new Map();
        const availability = {};
        const totals = { configured: 0, enabled: 0, disabled: 0, healthy: 0,
            publishers: new Set(sources.map(source => source.publisherKey)).size,
            pipelines: new Set(sources.map(source => source.job).filter(Boolean)).size };
        for (const source of sources) {
            const region = source.region || "Unspecified";
            const row = coverage.get(region) || {
                region, configured: 0, enabled: 0, healthy: 0, unhealthy: 0, reportSources: 0,
                reports24h: null, reports72h: null, fetched: null, retained: null, rejected: null, lastSuccessAt: null,
            };
            totals.configured++;
            availability[source.availability] = (availability[source.availability] || 0) + 1;
            row.configured++;
            if (source.enabled) { totals.enabled++; row.enabled++; } else totals.disabled++;
            if (source.availability === "healthy") { totals.healthy++; row.healthy++; }
            if (source.enabled && ["failed", "restricted", "cooldown", "not configured", "stale"].includes(source.availability)) row.unhealthy++;
            if (source.enabled) {
                for (const [field, value] of [["fetched", source.cycleCounts.fetched], ["retained", source.cycleCounts.intelWire],
                    ["rejected", source.cycleCounts.rejected]]) {
                    if (value != null) row[field] = (row[field] ?? 0) + value;
                }
            }
            if (source.lastSuccessAt && (!row.lastSuccessAt || source.lastSuccessAt > row.lastSuccessAt)) row.lastSuccessAt = source.lastSuccessAt;
            if (source.reports24h != null) row.reports24h = (row.reports24h ?? 0) + source.reports24h;
            if (source.reports72h != null) {
                row.reportSources++;
                row.reports72h = (row.reports72h ?? 0) + source.reports72h;
            }
            coverage.set(region, row);
        }
        const cycle = worker?.service?.jobs?.conflict?.coverage;
        const measuredFeeds = sources.filter(source => source.enabled && source.reports72h != null);
        const retainedSourceIds = new Set((reports || []).map(row => row.source_id).filter(Boolean));
        const complete72h = Boolean(reports && reports.length < REPORT_LIMIT);
        return { asOf, inventory: workerInventory ? "worker" : registry ? "database_registry" : "unavailable",
            inventoryLimited: combined.length !== sources.length || Boolean(managed && !registry),
            healthAvailable: Boolean(worker?.service?.sourceHealth),
            trackers: sanitizeTrackerDiagnostics(worker?.trackers),
            reportsAvailable: Boolean(reports), reportsLimited: reports?.length === REPORT_LIMIT,
            totals: workerInventory || registry ? totals : null, availability, coverage: [...coverage.values()], sources,
            reviewedCandidates: managed ? [] : reviewedCandidates,
            research,
            ...(managed && { revision: managed.revision, updatedAt: managed.updatedAt, sync: worker?.sourceRegistrySync || null }),
            productivity72h: {
                complete: complete72h,
                retainedSourceIds: reports ? retainedSourceIds.size : null,
                retainedReports: reports?.length ?? null,
                independentlyMeasuredEnabledFeeds: measuredFeeds.length,
                productiveEnabledFeeds: complete72h ? measuredFeeds.filter(source => source.reports72h > 0).length : null,
                healthyEnabledFeedsWithZeroReports: complete72h ? measuredFeeds.filter(source => source.availability === "healthy" && source.reports72h === 0).length : null,
            },
            conflictCycle: cycle ? { at: date(worker.service.jobs.conflict.completedAt),
                fetched: count(cycle.fetched), acceptedAfterDeduplication: count(cycle.acceptedAfterDeduplication),
                duplicateReports: count(cycle.duplicateReports),
                locationScopes: Object.entries(cycle.storedByScope || {}).flatMap(([scope, values]) =>
                    (scope === "global" || getReportRegionCountries(scope).size > 0) &&
                    count(values?.verifiedLocation) != null ? [{
                        scope, ...Object.fromEntries(["processed", "verifiedLocation", "approximateLocality", "countryLevel",
                            "regionLevel", "subjectContext", "unresolved"].map(field => [field, count(values[field])])),
                    }] : []),
                breakdown: cycle.rejectionBreakdown ? {
                    feedDuplicates: count(cycle.rejectionBreakdown.feedDuplicates),
                    crossFeedDuplicates: count(cycle.rejectionBreakdown.crossFeedDuplicates),
                    unclassified: count(cycle.rejectionBreakdown.unclassified),
                    failedSources: count(cycle.rejectionBreakdown.failedSources),
                    parseFailedSources: count(cycle.rejectionBreakdown.parseFailedSources),
                    reasons: Object.entries(SOURCE_REJECTION_LABELS).flatMap(([id, reason]) => {
                        const value = count(cycle.rejectionBreakdown.reasons?.[id]);
                        return value ? [{ reason, count: value }] : [];
                    }),
                } : null } : null,
            quota: usage?.length ? { provider: "Copernicus", day: asOf.slice(0, 10),
                catalogRequests: count(usage[0].catalog_requests_attempted), processRequests: count(usage[0].process_requests_attempted),
                estimatedProcessingUnits: typeof usage[0].estimated_processing_units === "number" &&
                    Number.isFinite(usage[0].estimated_processing_units) ? usage[0].estimated_processing_units : null } : null };
    }
    const summarize = async (db) => {
        if (cached && clock() < cached.expires) return cached.value;
        pending ||= load(db).then(value => {
            cached = { value, expires: clock() + TTL_MS };
            return value;
        }).finally(() => { pending = null; });
        return pending;
    };
    summarize.invalidate = () => { cached = null; };
    return summarize;
}
