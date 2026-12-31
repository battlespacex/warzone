const JOBS = new Set(["general", "conflict", "status", "copernicus", "reporting"]);
const CONFLICT_FAILURE_STAGES = new Set(["collection", "storage", "backlog", "repair", "promotion", "retention", "retention_migration"]);
const HEARTBEAT_MS = 15 * 60_000;
const TRANSITION_MS = 60_000;
const SOURCE_HEALTH_LIMIT = 256;
const SOURCE_JOBS = new Set(["general", "conflict", "status"]);

export function createWorkerHealth({ version, clock = Date.now, logger = console }) {
    const jobs = new Map();
    const lastLogs = new Map();
    const sourcesByJob = new Map();
    let startedAt = null;
    let database = { state: "unchecked", checkedAt: null };
    const applicationVersion = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version) ? version : "unknown";

    function setDatabaseState(state) {
        if (state === "reachable" || state === "unconfirmed") {
            database = { state, checkedAt: new Date(clock()).toISOString() };
        }
    }

    function start() {
        if (startedAt) return;
        startedAt = new Date(clock()).toISOString();
        logger.log("[worker-health]", JSON.stringify({ event: "started", version: applicationVersion, startedAt }));
    }

    function complete(job, result = {}) {
        if (!JOBS.has(job)) return;
        const now = clock();
        const completedAt = new Date(now).toISOString();
        const state = result.ok === false ? "failed" : result.partial ? "partial" : result.skipped ? "skipped" : "success";
        const previous = jobs.get(job);
        const totals = {
            successfulCycles: previous?.successfulCycles || 0,
            failedCycles: previous?.failedCycles || 0,
            partialCycles: previous?.partialCycles || 0,
            skippedCycles: previous?.skippedCycles || 0,
            lastSuccessAt: previous?.lastSuccessAt || null,
        };
        if (state === "success") {
            totals.successfulCycles++;
            totals.lastSuccessAt = completedAt;
        } else if (state === "failed") totals.failedCycles++;
        else if (state === "partial") totals.partialCycles++;
        else totals.skippedCycles++;

        const record = { state, completedAt, ...totals };
        if (job === "conflict" && Array.isArray(result.failedStages)) {
            const failedStages = [...new Set(result.failedStages.filter((stage) => CONFLICT_FAILURE_STAGES.has(stage)))];
            if (failedStages.length) record.failedStages = failedStages;
        }
        for (const key of ["successfulOperations", "failedOperations", "emptyOperations", "cooldownOperations", "pendingOperations", "durationMs"]) {
            if (Number.isSafeInteger(result[key]) && result[key] >= 0) record[key] = result[key];
        }
        const details = SOURCE_JOBS.has(job) && Array.isArray(result.operations)
            ? result.operations.slice(0, 120) : null;
        if (details) {
            const sources = sourcesByJob.get(job) || new Map();
            for (const entry of result.operations) {
                if (!entry.provider || entry.provider === "unidentified" || entry.outcome === "skipped" ||
                    ["group", "storage"].includes(entry.operation)) continue;
                const key = JSON.stringify([entry.provider, entry.operation, entry.scope]);
                const previous = sources.get(key);
                sources.delete(key);
                sources.set(key, {
                    provider: entry.provider, operation: entry.operation, scope: entry.scope,
                    observedAt: entry.observedAt || entry.lastSuccessAt || completedAt, outcome: entry.outcome, failure: entry.failure,
                    reused: entry.reused === true,
                    download: entry.download ?? null,
                    lastDownloadAt: entry.downloadedAt || previous?.lastDownloadAt || null,
                    httpStatus: entry.httpStatus, retryEligibleAt: entry.retryEligibleAt,
                    lastSuccessAt: entry.lastSuccessAt || previous?.lastSuccessAt || null,
                    lastFailureAt: entry.outcome === "failed" ? entry.lastFailureAt || entry.observedAt || null : previous?.lastFailureAt || null,
                    lastFailure: entry.outcome === "failed" ? entry.failure : previous?.lastFailure || null,
                    lastFailureStage: entry.outcome === "failed" ? entry.failureStage ?? null : previous?.lastFailureStage ?? null,
                    lastFailureMessage: entry.outcome === "failed" ? entry.failureMessage ?? null : previous?.lastFailureMessage ?? null,
                    lastFailureHttpStatus: entry.outcome === "failed" ? entry.httpStatus : previous?.lastFailureHttpStatus ?? null,
                    lastFailureDependencyStatus: entry.outcome === "failed" ? entry.dependencyStatus ?? null :
                        previous?.lastFailureDependencyStatus ?? null,
                    invalidItems: Number.isSafeInteger(entry.invalid_item_count) ? entry.invalid_item_count : null,
                    relevanceRejected: Number.isSafeInteger(entry.relevance_rejected_count) ? entry.relevance_rejected_count : null,
                    counts: Object.fromEntries(["fetched", "parsed", "evaluated", "rejected", "duplicates",
                        "accepted", "stored", "expired", "deferred", "mapEligible", "intelWire"]
                        .filter(field => Number.isSafeInteger(entry[field])).map(field => [field, entry[field]])),
                    windows: entry.windows,
                    rejections: entry.rejections,
                    latestPublication: entry.latestPublication,
                    lastNonEmptyAt: entry.outcome === "fetched" && entry.fetched > 0
                        ? entry.lastSuccessAt || completedAt : previous?.lastNonEmptyAt || null,
                });
                if (sources.size > SOURCE_HEALTH_LIMIT) sources.delete(sources.keys().next().value);
            }
            sourcesByJob.set(job, sources);
        }
        const coverage = job === "conflict" && result.coverage ? { coverage: result.coverage } : {};
        const diagnostics = details ? {
            operationDetails: details,
            operationDetailsTruncated: result.operations.length > details.length,
            operationDetailsOmitted: result.operations.slice(details.length).reduce((counts, entry) => {
                const key = ["fetched", "empty", "completed", "failed", "cooldown", "cached", "skipped"].includes(entry.outcome) ? entry.outcome : "unknown";
                counts[key] = (counts[key] || 0) + 1;
                return counts;
            }, {}),
        } : {};
        jobs.set(job, { ...record, ...diagnostics, ...coverage });
        setDatabaseState(result.database);
        const lastLog = lastLogs.get(job);
        if (!lastLog || now - lastLog.time >= HEARTBEAT_MS ||
            (lastLog.state !== state && now - lastLog.time >= TRANSITION_MS)) {
            lastLogs.set(job, { state, time: now });
            logger[state === "failed" ? "warn" : "log"]("[worker-health]", JSON.stringify({
                event: "cycle_completed", job, version: applicationVersion, database, ...record, ...coverage,
            }));
        }
        return { ...record, ...diagnostics, ...coverage };
    }

    return {
        start,
        complete,
        setDatabaseState,
        snapshot: () => structuredClone({
            version: applicationVersion, startedAt, database, jobs: Object.fromEntries(jobs),
            sourceHealth: Object.fromEntries([...sourcesByJob].map(([job, sources]) => [job, [...sources.values()]])),
        }),
    };
}
