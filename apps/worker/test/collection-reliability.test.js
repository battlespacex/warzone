import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createProviderPacer, describeCollectionOperation, readGdeltArticles } from "../src/collection-diagnostics.js";
import { enrichConflictItem } from "../src/conflict-filter.js";
import { areNearDuplicateItems, dedupeConflictItems, runConflictFeedFetch } from "../src/conflict-feed-runner.js";
import { fetchReliefWebConflictItems } from "../src/conflict-reliefweb-fetcher.js";
import { promoteConflictFeedItemsToEvents } from "../src/conflict-event-promoter.js";
import { normalizeConflictFeedItemForStorage, normalizeConflictItemToEventPayload, resolveEventLocation } from "../src/intelligence-normalizer.js";
import { classifyRssBody, fetchAllRssConflictItems, fetchSingleRssSource, parseConflictRss } from "../src/conflict-rss-fetcher.js";
import { getRssSources } from "../src/conflict-sources.js";
import { contextArticleUrl, readContextArticlePolicy } from "../src/context-article-policy.js";
import { fetchSingleLiveHtmlSource } from "../src/conflict-live-fetcher.js";
import { fetchSingleTelegramSource } from "../src/conflict-telegram-fetcher.js";
import { getSourceHealth, recordSourceFailure, recordSourceSuccess, resetSourceHealth, shouldAttemptSource } from "../src/source-health.js";
import * as sourceHealth from "../src/source-health.js";
import { createWorkerHealth } from "../src/worker-health.js";
import { parseAbsolutePublicationDate } from "../src/conflict-article-publication.js";
import { readSharedRss, registerSharedRssUrls } from "../src/shared-rss-download.js";

test("editorial candidates blocked by review are absent from active collection", () => {
    const activeIds = new Set(getRssSources().map(source => source.id));
    const inventory = getRssSources({ includeDisabled: true });
    const reviewed = inventory.filter(source => source.context_only && source.id.endsWith("-candidate") && source.disabled_reason);
    assert.ok(reviewed.length >= 31);
    for (const source of reviewed) {
        assert.equal(source.enabled, false, source.id);
        assert.equal(source.map_eligible, false, source.id);
        assert.equal(activeIds.has(source.id), false, source.id);
    }
    for (const source of inventory.filter(({ id }) => id.startsWith("un-news-"))) {
        assert.ok(!activeIds.has(source.id));
        assert.match(source.disabled_reason, /licence/);
    }
});

test("exact approved RSS duplicates share only successful downloads", async () => {
    const url = "https://publisher.example/rss";
    registerSharedRssUrls([url]);
    const xml = "<rss><channel></channel></rss>";
    let calls = 0;
    const download = async () => { calls++; return xml; };
    await assert.rejects(readSharedRss(url, async () => { throw new Error("temporary outage"); }), /temporary outage/);
    const [general, conflict] = await Promise.all([readSharedRss(url, download), readSharedRss(url, download)]);
    assert.deepEqual(general, { xml, reused: false });
    assert.deepEqual(conflict, { xml, reused: true });
    await readSharedRss(url + "?edition=africa", download);
    assert.equal(calls, 2);
});

test("source diagnostics retain attempt timestamps and classify local worker failures without borrowing another pipeline status", () => {
    const health = createWorkerHealth({ clock: () => Date.parse("2026-12-21T20:47:45Z"), logger: { log() {}, warn() {} } });
    const firstAt = "2026-12-21T20:47:02.000Z";
    const secondAt = "2026-12-21T20:47:25.000Z";
    const first = describeCollectionOperation({ id: "USGS", parser: "usgs" }, "failed", {
        health: { last_status_code: 200, last_failure: firstAt }, error: new TypeError("bad transport value"),
    });
    const second = describeCollectionOperation({ id: "EONET", parser: "eonet" }, "failed", {
        observedAt: secondAt, error: Object.assign(new Error("ledger unavailable"), { code: "EACCES" }),
    });
    health.complete("general", { operations: [first, second] });
    const [seismic, wildfire] = health.snapshot().sourceHealth.general;
    assert.equal(seismic.lastFailureAt, firstAt);
    assert.equal(seismic.lastFailure, "worker_error");
    assert.equal(seismic.httpStatus, null);
    assert.equal(wildfire.lastFailureAt, secondAt);
    assert.equal(wildfire.lastFailure, "local_io");
    const dependency = describeCollectionOperation({ id: "Cloudflare", parser: "network-cloudflare" }, "failed", {
        error: Object.assign(new Error("Shared quota store unavailable"), { code: "QUOTA_STORAGE", dependencyStatus: 403 }),
    });
    assert.equal(dependency.failure, "quota_storage");
    assert.equal(dependency.httpStatus, null);
    assert.equal(dependency.dependencyStatus, 403);
});

