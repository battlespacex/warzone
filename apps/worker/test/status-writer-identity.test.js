import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { getStatusFeedHealth, normalizeStatusFeedItems, runStatusFeedSync } from "../src/status-feed-runner.js";
import { upsertStatusFeedItems } from "../src/status-supabase-writer.js";

const fetchedAt = new Date().toISOString();
const item = (guid, url, fields = {}) => ({
  guid, url, title: "Test advisory", source_id: "fixture", source_name: "Fixture",
  published_at: fetchedAt, fetched_at: fetchedAt, is_status_relevant: true, ...fields,
});

function mockDatabase(reply) {
  const batches = [];
  return {
    batches,
    rpc(name, args) {
      assert.equal(name, "stratops_write_status_feed");
      batches.push(args.p_items);
      return {
        abortSignal(signal) {
          assert.equal(signal.aborted, false);
          return reply(args.p_items, batches.length);
        },
      };
    },
  };
}

test("normalization keeps conflicting GUID/URL pairs for transactional resolution", () => {
  const accepted = [
    item("one", "https://example.test/one"),
    item("two", "https://example.test/one"),
    item("two", "https://example.test/two"),
  ];
  const result = normalizeStatusFeedItems([...accepted, accepted[0]], { minimumScore: 0 });
  assert.deepEqual([...result.items, ...result.rejected_items].map(({ guid, url }) => [guid, url]),
    accepted.map(({ guid, url }) => [guid, url]));
});

test("write counts distinguish identity conflicts, database errors and earlier invalid rows", async () => {
  const db = mockDatabase(() => ({
    data: { inserted: 1, updated: 1, identity_conflict: 1, "failed:22007": 1, marked_irrelevant: 1 },
  }));
  const url = "https://example.test/one";
  const result = await upsertStatusFeedItems([
    item("one", url), item("two", url), item("one", "https://example.test/other"),
    item("bad", null), item(null, null),
  ], { db, rejectedItems: [item("alias", url), item("rejected", null)] });
  assert.equal(db.batches[0].length, 5);
  assert.equal(db.batches[0][4].is_status_relevant, false);
  assert.deepEqual(result, {
    ok: false, inserted_count: 1, updated_count: 1, marked_irrelevant_count: 1,
    skipped_count: 3, identity_conflict_count: 1, failed_count: 1,
    unconfirmed_count: 0, database: "reachable", errors: { "22007": 1 },
  });
});

test("database rejection or transport loss leaves subsequent batches independent", async () => {
  const db = mockDatabase((rows, batch) => {
    if (batch === 1) return { error: { code: "55P03", message: "private row contents" } };
    if (batch === 2) throw new Error("private transport detail");
    return { data: { inserted: rows.length } };
  });
  const result = await upsertStatusFeedItems(Array.from({ length: 501 }, (_, index) => item(`guid-${index}`, null)), { db });
  assert.deepEqual(db.batches.map((batch) => batch.length), [250, 250, 1]);
  assert.equal(result.inserted_count, 1);
  assert.equal(result.failed_count, 250);
  assert.equal(result.unconfirmed_count, 250);
  assert.deepEqual(result.errors, { "55P03": 250, TRANSPORT: 250 });
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test("invalid RPC counts never report confirmed writes", async () => {
  for (const response of [null, { data: { inserted: 2 } }]) {
    const result = await upsertStatusFeedItems([item("one", null)], { db: mockDatabase(() => response) });
    assert.equal(result.ok, false);
    assert.equal(result.inserted_count, 0);
    assert.equal(result.unconfirmed_count, 1);
    assert.equal(result.database, "unconfirmed");
    assert.deepEqual(result.errors, { BAD_REPLY: 1 });
  }
});

test("a failed status cycle logs a sanitized stage and a later cycle recovers", async () => {
  const logs = [];
  const log = (...args) => logs.push(args);
  const logger = { log, error: log, warn: log };
  const fail = { logger, fetchStatus: () => { throw Error("private configuration"); } };
  assert.equal((await runStatusFeedSync(fail)).ok, false);
  await runStatusFeedSync(fail);
  assert.equal(logs.length, 1);
  assert.equal(getStatusFeedHealth().state, "cycle-failed");
  const result = await runStatusFeedSync({
    logger,
    fetchStatus: async () => ({
      fetched_at: fetchedAt, source_count: 1, failed_source_count: 0,
      fetched_item_count: 1, items: [item("one", null)], rejected_items: [],
    }),
    writeStatus: (items, options) => upsertStatusFeedItems(items, {
      ...options, db: mockDatabase(() => ({ data: { inserted: 1 } })),
    }),
  });
  assert.equal(result.ok, true);
  assert.equal(getStatusFeedHealth().lastSuccessAt, fetchedAt);
  assert.equal(getStatusFeedHealth().state, "ready");
  assert.doesNotMatch(JSON.stringify(logs), /private|Fixture/);
});

test("worker health is opt-in and rejects remote and forwarded requests", () => {
  const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const start = source.indexOf('    if (req.url === "/diagnostics/health")');
  const end = source.indexOf('    if (req.url === "/diagnostics/ais")', start);
    const guardStart = source.indexOf("function isLocalSourceDiagnostics(");
    const guardEnd = source.indexOf("async function testConfiguredConflictSource(", guardStart);
  const env = {};
  const context = vm.createContext({
    process: { env, uptime: () => 99 },
    activeWorkerJobs: new Set(),
    isConflictFeedRunning: false, isStatusFeedRunning: true, isCopernicusRunning: false, isReportingRunning: false,
    STATUS_FEED_ENABLED: true,
    getStatusFeedHealth: () => ({ state: "ready", fetched: 2 }),
    workerHealth: { snapshot: () => ({ version: "1.0.0" }) },
        sourceDiagnosticsInventory: () => [],
        managedRegistry: { current: () => ({ revision: 0, status: "current", checkedAt: null }) },
        sourceRegistryCache: { metrics: {} },
  });
    vm.runInContext(source.slice(guardStart, guardEnd), context);
  const dispatch = vm.runInContext(`(req, res) => { ${source.slice(start, end)} }`, context);
  const request = (remoteAddress, headers = { host: "127.0.0.1:3000" }) => {
    const response = { writeHead(code) { this.code = code; }, end(body) { this.body = body; } };
    dispatch({ url: "/diagnostics/health", method: "GET", socket: { remoteAddress }, headers }, response);
    return response;
  };
  assert.equal(request("127.0.0.1").code, 404);
  env.STRATOPS_LOCAL_HEALTH_DIAGNOSTICS = "true";
  assert.equal(request("192.0.2.1").code, 404);
  assert.equal(request("127.0.0.1", { host: "example.test" }).code, 404);
  assert.equal(request("127.0.0.1", { host: "localhost", "x-forwarded-for": "192.0.2.1" }).code, 404);
  const response = request("::ffff:127.0.0.1");
  assert.equal(response.code, 200);
  assert.deepEqual(JSON.parse(response.body).statusFeed, { enabled: true, state: "ready", fetched: 2 });
  assert.deepEqual(JSON.parse(response.body).service, { version: "1.0.0" });
});
