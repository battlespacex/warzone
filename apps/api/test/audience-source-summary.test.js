import assert from "node:assert/strict";
import test from "node:test";
import { createAudienceSourceSummary, sanitizeTrackerDiagnostics } from "../src/audience-source-summary.js";

test("tracker diagnostics return only sanitized collection and delivery metadata", () => {
    const result = sanitizeTrackerDiagnostics({ aircraft: { enabled: true, providers: [
        { id: "empty", enabled: true, status: "DEGRADED", last_status_code: 200, last_observation_count: 0 },
        { id: "denied", enabled: true, status: "BACKOFF", last_status_code: 403, last_failure_reason: "access_denied",
            scope: "https://private.invalid/?key=secret", token: "secret", last_error: "secret" },
        { id: "rate_limit", enabled: true, status: "BACKOFF", last_status_code: 429 },
    ], last_cycle: { completed_at: "2026-08-08T12:00:00Z", raw: 5, accepted: 2, upserted_tracks: 0 } } });
    assert.equal(result.aircraft.providers[0].observations, 0);
    assert.equal(result.aircraft.providers[1].auth, "Access denied");
    assert.equal(result.aircraft.providers[1].lastFailureReason, "access_denied");
    assert.equal(result.aircraft.providers[2].rateLimited, true);
    assert.equal(result.aircraft.cycle.delivered, 0);
    assert.doesNotMatch(JSON.stringify(result), /secret|private.invalid/);
});

test("reviewed candidates are disabled inventory and publisher reuse links are safe", async () => {
    const read = createAudienceSourceSummary({
        port: "3100", fetchImpl: async () => Response.json({ sourceInventory: [
            { id: "journal", publisher: "Journal", job: "conflict", enabled: false,
                reuseDocumentation: "https://publisher.example/licence?p=0" },
            { id: "unsafe", publisher: "Unsafe", job: "conflict", enabled: false,
                reuseDocumentation: "https://publisher.example/licence?token=private" },
        ] }),
    });
    const result = await read(database({ conflict_feed_items: [] }));
    assert.equal(result.totals.configured, 2);
    assert.equal(result.sources[0].reuseDocumentation, "https://publisher.example/licence?p=0");
    assert.equal(result.sources[1].reuseDocumentation, null);
    assert.equal(result.reviewedCandidates.length, 177);
    assert.equal(new Set(result.reviewedCandidates.map(row => row.id)).size, 177);
    assert.equal(new Set(result.reviewedCandidates.map(row => row.endpoint)).size, 177);
    assert.ok(result.reviewedCandidates.every(row => row.enabled === false && !row.sourceControl));
});

test("provider activation is distinct from a completed collection or provider access failure", async () => {
    const now = "2026-12-21T12:00:00.000Z";
    const inventory = [
        { id: "radar", enabled: false, activation: { requested: true, approved: true, configured: false } },
        { id: "ioda", enabled: false, activation: { requested: true, approved: false, configured: true } },
        { id: "otx", enabled: true, activation: { requested: true, approved: true, configured: true, token: "never expose" } },
    ].map(row => ({ ...row, publisher: row.id, type: "api", job: "status" }));
    const build = operations => createAudienceSourceSummary({
        port: "3100", clock: () => Date.parse(now),
        fetchImpl: async () => Response.json({ sourceInventory: inventory, service: { sourceHealth: { status: operations } } }),
    });
    const db = database({ conflict_feed_items: [] });
    const first = await build([])(db);
    assert.deepEqual(first.sources.map(row => row.availability), ["not configured", "approval required", "unobserved"]);
    assert.equal(first.sources[2].usageApproved, true);
    assert.doesNotMatch(JSON.stringify(first), /never expose/);
    const second = await build([{ provider: "otx", operation: "api", outcome: "failed", observedAt: now,
        lastFailureAt: now, lastFailure: "access_denied", lastFailureHttpStatus: 403 }])(db);
    assert.equal(second.sources[2].availability, "restricted");
    assert.equal(second.sources[2].httpStatus, 403);
});

