import { randomUUID } from "node:crypto";
import { contextArticleUrl, readContextArticlePolicy } from "./context-article-policy.js";
import { nextXScan, readXConfig, xBillingWindow, xSourceState, X_LIMITS, X_NEWS_KEY, X_SEARCH_LAG_MS } from "../../shared/x-news-state.js";

const MINUTE = 60_000;
const DAY = 86_400_000;
const TIMEOUT = 15_000;
const ID = /^[1-9]\d{0,18}$/;
const TOPICS = '(humanitarian OR displacement OR refugees OR "peace talks" OR diplomacy OR sanctions OR ceasefire OR "civilian aid")';
const TACTICAL = /\b(?:convoy|troops?|brigade|patrol|launch site|missile|drone|target|coordinates|flight path|ship position)\b|[-+]?\d{1,3}\.\d{2,}\s*[,;/ ]\s*[-+]?\d{1,3}\.\d{2,}/i;
const utcDay = at => new Date(at).toISOString().slice(0, 10);
const timestamp = at => new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");
const maxId = (a, b) => !a || b && BigInt(b) > BigInt(a) ? b : a;
const stillActive = (state, source) => {
    const config = readXConfig(state);
    return config.enabled && config.sources.some(current =>
        current.id === source.id && current.enabled && current.generation === source.generation);
};

function reserve(state, at, window, price, leaseId) {
    const config = readXConfig(state);
    if (!config.enabled || state.halted || state.lease?.until > at || state.blockedUntil > at ||
        at % DAY >= DAY - 60_000 || at >= window.end - 60_000) return null;
    const due = config.sources
        .filter(item => item.enabled && nextXScan(state, item, config) <= at)
        .sort((a, b) => nextXScan(state, a, config) - nextXScan(state, b, config));
    const source = due[0];
    if (!source) return null;

    const day = utcDay(at);
    const monthly = state.billing;
    if (state.daily?.date > day || monthly?.start > window.start) return null;
    const daily = state.daily?.date === day ? state.daily.reads : 0;
    const dailySpend = state.daily?.date === day ? state.daily.spend ?? daily * price : 0;
    const old = monthly || state.monthly;
    const carry = monthly ? window.start < monthly.end :
        state.monthly?.date >= utcDay(window.start).slice(0, 7);
    const reads = carry ? old.reads : 0;
    const spend = carry ? old.spend : 0;
    if ([daily, dailySpend, reads, spend].some(value => !Number.isSafeInteger(value) || value < 0) ||
        daily + X_LIMITS.page > X_LIMITS.day || reads + X_LIMITS.page > X_LIMITS.cycle ||
        spend + X_LIMITS.page * price > X_LIMITS.micros) return null;

    const run = xSourceState(state, source);
    const end = Math.floor((at - X_SEARCH_LAG_MS) / 1000) * 1000;
    const freshness = (source.interval ?? config.interval) * MINUTE;
    const recent = run.lastSuccessAt && at - run.lastSuccessAt <= freshness + 15 * MINUTE;
    const range = run.page && at - run.page.end < 6 * DAY ? run.page : {
        end, since: recent ? run.since : null,
        start: Math.max(Math.ceil(source.startAt / 1000) * 1000,
            recent ? run.end || 0 : end - freshness),
    };
    if (range.start >= range.end) return null;
    // Only share a virgin window with an identical cutoff and a pinned identity.
    // Returning to independent scans on a truncated group leaves every cursor intact.
    const members = [source];
    if (source.authorId && !run.page && !run.lastSuccessAt) {
        const authors = new Set([source.authorId]);
        for (const peer of due.slice(1)) {
            const peerRun = xSourceState(state, peer);
            if (!peer.authorId || authors.has(peer.authorId) || peerRun.page || peerRun.lastSuccessAt ||
                peer.startAt !== source.startAt || (peer.interval ?? config.interval) * MINUTE !== freshness) continue;
            authors.add(peer.authorId);
            members.push(peer);
        }
    }
    state.daily = { date: day, reads: daily + X_LIMITS.page, spend: dailySpend + X_LIMITS.page * price };
    state.billing = { ...window, reads: reads + X_LIMITS.page, spend: spend + X_LIMITS.page * price };
    state.price = price;
    state.lease = { id: leaseId, until: at + 90_000 };
    state.runtime ||= {};
    const configured = new Set(config.sources.map(item => item.id));
    for (const id of Object.keys(state.runtime)) if (!configured.has(id)) delete state.runtime[id];
    for (const member of members) {
        state.runtime[member.id] = { ...xSourceState(state, member), handle: member.handle, generation: member.generation,
            attemptAt: at, page: range };
    }
    return { members, range, day, price, cycle: window.start, leaseId };
}

