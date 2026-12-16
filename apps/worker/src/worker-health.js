const JOBS = new Set(["general", "conflict", "status", "copernicus", "reporting"]);
const CONFLICT_FAILURE_STAGES = new Set(["collection", "storage", "backlog", "repair", "promotion", "retention", "retention_migration"]);
const HEARTBEAT_MS = 15 * 60_000;
const TRANSITION_MS = 60_000;

export function createWorkerHealth({ version, clock = Date.now, logger = console }) {
    const jobs = new Map();
    const lastLogs = new Map();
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
        const details = (job === "general" || job === "conflict") && Array.isArray(result.operations)
            ? result.operations.slice(0, 120) : null;
        const coverage = job === "conflict" && result.coverage ? { coverage: result.coverage } : {};
        const diagnostics = details ? {
            operationDetails: details,
            operationDetailsTruncated: result.operations.length > details.length,
            operationDetailsOmitted: result.operations.slice(details.length).reduce((counts, entry) => {
                const key = ["fetched", "empty", "failed", "cooldown", "skipped"].includes(entry.outcome) ? entry.outcome : "unknown";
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
                event: "cycle_completed", job, version: applicationVersion, database, ...record,
            }));
        }
    }

    return {
        start,
        complete,
        setDatabaseState,
        snapshot: () => structuredClone({
            version: applicationVersion, startedAt, database, jobs: Object.fromEntries(jobs),
        }),
    };
}
