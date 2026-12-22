import { SOURCE_REJECTION_LABELS } from "../../shared/source-coverage-metrics.js";
import { COLLECTION_FAILURE_STAGES, safeCollectionFailureMessage } from "../../shared/collection-failure-details.js";

const TTL_MS = 5 * 60_000;
const HOUR = 3_600_000;
const REPORT_LIMIT = 1000;
const INVENTORY_LIMIT = 400;
const WORKER_BODY_LIMIT = 1_048_576;
const failures = new Set(["quota_hold", "rate_limit", "access_denied", "unavailable_configuration", "endpoint_unavailable", "storage",
    "not_acceptable", "unprocessable_request", "timeout", "tls", "http", "parse", "network", "unclassified",
    "quota_configuration", "quota_storage", "local_io", "worker_error", "normalization"]);
const outcomes = new Set(["fetched", "empty", "completed", "cached", "failed", "cooldown"]);
const label = (value) => typeof value === "string" && /^[\p{L}\p{N} ._&()/'’-]{1,100}$/u.test(value) &&
    !value.includes("//") ? value : null;
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
const date = (value) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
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

async function readWorkerSnapshot(port, fetchImpl) {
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
    const sharedIds = new Set(inventory.filter(source => source.job === "conflict")
        .map(source => label(source.articleSourceId)).filter(Boolean));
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
        const publisher = label(source.publisher);
        const id = label(source.id);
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
            disabledReason: source.enabled === false ? label(source.disabledReason) : null,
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

export function createAudienceSourceSummary({ port = process.env.STRATOPS_ADMIN_WORKER_PORT || "", fetchImpl = fetch, clock = Date.now } = {}) {
    let cached;
    let pending;
    async function load(db) {
        const now = clock();
        const asOf = new Date(now).toISOString();
        const attempt = (fn) => Promise.resolve().then(fn).catch(() => null);
        const [worker, reports, usage] = await Promise.all([
            attempt(() => readWorkerSnapshot(port, fetchImpl)),
            attempt(() => readRows(db.from("conflict_feed_items").select("source_id,published_at")
                .eq("is_conflict_relevant", true)
                .gt("published_at", new Date(now - 72 * HOUR).toISOString()).lte("published_at", asOf)
                .order("published_at", { ascending: false }).limit(REPORT_LIMIT))),
            attempt(() => readRows(db.from("copernicus_usage_daily")
                .select("catalog_requests_attempted,process_requests_attempted,estimated_processing_units")
                .eq("utc_date", asOf.slice(0, 10)).limit(1))),
        ]);
        const workerInventory = Array.isArray(worker?.sourceInventory);
        const registry = workerInventory ? null : await attempt(() => readRows(db.from("source_registry")
            .select("source_name,source_type,category_default,enabled").order("source_name").limit(INVENTORY_LIMIT + 1)));
        const inventory = workerInventory ? worker.sourceInventory : (registry || []).map(row => ({
            job: "general", id: row.source_name, publisher: row.source_name, category: row.category_default,
            type: row.source_type, enabled: row.enabled === true,
        }));
        const sources = sourceRows(inventory, worker, reports, now);
        const coverage = new Map();
        const availability = {};
        const totals = { configured: 0, enabled: 0, disabled: 0, healthy: 0,
            publishers: new Set(sources.map(source => source.publisherKey)).size,
            pipelines: new Set(sources.map(source => source.job).filter(Boolean)).size };
        for (const source of sources) {
            const region = source.region || "Unspecified";
            const row = coverage.get(region) || { region, configured: 0, enabled: 0, healthy: 0, reportSources: 0, reports72h: null };
            totals.configured++;
            availability[source.availability] = (availability[source.availability] || 0) + 1;
            row.configured++;
            if (source.enabled) { totals.enabled++; row.enabled++; } else totals.disabled++;
            if (source.availability === "healthy") { totals.healthy++; row.healthy++; }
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
            inventoryLimited: inventory.length !== sources.length, healthAvailable: Boolean(worker?.service?.sourceHealth),
            reportsAvailable: Boolean(reports), reportsLimited: reports?.length === REPORT_LIMIT,
            totals: workerInventory || registry ? totals : null, availability, coverage: [...coverage.values()], sources,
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
                duplicateReports: count(cycle.duplicateReports) } : null,
            quota: usage?.length ? { provider: "Copernicus", day: asOf.slice(0, 10),
                catalogRequests: count(usage[0].catalog_requests_attempted), processRequests: count(usage[0].process_requests_attempted),
                estimatedProcessingUnits: typeof usage[0].estimated_processing_units === "number" &&
                    Number.isFinite(usage[0].estimated_processing_units) ? usage[0].estimated_processing_units : null } : null };
    }
    return async (db) => {
        if (cached && clock() < cached.expires) return cached.value;
        pending ||= load(db).then(value => {
            cached = { value, expires: clock() + TTL_MS };
            return value;
        }).finally(() => { pending = null; });
        return pending;
    };
}