function retryAt(response, at, delay) {
    const raw = response.headers.get("retry-after");
    const retry = /^\d+$/.test(raw || "") ? at + Number(raw) * 1000 : Date.parse(raw);
    const reset = Number(response.headers.get("x-rate-limit-reset")) * 1000;
    return Math.max(at + delay, ...[retry, reset].filter(Number.isSafeInteger));
}

function complete(state, claim, outcome, at) {
    if (state.lease?.id !== claim.leaseId) return false;
    delete state.lease;
    if (outcome.count !== undefined) {
        const difference = outcome.count - X_LIMITS.page;
        if (state.daily.date === claim.day) {
            state.daily.reads += difference;
            state.daily.spend += difference * claim.price;
        }
        if (state.billing.start === claim.cycle) {
            state.billing.reads += difference;
            state.billing.spend += difference * claim.price;
        }
    }
    if (outcome.halt) state.halted = true;
    if (outcome.blockedUntil) state.blockedUntil = Math.max(state.blockedUntil || 0, outcome.blockedUntil);
    if (outcome.cancelled) return [];
    return claim.members.filter(source => stillActive(state, source) &&
        completeSource(state.runtime[source.id], claim, outcome, outcome.perSource?.get(source.id), at));
}

function completeSource(run, claim, outcome, batch, at) {
    if (outcome.error) {
        run.failures = Math.min(12, (run.failures || 0) + 1);
        run.retryAt = Math.max(outcome.blockedUntil || 0, at + Math.min(6 * 60, 5 * 2 ** (run.failures - 1)) * MINUTE);
        run.error = outcome.error;
        return false;
    }
    run.error = null;
    run.failures = 0;
    run.retryAt = null;
    run.lastPostAt = Math.max(run.lastPostAt || 0, batch.latestPostAt || 0) || null;
    if (claim.members.length > 1 && outcome.next) return false;
    const highest = maxId(claim.range.highest, batch.highest);
    const retrieved = (claim.range.retrieved || 0) + batch.count;
    run.retrieved = retrieved;
    if (outcome.next) {
        run.page = { ...claim.range, highest, retrieved, seen: batch.seen, token: outcome.next };
    } else {
        run.since = maxId(claim.range.since, highest);
        run.end = claim.range.end;
        run.lastSuccessAt = at;
        delete run.page;
    }
    return true;
}

function readPage(posts, source, range) {
    const seen = new Set(range.seen);
    const articles = new Set();
    let highest, latest, latestPostAt, count = 0;
    for (const post of posts) {
        count++;
        if (source.authorId && post?.author_id !== source.authorId) continue;
        if (typeof post?.id !== "string" || !ID.test(post.id)) continue;
        highest = maxId(highest, post.id);
        const time = Date.parse(post.created_at);
        if (!Number.isFinite(time) || time < source.startAt || time > range.end) continue;
        latestPostAt = Math.max(latestPostAt || 0, time);
        if (seen.has(post.id) || range.since && BigInt(post.id) <= BigInt(range.since)) continue;
        seen.add(post.id);
        if (post.withheld || TACTICAL.test(post.text || "")) continue;
        if (!latest || time > latest.time) latest = { id: post.id, time };
        for (const entity of (Array.isArray(post.entities?.urls) ? post.entities.urls : []).slice(0, 8)) {
            const url = entity?.unwound_url || entity?.expanded_url;
            if (typeof url === "string" && url.startsWith("https://") && url.length <= 2048) articles.add(url);
        }
    }
    return { articles, count, highest, latest, latestPostAt, seen: [...seen] };
}

