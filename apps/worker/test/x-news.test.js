import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileQuotaStore } from "../../shared/provider-quota-store.js";
import { changeXConfig, readXConfig, X_NEWS_KEY, xBillingWindow, xNewsSnapshot } from "../../shared/x-news-state.js";
import { createXNewsScheduler, ingestXPublisherLeads } from "../src/x-news.js";

const minute = 60_000;
const day = 24 * 60 * minute;
const initial = Date.parse("2027-01-02T12:00:00Z");
const runtimeEnv = { X_NEWS_USAGE_APPROVED: "true", X_BEARER_TOKEN: "mock-token", X_NEWS_BILLING_ANCHOR_UTC: "2026-12-19" };
const source = (n, overrides = {}) => ({ name: "Publisher " + n, handle: "publisher" + n,
    category: "public news", region: "global", interval: null, enabled: false, authorId: "", rssSourceId: "", ...overrides });
const id = n => `9ab39d9b-e481-8248-aca9-${String(n).padStart(12, "0")}`;
const page = (posts, next_token) => Response.json({ data: posts, meta: { result_count: posts.length, next_token } });
const post = (id, at) => ({ id, author_id: "4", created_at: new Date(at).toISOString(), text: "Public health developments",
    entities: { urls: [{ expanded_url: "https://news.example.org/news/health" }] } });