test("general RSS and civilian handlers record successful, downstream-failed and throttled attempts separately", async () => {
    const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
    const healthImports = source.match(/import\s*\{([^{}]+)\}\s*from "\.\/source-health\.js"/)[1].split(",")
        .map(name => name.trim()).filter(Boolean);
    const start = source.indexOf("function feedHealthSource(");
    const end = source.indexOf("const CONFLICT_FEED_ENABLED", start);
    const rssTextHelpers = source.slice(source.indexOf("function rssTag("), source.indexOf("function passesMilitaryFilter("));
    const rss = source.slice(source.indexOf("async function downloadGeneralRss("), source.indexOf("async function processNotamFeed("));
    const civilian = source.slice(source.indexOf("async function processCivilianFeed("), source.indexOf("async function processManualAlertsFeed("));
    const dispatch = `async function processFeed(feed, progress) {
        return feed.parser === "rss" ? processRssFeed(feed, progress) : processCivilianFeed(feed, progress);
    }`;
    const xml = `<rss><channel><item><title> <![CDATA[Fixture headline]]> </title>
      <pubDate> <![CDATA[Sun, 20 Dec 2026 10:00:00 GMT]]> </pubDate>
      <link rel="alternate" data-href="https://wrong.test/ignored" href="https://publisher.test/story"/>
    </item></channel></rss>`;
    const generalItem = runInNewContext(rssTextHelpers + `\n[rssTag(xml, "title"), rssTag(xml, "pubDate"), rssArticleUrl(xml)]`,
        { xml, URL });
    assert.deepEqual([...generalItem], ["Fixture headline", "Sun, 20 Dec 2026 10:00:00 GMT", "https://publisher.test/story"]);
    const log = [];
    const run = runInNewContext([source.slice(start, end), rssTextHelpers, rss, civilian, dispatch, "runFeedGroup"].join("\n"), {
        ...Object.fromEntries(healthImports.map(name => [name, sourceHealth[name]])),
        WORKER_FEED_TIMEOUT_MS: 60_000, activeWorkerFeeds: new Map(),
        workerFeedKey: feed => feed.id, withWorkerTimeout: task => task,
        runLockedWorkerJob: (_name, work) => work(), describeCollectionOperation, readSharedRss,
        console: { log() {}, warn: message => log.push(message) },
        axios: { get: async url => {
            if (url.endsWith("/restricted")) throw Object.assign(new Error("private argument https://example.test/?key=secret"), { status: 403 });
            if (url.endsWith("/html")) return { data: "<html/>", headers: { "content-type": "text/html" } };
            return { data: xml, headers: {} };
        } },
        normalizeRssItem: async () => null, getSourceConfig: async () => null,
        parseCivilianObservations: async () => ({ fetched: 1, rows: [{}], windows: { 24: 1, 48: 1, 72: 1 } }),
        storeCivilianObservations: async () => { throw new Error("Civilian observation database write failed"); },
        supabase: {}, storedCivilianObservationKeys: new Map(),
    });
    const feed = (id, parser) => ({ id, name: id, parser, url: `https://example.test/${id}` });
    const fixtures = [feed("news", "rss"), feed("html", "rss"), feed("disasters", "gdacs"), feed("restricted", "rss")];
    const cycle = await run("test-general", fixtures);
    assert.equal(cycle.successfulOperations, 1);
    assert.equal(cycle.failedOperations, 3);
    const [ok, html, storage, restriction] = cycle.operations;
    assert.ok(ok.lastSuccessAt);
    assert.equal(ok.lastFailureAt, null);
    assert.equal(ok.download, "fetched");
    assert.ok(html.downloadedAt);
    assert.equal(html.failureStage, "parse");
    assert.equal(html.failure, "parse");
    assert.equal(storage.failureStage, "storage");
    assert.equal(storage.failure, "storage");
    assert.ok(storage.downloadedAt);
    assert.equal(storage.lastSuccessAt, null);
    assert.equal(restriction.failure, "access_denied");
    assert.equal(restriction.httpStatus, 403);
    assert.equal(restriction.downloadedAt, undefined);
    assert.doesNotMatch(JSON.stringify([cycle, log]), /private argument|key=secret/);
    const cooldown = await run("test-general", [fixtures[3]]);
    assert.equal(cooldown.cooldownOperations, 1);
    assert.equal(cooldown.failedOperations, 0);
    const health = createWorkerHealth({ logger: { log() {}, warn() {} } });
    health.complete("general", cycle);
    health.complete("general", cooldown);
    const records = health.snapshot().sourceHealth.general;
    assert.equal(records.find(record => record.provider === "disasters").lastDownloadAt, storage.downloadedAt);
    assert.equal(records.find(record => record.provider === "html").lastFailureMessage, "RSS endpoint returned HTML instead of XML");
    assert.equal(records.find(record => record.provider === "restricted").lastFailure, "access_denied");
});