test("reports publisher totals without assigning shared articles or writes to individual editions", async () => {
    const now = "2026-12-21T12:00:00Z";
    const owner = { id: "un-news-humanitarian", publisher: "UN News", scope: "global" };
    const editions = ["asia-pacific", "americas"].map(scope => ({
        id: `un-news-${scope}`, publisher: `UN News (${scope})`, scope, articleSourceId: owner.id, sharedArticleId: true,
    }));
    const inventory = [owner, ...editions, { id: "regional", publisher: "Regional", scope: "americas" }]
        .map(row => ({ ...row, job: "conflict", enabled: true }));
    const db = database({ conflict_feed_items: [
        { source_id: owner.id, published_at: "2026-12-21T11:00:00Z" },
        { source_id: owner.id, published_at: "2026-12-19T11:00:00Z" },
    ] });
    const read = createAudienceSourceSummary({ port: "3100", clock: () => Date.parse(now),
        fetchImpl: async () => Response.json({ sourceInventory: inventory, service: { sourceHealth: { conflict: [
            { provider: editions[0].id, outcome: "fetched", lastSuccessAt: now, observedAt: now,
                counts: { accepted: 3, stored: 0, intelWire: 0 } },
            { provider: "regional", outcome: "failed", lastFailure: "unavailable_configuration", observedAt: now },
        ] } } }) });
    const result = await read(db);
    for (const row of result.sources.slice(0, 3)) {
        assert.deepEqual(row.publisherReports, { 24: 1, 48: 1, 72: 2 });
        assert.equal(row.reports72h, null);
    }
    assert.equal(result.sources[1].cycleCounts.accepted, 3);
    assert.equal(result.sources[1].cycleCounts.stored, null);
    assert.equal(result.sources[3].availability, "not configured");
    assert.equal(result.coverage.find(row => row.region === "Asia-Pacific").reports72h, null);
    assert.equal(result.coverage.find(row => row.region === "Americas").reports72h, 0);
    assert.deepEqual(result.productivity72h, {
        complete: true, retainedSourceIds: 1, retainedReports: 2, independentlyMeasuredEnabledFeeds: 1,
        productiveEnabledFeeds: 0, healthyEnabledFeedsWithZeroReports: 0,
    });
    assert.equal(db.calls.filter(([table, method]) => table === "conflict_feed_items" && method === "select").length, 1);
});

function database(tables) {
    const calls = [];
    return { calls, from(table) {
        const builder = {};
        for (const method of ["select", "gte", "gt", "lte", "order", "limit", "eq"]) {
            builder[method] = (...args) => { calls.push([table, method, ...args]); return builder; };
        }
        builder.abortSignal = async () => ({ data: tables[table] ?? null });
        return builder;
    } };
}

test("source summary joins bounded cached records without exposing diagnostic payloads or inventing missing counts", async () => {
    let now = Date.parse("2026-12-21T12:00:00Z");
    const db = database({
        conflict_feed_items: [{ source_id: "publisher", published_at: "2026-12-20T14:00:00Z" },
            { source_id: "publisher", published_at: "2026-12-19T14:00:00Z" }],
        copernicus_usage_daily: [{ catalog_requests_attempted: 0, process_requests_attempted: 4, estimated_processing_units: 5 }],
    });
    let requests = 0;
    const summary = createAudienceSourceSummary({ port: "3100", clock: () => now, fetchImpl: async (url, options) => {
        requests++;
        assert.equal(url, "http://127.0.0.1:3100/diagnostics/health");
        assert.equal(options.redirect, "error");
        return Response.json({
            sourceInventory: [{ id: "publisher", publisher: "Publisher", job: "conflict", scope: "Africa", enabled: true,
                url: "https://example.test/private", type: "rss", articleSourceId: "publisher" },
            { id: "disabled", publisher: "Disabled", job: "general", enabled: false,
                disabledReason: "Publisher approval required." }],
            service: { sourceHealth: { conflict: [{ provider: "publisher", outcome: "empty", observedAt: "2026-12-21T11:00:00Z",
                lastSuccessAt: "2026-12-21T11:00:00Z", lastFailureAt: "2026-12-21T10:00:00Z", lastFailure: "timeout",
                windows: { 24: 2, 48: 4, 72: 5 }, rejections: { tactical: 1, privateDiagnostic: 8 },
                invalidItems: 0, relevanceRejected: 2, error: "sensitive provider error" }] },
            jobs: { conflict: { coverage: { duplicateReports: 3, storedByScope: {
                africa: { processed: 4, verifiedLocation: 0, approximateLocality: 1, countryLevel: 2,
                    regionLevel: 1, subjectContext: 0, unresolved: 0, privateNote: "sensitive provider error" },
                "unrecognized scope": { processed: 5, verifiedLocation: 5 },
                south_asia: { processed: 7, coordinates: 7 },
            } } } } },
        });
    } });
    const [first, second] = await Promise.all([summary(db), summary(db)]);
    assert.deepEqual(first, second);
    assert.deepEqual(first.totals, { configured: 2, enabled: 1, disabled: 1, healthy: 1, publishers: 2, pipelines: 2 });
    assert.equal(first.sources[0].reports24h, 1);
    assert.equal(first.sources[0].reports48h, 2);
    assert.equal(first.sources[0].reports72h, 2);
    assert.equal(first.sources[0].productivity, "productive");
    assert.equal(first.productivity72h.productiveEnabledFeeds, 1);
    assert.deepEqual(first.sources[0].publicationWindows, { 24: 2, 48: 4, 72: 5 });
    assert.deepEqual(first.sources[0].rejectionReasons, [{ reason: "Tactical information excluded", count: 1 }]);
    assert.equal(first.sources[0].lastFailure, "timeout");
    assert.equal(first.sources[0].invalidItems, 0);
    assert.equal(first.sources[1].reports72h, null);
    assert.equal(first.sources[1].disabledReason, "Publisher approval required.");
    assert.equal(first.conflictCycle.duplicateReports, 3);
    assert.deepEqual(first.conflictCycle.locationScopes, [{ scope: "africa", processed: 4, verifiedLocation: 0,
        approximateLocality: 1, countryLevel: 2, regionLevel: 1, subjectContext: 0, unresolved: 0 }]);
    assert.equal(first.quota.processRequests, 4);
    assert.doesNotMatch(JSON.stringify(first), /example\.test\/private|sensitive provider error/);
    assert.deepEqual(db.calls.filter(([, method]) => method === "limit").map(([, , limit]) => limit), [1000, 1]);
    now += 301000;
    await summary(db);
    assert.equal(requests, 2);
});

