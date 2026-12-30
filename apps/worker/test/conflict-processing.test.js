import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { isActiveConflictItem } from "../../shared/conflict-retention.js";
import { extractMiddleEastEyePublication, parseAbsolutePublicationDate } from "../src/conflict-article-publication.js";
import { parseLiveHtmlSource } from "../src/conflict-live-fetcher.js";
import { buildEnrichedItem } from "../src/conflict-media-enricher.js";
import { normalizeConflictFeedItemForStorage, normalizeConflictItemToEventPayload, resolveEventLocation as resolveLocation } from "../src/intelligence-normalizer.js";
import { upsertConflictFeedItems } from "../src/conflict-supabase-writer.js";
import { promoteConflictFeedItemsToEvents } from "../src/conflict-event-promoter.js";
import { CONFLICT_EVENT_LOOKUP_FILTER, isConflictIntelligenceEvent } from "../../shared/conflict-retention.js";
import { classifyRssBody, parseConflictRss } from "../src/conflict-rss-fetcher.js";
import { enrichConflictItem } from "../src/conflict-filter.js";
import { dedupeConflictItems } from "../src/conflict-feed-runner.js";
import { conflictDatabase } from "./fixtures/conflict-database.js";
import { haveMatchingConflictEvidence, readEventQuality } from "../src/event-quality.js";
import { createConflictBacklogCache } from "../src/conflict-backlog-cache.js";
import { cityToCoords } from "../src/warzone-siren-poller.js";

test("article enrichment shares exact URLs without merging feed attribution", async () => {
  const source = readFileSync(new URL("../src/conflict-media-enricher.js", import.meta.url), "utf8");
  const implementation = source.slice(source.indexOf("async function enrichConflictItemsWithArticleMetadata("), source.lastIndexOf("export {"));
  let requests = 0;
  const enrich = runInNewContext(implementation + "\nenrichConflictItemsWithArticleMetadata", {
    fetchExistingConflictItemsByUrl: async () => new Map(), hasMedia: () => false, hasPublicArticleOrigin: () => true,
    articleAttempts: new Map(),
    ARTICLE_FETCH_CONCURRENCY: 4, ARTICLE_RETRY_MS: 3600000, runWithConcurrency: (items, _limit, fn) => Promise.all(items.map(fn)),
    getArticleHostSource: url => url, runArticleHostTask: (_source, work) => work(), shouldAttemptSource: () => true,
    fetchArticleHtml: async () => { requests++; return "fixture"; }, recordSourceSuccess() {},
    buildEnrichedItem: (item, html) => ({ ...item, summary: html }),
  });
  const url = "https://example.test/article";
  const result = await enrich([{ url, source_id: "one" }, { url, source_id: "two" }, { url: url + "?edition=2", source_id: "three" }]);
  assert.equal(requests, 2);
  assert.deepEqual(result.map(row => row.source_id), ["one", "two", "three"]);
  assert.ok(result.every(row => row.summary === "fixture"));
});

test("official siren localities require an exact catalog match and never get a country fallback", () => {
  assert.ok(cityToCoords("tel aviv"));
  assert.equal(cityToCoords("Jeddah, Saudi Arabia, the Saudi-led coalition says"), null);
  assert.equal(cityToCoords("Talks about Tel Aviv and other cities"), null);
  assert.equal(cityToCoords("israel"), null);
});

test("public siren reports take the Intel Wire path using the original message time", async () => {
  const source = readFileSync(new URL("../src/warzone-siren-poller.js", import.meta.url), "utf8");
  const body = source.slice(source.indexOf("const IWR_SIREN_RE"), source.indexOf("// ─── Tzevaadom.co.il"))
    .replace("export async function", "async function");
  const stored = [];
  const handle = new Function("upsertConflictFeedItems", "isActiveConflictItem", `${body}; return handleIsraelWarRoomMessage;`)(
    async rows => { stored.push(...rows); return { ok: true }; }, isActiveConflictItem);
  const report = { title: "Jeddah, Saudi Arabia, the Saudi-led coalition says",
    source_url: "https://t.me/IsraelWarRoom/123", source_name: "Telegram / IsraelWarRoom",
    occurred_at: new Date(Date.now() - 60_000).toISOString() };
  assert.equal(await handle(`🚨 ${report.title}`, report), true);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].published_at, report.occurred_at);
  assert.equal(stored[0].source_name, report.source_name);
  assert.equal(stored[0].raw._context_only, true);
  assert.equal(stored[0].raw._geography_unverified, true);
  assert.equal(stored[0].lat, undefined);
});

