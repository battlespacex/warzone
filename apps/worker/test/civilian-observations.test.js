import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { parseExpressionAt } from "acorn";
import { parseCivilianObservations, storeCivilianObservations } from "../src/civilian-observations.js";
import { parseAbsolutePublicationDate } from "../src/conflict-article-publication.js";
import { civilianObservationLayer, isCurrentCivilianObservation } from "../../shared/civilian-map-observations.js";
import { isMapEventHistoricallyRelevant, isReportedConflictMapEvent } from "../../shared/map-event-policy.js";
import { hasTrustedMapCoordinates } from "../../shared/event-location-policy.js";
import { toPublicMapEvent } from "../../api/src/public-event-normalizer.js";
import { resolveDisplayCoordinates } from "../../../dev/assets/js/warzone-location-resolver.js";

globalThis.__STRATOPS_DEV_TOOLS__ = false;
globalThis.window = { location: { hostname: "localhost" } };
const { REGIONS, filterEventsByRegion } = await import("../../../dev/assets/js/warzone-region-selector.js");
const { getEventLayerId, isEventVisible, DASHBOARD_DEFAULT_LAYER_STATE } = await import("../../../dev/assets/js/warzone-layers.js");
delete globalThis.window;
delete globalThis.__STRATOPS_DEV_TOOLS__;

const now = Date.parse("2026-12-21T12:00:00Z");
const recent = "2026-12-21T10:01:00.000Z";
const earthquake = (id, lon, lat, overrides) => ({
    id, geometry: { type: "Point", coordinates: [lon, lat] },
    properties: { title: "M 4.3 earthquake", type: "earthquake", time: Date.parse(recent), ...overrides },
});
const usgs = features => ({ type: "FeatureCollection", features });

test("reported airspace incidents use the incident layer independently of the status widget", () => {
    const incident = { category: "airspace", report_type: "conflict" };
    assert.equal(getEventLayerId(incident), "recon");
    assert.equal(isEventVisible(incident), true);
});

test("activity windows exclude disabled layers, ineligible reports and invalid dates", () => {
    const source = readFileSync(new URL("../../../dev/assets/js/essential.js", import.meta.url), "utf8");
    const start = source.indexOf("function selectHotspotActivityEvents(");
    const end = parseExpressionAt(source, start, { ecmaVersion: "latest" }).end;
    const select = runInNewContext(source.slice(start, end) + "\nselectHotspotActivityEvents", {
        getHotspotSourceEvents: events => events.filter(event => event.eligible),
        isEventVisible: event => event.layerEnabled,
    });
    const item = (id, ageHours, overrides = {}) => ({
        id, occurred_at: new Date(now - ageHours * 3600000).toISOString(),
        eligible: true, layerEnabled: true, ...overrides,
    });
    const records = [item("recent", 9), item("two-days", 36), item("three-days", 62),
        item("expired", 73), item("future", -1), item("hidden", 4, { layerEnabled: false }),
        item("ineligible", 4, { eligible: false }), item("undated", 4, { occurred_at: "" })];
    for (const [hours, ids] of [[24, ["recent"]], [48, ["recent", "two-days"]], [72, ["recent", "two-days", "three-days"]]]) {
        assert.deepEqual(Array.from(select(records, hours, now), event => event.id), ids);
    }
});

test("fresh USGS events retain API geography and stay off the public globe in every region", async () => {
    const source = readFileSync(new URL("../../../dev/assets/js/essential.js", import.meta.url), "utf8");
    const functions = ["isOperationalMapEvent", "applyAllFilters", "getHotspotSourceEvents"].map(name =>
        source.match(new RegExp(`^function ${name}\\([^]*?^\\}`, "m"))[0]
    );
    let region;
    const enabled = new Set(["seismic", "thermal", "alerts"]);
    const runtime = runInNewContext(`${functions.join("\n")}\n({ applyAllFilters, getHotspotSourceEvents })`, {
        civilianObservationLayer, isCurrentCivilianObservation: event => isCurrentCivilianObservation(event, now),
        isMapEventHistoricallyRelevant: event => isMapEventHistoricallyRelevant(event, { now }),
        hasTrustedMapCoordinates, isMilitaryRelevant: () => false, getActiveLens: () => "standoff",
        filterEventsToActiveRegion: list => filterEventsByRegion(list, region),
        isEventInLens: () => true, isEventVisible: event => enabled.has(getEventLayerId(event)),
        isCountryLevelHotspotFallback: () => false,
    });
    for (region of REGIONS) {
        const { minLat, maxLat, minLon, maxLon } = region.bounds;
        const lat = region.id === "global" ? -16 : (minLat + maxLat) / 2;
        const lon = region.id === "global" ? -175 : (minLon + maxLon) / 2;
        const input = earthquake(region.id, lon, lat);
        const { rows } = await parseCivilianObservations("usgs", usgs([input]), now);
        assert.equal(rows.length, 1, region.id);
        const event = toPublicMapEvent(rows[0]);
        const display = resolveDisplayCoordinates(event);
        assert.equal(display.lat, lat, region.id);
        assert.equal(display.lon, lon, region.id);
        assert.equal(event.confidence, null);
        assert.equal(event.source_url, "https://earthquake.usgs.gov/");
        assert.equal(event.occurred_at, recent);
        assert.equal(isReportedConflictMapEvent(event), false);
        assert.equal(runtime.applyAllFilters([event]).length, 0, region.id);
        assert.equal(isEventVisible(event), false, region.id);
        assert.equal(runtime.getHotspotSourceEvents([event]).length, 0, region.id);
    }
    assert.equal(Object.hasOwn(DASHBOARD_DEFAULT_LAYER_STATE, "environmental"), false);
    for (const category of ["thermal", "seismic"]) {
        assert.equal(getEventLayerId({ category, source_name: "Operational source" }), category);
    }
});

