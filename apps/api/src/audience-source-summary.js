const TTL_MS = 5 * 60_000;
const HOUR = 3_600_000;
const REPORT_LIMIT = 1000;
const INVENTORY_LIMIT = 400;
const WORKER_BODY_LIMIT = 1_048_576;
const failures = new Set(["quota_hold", "rate_limit", "access_denied", "endpoint_unavailable", "storage",
    "not_acceptable", "unprocessable_request", "timeout", "tls", "http", "parse", "network", "unclassified"]);
const outcomes = new Set(["fetched", "empty", "cached", "failed", "cooldown"]);
const label = (value) => typeof value === "string" && /^[\p{L}\p{N} ._&()/'’-]{1,100}$/u.test(value) &&
    !value.includes("//") ? value : null;
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
const date = (value) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const key = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");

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
    const complete24 = reports && (reports.length < REPORT_LIMIT || Date.parse(reports.at(-1).published_at) < now - 24 * HOUR);
    const complete72 = reports && reports.length < REPORT_LIMIT;
    const bySource = new Map();
    for (const row of reports || []) {
        if (!row.source_id) continue;
        const counts = bySource.get(row.source_id) || { day: 0, threeDays: 0 };
        counts.threeDays++;
        if (Date.parse(row.published_at) >= now - 24 * HOUR) counts.day++;
        bySource.set(row.source_id, counts);
    }
    return inventory.slice(0, INVENTORY_LIMIT).flatMap((source) => {
        const publisher = label(source.publisher);
        const id = label(source.id);
        if (!publisher || !id) return [];
        const operations = worker?.service?.sourceHealth?.[source.job];
        const candidates = Array.isArray(operations) ? operations.filter(operation => key(operation.provider) === key(id)) : [];
        candidates.sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
        const latest = candidates[0];
        const lastSuccessAt = date(latest?.lastSuccessAt);
        const lastFailureAt = date(latest?.lastFailureAt);
        const outcome = outcomes.has(latest?.outcome) ? latest.outcome : null;
        const observedAt = date(latest?.observedAt);
        const freshness = !lastSuccessAt ? "unknown" : now - Date.parse(lastSuccessAt) <= 24 * HOUR ? "within 24h" : "older than 24h";
        const availability = !source.enabled ? "disabled" : !observedAt ? "unobserved" :
            now - Date.parse(observedAt) > 24 * HOUR ? "stale" :
            outcome === "failed" || outcome === "cooldown" ? outcome :
            lastSuccessAt && freshness === "within 24h" ? "healthy" : "unconfirmed";
        const identified = source.job === "conflict" && !source.sharedArticleId;
        const reportCounts = bySource.get(id);
        return [{ id, publisher, job: label(source.job), region: label(source.scope) || label(latest?.scope),
            category: label(source.category), type: label(source.type),
            enabled: source.enabled === true, freshness, availability, observedAt, outcome, lastSuccessAt, lastFailureAt,
            lastFailure: failures.has(latest?.lastFailure) ? latest.lastFailure : null,
            httpStatus: count(latest?.lastFailureHttpStatus),
            reports24h: identified && complete24 ? reportCounts?.day ?? 0 : null,
            reports72h: identified && complete72 ? reportCounts?.threeDays ?? 0 : null,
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
                .gte("published_at", new Date(now - 72 * HOUR).toISOString()).lte("published_at", asOf)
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
        const totals = { configured: 0, enabled: 0, disabled: 0, healthy: 0 };
        for (const source of sources) {
            const region = source.region || "Unspecified";
            const row = coverage.get(region) || { region, configured: 0, enabled: 0, healthy: 0, reportSources: 0, reports72h: null };
            totals.configured++;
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
        return { asOf, inventory: workerInventory ? "worker" : registry ? "database_registry" : "unavailable",
            inventoryLimited: inventory.length !== sources.length, healthAvailable: Boolean(worker?.service?.sourceHealth),
            reportsAvailable: Boolean(reports), reportsLimited: reports?.length === REPORT_LIMIT,
            totals: workerInventory || registry ? totals : null, coverage: [...coverage.values()], sources,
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