test("public reports with conflicting or ambiguous geography stay off the map", () => {
  const variants = [
    { title: "Damage reported in Riyadh, Saudi Arabia", event_country: "Israel" },
    { title: "Explosion reported near Springfield", source_country: "United States", source_lat: 39.8, source_lon: -89.65,
      lat: 39.8, lon: -89.65, location_label: "Springfield", location_precision: "LOCAL", location_method: "publisher_coordinates" },
    { title: "Buildings damaged in Riyadh and Dammam", summary: "The report describes several incidents." },
    { title: "Damage reported in Riyadh", location_label: "Riyadh, officials said after the announcement" },
    { title: "Damage reported at an undisclosed location", event_lat: 24.63, event_lon: 46.72, event_country: "Saudi Arabia" },
  ];
  for (const fields of variants) {
    const fixture = item({ summary: "", ...fields });
    const { event, map_eligible } = normalizeConflictItemToEventPayload(fixture);
    assert.equal(map_eligible, false, fixture.title);
    assert.equal(event.lat, null);
    assert.equal(event.confidence, null);
    assert.equal(normalizeConflictFeedItemForStorage(fixture).raw._event_location.confidence, null);
  }
});

test("publisher and reporting countries remain separate from the reported event country", () => {
  const fixture = item({ title: "Missile strike damaged buildings in Riyadh, Saudi Arabia",
    summary: "", publisher_country: "United States", reporting_country: "United Kingdom" });
  const stored = normalizeConflictFeedItemForStorage(fixture);
  assert.equal(stored.country, "Saudi Arabia");
  assert.equal(stored.raw._geography_provenance.publisher_country, "United States");
  assert.equal(stored.raw._geography_provenance.reporting_country, "United Kingdom");
});

test("conflict feeds preserve explicit publication time and reject updates or inferred time zones", async () => {
  const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><title>Fixture</title>'
    + '<entry><title>Original publication</title><id>one</id><link rel="alternate" href="https://example.test/one"/>'
    + '<published>2026-12-20T10:30:00+05:30</published><updated>2026-12-21T00:00:00Z</updated></entry>'
    + '<entry><title>Updated only</title><id>two</id><link rel="alternate" href="https://example.test/two"/>'
    + '<updated>2026-12-21T00:00:00Z</updated></entry></feed>';
  const rss = '<rss version="2.0"><channel><title>Fixture</title><item><title>Ambiguous time</title>'
    + '<link>https://example.test/three</link><pubDate>Sun, 20 Dec 2026 10:30:00</pubDate></item></channel></rss>';
  const now = Date.parse("2026-12-21T12:00:00Z");
  assert.deepEqual((await parseConflictRss(atom, {}, now)).items.map(item => item.published_at), ["2026-12-20T05:00:00.000Z", null]);
  assert.equal((await parseConflictRss(rss, {}, now)).items[0].published_at, null);
});

test("general RSS resolves alternate Atom links instead of self links or non-web identifiers", () => {
  const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const extract = worker.slice(worker.indexOf("function rssTag("), worker.indexOf("// Extract all <item>"));
  const parse = new Function(`${extract}\nreturn rssArticleUrl;`)();
  assert.equal(parse('<link rel="self" href="https://example.test/feed"/><link rel="alternate" href="https://example.test/story?p=1&amp;x=2"/><id>tag:example.test,2026:1</id>'),
    "https://example.test/story?p=1&x=2");
  assert.equal(parse('<link>https://example.test/legacy</link>'), "https://example.test/legacy");
  assert.equal(parse('<id>tag:example.test,2026:1</id>'), "");
});

