import assert from "node:assert/strict";
import test from "node:test";
import { createRegionalIntelligenceSummary, summarizeRegionalIntelligence } from "../src/regional-intelligence-summary.js";
import { getReportScopes } from "../../shared/regional-intelligence.js";
import { INCIDENT_GEOGRAPHY_POLICY } from "../../shared/event-location-policy.js";

const NOW = Date.parse("2026-12-13T18:00:00Z");
const row = (title, country, hours = 1, options = {}) => ({
    title, country, published_at: new Date(NOW - hours * 3600_000).toISOString(), ...options,
});

test("regional counts separate strategic subjects, country-level reports and unassigned incidents", () => {
    const rows = [
        row("Indian Navy plans six submarines", null),
        row("Indian Navy plans six submarines", null, 2),
        row("Attack in Pakistan; India comments on the incident", "Pakistan", 25),
        row("PLA patrol off Taiwan", "Taiwan", 2),
        row("Myanmar insurgents attacked a convoy", "Myanmar", 3),
        row("Clashes near Baidoa", "Somalia", 4),
        row("Border airspace incident in Poland", "Poland", 5, { lat: 52, lon: 21 }),
        row("Airstrike in Yemen", "Yemen", 7),
        row("Attack reported; India comments", null, 8),
        row("Outdated attack in Pakistan", "Pakistan", 72),
        row("Future story in Pakistan", "Pakistan", -1),
        row("Undated report in Pakistan", "Pakistan", 0, { published_at: null }),
    ];
    const totals = summarizeRegionalIntelligence(rows, NOW);
    assert.equal(totals[24].south_asia.reports, 1);
    assert.equal(totals[24].south_asia.latestPublishedAt, rows[0].published_at);
    assert.equal(totals[72].south_asia.reports, 2);
    assert.equal(totals[72].south_asia.subjectContext, 1);
    assert.equal(totals[72].south_asia.countryLevel, 1);
    assert.equal(totals[72].east_asia.reports, 2);
    assert.equal(totals[72].east_asia_core.reports, 1);
    assert.equal(totals[72].southeast_asia.reports, 1);
    assert.equal(totals[72].africa.reports, 1);
    assert.equal(totals[72].europe.countryLevel, 0);
    assert.equal(totals[72].middle_east.countryLevel, 1);
    assert.equal(totals[72].global.unresolved, 1);
    assert.deepEqual(getReportScopes({ title: "An Indian outlet reports a clash in Pakistan", publisher_country: "India" }).scopes, []);
});

test("shared cache coalesces requests and storage failure is unavailable, not a zero count", async () => {
    let reads = 0;
    let now = NOW;
    let failure = false;
    const request = Object.fromEntries(["select", "eq", "gt", "lte", "order"].map((method) => [method, () => request]));
    request.limit = async (limit) => {
        assert.equal(limit, 1000);
        reads++;
        return failure ? { error: new Error("private storage detail") } : { data: [row("Attack in Pakistan", "Pakistan", 1,
            { fetched_at: new Date(NOW - 60000).toISOString(), incident_policy: INCIDENT_GEOGRAPHY_POLICY })] };
    };
    const handler = createRegionalIntelligenceSummary({ getSupabase: () => ({ from: (name) => {
        assert.equal(name, "conflict_feed_items");
        return request;
    } }), clock: () => now });
    function response() {
        return { code: 200, status(code) { this.code = code; return this; }, setHeader() {},
            json(data) { this.data = data; } };
    }
    const first = response();
    const second = response();
    await Promise.all([handler({}, first), handler({}, second)]);
    assert.equal(reads, 1);
    assert.equal(first.data.periods[72].south_asia.reports, 1);
    assert.equal(first.data.latestStoredFetchAt, new Date(NOW - 60000).toISOString());
    assert.equal(first.data, second.data);
    now += 5 * 60_000;
    failure = true;
    const failed = response();
    await handler({}, failed);
    assert.equal(failed.code, 503);
    assert.deepEqual(failed.data, { state: "unavailable" });
    await handler({}, response());
    assert.equal(reads, 2);
});

test("retained stories with the same headline remain distinct and contribute broad context at 48 hours", () => {
    const rows = [
        row("Food aid reaches Myanmar and Pakistan", null, 27, { id: "a", category: "humanitarian" }),
        row("Food aid reaches Myanmar and Pakistan", null, 32, { id: "b", category: "humanitarian" }),
        row("Regional cooperation in Central Asia", null, 51, { id: "c", category: "strategic", region: "Central Asia" }),
    ];
    const periods = summarizeRegionalIntelligence([...rows, rows[0]], NOW);
    assert.equal(periods[24].global.reports, 0);
    assert.equal(periods[48].southeast_asia.subjectContext, 2);
    assert.equal(periods[48].south_asia.subjectContext, 2);
    assert.equal(periods[48].east_asia_core, undefined);
    assert.equal(periods[72].central_asia.regionLevel, 1);
});

test("the existing public summary exposes collection availability without private diagnostics", async () => {
    for (const [state, staleAt, expected] of [
        ["success", NOW + 1000, "available"], ["partial", NOW + 1000, "partial"],
        ["failed", NOW + 1000, "unavailable"], ["success", NOW, "delayed"],
    ]) {
        const query = Object.fromEntries(["select", "eq", "gt", "lte", "order"].map(method => [method, () => query]));
        query.limit = async () => ({ data: [] });
        let result;
        const getSupabase = () => ({ from(table) {
            if (table === "conflict_feed_items") return query;
            return {
                select(columns) { assert.equal(columns, "state,completed_at,stale_at"); return this; },
                eq() { return this; },
                abortSignal() { return this; },
                async maybeSingle() { return { data: { state, completed_at: new Date(NOW - 1000).toISOString(),
                    stale_at: new Date(staleAt).toISOString(), diagnostics: "Private" } }; },
            };
        } });
        await createRegionalIntelligenceSummary({ getSupabase, clock: () => NOW })({}, {
            setHeader() {}, json(payload) { result = payload; }, status(code) { assert.fail(String(code)); },
        });
        assert.equal(result.collectionState, expected);
        assert.equal(result.periods[72].global.reports, 0);
        assert.equal(result.diagnostics, undefined);
    }
});
