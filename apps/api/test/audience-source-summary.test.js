import assert from "node:assert/strict";
import test from "node:test";
import { createAudienceSourceSummary } from "../src/audience-source-summary.js";

function database(tables) {
    const calls = [];
    return { calls, from(table) {
        const builder = {};
        for (const method of ["select", "gte", "lte", "order", "limit", "eq"]) {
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
                url: "https://example.test/private", type: "rss" },
            { id: "disabled", publisher: "Disabled", job: "general", enabled: false }],
            service: { sourceHealth: { conflict: [{ provider: "publisher", outcome: "empty", observedAt: "2026-12-21T11:00:00Z",
                lastSuccessAt: "2026-12-21T11:00:00Z", lastFailureAt: "2026-12-21T10:00:00Z", lastFailure: "timeout",
                invalidItems: 0, relevanceRejected: 2, error: "sensitive provider error" }] },
            jobs: { conflict: { coverage: { duplicateReports: 3 } } } },
        });
    } });
    const [first, second] = await Promise.all([summary(db), summary(db)]);
    assert.deepEqual(first, second);
    assert.deepEqual(first.totals, { configured: 2, enabled: 1, disabled: 1, healthy: 1 });
    assert.equal(first.sources[0].reports24h, 1);
    assert.equal(first.sources[0].reports72h, 2);
    assert.equal(first.sources[0].lastFailure, "timeout");
    assert.equal(first.sources[0].invalidItems, 0);
    assert.equal(first.sources[1].reports72h, null);
    assert.equal(first.conflictCycle.duplicateReports, 3);
    assert.equal(first.quota.processRequests, 4);
    assert.doesNotMatch(JSON.stringify(first), /private|sensitive provider error/);
    assert.deepEqual(db.calls.filter(([, method]) => method === "limit").map(([, , limit]) => limit), [1000, 1]);
    now += 301000;
    await summary(db);
    assert.equal(requests, 2);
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
