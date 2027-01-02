export const PROVIDER_HEALTH_STATES = Object.freeze({
    DISABLED: "DISABLED",
    HEALTHY: "HEALTHY",
    DEGRADED: "DEGRADED",
    BACKOFF: "BACKOFF",
    UNAVAILABLE: "UNAVAILABLE",
});

const healthByProvider = new Map();
const inFlightProviders = new Set();
const DEFAULT_LONG_BACKOFF_MS = 15 * 60 * 1000;
const DEFAULT_MAX_BACKOFF_MS = 60 * 1000;
const RATE_LIMIT_BACKOFF_STEPS_MS = Object.freeze([30_000, 60_000, 120_000, 300_000]);

function key(domain, id) {
    return `${domain}:${id}`;
}

function iso(value) {
    return Number.isFinite(value) ? new Date(value).toISOString() : null;
}

function initialState(enabled, now = Date.now()) {
    return {
        status: enabled ? PROVIDER_HEALTH_STATES.DEGRADED : PROVIDER_HEALTH_STATES.DISABLED,
        last_attempt_at: null,
        last_success_at: null,
        last_failure_at: null,
        consecutive_failures: 0,
        last_status_code: null,
        last_failure_reason: null,
        last_observation_count: null,
        latest_observation_at: null,
        next_retry_at: enabled ? iso(now) : null,
    };
}

export function getProviderHealth(domain, id, enabled = true, now = Date.now()) {
    const providerKey = key(domain, id);
    if (!healthByProvider.has(providerKey)) {
        healthByProvider.set(providerKey, initialState(enabled, now));
    }
    const current = healthByProvider.get(providerKey);
    if (!enabled && current.status !== PROVIDER_HEALTH_STATES.DISABLED) {
        const disabled = initialState(false, now);
        healthByProvider.set(providerKey, disabled);
        return disabled;
    }
    if (enabled && current.status === PROVIDER_HEALTH_STATES.DISABLED) {
        const reenabled = initialState(true, now);
        healthByProvider.set(providerKey, reenabled);
        return reenabled;
    }
    return current;
}

export function shouldAttemptProvider(domain, id, enabled = true, now = Date.now()) {
    const health = getProviderHealth(domain, id, enabled, now);
    if (health.status === PROVIDER_HEALTH_STATES.DISABLED) return false;
    const retryAt = Date.parse(health.next_retry_at || "");
    return !Number.isFinite(retryAt) || retryAt <= now;
}

function emitTransition(domain, id, previous, next, detail, logger = console) {
    if (previous.status === next.status && previous.last_status_code === next.last_status_code) return;
    const suffix = detail ? ` ${detail}` : "";
    const method = next.status === PROVIDER_HEALTH_STATES.HEALTHY ? "log" : "warn";
    logger?.[method]?.(`[${domain}:${id}] ${next.status}${suffix}`);
}

export function recordProviderAttempt(domain, id, enabled = true, now = Date.now()) {
    const previous = getProviderHealth(domain, id, enabled, now);
    const next = { ...previous, last_attempt_at: iso(now) };
    healthByProvider.set(key(domain, id), next);
    return next;
}

export function recordProviderSuccess(domain, id, itemCount, { now = Date.now(), logger = console, latestObservation = 0 } = {}) {
    const previous = getProviderHealth(domain, id, true, now);
    const status = Number(itemCount) > 0
        ? PROVIDER_HEALTH_STATES.HEALTHY
        : PROVIDER_HEALTH_STATES.DEGRADED;
    const next = {
        ...previous,
        status,
        last_success_at: iso(now),
        consecutive_failures: 0,
        last_status_code: 200,
        last_observation_count: itemCount,
        latest_observation_at: latestObservation > 0 ? iso(Math.max(latestObservation, Date.parse(previous.latest_observation_at) || 0)) : previous.latest_observation_at,
        next_retry_at: null,
    };
    healthByProvider.set(key(domain, id), next);
    emitTransition(domain, id, previous, next, Number(itemCount) > 0 ? "" : "empty response", logger);
    return next;
}

function addJitter(delayMs, random = Math.random) {
    const sample = Math.max(0, Math.min(1, Number(random?.()) || 0));
    return Math.max(1000, Math.round(delayMs * (0.9 + (sample * 0.2))));
}

function retryDelay(error, failures, random = Math.random) {
    const status = Number(error?.status || error?.statusCode || 0);
    if (status === 401 || status === 403) {
        return Number(error?.longBackoffMs) || DEFAULT_LONG_BACKOFF_MS;
    }
    if (status === 429) {
        const step = RATE_LIMIT_BACKOFF_STEPS_MS[Math.min(
            RATE_LIMIT_BACKOFF_STEPS_MS.length - 1,
            Math.max(0, failures - 1)
        )];
        const retryAfterMs = Number(error?.retryAfterMs);
        return Math.max(
            addJitter(step, random),
            Number.isFinite(retryAfterMs) ? Math.max(1000, retryAfterMs) : 0
        );
    }
    return Math.min(DEFAULT_MAX_BACKOFF_MS, 5000 * (2 ** Math.max(0, failures - 1)));
}