async function fixture(t, options = {}) {
    const directory = await mkdtemp(join(tmpdir(), "stratops-x-test-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    let at = initial, calls = [], serial = 0, respond = () => page([]);
    const getStore = () => createFileQuotaStore(directory);
    const scheduler = () => createXNewsScheduler({ getStore, env: runtimeEnv, now: () => at,
        fetchImpl: (url, opts) => { calls.push({ url, opts }); return respond(url, opts); }, ...options });
    const write = fn => getStore().transact(X_NEWS_KEY, fn);
    const read = () => getStore().transact(X_NEWS_KEY, state => state, { shouldWrite: () => false });
    const change = (action, data, version) => write(state => {
        const config = readXConfig(state);
        const result = changeXConfig(config, { action, revision: version ?? config.revision, ...data }, at, id(++serial));
        if (result.config) state.config = { ...result.config, revision: config.revision + 1 };
        return result;
    });
    return { change, read, write, scheduler, calls, at: () => at, advance: ms => { at += ms; }, respond: fn => { respond = fn; } };
}

test("registers 40 accounts, enforces six active through concurrent edits, and switches and deletes sources", async t => {
    const h = await fixture(t);
    for (let i = 0; i < 40; i++) assert.ok((await h.change("save", { source: source(i, { enabled: i < 5 }) })).config);
    const config = readXConfig(await h.read());
    assert.equal(config.sources.length, 40);
    const contenders = config.sources.slice(5, 7);
    const edits = await Promise.all(contenders.map(item => h.change("save", { source: { ...item, enabled: true } }, config.revision)));
    assert.equal(edits.filter(item => item.config).length, 1);
    assert.ok(edits.some(item => item.error === "x_revision_changed"));
    assert.equal((await h.change("save", { source: source(41, { enabled: true }) })).error, "x_active_limit");
    assert.ok((await h.change("delete", { id: config.sources[0].id })).config);
    assert.ok((await h.change("save", { source: source(41, { enabled: true }) })).config);
    assert.equal(readXConfig(await h.read()).sources.filter(item => item.enabled).length, 6);
});

test("live interval edits, global apply, pause and re-enable affect independent schedules and preserve the ledger", async t => {
    const h = await fixture(t);
    await h.change("save", { source: source(1, { enabled: true, interval: 60 }) });
    await h.change("save", { source: source(2) });
    await h.change("settings", { enabled: true, interval: 30, applyAll: false });
    const worker = h.scheduler();
    h.advance(minute);
    await worker.run();
    const config = readXConfig(await h.read());
    const active = config.sources[0];
    assert.equal(h.calls.length, 1);
    assert.match(h.calls[0].url.searchParams.get("query"), /from:publisher1/);
    assert.equal(h.calls[0].url.searchParams.get("start_time"), "2027-01-02T12:00:00Z");
    assert.equal(h.calls[0].url.searchParams.has("expansions"), false);
    assert.equal(h.calls[0].opts.redirect, "error");
    h.advance(10 * minute);
    await h.change("settings", { enabled: true, interval: 5, applyAll: false });
    await worker.run();
    assert.equal(h.calls.length, 1);
    await h.change("save", { source: { ...active, interval: 5 } });
    await worker.run();
    assert.equal(h.calls.length, 2, "same worker saw shorter interval immediately");
    await h.change("save", { source: { ...active, interval: 120 } });
    h.advance(10 * minute);
    await h.scheduler().run();
    assert.equal(h.calls.length, 2, "restart respected the larger interval");
    await h.change("settings", { enabled: true, interval: 10, applyAll: true });
    await worker.run();
    assert.equal(h.calls.length, 3);
    await h.change("settings", { enabled: false, interval: 10, applyAll: false });
    h.advance(day);
    await worker.run();
    assert.equal(h.calls.length, 3);
    await h.change("settings", { enabled: true, interval: 10, applyAll: false });
    const reactivated = h.at();
    h.advance(minute);
    await h.scheduler().run();
    assert.equal(h.calls[3].url.searchParams.get("start_time"), new Date(reactivated).toISOString().replace(".000Z", "Z"));
});

test("pagination across restarts keeps its cutoff and advances the source cursor after the last page", async t => {
    const h = await fixture(t);
    await h.change("save", { source: source(1, { enabled: true }) });
    await h.change("settings", { enabled: true, interval: 5, applyAll: false });
    h.advance(minute);
    const high = "1000000000000000010", low = "1000000000000000008";
    h.respond(() => page([post(high, h.at() - 40_000)], "next-page"));
    await h.scheduler().run();
    const first = h.calls[0].url;
    h.advance(5000);
    h.respond(() => page([post(low, h.at() - 45_000)]));
    await h.scheduler().run();
    const second = h.calls[1].url;
    assert.equal(second.searchParams.get("next_token"), "next-page");
    assert.equal(second.searchParams.get("end_time"), first.searchParams.get("end_time"));
    assert.equal(second.searchParams.get("start_time"), first.searchParams.get("start_time"));
    h.advance(5 * minute);
    h.respond(() => page([]));
    await h.scheduler().run();
    assert.equal(h.calls[2].url.searchParams.get("since_id"), high);
    assert.equal((await h.read()).daily.reads, 2);
    assert.doesNotMatch(JSON.stringify(await h.read()), /mock-token|Public health developments/);
});

test("matching initial windows can share one request and a truncated group reverts to intact individual windows", async t => {
    const h = await fixture(t);
    await h.change("save", { source: source(1, { enabled: true, authorId: "4" }) });
    await h.change("save", { source: source(2, { enabled: true, authorId: "5" }) });
    await h.change("settings", { enabled: true, interval: 5, applyAll: false });
    h.advance(minute);
    const firstPost = post("1001", h.at() - 40_000);
    const secondPost = { ...post("1002", h.at() - 40_000), author_id: "5" };
    h.respond(() => page([firstPost], "truncated"));
    await h.scheduler().run();
    const grouped = h.calls[0].url.searchParams;
    assert.match(grouped.get("query"), /from:publisher1 OR from:publisher2/);
    assert.equal((await h.read()).daily.reads, 1);
    h.advance(5000);
    h.respond(url => page([url.searchParams.get("query").includes("publisher1") ? firstPost : secondPost]));
    await h.scheduler().run();
    await h.scheduler().run();
    for (const { url } of h.calls.slice(1)) {
        assert.doesNotMatch(url.searchParams.get("query"), /publisher1 OR publisher2/);
        assert.equal(url.searchParams.get("start_time"), grouped.get("start_time"));
        assert.equal(url.searchParams.get("end_time"), grouped.get("end_time"));
    }
    const state = await h.read();
    assert.deepEqual(state.config.sources.map(item => state.runtime[item.id].since), ["1001", "1002"]);
    assert.equal(state.daily.reads, 3, "the truncated paid page still counts");
    await h.change("settings", { enabled: false, interval: 5, applyAll: false });
    await h.change("settings", { enabled: true, interval: 5, applyAll: false });
    h.advance(minute);
    h.respond(() => page([post("2001", h.at() - 40_000),
        { ...post("2002", h.at() - 40_000), author_id: "5" }]));
    await h.scheduler().run();
    const complete = await h.read();
    assert.equal(h.calls.length, 4);
    assert.deepEqual(complete.config.sources.map(item => complete.runtime[item.id].since), ["2001", "2002"]);
});

test("atomically reserves one in-flight request and aborts a disabled source without recovering uncertain spend", async t => {
    const h = await fixture(t);
    await h.change("save", { source: source(1, { enabled: true }) });
    await h.change("settings", { enabled: true, interval: 5, applyAll: false });
    h.advance(minute);
    let dispatch;
    const started = new Promise(resolve => { dispatch = resolve; });
    const worker = h.scheduler();
    h.respond((url, opts) => {
        dispatch();
        return new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true }));
    });
    const running = worker.run();
    await started;
    await h.scheduler().run();
    assert.equal(h.calls.length, 1);
    const active = readXConfig(await h.read()).sources[0];
    await h.change("save", { source: { ...active, enabled: false } });
    await worker.wake();
    await running;
    assert.equal((await h.read()).daily.reads, 10);
    h.advance(day);
    await worker.run();
    assert.equal(h.calls.length, 1);
});