test("civilian types preserve provider time and geometry and distinguish invalid and expired inputs", async () => {
    const seismic = await parseCivilianObservations("usgs", usgs([
        earthquake("old", 80, 20, { time: now - 73 * 3600000 }),
        earthquake("missing", 80, 20, { time: null }),
        earthquake("future", 80, 20, { time: now + 1000 }),
        earthquake("bad-point", 999, 20),
        earthquake("explosion", 80, 20, { type: "explosion" }),
    ]), now);
    assert.deepEqual(seismic, { fetched: 5, rows: [], expiredCount: 1, windows: { 24: 0, 48: 0, 72: 0 },
        rejections: { expired: 1, future_publication: 1, invalid_observation: 3 } });
    await assert.rejects(parseCivilianObservations("usgs", { error: "unavailable" }, now), /Invalid USGS/);

    const wildfire = await parseCivilianObservations("eonet", { events: [{
        id: "wildfire-test", title: "Wildfire fixture",
        categories: [{ id: "wildfires" }], geometry: [
            { date: recent, type: "Polygon", coordinates: [[[-100, 35]]] },
            { date: "2026-12-21T09:01:00Z", type: "Point", coordinates: [-120, 36] },
            { date: "2026-12-21T08:01:00Z", type: "Point", coordinates: [-110, 30] },
        ],
    }] }, now);
    assert.equal(wildfire.rows[0].occurred_at, "2026-12-21T09:01:00.000Z");
    assert.equal(wildfire.rows[0].lon, -120);
    assert.equal(getEventLayerId(wildfire.rows[0]), "environmental");

    const firms = await parseCivilianObservations("firms", [
        { acq_date: "2026-12-21", acq_time: "101", latitude: "-31", longitude: "140" },
        { acq_date: "2026-12-21", acq_time: "", latitude: "30", longitude: "38" },
        { acq_date: "2026-11-31", acq_time: "101", latitude: "30", longitude: "38" },
    ], now);
    assert.equal(firms.rows.length, 1);
    assert.equal(firms.rows[0].occurred_at, "2026-12-21T01:01:00.000Z");
    assert.equal(getEventLayerId(firms.rows[0]), "environmental");
});

test("GDACS maps attributed bulletin points and excludes quake duplicates and invented geography", async () => {
    const item = (type, point) => `<item><title>Bulletin</title><link>https://www.gdacs.org/</link>
        <pubDate>Mon, 21 Dec 2026 10:01:00 GMT</pubDate><gdacs:eventtype>${type}</gdacs:eventtype>
        <gdacs:eventid>123</gdacs:eventid><gdacs:episodeid>2</gdacs:episodeid>
        <georss:point>${point}</georss:point></item>`;
    const xml = `<rss version="2.0" xmlns:georss="http://www.georss.org/georss" xmlns:gdacs="https://www.gdacs.org/">
        <channel><title>GDACS</title>${item("FL", "-18 44")}${item("EQ", "-18 44")}${item("TC", "null 12")}</channel></rss>`;
    const { rows, fetched } = await parseCivilianObservations("gdacs", xml, now);
    assert.equal(fetched, 3);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].occurred_at, recent);
    assert.equal(rows[0].metadata.timeline.timestamp_basis, "source_publication");
    assert.equal(getEventLayerId(rows[0]), "environmental");
    assert.equal(civilianObservationLayer({ ...rows[0], report_type: "news" }), null);
    await assert.rejects(parseCivilianObservations("gdacs", "<html>unavailable</html>", now), /Invalid GDACS/);
});

