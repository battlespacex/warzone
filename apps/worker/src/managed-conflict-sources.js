import fs from "node:fs/promises";
import { collectionHold, publicSourceUrl, readManagedSourceRegistry, SOURCE_ID, SOURCE_LIMIT,
    SOURCE_SCHEMA, sourceUrlKey } from "../../shared/managed-source-registry.js";
import { readContextArticlePolicy } from "./context-article-policy.js";

export function managedRssDefinition(row) {
    if (!SOURCE_ID.test(row.id || "")) return null;
    const url = publicSourceUrl(row.endpoint, { httpsOnly: true });
    if (!url) return null;
    const source = { id: row.id, name: row.publisher || row.name || row.id, url, type: "rss",
        category: "public-information", region_scope: row.region || "global", enabled: false,
        map_eligible: false, requires_context_probe: true, context_news: true, retry_attempts: 0,
        managedSource: true, reuseDocumentation: row.reuseDocumentation };
    if (row.articlePath) {
        source.context_article_policy = { origin: new URL(url).origin, paths: [row.articlePath] };
        if (!readContextArticlePolicy(source)) return null;
        source.context_only = true;
    }
    return source;
}

export function canManageExistingFeed(source) {
    const policy = source.context_article_policy;
    return source.type === "rss" && source.context_only === true && !source.context_article_source_id &&
        policy?.paths?.length === 1 && Object.keys(policy).every(key => ["origin", "paths"].includes(key));
}

export function mergeManagedConflictSources(configured, registry, reservedUrls = []) {
    const rows = registry?.rows || [];
    const overrides = new Map(rows.filter(row => row.job === "conflict").map(row => [row.id, row]));
    const runtime = configured.filter(source => !(overrides.get(source.id)?.runtimeMode === "managed" && canManageExistingFeed(source))).map(source => {
        const overlay = overrides.get(source.id);
        if (!overlay || overlay.runtimeMode !== "static") return source;
        if (!source.sourceControl?.manageable || overlay.enabled == null) return source;
        return { ...source, enabled: overlay.enabled === true &&
            (source.enabled !== false || !source.requires_context_probe || source.sourceControl.probeReady) };
    });
    const ids = new Set(runtime.map(source => source.id));
    const urls = new Set([...runtime.map(source => source.url), ...reservedUrls].map(sourceUrlKey).filter(Boolean));
    for (const row of rows) {
        if (row.job !== "conflict" || row.runtimeMode !== "managed" || ids.has(row.id)) continue;
        const adapter = ["rss", "atom"].includes(row.type) ? managedRssDefinition(row) : null;
        const key = adapter && sourceUrlKey(adapter.url);
        if (!adapter || !key || urls.has(key)) continue;
        urls.add(key);
        ids.add(row.id);
        const reason = collectionHold(row);
        runtime.push({ ...adapter, enabled: registry.status === "current" && row.enabled === true && !reason && adapter.context_only === true,
            disabled_reason: reason || (registry.status !== "current" ? "Registry synchronization unavailable" : null) });
    }
    return runtime;
}

export function createManagedRegistrySync({ db, snapshotPath = "", clock = Date.now, env = process.env }) {
    let snapshot = { revision: null, updatedAt: null, checkedAt: null, rows: [], status: "unavailable" };
    let attemptAt = -Infinity;
    let pending;
    async function read() {
        if (!snapshotPath) return readManagedSourceRegistry(db);
        if (env.NODE_ENV === "production") throw new Error("Local registry snapshots are development only");
        if ((await fs.stat(snapshotPath)).size > 3_000_000) throw new Error("Registry snapshot exceeds limit");
        const data = JSON.parse(await fs.readFile(snapshotPath, "utf8"));
        if (data.schemaVersion !== SOURCE_SCHEMA || !Array.isArray(data.rows) || data.rows.length > SOURCE_LIMIT) {
            throw new Error("Invalid local registry snapshot");
        }
        return data;
    }
    return {
        current: () => snapshot,
        refresh() {
            if (pending) return pending;
            if (clock() - attemptAt < 30_000) return Promise.resolve(snapshot);
            attemptAt = clock();
            pending = read().then(data => {
                snapshot = { ...data, checkedAt: new Date(clock()).toISOString(), status: "current",
                    configurationOrigin: snapshotPath ? "local snapshot" : "database" };
            }).catch(() => { snapshot = { ...snapshot, status: "unavailable" }; })
                .then(() => snapshot).finally(() => { pending = null; });
            return pending;
        },
    };
}