export function createXNewsScheduler({ env = process.env, getStore, fetchImpl = globalThis.fetch,
    now = Date.now, publisherSource, ingest = async () => {}, reportError = () => {} }) {
    const token = env.X_BEARER_TOKEN?.trim();
    const price = Number(env.X_NEWS_POST_READ_MICRO_USD || 5000);
    const anchor = env.X_NEWS_BILLING_ANCHOR_UTC;
    const configured = env.X_NEWS_USAGE_APPROVED === "true" && Boolean(token && !/\s/.test(token)) &&
        Number.isSafeInteger(price) && price >= 5000 && price * X_LIMITS.page <= X_LIMITS.micros && Boolean(xBillingWindow(anchor, now()));
    const recent = new Map();
    let processing = false;
    let pending;
    let queued = false;
    let timer;
    let lastErrorAt = -Infinity;

    async function read(store) {
        return store.transact(X_NEWS_KEY, state => state, { shouldWrite: () => false });
    }

    async function request(claim, signal) {
        const query = new URL("https://api.x.com/2/tweets/search/recent");
        const handles = claim.members.map(source => `from:${source.handle}`);
        const accounts = handles.length > 1 ? `(${handles.join(" OR ")})` : handles[0];
        query.searchParams.set("query", `${accounts} ${TOPICS} has:links -has:geo -is:retweet -is:reply -is:quote`);
        query.searchParams.set("max_results", X_LIMITS.page);
        query.searchParams.set("sort_order", "recency");
        query.searchParams.set("end_time", timestamp(claim.range.end));
        query.searchParams.set("tweet.fields", "author_id,created_at,entities,withheld");
        if (claim.range.since) query.searchParams.set("since_id", claim.range.since);
        else query.searchParams.set("start_time", timestamp(claim.range.start));
        if (claim.range.token) query.searchParams.set("next_token", claim.range.token);
        try {
            const response = await fetchImpl(query, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
                signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]), redirect: "error" });
            if (!response.ok) {
                const status = response.status;
                const sharedDelay = [400, 401, 402, 403].includes(status) ? DAY : status === 429 ? 15 * MINUTE : 0;
                await response.body?.cancel();
                return { error: `X HTTP ${status}`, ...(sharedDelay && { blockedUntil: retryAt(response, now(), sharedDelay) }) };
            }
            const body = await response.json();
            const count = body?.meta?.result_count;
            const posts = body?.data ?? (count === 0 ? [] : null);
            if (!Array.isArray(posts) || count !== posts.length || body.errors?.length) return { error: "Invalid X response" };
            if (count > X_LIMITS.page) return { count, halt: true, error: "X exceeded its page limit" };
            const next = body.meta.next_token;
            if (next !== undefined && (typeof next !== "string" || !next.length || next.length > 2048 || next === claim.range.token)) {
                return { count, error: "Invalid X pagination response" };
            }
            return { posts, count, next,
                ...(response.headers.get("x-rate-limit-remaining") === "0" && { blockedUntil: retryAt(response, now(), 15 * MINUTE) }) };
        } catch {
            return { error: "X request interrupted or timed out" };
        }
    }

    async function run() {
        if (!configured || processing) return;
        const window = xBillingWindow(anchor, now());
        if (!window) return;
        processing = true;
        try {
            const store = getStore();
            const snapshot = await read(store);
            if (!readXConfig(snapshot).sources.some(source => source.enabled &&
                nextXScan(snapshot, source, readXConfig(snapshot)) <= now()) || !readXConfig(snapshot).enabled) return;
            const leaseId = randomUUID();
            const claim = await store.transact(X_NEWS_KEY, state => reserve(state, now(), window, price, leaseId), { shouldWrite: Boolean });
            if (!claim) return;
            const controller = new AbortController();
            pending = { claim, controller };
            const current = await read(store);
            if (!claim.members.every(source => stillActive(current, source)) || current.lease?.id !== leaseId || now() >= current.lease.until - TIMEOUT ||
                xBillingWindow(anchor, now())?.start !== claim.cycle || utcDay(now()) !== claim.day) {
                await store.transact(X_NEWS_KEY, state => complete(state, claim, { count: 0, cancelled: true }, now()));
                return;
            }
            const outcome = await request(claim, controller.signal);
            if (outcome.posts) {
                outcome.perSource = new Map(claim.members.map(source => [source.id,
                    readPage(outcome.posts.filter(post => claim.members.length === 1 || post?.author_id === source.authorId), source, claim.range)]));
            }
            const committed = await store.transact(X_NEWS_KEY, state => complete(state, claim, outcome, now()));
            pending = null;
            if (!committed) return;
            const groups = new Map();
            for (const member of committed) {
                const batch = outcome.perSource.get(member.id);
                if (batch.latest) recent.set(member.id, { generation: member.generation, expires: now() + 5 * MINUTE, latest: batch.latest });
                const source = batch.articles.size && member.rssSourceId && await publisherSource(member.rssSourceId);
                const policy = source && readContextArticlePolicy(source);
                if (!policy) continue;
                const urls = [...batch.articles].map(url => contextArticleUrl(url, policy)).filter(Boolean);
                if (!urls.length) continue;
                if (!groups.has(source.id)) groups.set(source.id, { source, urls: new Set() });
                for (const url of urls) groups.get(source.id).urls.add(url);
            }
            if (groups.size) await ingest(groups);
        } catch {
            if (now() - lastErrorAt >= 15 * MINUTE) {
                lastErrorAt = now();
                reportError("X discovery could not complete. Check the scheduler and quota store.");
            }
        } finally {
            pending = null;
            processing = false;
            if (queued) { queued = false; void run(); }
        }
    }

    async function wake() {
        for (const [id, value] of recent) if (now() >= value.expires) recent.delete(id);
        if (pending) {
            const active = pending;
            try {
                const state = await read(getStore());
                if (!active.claim.members.every(source => stillActive(state, source))) active.controller.abort();
            } catch { active.controller.abort(); }
        }
        if (processing) queued = true;
        else void run();
    }

    return { run, wake, start() {
        if (configured && !timer) {
            timer = setInterval(() => void run(), 5000);
            timer.unref?.();
            void run();
        }
    }, stop() {
        clearInterval(timer);
        timer = undefined;
        queued = false;
        pending?.controller.abort();
    }, references() {
        return { configured, posts: [...recent].filter(([, value]) => value.expires > now())
            .map(([id, { generation, latest }]) => ({ id, generation, postId: latest.id, time: latest.time })) };
    } };
}


