import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isActiveConflictItem, isConflictIntelligenceEvent, earliestConflictDate, CONFLICT_RETENTION_MS } from "../../shared/conflict-retention.js";
import { mergeEventQuality, readEventQuality } from "../src/event-quality.js";
import { CORROBORATION_STATES } from "../../shared/source-quality-policy.js";
import { isMapEventHistoricallyRelevant, isReportedConflictMapEvent, retainReportedConflictMapEvent } from "../../shared/map-event-policy.js";
import { collectMapEventPages, mergeMapSnapshot } from "../../shared/map-event-pages.js";
import { readConflictBackfill, maintainConflictRetention } from "../src/conflict-retention.js";
import { upsertConflictFeedItems } from "../src/conflict-supabase-writer.js";
import { promoteConflictFeedItemsToEvents } from "../src/conflict-event-promoter.js";
import { normalizeConflictItemToEventPayload } from "../src/intelligence-normalizer.js";
import { mergeDuplicateGroup, runConflictFeedSync, summarizeSourceHealth } from "../src/conflict-feed-runner.js";
import { createConflictBacklogCache } from "../src/conflict-backlog-cache.js";
import { conflictDatabase as database } from "./fixtures/conflict-database.js";
import { toPublicMapEvent } from "../../api/src/public-event-normalizer.js";

const now = Date.parse("2026-11-26T12:00:00Z");
const date = (hours) => new Date(now - hours * 3600000).toISOString();
const logger = { log() {}, debug() {}, warn() {} };
const report = (extra = {}) => ({
  title: "Explosion reported at Isfahan International Airport",
  summary: "An explosion damaged buildings at Isfahan International Airport.",
  source_name: "Reuters", source_type: "rss", url: "https://example.test/incident",
  published_at: date(60), is_conflict_relevant: true, ...extra,
});

test("strict UTC window uses original time, never ingestion or future dates", () => {
  assert.equal(isActiveConflictItem({ published_at: date(71), fetched_at: date(0) }, now), true);
  assert.equal(isActiveConflictItem({ published_at: date(72) }, now), false);
  assert.equal(isActiveConflictItem({ published_at: date(73), fetched_at: date(0) }, now), false);
  assert.equal(isActiveConflictItem({ fetched_at: date(0) }, now), false);
  assert.equal(isActiveConflictItem({ published_at: date(-1) }, now), false);
  assert.equal(CONFLICT_RETENTION_MS, 259200000);
});

test("strict expiry affects conflict intelligence only, including legacy fallback records", () => {
  for (const event of ["osint", "news", "conflict", "reddit", "strike"].map((report_type) => ({ report_type, metadata: { intelligence_pipeline: "conflict" } })).concat([{ dedupe_key: "conflict-feed:old" }])) {
    assert.equal(isConflictIntelligenceEvent(event), true);
    assert.equal(isMapEventHistoricallyRelevant({ ...event, occurred_at: date(73), severity: "critical" }, { now }), false);
  }
  assert.equal(isMapEventHistoricallyRelevant({ report_type: "seismic", occurred_at: date(73), severity: "high" }, { now }), true);
  for (const report_type of ["signal", "notam", "flight_tracking"]) {
    assert.equal(isConflictIntelligenceEvent({ report_type }), false);
    assert.equal(isMapEventHistoricallyRelevant({ report_type, occurred_at: date(73), severity: "high" }, { now }), true);
  }
  for (const report_type of ["news", "osint", "reddit", "strike"]) {
    assert.equal(isConflictIntelligenceEvent({ report_type }), false, "legacy report ownership is unchanged");
    assert.equal(isMapEventHistoricallyRelevant({ report_type, occurred_at: date(73), severity: "high" }, { now }), false);
    assert.equal(isMapEventHistoricallyRelevant({ report_type, occurred_at: date(71) }, { now }), true);
  }
});