test("humanitarian context can be established by feed text with an explicit publication date", async () => {
    const source = getRssSources({ includeDisabled: true }).find(({ registry_candidate_id }) => registry_candidate_id === 144);
    const now = new Date().toUTCString();
    const xml = `<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>UN News</title>
      <item><title>Communities face a difficult winter</title><description>Food aid is reaching refugee families.</description>
      <pubDate>Invalid</pubDate><dc:date>${now}</dc:date><link>https://news.un.org/en/story/2026/12/1234567</link></item>
      </channel></rss>`;
    const result = await parseConflictRss(xml, source);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].category, "humanitarian");
    assert.equal(result.items[0].raw._context_only, true);
});

test("a bad Atom date does not discard other entries or make an update a publication", async () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <entry><title>Undated article</title><published>invalid</published><updated>invalid</updated>
        <link href="https://publisher.test/undated"/></entry>
      <entry><title>Original publication</title><published>invalid</published><updated>2026-12-21T11:00:00Z</updated>
        <dc:date>2026-12-20T16:00:00Z</dc:date><link href="https://publisher.test/original"/></entry>
      <entry><title>Valid article</title><published>2026-12-21T10:00:00Z</published>
        <link href="https://publisher.test/valid"/></entry>
    </feed>`;
    const result = await parseConflictRss(xml, {}, Date.parse("2026-12-21T12:00:00Z"));
    assert.equal(result.parsedCount, 3);
    assert.deepEqual(result.items.map(item => item.published_at), [null, "2026-12-20T16:00:00.000Z", "2026-12-21T10:00:00.000Z"]);
});

test("context Atom links use approved alternate article paths and preserve shared publisher attribution", async () => {
    const source = getRssSources({ includeDisabled: true }).find(source => source.id === "un-news-asia-pacific");
    const entry = links => `<entry><title>Food aid reaches refugee families</title>
      <published>2026-12-21T10:00:00Z</published>${links}</entry>`;
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom">
      ${entry('<link rel="self" href="https://news.un.org/en/story/2026/12/999"/>'
          + '<link rel="alternate" href="/en/story/2026/12/123"/>')}
      ${entry('<link rel="self" href="https://news.un.org/en/story/2026/12/998"/>')}
      ${entry('<link rel="alternate" href="//other.example/en/story/2026/12/123"/>')}
    </feed>`;
    const result = await parseConflictRss(xml, source, Date.parse("2026-12-21T12:00:00Z"));
    assert.deepEqual(result.rejections, { article_url: 2 });
    assert.equal(result.items[0].url, "https://news.un.org/en/story/2026/12/123");
    assert.equal(result.items[0].source_id, "un-news-humanitarian");
    assert.equal(result.items[0].raw._context_only, true);
});

test("UN Geneva accepts only reviewed article routes and retains dated humanitarian headlines as context", async () => {
    const source = getRssSources({ includeDisabled: true }).find(feed => feed.id === "un-geneva-press-items");
    assert.equal(source.enabled, false);
    assert.equal((await fetchSingleRssSource(source)).skipped, true);
    const policy = readContextArticlePolicy(source);
    const path = "/en/news-media/press-briefing/2026/12/example-briefing";
    assert.equal(contextArticleUrl(path + "?tracking=%2f#section", policy), policy.origin + path);
    for (const url of [
        "http://www.ungeneva.org" + path, "https://other.test" + path,
        "https://user@www.ungeneva.org" + path, "https://www.ungeneva.org:444" + path,
        "https://www.ungeneva.org.other.test" + path, "/en/news-media/press-centre",
        "/news-media/press-items-list/rss.xml", path.replace("example-", "%2f"), "/temporary/.." + path,
    ]) assert.equal(contextArticleUrl(url, policy), null, url);
    assert.equal(readContextArticlePolicy({ ...source, url: "https://other.test/feed" }), null);
    assert.equal(readContextArticlePolicy({ ...source, context_article_policy: { origin: policy.origin, paths: ["/*"] } }), null);
    const unapproved = await fetchSingleRssSource({ ...source, id: "unapproved-context", enabled: true, context_article_policy: null });
    assert.equal(unapproved.error.code, "SOURCE_NOT_CONFIGURED");

    const entry = (title, link, date = "Mon, 21 Dec 2026 10:00:00 GMT") => `<item>
      <title>${title}</title><link>${link}</link><pubDate>${date}</pubDate></item>`;
    const xml = `<rss version="2.0"><channel><title>UN Geneva</title>
      ${entry("Food aid reaches refugee families", path)}
      ${entry("Food aid reaches refugee families", policy.origin + path + "?tracking=2")}
      ${entry("Food aid and troop positions", path + "-tactical")}
      ${entry("Food aid reaches refugee families", path + "-undated", "invalid")}
      ${entry("A film wins a prize", path + "-unrelated")}
    </channel></rss>`;
    const result = await parseConflictRss(xml, source, Date.parse("2026-12-21T12:00:00Z"));
    assert.equal(result.duplicates, 1);
    assert.deepEqual(result.rejections, { tactical: 1, missing_publication: 1, below_relevance: 1 });
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].source_name, "UN Geneva");
    assert.equal(result.items[0].published_at, "2026-12-21T10:00:00.000Z");
    assert.equal(normalizeConflictItemToEventPayload(result.items[0]).map_eligible, false);
});