export async function ingestXPublisherLeads(groups, { db, fetchSources, storeItems }) {
    const urls = [...new Set([...groups.values()].flatMap(group => [...group.urls]))];
    const { data, error } = await db.from("conflict_feed_items")
        .select("url").in("url", urls);
    if (error) throw new Error("X discovery could not check publisher article storage.");
    const existing = new Set((data || []).map(item => item.url));
    const sources = [...groups.values()]
        .filter(group => [...group.urls].some(url => !existing.has(url)))
        .map(group => group.source);
    const collected = sources.length ? await fetchSources({ sources, concurrency: 2 }) : { items: [] };
    const items = collected.items.filter(item => item.raw?._context_only === true && item.lat == null && item.lon == null);
    // Persist independently fetched publisher metadata for the normal feed as
    // well, since discovery and scheduled collection share its hourly window.
    const stored = items.length ? await storeItems(items) : { ok: true };
    if (!stored.ok) throw new Error("X discovery could not store approved publisher articles.");
    const publisherMatches = new Set(items.map(item => item.url));
    return {
        acceptedCount: urls.filter(url => existing.has(url) || publisherMatches.has(url)).length,
        storedCount: (stored.inserted_count || 0) + (stored.updated_count || 0),
        mapEligibleCount: 0,
    };
}