test("map snapshots keep in-window reports across partial refreshes, preserve updated rows, and discard expired data", () => {
  const retained = [
    { id: "held", report_type: "news", occurred_at: date(71) },
    { id: "retired", report_type: "news", occurred_at: date(72) },
    { id: "legacy", report_type: "osint", occurred_at: date(12), summary: "before" },
    { id: "unrelated", report_type: "signal", occurred_at: date(1) },
  ];
  const updated = { ...retained[2], summary: "corroborating evidence added" };
  const newPublicationAboutOldEvent = { id: "old", report_type: "osint", occurred_at: date(1), metadata: {
    timeline: { timestamp_basis: "source_occurrence", occurred_at: date(73), published_at: date(1) },
  } };
  const rows = mergeMapSnapshot(retained, [updated, newPublicationAboutOldEvent], now);
  assert.deepEqual(rows, [retained[0], updated]);
  assert.equal(retainReportedConflictMapEvent({ report_type: "news", fetched_at: date(1) }, now), false);
});

test("an industry headline stays in Intel Wire even when the summary cites an attack", () => {
  const item = report({ title: "Manufacturer wins contract for new equipment", summary: "An explosion damaged civilian buildings last month." });
  const result = normalizeConflictItemToEventPayload(item);
  assert.equal(result.map_eligible, false);
  assert.equal(result.reason, "intel_wire_only_news");
  assert.equal(item.title, "Manufacturer wins contract for new equipment");
});

test("an existing eligible conflict report retains its occurrence, source and locality in the map projection", () => {
  const item = report({
    title: "Shelling damaged buildings in Riyadh, Saudi Arabia",
    summary: "The published report documents damage from shelling.",
    occurred_at: date(60), published_at: date(1),
  });
  const { event, map_eligible } = normalizeConflictItemToEventPayload(item);
  assert.equal(map_eligible, true);
  const publicEvent = toPublicMapEvent(event);
  assert.equal(publicEvent.map_eligible, true);
  assert.equal(publicEvent.occurred_at, new Date(date(60)).toISOString());
  assert.equal(publicEvent.location_precision, "LOCAL");
  assert.equal(publicEvent.metadata.timeline.timestamp_basis, "source_occurrence");
  assert.equal(publicEvent.source_name, item.source_name);
  assert.equal(toPublicMapEvent({ ...event, lat: null }).map_eligible, false);
  assert.equal(toPublicMapEvent({ ...event, map_eligible: false }).map_eligible, false);
});

test("main worker conflict escalation preserves occurrence time and uses actual schema columns", () => {
  const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const body = source.slice(source.indexOf("function applyEscalation("), source.indexOf("async function insertEvent("));
  assert.ok(body.length > 100);
  const apply = new Function("readEventQuality", "makeEventFingerprint", "mergeEventQuality", "CORROBORATION_STATES", "deriveEventStatus", "isConflictIntelligenceEvent", "earliestConflictDate", `${body}; return applyEscalation;`)(
    readEventQuality, () => "fingerprint", mergeEventQuality, CORROBORATION_STATES, () => "developing", isConflictIntelligenceEvent, earliestConflictDate,
  );
  const update = apply({ report_type: "conflict", occurred_at: date(60), metadata: {} }, { occurred_at: date(1), metadata: {} });
  assert.equal(update.occurred_at, date(60));
  assert.equal("updated_at" in update, false);
  assert.equal("updated_at" in apply({ report_type: "signal", metadata: {} }, { metadata: {} }), true);
});

test("main worker rejects expired or undated conflict reports before generic time normalization", async () => {
  const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const body = source.slice(source.indexOf("async function insertEventIfValid("), source.indexOf("async function pruneStaleData("));
  const insert = new Function("isConflictIntelligenceEvent", "isActiveConflictItem", "normalizeEventRowForStorage", "shouldPromoteToOperationalEvent", "isMilitaryRelevantEvent", `${body}; return insertEventIfValid;`)(
    isConflictIntelligenceEvent, isActiveConflictItem, () => { throw new Error("must reject before normalization"); }, () => true, () => true,
  );
  assert.equal(await insert({ report_type: "news", occurred_at: new Date(Date.now() - 73 * 3600000).toISOString() }), false);
  assert.equal(await insert({ report_type: "osint", fetched_at: new Date().toISOString() }), false);
});

test("undated normalization does not manufacture a current occurrence timestamp", () => {
  assert.equal(normalizeConflictItemToEventPayload(report({ published_at: null, fetched_at: date(0) })).event.occurred_at, null);
});