test("normalizes regions and keeps separate feed outcomes for one publisher", async () => {
    const now = "2026-12-21T12:00:00Z";
    const summary = createAudienceSourceSummary({ port: "3100", clock: () => Date.parse(now),
        fetchImpl: async () => Response.json({
            sourceInventory: [
                { id: "Regional Feed", publisher: "Regional News", publisherKey: "news.test", scope: "SOUTH_ASIA", job: "general", type: "rss", enabled: true },
                { id: "regional-rss", publisher: "Regional News RSS", publisherKey: "news.test", scope: "Southern Asia", job: "conflict", type: "rss", enabled: true },
            ],
            service: { sourceHealth: {
                general: [{ provider: "Regional Feed", operation: "rss", scope: "south-asia", outcome: "failed", observedAt: now,
                    lastFailureAt: now, lastFailure: "worker_error" }],
                conflict: [{ provider: "regional-rss", operation: "rss", scope: "south asia", outcome: "fetched", observedAt: now,
                    lastSuccessAt: now, reused: true, counts: { fetched: 12, rejected: 12, accepted: 0 } }],
            } },
        }) });
    const result = await summary(database({ conflict_feed_items: [] }));
    assert.equal(result.coverage.length, 1);
    assert.equal(result.coverage[0].region, "South Asia");
    assert.equal(result.totals.publishers, 1);
    assert.equal(result.totals.pipelines, 2);
    assert.deepEqual(result.availability, { failed: 1, healthy: 1 });
    assert.equal(result.sources[0].lastFailure, "worker_error");
    assert.equal(result.sources[1].reused, true);
    assert.equal(result.sources[1].cycleCounts.accepted, 0);
    assert.equal(result.sources[1].cycleCounts.stored, null);
});

test("database fallback distinguishes unavailable health and capped report totals", async () => {
    const db = database({ source_registry: [{ source_name: "Fixture", enabled: true }],
        conflict_feed_items: Array.from({ length: 1000 }, () => ({ source_id: "fixture", published_at: new Date().toISOString() })) });
    const result = await createAudienceSourceSummary({ port: "https://elsewhere.test" })(db);
    assert.equal(result.inventory, "database_registry");
    assert.equal(result.healthAvailable, false);
    assert.equal(result.sources[0].availability, "unobserved");
    assert.equal(result.sources[0].reports24h, null);
    assert.equal(result.reportsLimited, true);
    assert.equal(result.quota, null);
});

test("combines Asia-Pacific aliases and exposes safe downstream failure details", async () => {
    const now = "2026-12-21T12:00:00.000Z";
    const summary = createAudienceSourceSummary({ port: "3100", clock: () => Date.parse(now),
        fetchImpl: async () => Response.json({
            sourceInventory: [
                { id: "North edition", publisher: "Daily", scope: "Asia Indo Pacific", job: "general", type: "rss", enabled: true },
                { id: "South edition", publisher: "Daily", scope: "Asia-Pacific", job: "general", type: "rss", enabled: true },
            ],
            service: { sourceHealth: { general: [
                { provider: "North edition", operation: "rss", scope: "asia-pacific", outcome: "failed", observedAt: now,
                    lastFailureAt: now, lastDownloadAt: now, download: "fetched",
                    lastFailure: "parse", lastFailureStage: "parse", lastFailureMessage: "Invalid RSS or Atom document" },
                { provider: "South edition", operation: "rss", scope: "Asia Indo Pacific", outcome: "failed", observedAt: now,
                    lastFailureAt: now, lastFailure: "worker_error", lastFailureStage: "Bearer secret-value",
                    lastFailureMessage: "https://example.test/?token=secret-value" },
            ] } },
        }) });
    const result = await summary(database({ conflict_feed_items: [] }));
    assert.deepEqual(result.coverage.map(({ region }) => region), ["Asia-Pacific"]);
    const [first, second] = result.sources;
    assert.equal(first.download, "fetched");
    assert.equal(first.lastDownloadAt, now);
    assert.equal(first.lastFailureStage, "parse");
    assert.equal(first.lastFailureMessage, "Invalid RSS or Atom document");
    assert.equal(first.lastSuccessAt, null);
    assert.equal(second.lastFailureStage, null);
    assert.equal(second.lastFailureMessage, null);
    assert.doesNotMatch(JSON.stringify(result), /secret-value/);
});