const publication = "2026-11-25T21:22:00.000Z";
const resolveEventLocation = (item) => resolveLocation(item, { conflictIntelligence: true });
const mee = { id: "middle-east-eye-live", name: "Middle East Eye Live", type: "html", base_url: "https://www.middleeasteye.net/" };
const item = (extra = {}) => ({ title: "Drone strike reported in Kharkiv", summary: "Buildings damaged in Kharkiv after a drone strike.",
  published_at: publication, source_id: mee.id, source_name: mee.name, url: "https://www.middleeasteye.net/live-blog/live-blog-update/example", is_conflict_relevant: true, ...extra });

test("MEE's observed absolute GMT publication field parses to UTC without ingestion fallback", () => {
  const result = extractMiddleEastEyePublication('<div class="submitted-date"><span class="date-created">25 November 2026 21:22 GMT</span></div>');
  assert.equal(result.value, publication);
  assert.equal(result.kind, "publication");
  assert.equal(extractMiddleEastEyePublication('<span class="date-created">2 hours ago</span>'), null);
  assert.equal(extractMiddleEastEyePublication('<span class="date-created">31 February 2026 21:22 GMT</span>'), null);
  assert.equal(parseAbsolutePublicationDate("2026-11-25T21:22:00"), null);
});

test("live listing retains each update's own narrative and ignores page-wide dates and other rows", () => {
  const html = `<script type="application/ld+json">{"datePublished":"2026-10-01T00:00:00Z"}</script>
    <div class="views-row"><a href="/live-blog/live-blog-update/first">Drone strike</a>
    <div class="views-field-field-text-1"><div>Incident reported in eastern Gaza City.<div>A building was damaged.</div></div></div></div>
    <div class="views-row"><a href="/live-blog/live-blog-update/second">Other report</a>
    <div class="views-field-field-text-1"><div>Officials comment from another city.</div></div></div>`;
  const parsed = parseLiveHtmlSource(html, mee);
  assert.equal(parsed.length, 2);
  assert.match(parsed[0].summary, /eastern Gaza City/);
  assert.doesNotMatch(parsed[0].summary, /another city/);
  assert.equal(parsed[0].published_at, null);
});

test("article enrichment reads MEE date and body instead of modification time or an unrelated time element", () => {
  const html = `<meta property="article:modified_time" content="2026-11-26T12:00:00Z">
    <time datetime="2026-11-26T10:00:00Z">Other story</time><span class="date-created">25 November 2026 21:22 GMT</span>
    <article class="live-blog-update full"><div class="content"><div class="field field-field-text">
      <p>A drone strike damaged buildings in eastern Gaza City.</p></div></div></article>`;
  const enriched = buildEnrichedItem(item({ title: "Drone strike reported in Gaza", published_at: null, summary: "", source_type: "html" }), html);
  assert.equal(enriched.published_at, publication);
  assert.equal(enriched.raw._publication_timestamp.source, "mee.date-created");
  const normalized = normalizeConflictItemToEventPayload(enriched);
  assert.equal(normalized.map_eligible, true);
  assert.equal(normalized.event.metadata.normalization.location_precision, "LOCAL");
  assert.equal(normalized.event.metadata.timeline.timestamp_basis, "source_publication");
  assert.equal(buildEnrichedItem(item({ published_at: null }), '<meta property="article:modified_time" content="2026-11-26T12:00:00Z">').published_at, null);
});

test("attacker nationality does not veto a named foreign incident locality", () => {
  for (const [title, locality, country] of [
    ["Russian drone strike damages buildings in Kharkiv", "Kharkiv, Ukraine", "Ukraine"],
    ["Ukrainian drone strike sparks fire at Krasnodar Refinery", "Krasnodar, Russia", "Russia"],
    ["Iran says explosion reported near Oman's Khasab port", "Khasab, Oman", "Oman"],
  ]) {
    const location = resolveEventLocation({ title });
    assert.equal(location.label, locality);
    assert.equal(location.country, country);
    assert.equal(location.precision, "LOCAL");
  }
  assert.equal(resolveEventLocation({ title: "Russian officials discuss Ukrainian defence" }).mapEligible, false);
});

