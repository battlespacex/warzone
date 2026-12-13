import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createProviderPacer, describeCollectionOperation } from "../src/collection-diagnostics.js";
import { enrichConflictItem } from "../src/conflict-filter.js";
import { areNearDuplicateItems, runConflictFeedFetch } from "../src/conflict-feed-runner.js";
import { normalizeConflictItemToEventPayload, resolveEventLocation } from "../src/intelligence-normalizer.js";
import { classifyRssBody } from "../src/conflict-rss-fetcher.js";

test("classification accepts a specific military exercise but preserves map eligibility rules", () => {
    const item = enrichConflictItem({ title: "India and Nepal conduct a joint military exercise near Kathmandu",
        summary: "The exercise includes a simulated raid and infantry training." });
    assert.equal(item.is_conflict_relevant, true);
    assert.equal(item.category, "exercises");
    assert.equal(normalizeConflictItemToEventPayload(item).map_eligible, false);
    assert.equal(enrichConflictItem({ title: "Police arrest a man after a school shooting" }).is_conflict_relevant, false);
});

test("country-only and locality-only reports never obtain inferred map coordinates", () => {
    for (const [title, country] of [
        ["Militants struck a checkpoint in Khyber Pakhtunkhwa", "Pakistan"],
        ["Armed group clashed with soldiers near Baidoa", "Somalia"],
        ["Militants attacked a military checkpoint in Rakhine", "Myanmar"],
        ["Naval patrol intercepted a vessel in Sri Lanka", "Sri Lanka"],
        ["Artillery struck a military field position in Poland", "Poland"],
    ]) {
        const loc = resolveEventLocation({ title, source_country: "India" }, { conflictIntelligence: true });
        assert.equal(loc.country, country, title);
        assert.equal(loc.mapEligible, false);
        assert.equal(loc.lat, null);
    }
});

test("publisher-provided RSS body recovers qualified reports without a new HTTP fetch", () => {
    const report = classifyRssBody({
        title: "Border attack reported",
        summary: "An update from the region.",
        published_at: new Date().toISOString(),
        raw: { content: "Security forces came under artillery shelling at a checkpoint in Pakistan. Troops reported casualties." },
    }, 30);
    assert.equal(report.is_conflict_relevant, true);
    assert.equal(report.summary, "An update from the region.");
    assert.equal(resolveEventLocation(report, { conflictIntelligence: true }).country, "Pakistan");
    assert.equal(classifyRssBody({ title: "Local crime", raw: { content: "old story cited military shelling" } }, 30), null);
});

test("similar headlines at a city do not merge when the narratives describe different incidents", () => {
    const first = { title: "Militants attack military patrol in Peshawar", summary: "An ambush struck an armoured patrol outside a checkpoint.",
        url: "https://example.test/one", published_at: "2026-12-13T08:00:00Z" };
    const second = { title: "Militants attack military convoy in Peshawar", summary: "Two supply trucks were burned after a road blockade.",
        url: "https://example.test/two", published_at: "2026-12-13T09:00:00Z" };
    assert.equal(areNearDuplicateItems(first, second), false);
    assert.equal(areNearDuplicateItems(first, { ...first, url: "https://example.test/one?utm_source=syndication" }), true);
});

test("pacing spaces existing queries and distinguishes rate limiting from empty responses", async () => {
    let now = 10_000;
    const waits = [];
    const pace = createProviderPacer(5000, { clock: () => now, wait: async (delay) => { waits.push(delay); now += delay; } });
    await pace();
    now += 100;
    await pace();
    assert.deepEqual(waits, [4900]);
    const diagnostic = describeCollectionOperation({ name: "GDELT South Asia Alerts", collection_scope: "South Asia" }, "failed",
        { error: { response: { status: 429 }, message: "private path?token=secret" } });
    assert.equal(diagnostic.failure, "rate_limit");
    assert.equal(diagnostic.httpStatus, 429);
    assert.doesNotMatch(JSON.stringify(diagnostic), /secret|private/);
    const feeds = JSON.parse(readFileSync(new URL("../src/sources.json", import.meta.url))).feeds;
    const gdelt = feeds.filter((feed) => feed.parser === "gdelt");
    assert.equal(gdelt.length, 9);
    assert.ok(gdelt.every((feed) => feed.poll_interval_ms === 60_000 && !feed.query.includes(" AND ")));
});

test("failed conflict adapter does not hide another provider's valid empty response", async () => {
    const empty = { source_count: 1, success_count: 1, failed_count: 0, items: [],
        results: [{ source: { id: "fixture-live" }, ok: true, fetched_count: 0, items: [] }] };
    const result = await runConflictFeedFetch({
        fetchRss: async () => { throw Object.assign(new Error("network failure"), { code: "ECONNRESET" }); },
        fetchLiveHtml: async () => empty,
        fetchTelegram: async () => ({ source_count: 0, success_count: 0, failed_count: 0, items: [], results: [] }),
    });
    assert.equal(result.failed_source_count, 1);
    assert.equal(result.empty_source_count, 1);
    assert.equal(result.source_health.entries.find((entry) => entry.outcome === "failed").failure, "network");
});

test("GDELT indexing time alone never enters incident promotion", async () => {
    const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
    const start = source.indexOf('if (feed.parser === "gdelt") {');
    const branch = source.slice(start, source.indexOf('if (feed.parser === "eonet") {', start));
    const actual = new Date().toISOString();
    const inserted = [];
    const run = runInNewContext("(async (feed) => {" + branch + "})", {
        paceGdeltRequests: async () => {},
        axios: { get: async () => ({ data: { articles: [
            { seendate: actual },
            { seendate: actual, occurred_at: "2020-01-01T00:00:00.000Z" },
            { seendate: actual, occurred_at: actual },
        ] } }) },
        parseGdeltTimestamp: (value) => value || null,
        isActiveConflictItem: ({ occurred_at }) => occurred_at === actual,
        normalizeGdeltEvent: (item, occurredAt) => ({ ...item, occurred_at: occurredAt }),
        insertEventIfValid: async (item) => inserted.push(item) > 0,
        console: { log() {} },
    });
    const result = await run({ parser: "gdelt" });
    assert.equal(result.fetchedCount, 3);
    assert.equal(result.withoutIncidentTime, 1);
    assert.equal(result.storedCount, 1);
    assert.equal(inserted.length, 1);
    assert.equal(inserted[0].occurred_at, actual);
});