test("raw upserts preserve original publication, source attribution and unrelated records", async () => {
  const old = report({ id: "old", raw: {}, published_at: date(60) });
  const db = database({ conflict_feed_items: [old, report({ id: "other", url: "https://example.test/other" })] });
  const result = await upsertConflictFeedItems([report({ published_at: date(1) }), report({ url: "https://example.test/new" })], { db });
  assert.equal(result.ok, true);
  assert.equal(result.inserted_count, 1);
  assert.equal(result.updated_count, 1);
  assert.equal(db.tables.conflict_feed_items.find((row) => row.id === "old").published_at, date(60));
  assert.equal(db.tables.conflict_feed_items.length, 3);
  assert.ok(result.items[0].raw._event_quality.source_provenance.length);
  await upsertConflictFeedItems([], { db });
  assert.equal(db.tables.conflict_feed_items.length, 3);
});

test("read errors prevent blind upserts that could reset age", async () => {
  let writes = 0;
  const db = { from() { return { select() { return this; }, in() { return { error: { message: "read unavailable" } }; }, upsert() { writes++; } }; } };
  const result = await upsertConflictFeedItems([report()], { db });
  assert.equal(result.ok, false); assert.equal(writes, 0);
});

test("global persisted backfill reads all pages including the final partial page", async () => {
  const db = database({ conflict_feed_items: Array.from({ length: 7 }, (_, i) => report({ id: i })) });
  const rows = await readConflictBackfill(db, { now, pageSize: 3 });
  assert.equal(rows.length, 7);
  assert.deepEqual(db.calls.filter(([op]) => op === "range").map((call) => call.slice(2)), [[0, 2], [3, 5], [6, 8]]);
});

test("old eligible reports are promoted, repeats merge without renewed time or duplicates", async () => {
  const db = database();
  const first = await promoteConflictFeedItemsToEvents([report()], { db, now, logger });
  assert.equal(first.promoted_count, 1);
  db.tables.events[0].confidence = 1;
  const second = await promoteConflictFeedItemsToEvents([report({ published_at: date(1) })], { db, now, logger });
  assert.equal(second.ok, true);
  assert.equal(second.updated_count, 1);
  assert.equal(db.tables.events.length, 1);
  assert.equal(db.tables.events[0].occurred_at, date(60));
  const third = await promoteConflictFeedItemsToEvents([report()], { db, now, logger });
  assert.equal(third.duplicate_count, 1);
  assert.equal(third.updated_count, 0);
});

test("promotion cap defers new events but still updates existing records", async () => {
  const normalized = normalizeConflictItemToEventPayload(report());
  const db = database({ events: [{ id: "existing", ...normalized.event }] });
  const result = await promoteConflictFeedItemsToEvents([
    report({ url: "https://example.test/second", title: "Drone strike reported in Kyiv", summary: "Drone strike in Kyiv damaged buildings." }),
    report(),
    report({ url: "https://example.test/third", title: "Drone strike reported in Riyadh", summary: "Drone strike in Riyadh damaged buildings." }),
  ], { db, now, logger, limit: 1 });
  assert.equal(result.promoted_count, 1);
  assert.equal(result.updated_count, 1);
  assert.equal(result.deferred_count, 1);
});

test("corroboration never relabels independent signals or explicitly unrelated news", async () => {
  const independent = [
    { id: "signal", report_type: "signal", source_url: report().url, metadata: {} },
    { id: "other-news", report_type: "news", source_url: report().url, metadata: { intelligence_pipeline: "another-system" } },
  ];
  const db = database({ events: independent });
  const result = await promoteConflictFeedItemsToEvents([report()], { db, now, logger });
  assert.equal(result.promoted_count, 1);
  assert.deepEqual(db.tables.events.slice(0, 2), independent);
});

test("expired, future and undated reports never become active map events", async () => {
  const db = database();
  const result = await promoteConflictFeedItemsToEvents([report({ published_at: date(73) }), report({ published_at: null }), report({ published_at: date(-1) })], { db, now, logger });
  assert.equal(result.skipped_old_count, 1);
  assert.equal(result.skipped_future_count, 1);
  assert.equal(result.skipped_missing_timestamp_count, 1);
  assert.equal(db.tables.events.length, 0);
});

