import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { runConflictFeedSync } from "../apps/worker/src/conflict-feed-runner.js";
import { promoteConflictFeedItemsToEvents } from "../apps/worker/src/conflict-event-promoter.js";
import { conflictDatabase } from "../apps/worker/test/fixtures/conflict-database.js";

const now = Date.now();
const date = (hours) => new Date(now - hours * 3600_000).toISOString();
const logger = { log() {}, debug() {}, warn() {}, error() {} };
const emptyFeed = async () => ({ items: [], rss: {}, live_html: {}, telegram: {}, source_health: {} });

function cohort(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `report-${index}`,
    url: `https://example.test/report/${index}`,
    title: `Explosion near a depot in fixture locality ${index}`,
    summary: "An explosion damaged buildings near a depot, according to the report.",
    source_name: "Fixture publisher",
    source_type: "rss",
    published_at: date(index % 64 + 1),
    fetched_at: date(0),
    is_conflict_relevant: true,
    ...(index % 3 === 0 ? { lat: null, lon: null } : {
      lat: 32.75, lon: 51.86, location_precision: "LOCAL", location_method: "incident_coordinates",
      location_label: `Fixture locality ${index}`,
    }),
    raw: { description: "Synthetic report evidence. ".repeat(20) },
  }));
}

async function measure(seed, cycles, changed, optimizeBacklog) {
  const db = conflictDatabase(seed);
  const options = { db, logger, fetchFeed: emptyFeed, optimizeBacklog };
  global.gc?.();
  const coldHeap = process.memoryUsage().heapUsed;
  await runConflictFeedSync(options);
  global.gc?.();
  const memoryBefore = process.memoryUsage();
  const backlogMetrics = { cacheHits: 0, cacheMisses: 0, fingerprintBytes: 0 };
  options.backlogMetrics = backlogMetrics;
  db.calls.length = 0;
  const start = performance.now();
  const cpuStart = process.cpuUsage();
  for (let cycle = 0; cycle < cycles; cycle++) {
    db.tables.conflict_feed_items.forEach((row, index) => {
      row.fetched_at = new Date(now + cycle * 1000).toISOString();
      if (changed && index % 5 === 0) row.summary = `An explosion damaged buildings near a depot. Revision ${cycle}.`;
    });
    assert.equal((await runConflictFeedSync(options)).ok, true);
  }
  const elapsedMs = performance.now() - start;
  const cpu = process.cpuUsage(cpuStart);
  global.gc?.();
  const memoryAfter = process.memoryUsage();
  const reads = db.calls.filter(([operation]) => operation === "read");
  return { events: db.tables.events, metrics: {
    elapsedMs: Math.round(elapsedMs), cpuMs: Math.round((cpu.user + cpu.system) / 1000),
    databaseReads: reads.length, returnedRows: reads.reduce((count, [, , rows]) => count + rows, 0),
    backlogRows: reads.filter(([, table]) => table === "conflict_feed_items").reduce((count, [, , rows]) => count + rows, 0),
    warmHeapDeltaKiB: Math.round((memoryBefore.heapUsed - coldHeap) / 1024),
    retainedHeapDeltaKiB: Math.round((memoryAfter.heapUsed - memoryBefore.heapUsed) / 1024),
    rssDeltaKiB: Math.round((memoryAfter.rss - memoryBefore.rss) / 1024),
    ...backlogMetrics,
  } };
}

for (const [name, count, changed] of [["low change", 180, false], ["high volume, 20% changed", 600, true]]) {
  const db = conflictDatabase({ conflict_feed_items: cohort(count) });
  await promoteConflictFeedItemsToEvents(db.tables.conflict_feed_items, { db, now, logger, limit: count });
  assert.ok(db.tables.events.length > 0, "fixture must exercise event promotion");
  const before = await measure(db.tables, 5, changed, false);
  const after = await measure(db.tables, 5, changed, true);
  assert.deepEqual(after.events, before.events);
  console.log(JSON.stringify({ name, reports: count, cycles: 5, before: before.metrics, after: after.metrics }));
}
