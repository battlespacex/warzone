export const X_NEWS_KEY = "worker:x-publisher-discovery:v1";
export const X_SEARCH_LAG_MS = 30_000;
export const X_LIMITS = { active: 6, day: 110, cycle: 3400, micros: 17_000_000, page: 10 };
export const X_INTERVALS = [5, 10, 15, 20, 30, 45, 60, 120, 180, 240, 300, 360, 720, 1440];
export const initialXConfig = () => ({ revision: 0, enabled: false, interval: 5, sources: [] });
const sourceId = /^[a-f0-9-]{36}$/;
const handlePattern = /^[a-z0-9_]{1,15}$/i;
const postId = /^[1-9]\d{0,18}$/;
const minutes = value => Number.isInteger(value) && value >= 5 && value <= 1440;
const field = (value, limit = 100) => typeof value === "string" && value.length <= limit && !/[\x00-\x1f]/.test(value);
export const readXConfig = state => state.config || initialXConfig();

export function changeXConfig(current, input, at, newId) {
    if (input?.revision !== current.revision) return { error: "x_revision_changed" };
    const next = { ...current, sources: [...current.sources] };
    const { action } = input;
    if (action === "settings") {
        if (typeof input.enabled !== "boolean" || !minutes(input.interval) ||
            typeof input.applyAll !== "boolean") return { error: "x_invalid_configuration" };
        next.enabled = input.enabled;
        next.interval = input.interval;
        if (input.applyAll) next.sources = next.sources.map(source => ({ ...source, interval: null }));
        if (next.enabled && !current.enabled) {
            next.sources = next.sources.map(source => source.enabled ? { ...source, generation: source.generation + 1, startAt: at } : source);
        }
    } else if (action === "save") {
        const { id, name, handle, category, region, authorId, rssSourceId, enabled, interval } = input.source || {};
        if (!field(name) || !name.trim() || typeof handle !== "string" || !handlePattern.test(handle) ||
            !field(category) || !field(region) || !field(authorId, 19) || authorId && !postId.test(authorId) ||
            !field(rssSourceId) || rssSourceId && !/^[a-z0-9][a-z0-9._-]{0,99}$/.test(rssSourceId) ||
            typeof enabled !== "boolean" || interval !== null && !minutes(interval)) return { error: "x_invalid_configuration" };
        const existing = id ? next.sources.find(source => source.id === id) : null;
        if (id && !existing) return { error: "x_source_missing" };
        if (next.sources.some(source => source.handle === handle.toLowerCase() && source.id !== id)) {
            return { error: "x_duplicate_handle" };
        }
        const reset = !existing || existing.handle !== handle.toLowerCase() || existing.authorId !== authorId ||
            existing.rssSourceId !== rssSourceId || existing.enabled !== enabled;
        const source = { id: existing?.id || newId, name: name.trim(), handle: handle.toLowerCase(), category: category.trim(),
            region: region.trim(), authorId, rssSourceId, enabled, interval,
            generation: reset ? (existing?.generation || 0) + 1 : existing.generation,
            startAt: reset ? at : existing.startAt };
        if (existing) next.sources[next.sources.indexOf(existing)] = source;
        else next.sources.push(source);
    } else if (action === "delete") {
        if (typeof input.id !== "string" || !sourceId.test(input.id) ||
            !next.sources.some(source => source.id === input.id)) return { error: "x_source_missing" };
        next.sources = next.sources.filter(source => source.id !== input.id);
    } else return { error: "x_invalid_configuration" };
    if (next.sources.filter(source => source.enabled).length > X_LIMITS.active) return { error: "x_active_limit" };
    return { config: next };
}

export function xSourceState(state, source) {
    const run = state.runtime?.[source.id];
    return run?.generation === source.generation ? run : {};
}

export function nextXScan(state, source, config) {
    if (!config.enabled || !source.enabled) return null;
    const run = xSourceState(state, source);
    const interval = (source.interval ?? config.interval) * 60_000;
    const scheduled = run.page ? run.attemptAt + 1000 : run.lastSuccessAt ? run.lastSuccessAt + interval
        : Math.ceil(source.startAt / 1000) * 1000 + X_SEARCH_LAG_MS + 1000;
    return Math.max(scheduled, run.retryAt || 0, state.blockedUntil || 0, state.lease?.until || 0);
}

export function xBillingWindow(anchor, at) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(anchor || "")) return null;
    const first = Date.parse(anchor + "T00:00:00Z");
    if (!Number.isFinite(first) || new Date(first).toISOString().slice(0, 10) !== anchor || first > at) return null;
    const wanted = new Date(first).getUTCDate();
    const date = new Date(at);
    const boundary = offset => {
        const y = date.getUTCFullYear(), m = date.getUTCMonth() + offset;
        return Date.UTC(y, m, Math.min(wanted, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()));
    };
    return at < boundary(0) ? { start: boundary(-1), end: boundary(0) } : { start: boundary(0), end: boundary(1) };
}

export function xNewsSnapshot(state, at) {
    const config = readXConfig(state);
    const day = state.daily?.date === new Date(at).toISOString().slice(0, 10) ? state.daily.reads : 0;
    const dayMicros = day ? state.daily.spend ?? day * (state.price || 5000) : 0;
    const cycle = state.billing;
    const reads = cycle?.end > at ? cycle.reads : 0;
    const micros = cycle?.end > at ? cycle.spend : 0;
    const fraction = Math.max(day / X_LIMITS.day, reads / X_LIMITS.cycle, micros / X_LIMITS.micros);
    const reset = cycle?.end > at ? cycle.end : null;
    const price = state.price || 5000;
    const budgetRetryAt = Math.max(state.halted ? Number.MAX_SAFE_INTEGER : 0,
        day + X_LIMITS.page > X_LIMITS.day ? (Math.floor(at / 86_400_000) + 1) * 86_400_000 : 0,
        reads + X_LIMITS.page > X_LIMITS.cycle || micros + X_LIMITS.page * price > X_LIMITS.micros ? reset || 0 : 0);
    return { config, usage: { day, dayMicros, reads, micros, reset, start: reset ? cycle.start : null,
        warning: [100, 90, 75, 50].find(level => fraction * 100 >= level) || 0, held: budgetRetryAt > at },
    status: config.sources.map(source => {
        const previous = state.runtime?.[source.id];
        const run = previous?.handle === source.handle ? previous : {};
        const nextAt = nextXScan(state, source, config);
        return { id: source.id, nextAt: nextAt === null || state.halted ? null : Math.max(nextAt, budgetRetryAt),
            lastSuccessAt: run.lastSuccessAt || null, lastPostAt: run.lastPostAt || null,
            retrieved: run.retrieved ?? null, error: run.error || null };
    }) };
}