test("civilian storage uses idempotent batches and leaves authoritative source timestamps intact", async () => {
    const { rows } = await parseCivilianObservations("usgs", usgs([earthquake("us", -122, 37)]), now);
    const keys = new Set();
    let requests = 0;
    const db = { from(table) {
        assert.equal(table, "events");
        return { upsert(batch, options) {
            requests++;
            assert.deepEqual(options, { onConflict: "dedupe_key", ignoreDuplicates: true });
            const data = batch.filter(row => !keys.has(row.dedupe_key));
            for (const row of data) {
                keys.add(row.dedupe_key);
                assert.equal(row.occurred_at, recent);
            }
            return { select: async () => ({ data }) };
        } };
    } };
    const cache = new Map();
    assert.equal((await storeCivilianObservations(db, [...rows, ...rows], 2, cache)).storedCount, 1);
    assert.equal((await storeCivilianObservations(db, rows, 1, cache)).storedCount, 0);
    assert.equal(requests, 1);
    assert.equal((await storeCivilianObservations(db, rows, 1, new Map())).storedCount, 0);
    assert.equal(requests, 2);
});

test("infrastructure status only marks dated disruptions active within their lifetime", async () => {
    const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
    const functions = ["getNetworkAlertExpiry", "upsertNetworkStatusAlert", "mapCloudflareOutage", "mapOoniObservation"].map(name => {
        const start = source.indexOf(/upsert/.test(name) ? `async function ${name}(` : `function ${name}(`);
        const { end } = parseExpressionAt(source, start, { ecmaVersion: "latest" });
        return source.slice(start, end);
    });
    const alerts = [];
    const runtime = runInNewContext(`${functions.join("\n")}\n({ mapCloudflareOutage, mapOoniObservation, upsertNetworkStatusAlert })`, {
        Date: class extends Date { static now() { return now; } },
        parseAbsolutePublicationDate, normalizeText: String, cleanDisplayText: String, sanitizeTag: String,
        deriveNetworkSeverity: () => "medium", lookupLocalCountry: () => ({ name: "Maldives" }),
        uniqueTags: values => values, upsertActiveAlert: async row => alerts.push(row),
    });
    assert.equal(runtime.mapCloudflareOutage({ locations: ["MV"] }), null);
    assert.equal(runtime.mapCloudflareOutage({ eventType: "GENERAL", startDate: recent, locations: ["MV"] }), null);
    const outage = runtime.mapCloudflareOutage({ eventType: "OUTAGE", startDate: recent, locations: ["MV"] });
    assert.equal(outage.location_label, "Maldives");
    assert.equal(outage.occurred_at, recent);
    await runtime.upsertNetworkStatusAlert(outage);
    assert.equal(alerts[0].expires_at, "2026-12-21T16:01:00.000Z");
    await runtime.upsertNetworkStatusAlert({ ...outage, expires_at: "2026-12-21T11:00:00Z" });
    await runtime.upsertNetworkStatusAlert({ ...outage, occurred_at: "2026-12-20T10:00:00Z" });
    assert.equal(alerts.length, 1);
    assert.equal(runtime.mapOoniObservation({ measurement_start_time: recent, anomaly: false }), null);
    assert.equal(runtime.mapOoniObservation({ measurement_start_time: recent, anomaly: true }).occurred_at, recent);
});

test("OONI requests bounded, dated public measurements and uses canonical public attribution", async () => {
    const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
    const registry = JSON.parse(readFileSync(new URL("../src/sources.json", import.meta.url), "utf8"));
    const start = worker.indexOf("async function processOoniFeed(");
    const { end } = parseExpressionAt(worker, start, { ecmaVersion: "latest" });
    const feed = registry.feeds.find(item => item.parser === "network-ooni");
    const saved = [];
    const run = runInNewContext(`(${worker.slice(start, end)})`, {
        Date: class extends Date { static now() { return now; } },
        axios: { get: async (url, { params }) => {
            assert.equal(url, "https://api.ooni.org/api/v1/measurements");
            assert.equal(params.limit, 20);
            assert.equal(params.since, "2026-12-20");
            assert.equal(params.anomaly, true);
            assert.equal(params.test_name, "web_connectivity");
            return { data: { results: [{ measurement_uid: "fixture-1234", probe_cc: "IN" }] } };
        } },
        mapOoniObservation: () => ({ occurred_at: recent }),
        finalizeNetworkEvent: async (event, _feed, attribution) => ({ ...event, ...attribution }),
        upsertNetworkStatusAlert: async event => saved.push(event),
        insertEventIfValid: async () => true,
    });
    const result = await run(feed);
    assert.equal(result.fetchedCount, 1);
    assert.equal(result.acceptedCount, 1);
    assert.equal(saved[0].source_url, "https://explorer.ooni.org/m/fixture-1234");
});