test("deduplication keeps the primary publication while retaining the operational evidence time", () => {
  const merged = mergeDuplicateGroup([report({ published_at: date(1) }), report({ source_name: "Other", published_at: date(60), url: "https://example.test/other" })]);
  assert.equal(merged.published_at, date(1));
  assert.equal(merged.raw._earliest_supporting_publication_at, date(60));
  assert.equal(normalizeConflictItemToEventPayload(merged).event.occurred_at, date(60));
  assert.equal(merged.raw._dedupe.supporting_sources.length, 1);
  const replay = mergeDuplicateGroup([report({ published_at: date(1) }), report({ published_at: date(60) })]);
  assert.equal(replay.published_at, date(60));
});

test("client consumes every page and deduplicates page overlaps by stable id", async () => {
  const offsets = [];
  const rows = await collectMapEventPages({ events: [{ id: "a" }], meta: { has_more: true, next_offset: 800 } }, async (offset) => {
    offsets.push(offset); return { events: [{ id: "a" }, { id: "b" }], meta: { has_more: false } };
  });
  assert.deepEqual(offsets, [800]); assert.deepEqual(rows.map((row) => row.id), ["a", "b"]);
  await assert.rejects(collectMapEventPages({ events: [], meta: { has_more: true, next_offset: -1 } }, () => {}), /pagination/);
  await assert.rejects(collectMapEventPages({}, () => {}), /Invalid map event response/);
  await assert.rejects(collectMapEventPages({ events: [{ id: "a" }], meta: { has_more: true, next_offset: 1 } },
    async () => ({ error: "Unavailable" })), /Invalid map event response/);
});

test("map caches keep all active conflict reports while preserving the independent-row bound", () => {
  const source = readFileSync(new URL("../../../dev/assets/js/supabase.js", import.meta.url), "utf8");
  const body = source.slice(source.indexOf("function retainMapEventRows("), source.indexOf("function filterLegacyMapEventsToRegion("));
  const merge = new Function("isReportedConflictMapEvent", "retainReportedConflictMapEvent", "MAP_EVENTS_BOOTSTRAP_LIMIT", `${body}; return mergeMapEventRows;`)(
    isReportedConflictMapEvent, retainReportedConflictMapEvent, 800,
  );
  const currentTime = new Date().toISOString();
  const rows = Array.from({ length: 1000 }, (_, i) => ({ id: `signal-${i}`, report_type: "signal" }))
    .concat(Array.from({ length: 3 }, (_, i) => ({ id: `conflict-${i}`, dedupe_key: `conflict-feed:${i}`, occurred_at: currentTime })));
  const retained = merge(rows, rows[0]);
  assert.equal(retained.length, 803);
  assert.equal(retained.filter(isConflictIntelligenceEvent).length, 3);
  assert.equal(retained.filter((row) => row.id === "signal-0").length, 1);
});

test("maintenance migration absence is reported without deleting or replacing data", async () => {
  const result = await maintainConflictRetention({ rpc: async () => ({ error: { code: "PGRST202" } }) }, logger);
  assert.equal(result.ok, false); assert.equal(result.migration_required, true);
});

test("existing event polling expires only conflict markers even when no new reports arrive", () => {
  const source = readFileSync(new URL("../../../dev/assets/js/essential.js", import.meta.url), "utf8");
  const body = source.slice(source.indexOf("function expireConflictEvents("), source.indexOf("async function pollLatestEvents("));
  const old = { id: "expired", dedupe_key: "conflict-feed:old", occurred_at: date(73) };
  const live = { id: "current", dedupe_key: "conflict-feed:current", occurred_at: date(1) };
  const independent = { id: "signal", report_type: "signal", occurred_at: date(73) };
  const rows = [old, live, independent];
  const globeUpdates = [];
  const widgetUpdates = [];
  const state = new Function("retainReportedConflictMapEvent", "window", "renderAll", "syncHotspotLayerEvents", "applyHotspotFilters",
    "__allEventsCache", "__eventsCache", "__visibleEventsCache", "__liveRecentEvents", "__viewportScoped", "syncStrikeArcLayerEvents", "getCurrentMapSourceEvents",
    `${body}; return { expire: expireConflictEvents, read: () => __allEventsCache };`)(
    retainReportedConflictMapEvent,
    { __warzoneViewer: { __warzoneLastSourceEvents: rows, __warzone: { addEvents: (events) => globeUpdates.push(events) } } },
    (events) => widgetUpdates.push(events), () => {}, (events) => events,
    rows, rows, rows, rows, false, () => {}, () => rows,
  );
  state.expire(now);
  assert.deepEqual(state.read().map((event) => event.id), ["current", "signal"]);
  assert.deepEqual(globeUpdates[0].map((event) => event.id), ["current", "signal"]);
  state.expire(now);
  assert.equal(widgetUpdates.length, 1);
});