export function recordProviderFailure(domain, id, error, { now = Date.now(), logger = console, random = Math.random } = {}) {
    const previous = getProviderHealth(domain, id, true, now);
    const failures = Number(previous.consecutive_failures || 0) + 1;
    const statusCode = Number(error?.status || error?.statusCode || 0) || null;
    const delayMs = retryDelay(error, failures, random);
    const unavailable = ![401, 403, 429].includes(statusCode) && failures >= 5;
    const next = {
        ...previous,
        status: unavailable ? PROVIDER_HEALTH_STATES.UNAVAILABLE : PROVIDER_HEALTH_STATES.BACKOFF,
        last_failure_at: iso(now),
        consecutive_failures: failures,
        last_status_code: statusCode,
        last_failure_reason: statusCode === 401 || statusCode === 403 ? "access_denied"
            : statusCode === 429 ? "rate_limit" : statusCode ? "http" : error?.code === "INVALID_OBSERVATIONS" ? "invalid_response" : "collection_failure",
        next_retry_at: iso(now + delayMs),
    };
    healthByProvider.set(key(domain, id), next);
    const failure = statusCode ? `HTTP ${statusCode}` : String(error?.code || "request failed");
    const detail = `${failure} retry in ${Math.max(1, Math.ceil(delayMs / 1000))}s next=${next.next_retry_at}`;
    emitTransition(domain, id, previous, next, detail, logger);
    return next;
}

export async function runConfiguredProviders(domain, providers, { logger = console, now = Date.now() } = {}) {
    const runnable = [];
    for (const provider of providers) {
        const enabled = provider.enabled !== false;
        const health = getProviderHealth(domain, provider.id, enabled, now);
        if (!enabled) continue;
        if (!shouldAttemptProvider(domain, provider.id, enabled, now)) continue;
        const providerKey = key(domain, provider.id);
        if (inFlightProviders.has(providerKey)) continue;
        const lastAttemptAt = Date.parse(health.last_attempt_at || "");
        if (
            Number(provider.minimumIntervalMs) > 0
            && Number.isFinite(lastAttemptAt)
            && now - lastAttemptAt < Number(provider.minimumIntervalMs)
        ) continue;
        recordProviderAttempt(domain, provider.id, enabled, now);
        inFlightProviders.add(providerKey);
        runnable.push(provider);
    }

    const settled = await Promise.allSettled(runnable.map(async (provider) => {
        try {
            const result = await provider.fetchObservations();
            const observations = Array.isArray(result) ? result : result?.observations;
            if (!Array.isArray(observations)) throw Object.assign(new Error("Invalid provider observations"), { code: "INVALID_OBSERVATIONS" });
            if (result?.diagnostics?.reconnect_backoff === true) {
                const health = getProviderHealth(domain, provider.id, true, now);
                healthByProvider.set(key(domain, provider.id), { ...health, status: PROVIDER_HEALTH_STATES.BACKOFF });
                return { provider, observations, diagnostics: result.diagnostics };
            }
            const latestObservation = observations.reduce((latest, row) => {
                const value = row?.observedAt || row?.observed_at;
                const time = typeof value === "number" ? (value < 1e11 ? value * 1000 : value) : Date.parse(value || "");
                return Number.isFinite(time) ? Math.max(latest, time) : latest;
            }, 0);
            recordProviderSuccess(domain, provider.id, observations.length, { logger, now, latestObservation });
            return { provider, observations, diagnostics: result?.diagnostics || null };
        } catch (error) {
            recordProviderFailure(domain, provider.id, error, { logger, now });
            throw error;
        } finally {
            inFlightProviders.delete(key(domain, provider.id));
        }
    }));

    const results = [];
    settled.forEach((entry) => {
        if (entry.status === "fulfilled") {
            results.push(entry.value);
        }
    });
    return results;
}

export function resetProviderHealth() {
    healthByProvider.clear();
    inFlightProviders.clear();
}

// Local snapshot only: no requests, URLs, credentials or fabricated coverage.
export function providerPipelineSnapshot(domain, providers, details = {}, now = Date.now()) {
    const scopes = { adsb_lol: "receiver-dependent worldwide", airplanes_live: "receiver-dependent worldwide",
        adsb_one: "receiver-dependent worldwide", adsb_fi: "receiver-dependent worldwide", adsbx: "receiver-dependent worldwide",
        opensky: "receiver-dependent worldwide", plane_alert_db: "static identity only; no positions", skylink: "identity enrichment; no guaranteed live coverage",
        aisstream: "configured subscription bounding boxes", fintraffic: "Finnish/Baltic receiver coverage",
        kystverket: "Norwegian public AIS coverage", barentswatch: "Norwegian maritime coverage" };
    return providers.map(provider => {
        const health = getProviderHealth(domain, provider.id, provider.enabled !== false, now);
        const diagnostics = details[provider.id] || {};
        const observationTime = Date.parse(health.latest_observation_at || "");
        const freshness = Number.isFinite(observationTime)
            ? now - observationTime > (domain === "adsb" ? 8 : 15) * 60_000 ? "stale" : "recent"
            : "unknown";
        const counters = ["fetched", "normalized", "valid", "received", "position", "static", "unique_mmsi", "matches", "records", "quota_remaining", "calls_this_month"];
        return { id: provider.id, enabled: provider.enabled !== false, disabled_reason: provider.enabled === false ? provider.disabledReason || "DISABLED_BY_CONFIG" : null,
            scope: scopes[provider.id] || "provider/account/endpoint dependent; unverified",
            enrichment_only: provider.enrichmentOnly === true, ...health, freshness,
            ...Object.fromEntries(counters.filter(key => Number.isFinite(diagnostics[key])).map(key => [key, diagnostics[key]])) };
    });
}