test("a first context pass evaluates the entire feed with separate 24, 48 and 72 hour coverage", async () => {
    const now = Date.parse("2026-12-21T12:00:00Z");
    const source = getRssSources({ includeDisabled: true }).find(({ registry_candidate_id }) => registry_candidate_id === 144);
    const item = (id, age, title = "Food aid reaches refugees") =>
        `<item><title>${title}</title><pubDate>${new Date(now - age * 3_600_000).toUTCString()}</pubDate>
         <link>https://news.un.org/en/story/2026/12/${id}</link></item>`;
    const good = Array.from({ length: 12 }, (_, i) => item(1000 + i, i < 4 ? 1 : i < 8 ? 30 : 53));
    const xml = `<rss version="2.0"><channel><title>UN</title>${good.join("")}
      ${item(1000, 1)}${item(2000, 73)}${item(2001, -1)}${item(2002, 48, "Food aid and troop positions")}
      ${item(2003, 2, "A film wins a prize")}</channel></rss>`;
    const result = await parseConflictRss(xml, source, now);
    assert.equal(result.parsedCount, 17);
    assert.equal(result.items.length, 12);
    assert.equal(result.duplicates, 1);
    assert.deepEqual(result.windows, { 24: 6, 48: 10, 72: 15 });
    assert.deepEqual(result.rejections, { expired: 1, future_publication: 1, tactical: 1, below_relevance: 1 });
    assert.equal(result.items[11].published_at, new Date(now - 53 * 3_600_000).toISOString());
});

test("explicit defense cooperation uses the existing threshold with feed body evidence for Intel Wire only", () => {
    const published_at = new Date(Date.now() - 3_600_000).toISOString();
    const item = { title: "Japan weighs a new defense cooperation agreement", summary: "Officials briefed lawmakers.",
        published_at, url: "https://publisher.test/security-agreement", allowPublicUrl: true,
        raw: { content: "Japan and Australia signed a defense cooperation agreement covering a naval procurement contract. The ministry of defense awarded a contract for weapons and missile defense." } };
    assert.equal(enrichConflictItem(item, { minimumScore: 34 }).is_conflict_relevant, false);
    const recovered = classifyRssBody(item, 34);
    assert.equal(recovered.published_at, published_at);
    assert.equal(recovered.raw._context_only, true);
    assert.equal(normalizeConflictItemToEventPayload(recovered).map_eligible, false);
    assert.equal(classifyRssBody({ ...item, title: "Japan defense cooperation agreement lists troop positions" }, 34), null);
    assert.equal(classifyRssBody({ ...item, title: "A shareholder vote changes company ownership" }, 34), null);
});

test("invalid calendar dates and opaque RSS GUIDs cannot masquerade as current public articles", async () => {
    assert.equal(parseAbsolutePublicationDate("2026-02-30T12:00:00+02:00"), null);
    assert.equal(parseAbsolutePublicationDate("2026-12-21T12:00:00+02:00"), "2026-12-21T10:00:00.000Z");
    const result = await parseConflictRss(
        '<rss version="2.0"><channel><title>Fixture</title><item><title>A plausible headline</title><guid isPermaLink="false">opaque-id</guid></item></channel></rss>',
        { url: "https://publisher.test/rss" });
    assert.deepEqual(result.rejections, { invalid_item: 1 });
    assert.equal(result.items.length, 0);
});