test("an empty or failed provider refresh preserves and replays stored intelligence", async () => {
  const db = database({ conflict_feed_items: [report({ id: "retained", published_at: new Date(Date.now() - 60 * 3600000).toISOString() })] });
  db.rpc = async () => ({ data: { expired_events: 0, expired_reports: 0, retained_events: 1 } });
  const empty = { fetched_at: date(0), items: [], rss: {}, live_html: {}, telegram: {}, source_health: {} };
  const emptyResult = await runConflictFeedSync({ db, logger, fetchFeed: async () => empty });
  assert.equal(emptyResult.ok, true);
  assert.equal(db.tables.conflict_feed_items.length, 1);
  assert.equal(db.tables.events.length, 1);
  const failedResult = await runConflictFeedSync({ db, logger: { ...logger, error() {} }, fetchFeed: async () => { throw new Error("provider unavailable"); } });
  assert.equal(failedResult.ok, false);
  assert.deepEqual(failedResult.failedStages, ["collection"]);
  assert.equal(db.tables.conflict_feed_items.length, 1);
  assert.equal(db.tables.events.length, 1);
});

test("backlog persists and promotes a country-level report without a marker", async () => {
  const published_at = new Date(Date.now() - 3600_000).toISOString();
  const row = report({ id: "country-repair", title: "Bodies recovered after a strike in southern Lebanon",
    summary: "The report did not give a more specific location.", country: null, lat: null, lon: null, published_at });
  const db = database({ conflict_feed_items: [row] });
  const fetchFeed = async () => ({ items: [], rss: {}, live_html: {}, telegram: {}, source_health: {} });
  const first = await runConflictFeedSync({ db, logger, fetchFeed });
  assert.equal(first.ok, true);
  assert.equal(first.repair.updated_count, 1);
  assert.equal(db.tables.conflict_feed_items[0].country, "Lebanon");
  assert.equal(db.tables.conflict_feed_items[0].published_at, published_at);
  assert.equal(db.tables.conflict_feed_items[0].lat, null);
  assert.equal(db.tables.conflict_feed_items[0].lon, null);
  assert.equal(db.tables.events.length, 1);
  assert.equal(db.tables.events[0].lat, null);
  assert.equal(db.tables.events[0].lon, null);
  const again = await runConflictFeedSync({ db, logger, fetchFeed });
  assert.equal(again.repair, null);
  assert.equal(db.calls.filter(([op]) => op === "upsert").length, 1);
});

test("a cooldown and an empty provider are distinguished from a retention migration failure", async () => {
  const db = database();
  const fetchFeed = async () => ({ items: [], rss: {}, live_html: {}, telegram: {},
    source_health: {}, cooldown_source_count: 1, empty_source_count: 1, failed_source_count: 0 });
  const result = await runConflictFeedSync({ db, logger, fetchFeed });
  assert.equal(result.ok, true);
  assert.deepEqual(result.failedStages, []);
  assert.equal(result.cooldown_source_count, 1);
  assert.equal(result.empty_source_count, 1);
  db.rpc = async () => ({ error: { code: "PGRST202" } });
  const retention = await runConflictFeedSync({ db, logger, fetchFeed });
  assert.equal(retention.ok, false);
  assert.deepEqual(retention.failedStages, ["retention_migration"]);
  assert.equal(retention.failed_source_count, 0);
});

test("backlog reuse preserves fresh ingestion time, notices evidence edits and expires unresolved results", () => {
  let clock = 0;
  const beginCycle = createConflictBacklogCache({ ttlMs: 10, now: () => clock });
  const item = report({ id: "row", fetched_at: date(2), raw: { summary: "original evidence" } });
  const original = normalizeConflictItemToEventPayload(item);
  let runs = 0;
  function read(row) {
    return beginCycle()("promotion", row, () => { runs++; return normalizeConflictItemToEventPayload(row); });
  }
  assert.deepEqual(read(item), original);
  const fresh = { ...item, fetched_at: date(1) };
  assert.deepEqual(read(fresh), normalizeConflictItemToEventPayload(fresh));
  assert.equal(runs, 1);
  read({ ...fresh, raw: { summary: "corrected evidence" } });
  assert.equal(runs, 2);

  const unresolved = beginCycle();
  assert.equal(unresolved("geography", item, () => null), null);
  assert.equal(beginCycle()("geography", item, () => assert.fail("unchanged negative result should be reused")), null);
  clock = 10;
  assert.equal(beginCycle()("geography", item, () => "rechecked"), "rechecked");
});

