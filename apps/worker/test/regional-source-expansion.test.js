import assert from "node:assert/strict";
import test from "node:test";
import { configuredConflictSources } from "../src/conflict-source-controls.js";
import { interleaveConflictRegions, parseConflictRss, probeConflictRssSource } from "../src/conflict-rss-fetcher.js";
import { getRssSources } from "../src/conflict-sources.js";
import { runConflictFeedFetch } from "../src/conflict-feed-runner.js";
import { fetchSingleTelegramSource } from "../src/conflict-telegram-fetcher.js";

test("regional interleaving keeps the busy publisher group from taking all initial slots", () => {
    const items = ["Africa", "Africa", "Africa", "Caribbean", "Oceania"].map((scope, id) => ({ id, region_scope: scope }));
    assert.deepEqual(interleaveConflictRegions(items).map(source => source.id), [0, 3, 4, 1, 2]);
});

test("probe reads only feed XML, revalidates dates on 304, and pending candidates stay gated", async t => {
    const source = getRssSources({ includeDisabled: true }).find(row => row.id === "mercopress-latin-america");
    assert.equal(source.enabled, false);
    const now = Date.now();
    const date = new Date(now - 60000).toUTCString();
    const xml = `<rss version="2.0"><channel><item><title>Regional cooperation to improve public health</title>
      <link>https://en.mercopress.com/2026/12/30/health-cooperation</link><pubDate>${date}</pubDate></item>
      <item><title>Humanitarian aid amid troop movements</title><link>https://en.mercopress.com/2026/12/30/relief</link>
      <pubDate>${date}</pubDate></item></channel></rss>`;
    const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
        assert.equal(String(url), source.url);
        assert.equal(options.redirect, "error");
        if (fetch.mock.callCount() > 1) {
            assert.equal(options.headers["If-None-Match"], '"fixture-etag"');
            return new Response(null, { status: 304 });
        }
        return new Response(xml, { headers: { "content-type": "application/rss+xml", etag: '"fixture-etag"' } });
    });
    const observed = await probeConflictRssSource(source, now);
    assert.equal(observed.ok, true);
    assert.equal(observed.recent72h, 2);
    assert.equal(observed.eligible, 1);
    const aged = await probeConflictRssSource(source, now + 73 * 3600_000);
    assert.equal(aged.recent72h, 0);
    const rows = new Map([["conflict-source:" + source.id, { last_message_id: 1 }]]);
    assert.equal(configuredConflictSources(rows, now, [source])[0].enabled, false);
    rows.set("conflict-probe:" + source.id, { last_message_id: 1, updated_at: new Date(now).toISOString() });
    assert.equal(configuredConflictSources(rows, now, [source])[0].enabled, true);
    assert.equal(configuredConflictSources(rows, now, [{ ...source, requires_context_probe: false }])[0].enabled, false);
});

test("Canada's documented Atom publication field and canonical article host are scoped to that feed", async () => {
    const source = getRssSources({ includeDisabled: true }).find(row => row.id === "canada-british-columbia-context");
    const published = "2026-12-23T13:06:10-05:00";
    const now = Date.parse(published) + 1000;
    const article = "https://www.canada.ca/en/fisheries-oceans/news/2026/12/regional-cooperation.html";
    const entry = href => `<entry><title>Regional cooperation on public health</title>
        <updated>${published}</updated><link rel="alternate" href="${href}"/></entry>`;
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom">${entry(article + "?campaign=example#ref")}
        ${entry(article.replace("www.canada.ca", "api.io.canada.ca"))}</feed>`;
    const result = await parseConflictRss(xml, source, now);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].url, article);
    assert.equal(result.items[0].published_at, "2026-12-23T18:06:10.000Z");
    assert.equal(result.items[0].raw._context_only, true);
    assert.deepEqual(result.rejections, { article_url: 1 });
    const untrustedUpdated = await parseConflictRss(xml, {
        ...source, context_article_policy: { ...source.context_article_policy, atomUpdatedIsPublication: false },
    }, now);
    assert.deepEqual(untrustedUpdated.rejections, { missing_publication: 2 });
    const forgedActivation = new Map([
        ["conflict-source:" + source.id, { last_message_id: 1 }],
        ["conflict-probe:" + source.id, { last_message_id: 1, updated_at: new Date(now).toISOString() }],
    ]);
    const [held] = configuredConflictSources(forgedActivation, now, [source]);
    assert.equal(held.enabled, false);
    assert.equal(held.sourceControl.manageable, false);
    assert.equal(held.sourceControl.testable, true);
});

test("Telegram forwards are measured separately and are never emitted as newly sourced reports", async t => {
    const url = "https://t.me/s/fixture";
    const date = new Date(Date.now() - 60_000).toISOString();
    t.mock.method(globalThis, "fetch", async () => new Response(
        `<div class="tgme_widget_message_wrap" data-post="Fixture/12">
        <div class="tgme_widget_message_forwarded_from"><a>Original publisher</a></div>
        <div class="tgme_widget_message_text">A retrospective report from another outlet</div><time datetime="${date}"></time></div>`));
    const result = await fetchSingleTelegramSource({ id: "telegram-forward-fixture", url, type: "telegram" });
    assert.deepEqual(result.items, []);
    assert.deepEqual(result.rejections, { forwarded: 1 });
    assert.equal(result.windows[72], 1);
});

test("cycle metrics distinguish filtered occurrences, duplicate URLs and source errors", async () => {
    const article = { url: "https://publisher.example/article", title: "Report" };
    const result = await runConflictFeedFetch({
        fetchRss: async () => ({ items: [article, article], fetched_item_count: 5,
            results: [{ source: { id: "rss" }, ok: true, duplicates: 1, rejections: { expired: 1, below_relevance: 1 } }] }),
        fetchLiveHtml: async () => ({ items: [], results: [{ source: { id: "html" }, ok: false, error: "unavailable" }] }),
        fetchTelegram: async () => ({ items: [], results: [] }),
    });
    assert.equal(result.filtered_item_count, 1);
    assert.equal(result.rejection_breakdown.feedDuplicates, 1);
    assert.equal(result.rejection_breakdown.crossFeedDuplicates, 1);
    assert.equal(result.rejection_breakdown.failedSources, 1);
    assert.equal(result.rejection_breakdown.unclassified, 0);
});
