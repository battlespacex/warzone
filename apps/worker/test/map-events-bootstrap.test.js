import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { intersectsLongitudeBounds } from "../../shared/event-region-membership.js";
import { getEventDisplayAnchor, hasCurrentIncidentGeography } from "../../shared/event-location-policy.js";

const readSource = (relativePath) => readFile(new URL(relativePath, import.meta.url), "utf8");

test("realtime map cache keeps unresolved geography out and accepts a genuine zero coordinate", async () => {
    const source = await readSource("../../../dev/assets/js/supabase.js");
    const method = source.match(/^    mergeRealtimeMapEvent\([^]*?^    \},/m)[0];
    const key = "synthetic:-1:1:-1:1:72";
    const cache = new Map([[key, { rows: [] }]]);
    const context = vm.createContext({ __mapEventsRegionCache: cache, intersectsLongitudeBounds, hasCurrentIncidentGeography, getEventDisplayAnchor,
        mergeMapEventRows: (rows, event) => [...rows, event] });
    const api = vm.runInContext(`({${method}})`, context);
    api.mergeRealtimeMapEvent({ id: "missing", lat: null, lon: null });
    api.mergeRealtimeMapEvent({ id: "blank", lat: " ", lon: "" });
    api.mergeRealtimeMapEvent({ id: "out-of-region", lat: 5, lon: 5 });
    assert.equal(cache.get(key).rows.length, 0);
    const observation = { id: "real-zero", lat: 0, lon: 0 };
    api.mergeRealtimeMapEvent(observation);
    assert.deepEqual(cache.get(key).rows, [observation]);
    api.mergeRealtimeMapEvent({ ...observation, lat: null, lon: null, map_eligible: false });
    assert.equal(cache.get(key).rows.length, 0);
});

test("bootstrap aborts the old region and returns only the current region snapshot", async () => {
    const source = await readSource("../../../dev/assets/js/essential.js");
    const body = source.match(/async function readInitialRegionMapEvents\([^]*?\n}/)[0];
    let region = { id: "first" };
    let onChange;
    const requests = [];
    const context = vm.createContext({
        AbortSignal, AbortController,
        getActiveRegion: () => region,
        getMapEventsRegionRequest: () => region,
        onRegionChange(callback) {
            onChange = callback;
            return () => { onChange = undefined; };
        },
        api: {
            getMapEvents(request, { signal }) {
                return new Promise((resolve) => {
                    requests.push({ request, signal, resolve });
                });
            },
        },
    });
    vm.runInContext(body, context);
    const pending = context.readInitialRegionMapEvents();
    region = { id: "second" };
    onChange({ region });
    assert.equal(requests[0].signal.aborted, true);
    requests[0].resolve({ data: [{ id: "obsolete-fixture" }] });
    await new Promise(setImmediate);
    assert.equal(requests[1].request.id, "second");
    requests[1].resolve({ data: [{ id: "current-fixture" }] });
    assert.deepEqual(await pending, { data: [{ id: "current-fixture" }] });
    assert.equal(onChange, undefined);
});

test("a viewport frame queued before a region change cannot draw the old snapshot", async () => {
    const source = await readSource("../../../dev/assets/js/essential.js");
    const body = source.match(/async function fetchViewportEvents\([^]*?\n}/)[0];
    let region = { id: "first" };
    let frame;
    const rendered = [];
    const context = vm.createContext({
        __viewportFetchInFlight: false,
        __viewportFetchSeq: 0,
        __viewportScoped: false,
        __lastViewportKey: "",
        __visibleEventsCache: [],
        __eventsCache: [{ id: "historical-fixture" }],
        __liveRecentEvents: [],
        EVENT_VISIBLE_CACHE_MAX_ITEMS: 200,
        shouldSuspendMapWork: () => false,
        isDocumentHidden: () => false,
        shouldDeferBackgroundMapWork: () => false,
        getActiveRegion: () => region,
        window: { __warzoneViewer: {} },
        makeViewportKey: (_, id) => id,
        filterEventsToActiveRegion: (rows) => rows,
        sortEvents: (rows) => rows,
        trimSortedEventList: (rows) => rows,
        syncFilteredUi() {},
        requestAnimationFrame: (callback) => { frame = callback; },
        syncInitialEventsToGlobe: (rows) => rendered.push(rows),
    });
    vm.runInContext(body, context);
    await context.fetchViewportEvents();
    region = { id: "second" };
    frame();
    assert.equal(rendered.length, 0);
    await context.fetchViewportEvents();
    frame();
    assert.equal(rendered.length, 1);
});

test("the fallback poll does not compete with a pending regional snapshot", async () => {
    const source = await readSource("../../../dev/assets/js/essential.js");
    const body = source.match(/async function pollLatestEvents\([^]*?\n}/)[0];
    const context = vm.createContext({
        __regionReloadController: new AbortController(),
        shouldSuspendMapWork: () => assert.fail("polling should stop before doing any work"),
    });
    vm.runInContext(body, context);
    await context.pollLatestEvents({ force: true });
});

