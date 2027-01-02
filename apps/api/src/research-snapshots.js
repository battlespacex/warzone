import { RESEARCH_REFRESH_MS, RESEARCH_SOURCES, RESEARCH_TABLE, readResearchObservation } from "../../shared/stratops-research.js";

const failureReasons = new Set(["rate_limited", "provider_http_error", "invalid_response", "response_limit",
    "invalid_pagination", "conflicting_observations", "transport_error", "collection_interrupted"]);

export async function readResearchSnapshots(db, { includeObservations = false, now = Date.now() } = {}) {
    const columns = "source,attempted_at,collected_at,outcome,reason,stats" + (includeObservations ? ",observations" : "");
    const { data, error } = await db.from(RESEARCH_TABLE).select(columns).abortSignal(AbortSignal.timeout(4000));
    if (error || !Array.isArray(data)) throw new Error("Research storage unavailable");
    return Object.entries(RESEARCH_SOURCES).map(([id, source]) => {
        const row = data.find(entry => entry.source === id);
        const collectedAt = row?.collected_at ?? null;
        const outcome = ["available", "empty", "failed"].includes(row?.outcome) ? row.outcome : "unobserved";
        const observations = includeObservations && Array.isArray(row?.observations) ?
            row.observations.slice(0, 4000).flatMap(record => readResearchObservation(id, record) ? [record] : []) : [];
        return {
            id, ...source, outcome, collectedAt, attemptedAt: row?.attempted_at ?? null,
            stale: Boolean(collectedAt && (outcome === "failed" || now - Date.parse(collectedAt) >= RESEARCH_REFRESH_MS)),
            reason: failureReasons.has(row?.reason) ? row.reason : null,
            stats: Object.fromEntries(["fetched", "retained", "missing", "rejected", "duplicates", "outsideWindow"].map(field => {
                const count = row?.stats?.[field];
                return [field, Number.isSafeInteger(count) && count >= 0 ? count : null];
            })),
            ...(includeObservations && { observations }),
        };
    });
}

export function createResearchSnapshotsHandler({ getSupabase, clock = Date.now }) {
    let cached;
    let pending;
    return async (_req, res) => {
        try {
            const now = clock();
            if (!cached || cached.expires <= now) {
                pending ||= Promise.resolve().then(async () => {
                    cached = { datasets: await readResearchSnapshots(getSupabase(), { now, includeObservations: true }),
                        expires: now + 5 * 60_000 };
                }).finally(() => { pending = null; });
                await pending;
            }
            res.setHeader("Cache-Control", "public, max-age=60");
            return res.json({ datasets: cached.datasets });
        } catch {
            return res.status(503).json({ state: "unavailable" });
        }
    };
}