test("resolver considers later location mentions and possessive geographic context", () => {
  assert.equal(resolveEventLocation({ title: "Kharkiv newspaper says explosion reported in Kharkiv" }).mapEligible, true);
  const possessive = resolveEventLocation({ title: "Blasts reported in Yemen's Houthi-held Hodeidah" }, { conflictIntelligence: true });
  assert.equal(possessive.country, 'Yemen');
  assert.equal(possessive.mapEligible, false);
  const unknown = resolveEventLocation({ title: "Attack reported somewhere in Kuwait" });
  assert.equal(unknown.mapEligible, false);
});

test("directional incident headlines yield country-level evidence only", () => {
  for (const [title, country] of [
    ["Bodies recovered after a strike in southern Lebanon", "Lebanon"],
    ["Security forces clashed with protesters in central Bangladesh", "Bangladesh"],
  ]) {
    const fixture = item({ title, summary: "The report did not identify a more precise location.", source_country: "Ukraine" });
    const normalized = normalizeConflictFeedItemForStorage(fixture);
    assert.equal(normalized.country, country);
    assert.equal(normalized.published_at, publication);
    assert.equal(normalized.lat, null);
    assert.equal(normalized.lon, null);
    assert.equal(normalizeConflictItemToEventPayload(fixture).map_eligible, false);
  }
  for (const title of [
    "Arms purchase announced in central Bangladesh",
    "Officials warn an attack could resume in northwestern Bangladesh",
    "Clashes reported in northwestern Bangladesh and in southwestern Pakistan",
  ]) {
    assert.equal(resolveEventLocation({ title }).country, null);
  }
});
test("storage persists resolved coordinates and confidence without creating country-centroid markers", () => {
  const known = normalizeConflictFeedItemForStorage(item({ lat: null, lon: null }));
  assert.ok(known.lat > 49 && known.lat < 51);
  assert.equal(known.lat, known.raw._event_location.latitude);
  assert.equal(known.raw._event_location.precision, "LOCAL");
  const regional = normalizeConflictFeedItemForStorage(item({ title: "Drone attacks reported in Gaza", summary: "No more specific location was provided." }));
  assert.equal(regional.lat, null); assert.equal(regional.lon, null);
  const advocacy = normalizeConflictItemToEventPayload(item({ title: "Teachers call for end to attacks", summary: "Teachers gathered in Gaza City and called for attacks to end." }));
  assert.equal(advocacy.map_eligible, false);
});

test("historical date recovery leaves existing undated rows protected pending manual review", async () => {
  let saved;
  const now = Date.parse("2026-11-26T12:00:00Z");
  const old = item({ published_at: null, raw: {} });
  const query = { select() { return this; }, in: async () => ({ data: [old] }),
    upsert(rows) { saved = rows; return { select: async () => ({ data: rows }) }; } };
  const db = { from: () => query };
  await upsertConflictFeedItems([item({ published_at: "2026-11-16T21:15:00Z" })], { db, now });
  assert.equal(saved[0].published_at, null);
  assert.equal(saved[0].raw._historical_publication_recovery.review_required, true);
  assert.equal(saved[0].raw._historical_publication_recovery.published_at, "2026-11-16T21:15:00.000Z");
});

test("promotion diagnostics distinguish evidence, location, age and normalization failures", async () => {
  const db = conflictDatabase();
  const broken = item();
  Object.defineProperty(broken, "event_lat", { enumerable: true, get() { throw new Error("normalization failed"); } });
  const result = await promoteConflictFeedItemsToEvents([
    item({ title: "Procurement contract approved", summary: "Routine procurement announcement." }),
    item({ title: "Drone strike reported at an undisclosed location", summary: "No location was released.", url: "https://example.test/unresolved" }),
    item({ published_at: "2026-10-01T00:00:00Z" }),
    item({ published_at: null }),
    broken,
  ], { now: Date.parse("2026-11-26T12:00:00Z"), db, logger: { debug() {} } });
  assert.equal(result.insufficient_evidence_count, 1);
  assert.equal(result.skipped_no_location_count, 0);
  assert.equal(result.retained_without_point_count, 1);
  assert.equal(result.skipped_old_count, 1);
  assert.equal(result.skipped_missing_timestamp_count, 1);
  assert.equal(result.failed_normalization_count, 1);
  assert.equal(result.eligible_event_count, 1);
  assert.equal(db.tables.events[0].lat, null);
  assert.equal(result.error_count, 1);
});

