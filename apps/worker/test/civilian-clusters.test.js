import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseExpressionAt } from "acorn";
import { civilianObservationLayer } from "../../shared/civilian-map-observations.js";
import { buildCivilianObservationMarkers } from "../../../dev/assets/js/warzone-civilian-clusters.js";

const HOUR = 3_600_000;
const clock = Date.parse("2026-12-21T12:00:00Z");
const observation = (id, lat, lon, age = 0, overrides = {}) => ({
    id, lat, lon, source_name: "USGS", occurred_at: new Date(clock - age * HOUR).toISOString(),
    category: "seismic", report_type: "seismic", dedupe_key: `USGS|${id}`, title: "Earthquake observation",
    map_eligible: true, location_method: "provider_observation", ...overrides,
});
const cluster = (events, options = {}) => buildCivilianObservationMarkers(events, { now: clock, ...options });

test("civilian clusters use observed anchors and enforce the radius without chaining", () => {
    const first = observation("A", 12, 60);
    const nearby = observation("B", 12, 60.07);
    const chained = observation("C", 12, 60.14);
    const remote = observation("D", 35, -117);
    const duplicate = { ...nearby, id: "B-repeat" };
    const rows = cluster([chained, remote, duplicate, nearby, first]);
    assert.deepEqual(rows.map(item => item.event_ids), [["A", "B"], ["C"], ["D"]]);
    assert.deepEqual(rows.map(item => item.cluster_count), [2, 1, 1]);
    assert.deepEqual([rows[0].lat, rows[0].lon], [first.lat, first.lon]);
    assert.deepEqual(rows[0]._clusterEvents, [first, nearby]);
    assert.equal(cluster([first, chained], { radiusKm: 100 }).length, 2);
    const betweenThresholds = observation("E", 12, 60.115);
    assert.equal(cluster([first, betweenThresholds], { radiusKm: 10 }).length, 2);
    assert.deepEqual(cluster([first, betweenThresholds], { radiusKm: 15 }).map(row => row.cluster_count), [2]);
    assert.equal(rows[1].id, "C");
});

test("the geographic radius wraps the dateline and leaves civilian layers independent", () => {
    const entries = [
        observation("A", -22, 179.98),
        observation("B", -22.01, -179.98),
        observation("fire", -22, 179.99, 0, {
            category: "thermal", report_type: "thermal_anomaly", source_name: "NASA FIRMS", dedupe_key: "FIRMS|fire",
        }),
        observation("military", -22, 179.99, 0, { category: "strike" }),
    ];
    const markers = cluster(entries);
    assert.deepEqual(markers.map(item => [item._layerId, item.cluster_count]), [["thermal", 1], ["seismic", 2]]);
});

test("24, 48 and 72 hour windows recalculate unique counts and exclude untrusted geography", () => {
    const entries = [
        observation("recent", 38, -115, 0.25),
        observation("day-two", 38, -115, 32),
        observation("day-three", 38, -115, 64),
        observation("legacy", 38, -115, 72),
        observation("future", 38, -115, -1),
        observation("no-point", null, -115),
        observation("country-only", 38, -115, 0, { location_precision: "REGIONAL" }),
        observation("disabled", 38, -115, 0, { map_eligible: false }),
    ];
    assert.deepEqual([24, 48, 72].map(windowHours => cluster(entries, { windowHours })[0].cluster_count), [1, 2, 3]);
    assert.ok(cluster(entries)[0]._civilianPulseUntil > clock);
    assert.equal(cluster([entries[1]])[0].pulse_eligible, false);
    assert.equal(cluster([observation("legacy-point", 38, -115, 0, { location_method: "" })])[0].pulse_eligible, false);
});

const globe = readFileSync(new URL("../../../dev/assets/js/warzone-globe.js", import.meta.url), "utf8");
const essential = readFileSync(new URL("../../../dev/assets/js/essential.js", import.meta.url), "utf8");
function extract(source, name) {
    const start = source.indexOf(`function ${name}(`);
    const { end } = parseExpressionAt(source, start, { ecmaVersion: "latest" });
    return source.slice(start, end);
}

test("globe preparation keeps local markers out of operational clustering at both zoom levels", () => {
    const prepare = runInNewContext(`(${extract(globe, "prepareEventsForCurrentZoom")})`, {
        window: {}, civilianObservationLayer, normalizeEvents: events => events,
        getMaxRenderableEvents: () => 1, getEventClusterPrecision: viewer => viewer.precision,
        numberVar: (_key, fallback) => fallback,
        buildCivilianObservationMarkers: (events, options) => cluster(events, options),
        clusterEventsForDisplay(events) {
            assert.deepEqual(Array.from(events, event => event.id), ["conflict"]);
            return events;
        },
    });
    const events = [{ id: "conflict" }, observation("A", -16, -175),
        observation("B", -16, -174.94), observation("C", 43, 145)];
    const world = prepare({ precision: 18 }, events);
    const street = prepare({ precision: 0.003 }, events);
    assert.deepEqual(Array.from(world, event => event.id), Array.from(street, event => event.id));
    assert.deepEqual(Array.from(world, event => event.cluster_count ?? 1), [1, 2, 1]);
});

test("picked civilian clusters expose all associated records to the existing popup list", () => {
    const pick = runInNewContext(`(${extract(globe, "buildPickedEventDetail")})`, {
        window: {},
        getEntityPropertyValue: (entity, key, fallback) => entity[key] ?? fallback,
    });
    const related = runInNewContext(`(${extract(essential, "getPopupRelatedItems")})`, {});
    const items = Array.from({ length: 29 }, (_, index) => ({ id: String(index), title: `Observation ${index}` }));
    const detail = pick({ id: "civilian-cluster", civilian_observation: true, lat: 30, lon: 50,
        cluster_count: items.length, cluster_events: items });
    assert.equal(detail.clusterCount, items.length);
    assert.deepEqual(Array.from(related(detail)), items);
    assert.match(essential, /options\.hydrate !== false && !detail\.civilianObservation/);
});

test("clicking the recent civilian pulse resolves the parent marker, preserving the cluster popup", () => {
    const resolve = runInNewContext(`(${extract(globe, "resolvePickedEventMarkerEntity")})`, {
        getEntityPropertyValue: (entity, key, fallback) => entity[key] ?? fallback,
        isSatelliteImageryMarkerEntity: () => false,
        isEventSatelliteBadgeEntity: () => false,
        isEventMarkerEntity: entity => entity?.id === "cluster",
    });
    const parent = { id: "cluster" };
    const viewer = { entities: { getById: id => id === parent.id ? parent : null } };
    assert.equal(resolve(viewer, { id: { id: "cluster-pulse", civilian_observation: true,
        isEventPulse: true, event_id: "cluster" } }), parent);
});
