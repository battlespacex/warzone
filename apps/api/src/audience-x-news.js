import { randomUUID } from "node:crypto";
import { fingerprint } from "../../shared/provider-quota-store.js";
import { changeXConfig, readXConfig, X_NEWS_KEY, xNewsSnapshot } from "../../shared/x-news-state.js";

export function createAudienceXNews({ port = process.env.STRATOPS_ADMIN_WORKER_PORT, fetchImpl = fetch, clock = Date.now } = {}) {
    async function worker(session, method) {
        if (!/^\d{1,5}$/.test(port || "") || Number(port) > 65535) return null;
        try {
            const response = await fetchImpl(`http://127.0.0.1:${port}/diagnostics/x-news`, {
                method, headers: { "X-StratOps-Admin-Session": session }, redirect: "error", signal: AbortSignal.timeout(5000),
            });
            if (!response.ok) return null;
            return method === "POST" ? true : await response.json();
        } catch { return null; }
    }
    return async (db, session, input = {}) => {
        if (!["snapshot", "settings", "save", "delete"].includes(input.action)) return { status: 400 };
        const ledger = await db.rpc("stratops_quota_read", { p_key: fingerprint(X_NEWS_KEY) })
            .abortSignal(AbortSignal.timeout(5000));
        if (ledger.error || !ledger.data) return { status: 503 };
        const state = ledger.data.state;
        const config = readXConfig(state);
        if (input.action === "snapshot") {
            const snapshot = xNewsSnapshot(state, clock());
            const health = await worker(session, "GET");
            const sources = new Map(config.sources.map(source => [source.id, source]));
            const references = (Array.isArray(health?.posts) ? health.posts : []).flatMap(post => {
                const source = sources.get(post.id);
                if (!config.enabled || !source?.enabled || source.generation !== post.generation ||
                    !/^[1-9]\d{0,18}$/.test(post.postId) || !Number.isSafeInteger(post.time)) return [];
                return [{ id: source.id, url: `https://x.com/${source.handle}/status/${post.postId}`,
                    time: post.time, verification: "Unverified X reference" }];
            });
            return { status: 200, body: { ...snapshot, references, ready: health?.configured ?? null } };
        }
        const result = changeXConfig(config, input, clock(), randomUUID());
        if (result.error) return { status: result.error === "x_invalid_configuration" ? 400 : 409, body: result };
        const receipt = await db.rpc("stratops_x_news_configure", {
            p_session: session, p_revision: config.revision, p_action: input.action, p_config: result.config,
        }).abortSignal(AbortSignal.timeout(5000));
        if (receipt.error) return { status: 503 };
        if (!receipt.data) return { status: 403 };
        if (!receipt.data.ok) return { status: 409, body: { error: receipt.data.error } };
        const notified = Boolean(await worker(session, "POST"));
        return { status: 200, body: { ok: true, notified } };
    };
}
