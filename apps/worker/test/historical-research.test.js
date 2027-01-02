import assert from "node:assert/strict";
import test from "node:test";
import { collectResearch } from "../src/collect-research.js";
import { createResearchSnapshotsHandler, readResearchSnapshots } from "../../api/src/research-snapshots.js";
import { RESEARCH_REFRESH_MS, RESEARCH_SERIES } from "../../shared/stratops-research.js";
import { researchTrend } from "../../../dev/assets/js/warzone-research-view.js";

const now = Date.parse("2027-01-02T00:00:00Z");

function researchDatabase() {
    const rows = new Map();
    const db = {
        from() {
            return {
                select: () => ({ abortSignal: async () => ({ data: [...rows.values()] }) }),
                update: record => {
                    const query = { eq: () => query, abortSignal: async () => {
                        rows.set(record.source, { ...rows.get(record.source), ...record });
                        return { error: null };
                    } };
                    return query;
                },
            };
        },
        rpc(name, { p_source: source, p_attempted_at: attempted_at }) {
            assert.equal(name, "stratops_claim_research_collection");
            return { abortSignal: async () => {
                const previous = rows.get(source);
                if (previous?.attempted_at === attempted_at) return { data: false };
                rows.set(source, { source, ...previous, attempted_at });
                return { data: true };
            } };
        },
    };
    return { db, rows };
}

function providerFixture(url) {
    if (url.hostname === "api.worldbank.org") {
        const row = (value, year = "2024", metric = "IS.AIR.DPRT") =>
            ({ indicator: { id: metric }, countryiso3code: "CAN", date: year, value });
        return Response.json([{ pages: 1 }, [
            row(123), row(123), row(null, "2023"), row(988, "2025"), row(50, "2024", "MS.MIL.MPRT.KD"),
            row(0, "2024", "VC.BTL.DETH"),
        ]]);
    }
    if (url.hostname === "api.unhcr.org") {
        assert.equal(url.searchParams.has("coo_all"), false);
        assert.equal(url.searchParams.has("coa_all"), false);
        return Response.json({ maxPages: 1, items: [{ year: 2024, refugees: "40000" }, { year: 2023, refugees: null }] });
    }
    assert.equal(url.hostname, "noaadata.apps.nsidc.org");
    return new Response("year, mo, data-type, region, extent, area\n2014,9,Goddard,N,5.2,4\n2024,9,Goddard,N,4.35,4\n");
}

test("three bounded collectors store historical aggregates, reject disallowed series, and reuse snapshots", async () => {
    const { db } = researchDatabase();
    let calls = 0;
    const options = { db, clock: () => now, fetchImpl: async url => {
        calls++;
        return providerFixture(url);
    } };
    assert.deepEqual((await collectResearch(options)).map(result => result.outcome), ["available", "available", "available"]);
    assert.deepEqual((await collectResearch(options)).map(result => result.outcome), ["cached", "cached", "cached"]);
    assert.equal(calls, 3);
    const [wdi, unhcr, nsidc] = await readResearchSnapshots(db, { includeObservations: true, now });
    assert.deepEqual(wdi.observations, [["IS.AIR.DPRT", "CAN", 2024, 123], ["VC.BTL.DETH", "CAN", 2024, 0]]);
    assert.equal(wdi.stats.rejected, 2);
    assert.equal(wdi.stats.missing, 1);
    assert.equal(wdi.stats.duplicates, 1);
    assert.deepEqual(unhcr.observations, [["refugees", "World", 2024, 40000]]);
    assert.deepEqual(nsidc.observations, [["september_ice", "Arctic", 2024, 4.35]]);
    assert.match(nsidc.url, /^https:\/\/doi.org\//);
    assert.equal(Object.hasOwn(RESEARCH_SERIES, "MS.MIL.MPRT.KD"), false);
    const trend = researchTrend(wdi.observations, "VC.BTL.DETH", ["CAN", "BRA"]);
    assert.deepEqual(trend.at(-2).values, [null, null]);
    assert.deepEqual(trend.at(-1).values, [0, null]);
});

test("provider failure keeps the previous snapshot, respects retry delay and exposes no raw response", async () => {
    const { db, rows } = researchDatabase();
    await collectResearch({ db, clock: () => now, fetchImpl: providerFixture });
    const next = now + RESEARCH_REFRESH_MS;
    let calls = 0;
    const options = { db, clock: () => next, fetchImpl: url => {
        calls++;
        return url.hostname === "api.unhcr.org" ?
            new Response("private provider body", { status: 429 }) : providerFixture(url);
    } };
    await collectResearch(options);
    await collectResearch(options);
    assert.equal(calls, 3);
    rows.get("unhcr").observations.push(["refugees", "Example arbitrary subdivision", 2024, 22]);
    const response = { setHeader() {}, json(value) { this.value = value; } };
    await createResearchSnapshotsHandler({ getSupabase: () => db, clock: () => next })({}, response);
    const unhcr = response.value.datasets.find(item => item.id === "unhcr");
    assert.equal(unhcr.outcome, "failed");
    assert.equal(unhcr.reason, "rate_limited");
    assert.equal(unhcr.stale, true);
    assert.equal(unhcr.collectedAt, new Date(now).toISOString());
    assert.deepEqual(unhcr.observations, [["refugees", "World", 2024, 40000]]);
    assert.doesNotMatch(JSON.stringify(response.value), /private provider body|arbitrary subdivision/);
});