test("initial and region-change map loads use the region-scoped endpoint", async () => {
    const essential = await readSource("../../../dev/assets/js/essential.js");
    const api = await readSource("../../../dev/assets/js/supabase.js");
    const regions = await readSource("../../../dev/assets/js/warzone-region-selector.js");

    assert.match(essential, /api\.getMapEvents\(\s*getMapEventsRegionRequest\(\)/);
    assert.doesNotMatch(essential, /api\.getEvents\(/);
    assert.match(api, /fetchLatest\("events:map", `\$\{API_BASE\}\/events\/map\?/);
    assert.match(regions, /export function getRegionRequestBounds[\s\S]*?getRegionBounds\(region\)/);
});

test("map bootstrap falls back to the legacy endpoint only when the scoped route is missing", async () => {
    const api = await readSource("../../../dev/assets/js/supabase.js");

    assert.match(api, /if \(res\.status === 404\)[\s\S]*?events:map-legacy[\s\S]*?\/events\?window_hours=/);
    assert.match(api, /function filterLegacyMapEventsToRegion[\s\S]*?lat >= bounds\.minLat[\s\S]*?intersectsLongitudeBounds\(lon, lon, bounds\.minLon, bounds\.maxLon\)/);
    assert.match(api, /compatibility_fallback: true/);
    assert.doesNotMatch(api, /res\.status >= 500[\s\S]*?events:map-legacy/);
});

test("rapid region changes cannot let stale map data overwrite the active region", async () => {
    const essential = await readSource("../../../dev/assets/js/essential.js");
    const api = await readSource("../../../dev/assets/js/supabase.js");

    assert.match(essential, /const reloadSeq = \+\+__regionReloadSeq[\s\S]*?if \(reloadSeq !== __regionReloadSeq\) return/);
    assert.match(essential, /requestedRegionId[\s\S]*?getActiveRegion\?\.\(\)\?\.id[\s\S]*?requestedRegionId/);
    assert.match(api, /__activeApiRequests\.get\(requestKey\)\?\.abort\(\)/);
});

test("lens and layer filters still consume the region-scoped map dataset", async () => {
    const essential = await readSource("../../../dev/assets/js/essential.js");

    assert.match(essential, /function applyScopeFilters[\s\S]*?filterEventsToActiveRegion[\s\S]*?isEventInLens/);
    assert.match(essential, /function applyAllFilters[\s\S]*?applyOperationalScopeFilters[\s\S]*?isEventVisible/);
    assert.match(essential, /syncHotspotLayerEvents\([\s\S]*?applyHotspotFilters\(__eventsCache/);
});

test("region cache is bounded, expiring, and merges realtime rows by id", async () => {
    const api = await readSource("../../../dev/assets/js/supabase.js");
    const essential = await readSource("../../../dev/assets/js/essential.js");

    assert.match(api, /MAP_EVENTS_CACHE_TTL_MS = 2 \* 60 \* 1000/);
    assert.match(api, /getMapEventsCacheKey[\s\S]*?MAP_EVENTS_BOOTSTRAP_WINDOW_HOURS/);
    assert.match(api, /function mergeMapEventRows[\s\S]*?rows\.filter[\s\S]*?!== incomingId/);
    assert.match(essential, /api\.mergeRealtimeMapEvent\?\.\(normalized\)/);
});

test("popup renders lightweight data first and enriches details through a small cache", async () => {
    const essential = await readSource("../../../dev/assets/js/essential.js");
    const api = await readSource("../../../dev/assets/js/supabase.js");

    assert.match(essential, /const showPopup = \(detail = \{\}, options = \{\}\) => \{[\s\S]*?popup\.hidden = false[\s\S]*?getCachedEventDetail\(detailId\)/);
    assert.match(essential, /EVENT_DETAIL_CACHE_MAX_ITEMS = 64/);
    assert.match(essential, /catch\(\(\) => \{\s*\/\/ The lightweight popup remains usable/);
    assert.match(api, /async getEventById[\s\S]*?\/events\/\$\{encodeURIComponent\(id\)\}/);
});

test("map request and render performance marks cover successful and empty bootstrap", async () => {
    const essential = await readSource("../../../dev/assets/js/essential.js");
    for (const name of [
        "stratops-map-events-request-start",
        "stratops-map-events-request-end",
        "stratops-map-events-parse-complete",
        "stratops-map-events-render-start",
        "stratops-map-events-render-complete",
    ]) {
        assert.match(essential, new RegExp(`markStartupPerformance\\("${name}"\\)`));
    }
    assert.match(essential, /let events = \[\][\s\S]*?catch \(err\)[\s\S]*?renderAll\(events\)/);
});