test("reviewed UN humanitarian RSS keeps original attribution and excludes tactical and undated material", async (t) => {
    const source = getRssSources({ includeDisabled: true }).find(({ registry_candidate_id }) => registry_candidate_id === 144);
    assert.equal(source.name, "UN News");
    const recent = new Date(Date.now() - 60000);
    const entry = (id, title, description, date = recent.toUTCString(), host = "news.un.org") =>
        `<item><title>${title}</title><link>https://${host}/feed/view/en/story/2026/12/${id}</link>`
        + `<description>${description}</description>${date ? `<pubDate>${date}</pubDate>` : ""}`
        + '<enclosure url="https://news.un.org/fixture.jpg" type="image/jpeg" length="100"/></item>';
    const safe = entry(101, "UN humanitarian aid expands in Bangladesh", "Food aid supports displaced civilians.");
    const xml = `<rss version="2.0"><channel><title>UN News</title>${safe}${safe}
        ${entry(102, "Humanitarian aid amid troop movements", "")}
        ${entry(103, "Humanitarian aid update", "Reported coordinates: 23.10, 90.21")}
        ${entry(104, "Humanitarian aid update", "", null)}
        ${entry(105, "Humanitarian aid update", "", undefined, "unknown.example")}
        ${entry(106, "Humanitarian aid update", "", new Date(Date.now()-73*3600000).toUTCString())}
        </channel></rss>`;
    const result = await parseConflictRss(xml, source);
    assert.equal(result.parsedCount, 7);
    assert.equal(result.items.length, 1);
    const [item] = result.items;
    assert.equal(item.published_at, new Date(recent.toUTCString()).toISOString());
    assert.equal(item.source_name, "UN News");
    assert.equal(item.url, "https://news.un.org/en/story/2026/12/101");
    assert.deepEqual(item.raw, { _context_only: true, allowPublicUrl: true });
    assert.equal(item.summary, undefined);
    assert.equal(item.image_url, undefined);
    const withPoint = { ...item, incident_lat: 23.71, incident_lon: 90.4 };
    assert.equal(normalizeConflictItemToEventPayload(withPoint).map_eligible, false);
    const stored = normalizeConflictFeedItemForStorage(withPoint);
    assert.equal(stored.lat, null);
    assert.equal(stored.lon, null);
    assert.equal(areNearDuplicateItems(item, { ...item, url: "https://example.test/report", raw: {} }), false);
    assert.equal(areNearDuplicateItems(item, { ...item, raw: {} }), true);

    const fetch = t.mock.method(globalThis, "fetch", async () => new Response(xml));
    const fixture = { ...source, id: "un-news-hour-window-fixture", enabled: true };
    const first = await fetchAllRssConflictItems({ sources: [fixture] });
    const second = await fetchAllRssConflictItems({ sources: [fixture] });
    assert.equal(first.items.length, 1);
    assert.equal(second.items.length, 0);
    assert.equal(fetch.mock.callCount(), 1);
});

test("regional context feeds retain dated headlines and never contribute incident corroboration", async () => {
    const sources = getRssSources({ includeDisabled: true });
    const publication = new Date(Date.now() - 60_000).toUTCString();
    const entry = (link, title, author = "", description = "") =>
        `<item><title>${title}</title><link>${link}</link><description>${description}</description>
        <pubDate>${publication}</pubDate>${author ? `<dc:creator>${author}</dc:creator>` : ""}</item>`;
    const parse = (id, ...entries) => parseConflictRss(
        `<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>${entries.join("")}</channel></rss>`,
        sources.find(source => source.id === id));
    const link = "https://globalvoices.org/2026/12/20/kazakhstan-election/";
    const headline = "Kazakhstan elections raise new questions about press freedom";
    const { items: voicesItems } = await parse("global-voices",
        entry(link + "?utm_source=rss", headline, "A. Reporter", "Civil society reporting."),
        entry(link, headline, "A. Reporter"),
        entry("https://globalvoices.org/2026/12/20/another-report/", headline),
        entry("https://globalvoices.org/2026/12/20/context/", headline, "A. Reporter", "Exact positions: 40.22, 61.22"),
        entry("https://other.example/2026/12/20/kazakhstan-election/", headline, "A. Reporter"));
    assert.equal(voicesItems.length, 1);
    const [voices] = voicesItems;
    assert.equal(voices.url, link);
    assert.equal(voices.raw.author, "A. Reporter");
    assert.equal(voices.summary, undefined);
    assert.equal(voices.category, "strategic");
    assert.equal(voices.published_at, new Date(publication).toISOString());
    assert.equal(normalizeConflictItemToEventPayload(voices).map_eligible, false);
    const promoted = await promoteConflictFeedItemsToEvents([{ ...voices,
        title: "Explosion reported at Isfahan International Airport", incident_lat: 32.75, incident_lon: 51.86 }],
    { db: { from() { throw Error("Context should make no incident queries"); } }, logger: { log() {} } });
    assert.equal(promoted.candidate_count, 0);
    assert.equal(promoted.rejection_reasons.intel_wire_only_news, 1);
    assert.equal(areNearDuplicateItems(voices, { ...voices, url: "https://other.example/story" }), false);
    const regional = await parse("global-voices-central-asia", entry(link, headline, "A. Reporter"));
    assert.equal(regional.items.length, 1);
    assert.deepEqual(regional.items[0], { ...voices, fetched_at: regional.items[0].fetched_at });
    assert.deepEqual(dedupeConflictItems([
        { url: link, title: headline, summary: "Unapproved copy", confidence_score: 100 }, voices, ...regional.items,
    ]), [voices]);

    const story = entry("https://news.un.org/feed/view/en/story/2026/12/220?utm_medium=rss", "Brazil regional cooperation supports public health");
    for (const region of ["asia-pacific", "africa", "americas"]) {
        const { items } = await parse(`un-news-${region}`, story);
        assert.equal(items.length, 1);
        assert.equal(items[0].source_id, "un-news-humanitarian");
        assert.equal(items[0].url, "https://news.un.org/en/story/2026/12/220");
        assert.equal(items[0].country, undefined);
    }
    const { items } = await parse("beehive-new-zealand",
        entry("https://www.beehive.govt.nz/release/recovery-plan", "Emergency management and flood recovery plan"),
        entry("https://www.beehive.govt.nz/assets/map", "Emergency management and flood recovery plan"));
    assert.equal(items.length, 1);
    assert.equal(items[0].source_name, "New Zealand Government (Beehive)");
    assert.equal(normalizeConflictItemToEventPayload(items[0]).map_eligible, false);
});