test("billing anniversaries, the daily cap, remaining-page capacity and backoff are persistent", async t => {
    const h = await fixture(t);
    await h.change("save", { source: source(1, { enabled: true }) });
    await h.change("settings", { enabled: true, interval: 5, applyAll: false });
    h.advance(minute);
    const period = xBillingWindow(runtimeEnv.X_NEWS_BILLING_ANCHOR_UTC, h.at());
    assert.equal(new Date(period.end).toISOString(), "2027-01-19T00:00:00.000Z");
    await h.write(state => { state.daily = { date: "2027-01-02", reads: 101 }; });
    await h.scheduler().run();
    assert.equal(h.calls.length, 0);
    await h.write(state => { state.daily.reads = 0; state.billing = { ...period, reads: 3391, spend: 12_000_000 }; });
    await h.scheduler().run();
    assert.equal(h.calls.length, 0);
    await h.write(state => { state.billing.reads = 100; state.billing.spend = 16_960_000; });
    await h.scheduler().run();
    assert.equal(h.calls.length, 0);
    assert.equal(xNewsSnapshot(await h.read(), h.at()).usage.warning, 90);
    h.advance(20 * day);
    h.respond(() => new Response(null, { status: 429, headers: { "retry-after": "3600" } }));
    await h.scheduler().run();
    assert.equal((await h.read()).billing.spend, 50_000);
    h.advance(55 * minute);
    await h.scheduler().run();
    assert.equal(h.calls.length, 1);
    h.advance(5 * minute);
    h.respond(() => page([]));
    await h.scheduler().run();
    assert.equal(h.calls.length, 2);
    assert.equal((await h.read()).billing.spend, 50_000);
});

test("no API dispatch without approval, a valid billing anchor, or a durable reservation", async () => {
    for (const env of [{}, { ...runtimeEnv, X_NEWS_BILLING_ANCHOR_UTC: "" }, runtimeEnv]) {
        const scheduler = createXNewsScheduler({ env, now: () => initial, getStore: () => { throw new Error("database unavailable"); },
            fetchImpl: () => assert.fail("unexpected X request") });
        await scheduler.run();
    }
});

test("publisher-only writing preserves independent attribution and ignores map-eligible records", async () => {
    const url = "https://news.example.org/news/health";
    const source = { id: "publisher" };
    const article = { url, title: "Publisher title", published_at: "2027-01-02T11:00:00Z", source_name: "Publisher", raw: { _context_only: true, author: "Reporter" } };
    const result = await ingestXPublisherLeads(new Map([["publisher", { source, urls: new Set([url]) }]]), {
        db: { from: () => ({ select: () => ({ in: async () => ({ data: [] }) }) }) },
        fetchSources: async () => ({ items: [article, { ...article, lat: 10, lon: 20 }] }),
        storeItems: async rows => { assert.deepEqual(rows, [article]); return { ok: true, inserted_count: 1 }; },
    });
    assert.deepEqual(result, { acceptedCount: 1, storedCount: 1, mapEligibleCount: 0 });
});

test("legacy source audit never calls the paid API", async () => {
    const audit = await readFile(new URL("../src/source-audit-once.js", import.meta.url), "utf8");
    assert.doesNotMatch(audit, /api\.x\.com|X_BEARER_TOKEN/);
});

