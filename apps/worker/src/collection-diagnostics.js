import { COLLECTION_FAILURE_STAGES, safeCollectionFailureMessage } from "../../shared/collection-failure-details.js";

const exceptionMessages = new Map([
    ["ReferenceError", "Worker reference error"], ["TypeError", "Worker type error"],
    ["RangeError", "Worker range error"], ["SyntaxError", "Invalid provider payload syntax"],
]);

function identifier(value, fallback) {
    const text = String(value || "").trim();
    return /^[\p{L}\p{N} ._&()/-]{1,100}$/u.test(text) && !text.includes("//") ? text : fallback;
}

export function readGdeltArticles(response) {
    const body = response?.data;
    if (Array.isArray(body?.articles)) return body.articles;
    const message = typeof body === "string" ? body.slice(0, 500) : "";
    if (/limit requests|too many requests|rate limit/i.test(message)) {
        throw Object.assign(new Error("GDELT request rate limited"), { status: 429, headers: response.headers });
    }
    if (/query (?:was |is )?too long|too many (?:query )?terms|parentheses may only/i.test(message)) {
        throw Object.assign(new Error("GDELT rejected query syntax"), { status: 422 });
    }
    throw new Error("Invalid GDELT JSON article list");
}

// Serial callers reserve request starts, without sleeping when a provider is in cooldown.
export function createProviderPacer(minimumGapMs, { clock = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
    let nextStart = 0;
    return async () => {
        const delay = nextStart - clock();
        if (delay > 0) await wait(delay);
        nextStart = clock() + minimumGapMs;
    };
}

export function describeCollectionOperation(source, outcome, { health, error, progress, fetched, evaluated, parsed, rejected, duplicates, accepted, stored, mapEligible, withoutIncidentTime, expired, deferred, operation, observedAt, reused } = {}) {
    const failed = outcome === "failed" || outcome === "cooldown";
    const failureStage = failed && COLLECTION_FAILURE_STAGES.has(progress?.stage) ? progress.stage : null;
    const downstream = failureStage && failureStage !== "download";
    const status = downstream ? 0 : Number(error?.status || error?.statusCode || error?.response?.status ||
        (outcome === "failed" ? 0 : health?.last_status_code) || 0);
    const detail = [error?.name, error?.code, error?.cause?.code, health?.failure_code, error?.message || health?.reason].filter(Boolean).join(" ");
    let failure = null;
    if (failed) {
        if (error?.code === "SOURCE_NOT_CONFIGURED" || health?.failure_code === "SOURCE_NOT_CONFIGURED") failure = "unavailable_configuration";
        else if (error?.code === "QUOTA_HELD" || health?.failure_code === "QUOTA_HELD") failure = "quota_hold";
        else if (status === 429 || (!downstream && health?.status === "rate_limited")) failure = "rate_limit";
        else if (status === 401 || status === 403) failure = "access_denied";
        else if (status === 404 || status === 410) failure = "endpoint_unavailable";
        else if (/quota (?:policy|allowance|reset|unit|cost|configuration)|invalid PROVIDER_QUOTA_STORE/i.test(detail)) failure = "quota_configuration";
        else if (/QUOTA_STORAGE|shared quota (?:store|contention)/i.test(detail)) failure = "quota_storage";
        else if (/quota (?:ledger|state|store)|EPERM|EACCES|ENOSPC|EROFS/i.test(detail)) failure = "local_io";
        else if (operation === "storage" || failureStage === "storage" || /database|supabase|postgres/i.test(detail)) failure = "storage";
        else if (status === 406) failure = "not_acceptable";
        else if (status === 422) failure = "unprocessable_request";
        else if (/timeout|ETIMEDOUT|ECONNABORTED|timed out/i.test(detail)) failure = "timeout";
        else if (/certificate|untrusted|CERT_|self.signed/i.test(detail)) failure = "tls";
        else if (status >= 300) failure = "http";
        else if (/fetch failed|network|ENOTFOUND|ECONNRESET|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|EPIPE|socket hang up/i.test(detail)) failure = "network";
        else if (/ReferenceError|TypeError|RangeError|ERR_INVALID_ARG/i.test(detail)) failure = "worker_error";
        else if (failureStage === "parse" || health?.status === "parser_error" ||
            /parse|schema|feed not recognized|invalid (?:GDACS|USGS|FIRMS|EONET)|invalid .*list|unexpected token|expected JSON/i.test(detail)) failure = "parse";
        else if (failureStage === "normalize") failure = "normalization";
        else failure = "unclassified";
    }
    const failureMessage = failed ? safeCollectionFailureMessage(error?.message || health?.reason) ||
        exceptionMessages.get(error?.name) || null : null;
    return {
        provider: identifier(source?.id || source?.name, "unidentified"),
        operation: identifier(operation || source?.parser || source?.type, "collection"),
        scope: identifier(source?.region_scope || source?.collection_scope, null),
        outcome,
        failure,
        ...(failureStage && { failureStage }),
        ...(failureMessage && { failureMessage }),
        ...(progress?.download && { download: progress.download }),
        ...(progress?.downloadedAt && { downloadedAt: progress.downloadedAt }),
        httpStatus: status >= 100 && status <= 599 ? status : null,
        ...(error?.code === "QUOTA_STORAGE" && Number.isInteger(error.dependencyStatus) &&
            error.dependencyStatus >= 400 && error.dependencyStatus <= 599 && { dependencyStatus: error.dependencyStatus }),
        lastSuccessAt: health?.last_success || null,
        observedAt: observedAt || (outcome === "failed" ? health?.last_failure : null) || null,
        lastFailureAt: outcome === "failed" ? health?.last_failure || observedAt || null : null,
        ...(typeof reused === "boolean" && { reused }),
        retryEligibleAt: health?.retry_after || null,
        fetched: Number.isSafeInteger(fetched) ? fetched : null,
        evaluated: Number.isSafeInteger(evaluated) ? evaluated : null,
        accepted: Number.isSafeInteger(accepted) ? accepted : null,
        stored: Number.isSafeInteger(stored) ? stored : null,
        withoutIncidentTime: Number.isSafeInteger(withoutIncidentTime) ? withoutIncidentTime : null,
        ...(Number.isSafeInteger(expired) && { expired }),
        ...(Number.isSafeInteger(deferred) && { deferred }),
        ...Object.fromEntries(Object.entries({ parsed, rejected, duplicates, mapEligible })
            .filter(([, value]) => Number.isSafeInteger(value) && value >= 0)),
    };
}