test("ReliefWeb stays inactive without an approved application name", async (t) => {
    const previous = process.env.RELIEFWEB_APPROVED_APPNAME;
    delete process.env.RELIEFWEB_APPROVED_APPNAME;
    t.after(() => { if (previous !== undefined) process.env.RELIEFWEB_APPROVED_APPNAME = previous; });
    const request = t.mock.method(globalThis, "fetch", async () => { throw Error("unexpected provider request"); });
    assert.equal((await fetchReliefWebConflictItems()).skipped, true);
    assert.equal(request.mock.callCount(), 0);
});

test("process-local source health retains real success across failures and empty responses", () => {
    let now = Date.parse("2026-12-21T07:00:00Z");
    const clock = () => now;
    const health = createWorkerHealth({ version: "1.0.0", clock, logger: { log() {}, warn() {} } });
    const source = { id: "fixture", parser: "rss", collection_scope: "South Asia" };
    const initial = new Date(now).toISOString();
    health.complete("general", { operations: Array.from({ length: 121 }, (_, i) => describeCollectionOperation(
        i === 120 ? source : { id: `other-${i}`, parser: "rss" }, "fetched", { health: { last_success: initial }, fetched: 2 }) ) });
    assert.equal(health.snapshot().jobs.general.operationDetails.length, 120);
    now += 60_000;
    health.complete("general", { partial: true, operations: [describeCollectionOperation(source, "failed", { error: { status: 429 } })] });
    const read = () => health.snapshot().sourceHealth.general.find(entry => entry.provider === "fixture");
    assert.equal(read().failure, "rate_limit");
    assert.equal(read().lastSuccessAt, initial);
    now += 60_000;
    const latest = new Date(now).toISOString();
    health.complete("general", { operations: [describeCollectionOperation(source, "empty", { health: { last_success: latest }, fetched: 0 })] });
    health.complete("general", { ok: false });
    assert.equal(read().lastSuccessAt, latest);
    assert.equal(read().lastNonEmptyAt, initial);
    assert.equal(read().outcome, "empty");
    assert.deepEqual(createWorkerHealth({ clock }).snapshot().sourceHealth, {});
});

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
    assert.equal(describeCollectionOperation({ id: "fixture-quota" }, "failed", {
        error: { status: 429, code: "QUOTA_HELD" },
    }).failure, "quota_hold");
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
    const branch = source.slice(start, source.indexOf('if (feed.parser === "events-array") {', start));
    const actual = new Date().toISOString();
    const inserted = [];
    const run = runInNewContext("(async (feed) => {" + branch + "})", {
        paceGdeltRequests: async () => {},
        readGdeltArticles,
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

test("Telegram rate limits and access restrictions take effect before another request", async (t) => {
    let requests = 0;
    let status = 429;
    t.mock.method(globalThis, "fetch", async () => {
        requests++;
        return new Response(null, { status, headers: { "Retry-After": "180" } });
    });
    t.mock.method(console, "warn", () => {});
    const source = { id: "telegram-test-429", url: "https://example.test", retry_attempts: 2 };
    const before = Date.now();
    const limited = await fetchSingleTelegramSource(source);
    assert.equal(limited.health.last_status_code, 429);
    assert.ok(Date.parse(limited.health.retry_after) >= before + 180_000);
    assert.equal((await fetchSingleTelegramSource(source)).skipped, true);
    status = 403;
    const forbidden = await fetchSingleTelegramSource({ ...source, id: "telegram-test-403" });
    assert.equal(forbidden.health.last_status_code, 403);
    assert.ok(Date.parse(forbidden.health.retry_after) >= before + 6 * 3600_000);
    assert.equal(requests, 2);
});

test("RSS and live HTML do not retry rejected requests; transient failures retain delayed retries", async (t) => {
    const statuses = [406, 422, 503, 503];
    const signals = [];
    t.mock.method(globalThis, "fetch", async (_url, options) => {
        signals.push(options.signal);
        return new Response(null, { status: statuses.shift() });
    });
    t.mock.method(console, "warn", () => {});
    const source = { url: "https://example.test/feed", retry_attempts: 1, retry_backoff_ms: 20 };
    assert.equal((await fetchSingleRssSource({ ...source, id: "fixture-rss-406" })).health.last_status_code, 406);
    assert.equal((await fetchSingleLiveHtmlSource({ ...source, id: "fixture-html-422" })).health.last_status_code, 422);
    assert.equal(signals.length, 2);
    const start = performance.now();
    const transient = await fetchSingleLiveHtmlSource({ ...source, id: "fixture-html-503" });
    assert.equal(transient.health.last_status_code, 503);
    assert.ok(performance.now() - start >= 15);
    assert.equal(signals.length, 4);
    assert.ok(signals.every(signal => signal instanceof AbortSignal));
});

test("GDELT request rejection stays query-local; provider rate limiting stays shared", async () => {
    resetSourceHealth();
    const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
    const start = source.indexOf("function feedHealthSource(");
    const run = runInNewContext(source.slice(start, source.indexOf("async function runFeedGroup", start)) + "\nprocessFeedSafely", {
        WORKER_FEED_TIMEOUT_MS: 60_000, activeWorkerFeeds: new Map(), GDELT_HEALTH_SOURCE: { id: "gdelt-shared-fixture" },
        workerFeedKey: feed => feed.id, shouldAttemptSource, getSourceHealth, recordSourceFailure, recordSourceSuccess,
        shouldLogSourceFailure: () => false, withWorkerTimeout: task => task,
        processFeed: async feed => {
            if (feed.status) throw Object.assign(new Error("fixture rejection"), { status: feed.status });
            return { fetchedCount: 0 };
        },
    });
    const feed = id => ({ id, parser: "gdelt", url: "https://example.test" });
    assert.equal((await run({ ...feed("gdelt-a"), status: 422 })).ok, false);
    assert.equal((await run(feed("gdelt-a"))).cooldown, true);
    const empty = await run(feed("gdelt-b"));
    assert.equal(empty.empty, true);
    assert.ok(empty.health.last_success);
    assert.equal((await run({ ...feed("gdelt-b"), status: 429 })).ok, false);
    const skipped = await run(feed("gdelt-c"));
    assert.equal(skipped.cooldown, true);
    assert.equal(skipped.health.last_success, null);
});

test("GDELT throttle responses back off, honor Retry-After and resume without a retry burst", () => {
    const provider = { id: "gdelt-backoff-fixture", rateLimitBackoffMs: [120_000, 300_000, 900_000, 1_800_000] };
    const now = Date.parse("2026-12-20T10:00:00Z");
    let error;
    assert.throws(() => readGdeltArticles({
        data: "Please limit requests to one every 5 seconds",
        headers: { "retry-after": "180" },
    }), value => { error = value; return value.status === 429; });
    assert.equal(Date.parse(recordSourceFailure(provider, error, now).retry_after), now + 180_000);
    assert.equal(shouldAttemptSource(provider, now + 179_999), false);
    assert.equal(shouldAttemptSource(provider, now + 180_000), true);
    const retry = now + 180_000;
    const dateError = { status: 429, response: { headers: { "retry-after": new Date(retry + 400_000).toUTCString() } } };
    assert.equal(Date.parse(recordSourceFailure(provider, dateError, retry).retry_after), retry + 400_000);
    assert.deepEqual(readGdeltArticles({ data: { articles: [] } }), []);
    recordSourceSuccess(provider, 0, retry + 400_000);
    assert.equal(getSourceHealth(provider).consecutive_failures, 0);
    assert.equal(Date.parse(recordSourceFailure(provider, { status: 429 }, retry + 400_000).retry_after), retry + 520_000);
    assert.throws(() => readGdeltArticles({ data: "Your query was too long" }), { status: 422 });
    assert.throws(() => readGdeltArticles({ data: "<html>gateway error</html>" }), /Invalid GDELT/);
});

test("conflict counters match operation outcomes when optional ReliefWeb fails", async () => {
    const empty = { source_count: 1, success_count: 1, failed_count: 0, items: [],
        results: [{ source: { id: "fixture-rss" }, ok: true, fetched_count: 0, items: [] }] };
    const none = { source_count: 0, success_count: 0, failed_count: 0, items: [], results: [] };
    const result = await runConflictFeedFetch({
        includeReliefWeb: true, fetchReliefWeb: async () => { throw Object.assign(new Error("rejected"), { status: 406 }); },
        fetchRss: async () => empty, fetchLiveHtml: async () => none, fetchTelegram: async () => none,
    });
    assert.equal(result.successful_source_count, 1);
    assert.equal(result.failed_source_count, 1);
    assert.equal(result.collection, "degraded");
    assert.equal(result.source_health.entries.find(entry => entry.outcome === "failed").failure, "not_acceptable");
});

test("omitted diagnostic rows reconcile the detail cap without hiding failures", () => {
    const health = createWorkerHealth({ logger: { log() {}, warn() {} } });
    const details = Array.from({ length: 122 }, (_, i) => ({ outcome: i < 120 ? "empty" : "failed" }));
    health.complete("general", { partial: true, failedOperations: 2, operations: details });
    const result = health.snapshot().jobs.general;
    assert.equal(result.operationDetails.length, 120);
    assert.equal(result.operationDetailsTruncated, true);
    assert.deepEqual(result.operationDetailsOmitted, { failed: 2 });
});

test("a rejected general operation is counted and the next feed still executes", async () => {
    const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
    const start = source.indexOf("async function runFeedGroup(");
    const run = runInNewContext(source.slice(start, source.indexOf("const CONFLICT_FEED_ENABLED", start)) + "\nrunFeedGroup", {
        WORKER_FEED_TIMEOUT_MS: 60_000, describeCollectionOperation,
        runLockedWorkerJob: (_name, work) => work(),
        processFeedSafely: async ({ id }) => {
            if (id === "broken") throw Object.assign(new Error("Timed out"), { code: "ETIMEDOUT" });
            return { ok: true, empty: true, fetchedCount: 0 };
        },
    });
    const result = await run("rss", [{ id: "broken" }, { id: "available" }]);
    assert.equal(result.failedOperations, 1);
    assert.equal(result.successfulOperations, 1);
    assert.equal(result.operations[0].failure, "timeout");
    assert.equal(result.operations[1].outcome, "empty");
});

test("a worker timeout reports failure while retaining the in-flight lock", async () => {
    const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
    const start = source.indexOf("function withWorkerTimeout(");
    const activeWorkerFeeds = new Map();
    let expire;
    let release;
    let calls = 0;
    const run = runInNewContext(source.slice(start, source.indexOf("async function runFeedGroup(", start)) + "\nprocessFeedSafely", {
        WORKER_FEED_TIMEOUT_MS: 60_000, activeWorkerFeeds,
        workerFeedKey: feed => feed.id, shouldAttemptSource: () => true, recordSourceFailure,
        shouldLogSourceFailure: () => false, logWorkerOnce() {},
        setTimeout(callback) { expire = callback; return 1; }, clearTimeout() {},
        processFeed: () => { calls++; return new Promise(resolve => { release = resolve; }); },
    });
    const feed = { id: "fixture-timeout-lock", parser: "rss", url: "https://example.test" };
    const pending = run(feed);
    const underlying = activeWorkerFeeds.get(feed.id);
    await Promise.resolve();
    expire();
    assert.equal((await pending).timedOut, true);
    assert.strictEqual(activeWorkerFeeds.get(feed.id), underlying);
    assert.equal((await run(feed)).skipped, true);
    assert.equal(calls, 1);
    release();
    await underlying;
    assert.equal(activeWorkerFeeds.has(feed.id), false);
});

test("nested transport timeouts and seed parse failures retain their classification", () => {
    const source = { id: "fixture-nested-timeout" };
    const health = recordSourceFailure(source, Object.assign(new Error("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } }));
    assert.equal(describeCollectionOperation(source, "failed", { health }).failure, "timeout");
    assert.equal(describeCollectionOperation(source, "failed", { error: { status: 200, message: "expected JSON" } }).failure, "parse");
});
