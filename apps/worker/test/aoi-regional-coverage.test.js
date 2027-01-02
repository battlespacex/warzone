import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { retainReportedConflictMapEvent } from "../../shared/map-event-policy.js";

const read = (name) => readFileSync(new URL(`../../../dev/assets/js/${name}.js`, import.meta.url), "utf8");
const app = read("essential");
const aoi = read("warzone-aoi-lens");
const adapter = read("supabase");
function install(context, source, name) {
  vm.runInContext(source.match(new RegExp(`function ${name}\\([^]*?\\n}`))[0], context);
}

test("AOI counts use the eligible regional cache even when the camera subset is empty", () => {
  const now = Date.now();
  const report = { id: "synthetic", report_type: "news", dedupe_key: "conflict-feed:fixture",
    lat: 10, lon: 10, occurred_at: new Date(now - 60 * 3600000).toISOString() };
  const expired = { ...report, id: "old", occurred_at: new Date(now - 73 * 3600000).toISOString() };
  const bounds = { minLat: 8, maxLat: 12, minLon: 8, maxLon: 12 };
  const polygon = [{ lat: 9, lon: 9 }, { lat: 9, lon: 11 }, { lat: 11, lon: 11 }, { lat: 11, lon: 9 }];
  const c = vm.createContext({
    __viewportScoped: true, __visibleEventsCache: [], __eventsCache: [report, expired],
    __regionalEventFeed: { state: "partial" },
    applyOperationalScopeFilters: (rows) => rows, retainReportedConflictMapEvent,
    getMapEventsRegionRequest: () => ({ bounds }),
    hasTrustedMapCoordinates: (_event, { lat, lon }) => Number.isFinite(lat) && Number.isFinite(lon),
  });
  install(c, app, "getWarzoneAoiDataSnapshot");
  for (const name of ["getAoiEventCoverage", "getEventPoint", "pointInsidePolygon", "getTimelineCounts"]) install(c, aoi, name);
  const snapshot = c.getWarzoneAoiDataSnapshot();
  const inside = snapshot.events.filter((event) => c.pointInsidePolygon(c.getEventPoint(event), polygon));
  assert.deepEqual(inside.map(({ id }) => id), ["synthetic"]);
  assert.equal(c.getTimelineCounts(inside).find(({ label }) => label === "72h").count, 1);
  assert.equal(c.getAoiEventCoverage(snapshot, polygon), "The regional event feed is incomplete.");
  assert.equal(c.getAoiEventCoverage({ ...snapshot, state: "ready" }, polygon), "");
  assert.match(c.getAoiEventCoverage({ ...snapshot, state: "ready" }, [...polygon, { lat: 14, lon: 10 }]), /incomplete/);
  assert.match(c.getAoiEventCoverage({ ...snapshot, state: "unavailable" }, polygon), /unavailable/);
});

test("Activity Areas still receive reports with no kinetic marker layer enabled", () => {
  const rows = [{ id: "synthetic-report" }];
  let actual;
  const c = vm.createContext({
    __eventsCache: rows, __hotspotLayer: { setEvents: (value) => { actual = value; } },
    getHotspotSourceEvents: (value) => value, applyHotspotFilters: (value) => value,
    isLayerEnabled: (id) => id === "hotspots", hasEnabledGlobeEventLayer: () => false,
  });
  install(c, app, "syncHotspotLayerEvents");
  c.syncHotspotLayerEvents([]);
  assert.equal(actual, rows);
});

test("aircraft reads distinguish a malformed response, HTTP outage and an honest zero", async () => {
  let response;
  const c = vm.createContext({ API_BASE: "/api", AIRCRAFT_HISTORY_LIMIT: 1000, fetch: async () => response,
    boundedAircraftRequest: (operation) => operation(undefined) });
  const start = adapter.indexOf("    async getAircraftTracks(");
  const end = adapter.indexOf("    async lookupAircraft(", start);
  vm.runInContext(`globalThis.api = { ${adapter.slice(start, end)} }`, c);
  response = { ok: true, json: async () => ({}) };
  assert.match((await c.api.getAircraftTracks()).error.message, /Invalid aircraft/);
  response = { ok: false, status: 503 };
  assert.equal((await c.api.getAircraftTracks()).error.status, 503);
  response = { ok: true, json: async () => ({ tracks: [] }) };
  const empty = await c.api.getAircraftTracks();
  assert.equal(empty.error, null);
  assert.equal(empty.limited, false);
  response = { ok: true, json: async () => ({ tracks: Array.from({ length: 1000 }, () => ({})) }) };
  assert.equal((await c.api.getAircraftTracks()).limited, true);
});