test("a brief South Asia report survives classification and retains the publisher's evidence through promotion", async () => {
  const now = Date.parse("2026-11-26T00:00:00Z");
  const brief = enrichConflictItem(item({
    title: "Militants ambushed troops in Pakistan's Peshawar",
    summary: "Police said the patrol came under fire near a checkpoint.",
  }));
  assert.equal(brief.is_conflict_relevant, true);
  assert.equal(resolveEventLocation(brief).label, "Peshawar, Pakistan");
  assert.equal(resolveEventLocation({ title: "An ambush in Peshawar district injured troops" }).mapEligible, false);
  assert.equal(resolveEventLocation({ title: "Peshawar police gave a briefing on fighting in Afghanistan" }).mapEligible, false);
  const unlocated = item({ title: "Explosion reported at an undisclosed location", summary: "Location withheld.",
    raw: { content: "The publisher's newsroom coordinates are 34.00800, 71.57849." } });
  assert.equal(resolveEventLocation(unlocated).mapEligible, false);
  assert.equal(resolveEventLocation({ ...unlocated, incident_lat: null, incident_lon: 71.57849 }).mapEligible, false);
  assert.equal(resolveEventLocation({
    ...unlocated, raw: { content: "The report lists incident coordinates: 34.00800, 71.57849." },
  }, { conflictIntelligence: true }).mapEligible, false);
  assert.equal(enrichConflictItem({ title: "Police arrested a man in a school shooting" }).is_conflict_relevant, false);
  for (const [city, country, reference] of [
    ["Quetta", "Pakistan", "https://www.geonames.org/1167528/"],
    ["Imphal", "India", "https://www.geonames.org/1269771/"],
  ]) {
    const location = resolveEventLocation({ title: `Clashes reported near ${city}` });
    assert.equal(location.country, country);
    assert.equal(location.precision, "LOCAL");
    assert.equal(location.reference, reference);
    assert.equal(resolveEventLocation({ title: `Clashes reported in ${city} district` }).mapEligible, false);
  }

  const recovered = classifyRssBody(item({
    title: "Border security update", summary: "An official statement was released.",
    raw: { content: "Security forces came under artillery shelling at a checkpoint in the city of Peshawar. Troops reported casualties." },
  }), 30, now);
  assert.ok(recovered);
  const db = conflictDatabase();
  const stored = await upsertConflictFeedItems([recovered], { db, now });
  assert.equal(stored.inserted_count, 1);
  assert.equal(stored.items[0].summary, "An official statement was released.");
  assert.match(stored.items[0].raw.content, /shelling/);
  const promotion = await promoteConflictFeedItemsToEvents(stored.items, { db, now });
  assert.equal(promotion.promoted_count, 1);
  assert.equal(db.tables.events[0].country_code, "PK");
  assert.equal(db.tables.events[0].metadata.normalization.location_precision, "LOCAL");
  assert.equal(db.tables.events[0].occurred_at, publication);
});

test("deduplication indexes supporting URLs without confusing distinct query parameters", () => {
  const primary = item({ url: "https://example.test/primary", confidence_score: 90 });
  const supporting = { ...primary, url: "https://example.test/live?entry=second", confidence_score: 60 };
  const changedHeadline = { ...supporting, url: "https://example.test/live?entry=second&utm_source=feed",
    title: "An updated report identifies the affected buildings", confidence_score: 40 };
  assert.equal(dedupeConflictItems([primary, supporting, changedHeadline]).length, 2);
  assert.equal(dedupeConflictItems([
    { ...primary, url: "https://example.test/live?entry=one%26page%3Dtwo" },
    { ...primary, url: "https://example.test/live?entry=one&page=two", title: "An unrelated report with different wording" },
  ]).length, 2);
});