test("warm replay batches exact duplicates and re-promotes missing events after a restart", async () => {
  const items = Array.from({ length: 6 }, (_, index) => report({
    id: `report-${index}`, url: `https://example.test/${index}`,
    title: `Explosion ${index} at Isfahan International Airport`,
    fetched_at: date(2), incident_lat: 32.75, incident_lon: 51.86, location_label: `Fixture locality ${index}`,
  }));
  const seed = database();
  await promoteConflictFeedItemsToEvents(items, { db: seed, now, logger });
  await promoteConflictFeedItemsToEvents(items, { db: seed, now, logger });
  const db = database({ events: seed.tables.events });
  const memoize = createConflictBacklogCache();
  const previous = await promoteConflictFeedItemsToEvents(items, { db, now, logger });
  const regularReads = db.calls.filter(([type, table]) => type === "read" && table === "events").length;
  db.calls.length = 0;
  const cached = await promoteConflictFeedItemsToEvents(items, { db, now, logger, memoize: memoize() });
  assert.deepEqual(cached, previous);
  assert.equal(db.calls.filter(([type]) => type === "read").length, 1);
  assert.equal(regularReads, items.length);

  const restarted = database({ events: db.tables.events.filter((row) => row.source_url !== items[0].url) });
  const recovery = await promoteConflictFeedItemsToEvents(items, {
    db: restarted, now, logger, memoize: createConflictBacklogCache()(),
  });
  assert.equal(recovery.ok, true);
  assert.equal(recovery.promoted_count, 1);
  assert.equal(restarted.tables.events.length, items.length);
});

test("a failed promotion remains pending with a warm cache and deferred arrivals retain ordering", async () => {
  const items = [0, 1].map((index) => report({
    id: `retry-${index}`, url: `https://example.test/retry/${index}`,
    title: `Explosion at fixture depot ${index}`, incident_lat: 10, incident_lon: 20,
    location_label: `Fixture depot ${index}`, fetched_at: date(2),
  }));
  const db = database();
  const from = db.from;
  let failInsert = true;
  db.from = (table) => {
    const query = from(table);
    const insert = query.insert;
    query.insert = (rows) => {
      if (table === "events" && failInsert) {
        failInsert = false;
        return Promise.resolve({ error: { message: "temporary write failure" } });
      }
      return insert(rows);
    };
    return query;
  };
  const beginCycle = createConflictBacklogCache();
  const failed = await promoteConflictFeedItemsToEvents(items.slice(0, 1), { db, now, logger, memoize: beginCycle() });
  assert.equal(failed.ok, false);
  assert.equal(db.tables.events.length, 0);

  const recovered = await promoteConflictFeedItemsToEvents(items, { db, now, logger, limit: 1, memoize: beginCycle() });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.deferred_count, 1);
  assert.equal(db.tables.events[0].source_url, items[0].url);
  const next = await promoteConflictFeedItemsToEvents(items, { db, now, logger, limit: 1, memoize: beginCycle() });
  assert.equal(next.promoted_count, 1);
  assert.equal(db.tables.events[1].source_url, items[1].url);
  const expired = await promoteConflictFeedItemsToEvents(items, {
    db, now: now + CONFLICT_RETENTION_MS, logger, memoize: beginCycle(),
  });
  assert.equal(expired.skipped_old_count, 2);
});

test("source diagnostics distinguish cooldown, failed fetches and empty successes", () => {
  const results = [{ ok: false, skipped: true }, { ok: false }, { ok: true }, { ok: true, fetched_count: 1 }];
  const summary = summarizeSourceHealth([{ results }]);
  assert.deepEqual(summary.entries.map(({ outcome }) => outcome), ["cooldown", "failed", "empty", "fetched"]);
});