test("distinct incidents in one city and time bucket are promoted while existing evidence remains idempotent", async () => {
  const now = Date.parse("2026-11-26T00:00:00Z");
  const first = item({ url: "https://example.test/one", title: "Drone strike reported in Kharkiv",
    summary: "A drone struck a depot in Kharkiv." });
  const second = item({ url: "https://example.test/two", title: first.title,
    summary: "A drone struck a residential building in Kharkiv." });
  assert.equal(dedupeConflictItems([first, second]).length, 2);
  const legacy = normalizeConflictItemToEventPayload(first).event;
  legacy.dedupe_key = "conflict-feed:legacy";
  const db = conflictDatabase({ events: [{ id: "legacy", ...legacy }] });
  const outcome = await promoteConflictFeedItemsToEvents([first, second], { db, now });
  assert.equal(outcome.promoted_count, 1);
  assert.deepEqual(db.tables.events.map(event => event.source_url), [first.url, second.url]);
  const repeat = await promoteConflictFeedItemsToEvents([first, second], { db, now });
  assert.equal(repeat.promoted_count, 0);
  assert.equal(repeat.updated_count, 0);

  const secondEvent = db.tables.events[1];
  const lines = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const source = lines.slice(lines.indexOf("async function findSimilarEvent("), lines.indexOf("async function findOrCreateCluster("));
  const query = { select() { return this; }, gte() { return this; }, lte() { return this; },
    or() { return this; }, async limit() { return { data: db.tables.events }; } };
  const generalLookup = new Function("supabase", "isConflictIntelligenceEvent", "CONFLICT_EVENT_LOOKUP_FILTER",
    "haveMatchingConflictEvidence", "readEventQuality", "makeEventFingerprint",
    `${source}\nreturn findSimilarEvent;`)({ from: () => query }, isConflictIntelligenceEvent, CONFLICT_EVENT_LOOKUP_FILTER,
    haveMatchingConflictEvidence, readEventQuality);
  assert.equal(await generalLookup(secondEvent), secondEvent);
});

test("legacy rows are recognized in two batch reads without rekeying or rewriting them", async () => {
  const now = Date.parse("2026-11-26T00:00:00Z");
  const items = Array.from({ length: 12 }, (_, index) => item({
    id: `report-${index}`, url: `https://example.test/legacy/${index}`,
    title: `Drone strike ${index} reported in Kharkiv`,
  }));
  const db = conflictDatabase();
  await promoteConflictFeedItemsToEvents(items, { db, now });
  assert.equal(db.tables.events.length, items.length);
  db.tables.events.forEach((event, index) => { event.dedupe_key = `conflict-feed:legacy-${index}`; });
  db.calls.length = 0;
  const unbatched = await promoteConflictFeedItemsToEvents(items, { db, now });
  assert.equal(unbatched.duplicate_count, items.length);
  assert.equal(db.calls.length, 24);
  db.calls.length = 0;
  const repeated = await promoteConflictFeedItemsToEvents(items, { db, now, memoize: createConflictBacklogCache()() });
  assert.equal(repeated.duplicate_count, items.length);
  assert.deepEqual(db.calls.map(([operation]) => operation), ["read", "read"]);
});

test("unrelated news/OSINT and independent systems are outside conflict cleanup ownership", () => {
  for (const report_type of ["news", "osint", "notam", "signal", "siren_alert", "flight_tracking"]) {
    assert.equal(isConflictIntelligenceEvent({ report_type, dedupe_key: "other-system:123" }), false);
  }
  const sql = readFileSync(new URL("../../../docs/04-development/supabase-conflict-72h-migration.sql", import.meta.url), "utf8");
  const foundation = readFileSync(new URL("../../../docs/04-development/supabase-db-health-foundation.sql", import.meta.url), "utf8");
  const deletion = foundation.slice(foundation.indexOf("FOR candidate IN SELECT e.*"), foundation.indexOf("END LOOP;"));
  assert.doesNotMatch(deletion, /report_type IN/);
  assert.match(deletion, /stratops_conflict_owned/);
  assert.match(deletion, /stratops_event_has_dependents/);
  assert.match(sql, /e\.metadata->>'source_id' = f\.source_id/);
  assert.doesNotMatch(sql, /DELETE[^;]+published_at IS NULL/is);
  assert.equal(resolveLocation({ title: "Explosion in eastern Gaza City" }).precision, "REGIONAL");
  assert.equal(resolveEventLocation({ title: "Explosion in eastern Gaza City" }).precision, "LOCAL");
});
