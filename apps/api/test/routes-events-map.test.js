import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import express from "express";
import { INCIDENT_GEOGRAPHY_POLICY } from "../../shared/event-location-policy.js";
import {
    MAP_EVENTS_LIMIT,
    MAP_EVENTS_SELECT_COLUMNS,
    MAP_EVENTS_WINDOW_HOURS,
    buildMapEventsQuery,
    createEventDetailHandler,
    createMapEventsHandler,
    parseMapEventsRequest,
} from "../src/routes.events.js";

function createSupabaseResult(data = [], error = null) {
    const calls = [];
    const query = {};
    ["select", "gte", "lte", "gt", "not", "or", "order", "limit", "range", "eq", "in", "maybeSingle"].forEach((method) => {
        query[method] = (...args) => {
            calls.push([method, ...args]);
            return query;
        };
    });
    query.then = (resolve, reject) => Promise.resolve({ data, error }).then(resolve, reject);
    return {
        calls,
        supabase: {
            from(...args) {
                calls.push(["from", ...args]);
                return query;
            },
        },
    };
}

function createResponseRecorder() {
    return {
        statusCode: 200,
        headers: {},
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        setHeader(name, value) {
            this.headers[name] = value;
        },
        json(value) {
            this.body = value;
            return this;
        },
        send(value) {
            this.body = JSON.parse(value);
            return this;
        },
    };
}

function mapRequest(overrides = {}) {
    return {
        query: {
            region_id: "middle_east",
            min_lat: "12",
            max_lat: "42",
            min_lon: "28",
            max_lon: "65",
            ...overrides,
        },
        get() { return ""; },
        protocol: "http",
    };
}

test("GET /events/map delivers stored observations independently of incident coordinates", async () => {
    const now = Date.parse("2026-09-14T12:00:00Z");
    const event = {
        id: "verified", report_type: "news", title: "Reported incident in Amman",
        category: "military", country_code: "JO", location_label: "Amman, Jordan",
        lat: 31.95, lon: 35.93, occurred_at: "2026-09-14T11:00:00Z",
        metadata: { event_location: { policy_version: INCIDENT_GEOGRAPHY_POLICY, precision: "LOCAL",
            level: "city", method: "text_city", country: "Jordan", city: "Amman" } },
    };
    const unresolved = { ...event, id: "unresolved-event", lat: null, lon: null };
    const mismatched = { ...event, id: "moved-event", lat: 32.55, lon: 35.85, location_label: "Irbid, Jordan",
        metadata: { event_location: { ...event.metadata.event_location, city: "Irbid" } } };
    const valid = {
        id: "valid-observation", event_id: event.id, events: event, status: "available",
        image_url: "https://catalogue.dataspace.copernicus.eu/odata/v1/Assets(2fb65e32-21ba-423b-ab39-959fe37e4c81)/$value",
        centre_latitude: 31.95, centre_longitude: 35.93, event_time_relation: "after",
        acquisition_time: "2026-09-14T11:05:00Z", expires_at: "2026-09-17T11:00:00Z",
    };
    const rows = [
        valid,
        { ...valid, id: "independent", events: unresolved, event_id: unresolved.id },
        { ...valid, id: "mismatched", events: mismatched, event_id: mismatched.id },
        { ...valid, id: "expired", events: unresolved, expires_at: new Date(now).toISOString() },
        { ...valid, id: "invalid", events: unresolved, centre_latitude: null },
    ];
    const eventData = createSupabaseResult([event, mismatched]);
    const observationData = createSupabaseResult(rows);
    const supabase = { from: table => (table === "events" ? eventData : observationData).supabase.from(table) };
    const app = express();
    app.get("/events/map", createMapEventsHandler({ getSupabaseClient: () => supabase, clock: () => now, logger: {} }));
    const server = await new Promise((resolve, reject) => {
        const pending = app.listen(0, "127.0.0.1", () => resolve(pending));
        pending.on("error", reject);
    });
    try {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/events/map?${new URLSearchParams(mapRequest().query)}`);
        assert.equal(response.status, 200);
        const result = await response.json();
        assert.equal(result.events.find(item => item.id === event.id).satellite_context.id, valid.id);
        assert.equal(result.events.find(item => item.id === mismatched.id).satellite_context, undefined);
        assert.ok(!result.events.some(item => item.id === unresolved.id));
        assert.deepEqual(result.satellite_observations.map(item => item.context.id), ["independent", "mismatched"]);
        const [independent] = result.satellite_observations;
        assert.equal(independent.lat, valid.centre_latitude);
        assert.equal(independent.lon, valid.centre_longitude);
        assert.equal(independent.context.acquisitionTime, valid.acquisition_time);
        assert.equal(independent.context.provider, "Copernicus");
        assert.equal(independent.context.eventTimeRelation, null);
        assert.equal(independent.context.status, "available");
        assert.match(independent.context.disclaimer, /No incident location or attack is confirmed/);
        assert.ok(observationData.calls.some(call => call[0] === "gt" && call[1] === "expires_at"));
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test("map request uses a 72-hour, paginated region-scoped query and no select star", () => {
    const options = parseMapEventsRequest(mapRequest().query, Date.parse("2026-09-14T12:00:00.000Z"));
    assert.equal(options.windowHours, MAP_EVENTS_WINDOW_HOURS);
    assert.equal(options.limit, MAP_EVENTS_LIMIT);
    assert.equal(options.cutoffIso, "2026-09-11T12:00:00.000Z");
    assert.equal(options.offset, 0);

    const recorder = createSupabaseResult();
    buildMapEventsQuery(recorder.supabase, options);
    assert.deepEqual(recorder.calls.find(([name]) => name === "range"), ["range", 0, 800]);
    assert.deepEqual(recorder.calls.find(([name]) => name === "select"), ["select", MAP_EVENTS_SELECT_COLUMNS]);
    assert.ok(!MAP_EVENTS_SELECT_COLUMNS.includes("*"));
    const envelope = recorder.calls.find(([method, value]) => method === 'or' && value.includes('regional_anchor_latitude'))?.[1];
    assert.match(envelope, /and\(lat\.gte\.12,lat\.lte\.42,lon\.gte\.28,lon\.lte\.65\)/);
    assert.match(envelope, /and\(lat\.is\.null,lon\.is\.null,metadata->event_location->regional_anchor_latitude\.gte\.12/);
});

test("map delivery counts only current civilian observations with eligible coordinates", async () => {
    const observation = { id: "seismic", dedupe_key: "USGS|seismic", report_type: "seismic",
        source_name: "USGS", source_url: "https://earthquake.usgs.gov/eventpage/fixture",
        category: "seismic", title: "USGS earthquake", occurred_at: "2026-09-14T11:00:00Z", lat: 30, lon: 48 };
    const recorder = createSupabaseResult([observation,
        { ...observation, id: "future", occurred_at: "2026-09-14T13:00:00Z" },
        { ...observation, id: "old", occurred_at: "2026-09-10T11:00:00Z" },
        { ...observation, id: "no-point", lat: null }]);
    const handler = createMapEventsHandler({ getSupabaseClient: () => recorder.supabase,
        attachSatellite: async (_db, rows) => rows,
        clock: () => Date.parse("2026-09-14T12:00:00Z"), logger: { info() {} } });
    const res = createResponseRecorder();
    await handler(mapRequest(), res);
    assert.deepEqual(res.body.events.map(row => row.id), ["seismic", "no-point"]);
    assert.equal(res.body.meta.civilian_observations_delivered, 1);
    assert.equal(res.body.events[0].source_url, observation.source_url);
});

test("map endpoint returns lightweight fields plus available satellite context", async () => {
    const recorder = createSupabaseResult([{
        id: "evt-map",
        created_at: "2026-09-14T10:00:00.000Z",
        occurred_at: "2026-09-14T11:00:00.000Z",
        category: "strike",
        title: "Missile strike reported near Dubai, United Arab Emirates",
        summary: "Operational incident summary",
        source_name: "Reuters",
        source_url: "https://example.com/private-detail",
        location_label: "Dubai, United Arab Emirates",
        country_code: "AE",
        severity: "high",
        confidence: 82,
        lat: 25.20,
        lon: 55.27,
        metadata: {
            intelligence_pipeline: "conflict",
            event_location: { country: "United Arab Emirates", city: "Dubai", precision: "LOCAL", method: "text_near_city", policy_version: INCIDENT_GEOGRAPHY_POLICY },
            source_provenance: [{ raw: true }],
        },
        media: { images: [{ full_url: "https://example.com/image.jpg" }] },
        raw: { secret: true },
    }, {
        id: "unverified-alert",
        dedupe_key: "OREF|iwr:fixture|unknown",
        report_type: "siren_alert",
        occurred_at: "2026-09-14T11:01:00.000Z",
        lat: 31.5,
        lon: 35,
        confidence: 95,
    }]);
    let satelliteCalls = 0;
    const handler = createMapEventsHandler({
        getSupabaseClient: () => recorder.supabase,
        attachSatellite: async (_supabase, events) => {
            satelliteCalls += 1;
            assert.deepEqual(events.map(event => event.id), ["evt-map"]);
            return events.map((event) => ({
                ...event,
                satellite_context: {
                    status: "available",
                    imageUrl: "https://catalogue.dataspace.copernicus.eu/odata/v1/Assets(6caa0f27-d33c-4c1d-a23d-c0b31b5a336a)/$value",
                },
            }));
        },
        clock: (() => { let value = Date.parse("2026-09-14T12:00:00Z"); return () => value += 5; })(),
        logger: { info() {} },
    });
    const res = createResponseRecorder();
    await handler(mapRequest(), res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.events.length, 1);
    const event = res.body.events[0];
    assert.equal(event.id, "evt-map");
    assert.equal(event.map_eligible, true);
    assert.equal(event.metadata.intelligence_pipeline, "conflict");
    assert.equal("source_url" in event, false);
    assert.equal("media" in event, false);
    assert.equal(satelliteCalls, 1);
    assert.equal(event.satellite_context.status, "available");
    assert.equal(event.satellite_available, true);
    assert.equal("raw" in event, false);
    assert.equal("source_provenance" in event.metadata, false);
    assert.match(res.headers["Server-Timing"], /db;dur=/);
    assert.doesNotMatch(createMapEventsHandler.toString(), /attachMedia/);
});

test("map endpoint handles empty regions and database failure without throwing", async () => {
    const emptyHandler = createMapEventsHandler({
        getSupabaseClient: () => createSupabaseResult([]).supabase,
        logger: { info() {} },
    });
    const emptyResponse = createResponseRecorder();
    await emptyHandler(mapRequest(), emptyResponse);
    assert.deepEqual(emptyResponse.body.events, []);

    const failedHandler = createMapEventsHandler({
        getSupabaseClient: () => createSupabaseResult([], new Error("database unavailable")).supabase,
    });
    const failedResponse = createResponseRecorder();
    await failedHandler(mapRequest(), failedResponse);
    assert.equal(failedResponse.statusCode, 500);
    assert.deepEqual(failedResponse.body, { error: "Failed" });
});

test("full events route remains enriched and event detail enriches on demand", async () => {
    const source = await readFile(new URL("../src/routes.events.js", import.meta.url), "utf8");
    assert.match(source, /router\.get\("\/", async \(req, res\) =>[\s\S]*?attachSatelliteContextToEvents[\s\S]*?attachEventMediaToEvents/);

    const recorder = createSupabaseResult({
        id: "evt-detail",
        category: "strike",
        title: "Detailed strike report",
        summary: "Long detail",
        source_name: "Reuters",
        lat: 25,
        lon: 55,
        metadata: { normalization: { location_precision: "EXACT", location_method: "incident_coordinates" } },
    });
    let satelliteCalls = 0;
    let mediaCalls = 0;
    const handler = createEventDetailHandler({
        getSupabaseClient: () => recorder.supabase,
        attachSatellite: async (_supabase, events) => {
            satelliteCalls += 1;
            return events.map((event) => ({ ...event, satellite_context: { status: "available" } }));
        },
        attachMedia: async (_supabase, events) => {
            mediaCalls += 1;
            return events.map((event) => ({ ...event, media: { images: [] } }));
        },
    });
    const res = createResponseRecorder();
    await handler({ params: { id: "evt-detail" }, get() { return ""; }, protocol: "http" }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.event.id, "evt-detail");
    assert.equal(satelliteCalls, 1);
    assert.equal(mediaCalls, 1);
});

test("invalid or missing region bounds are rejected", async () => {
    assert.equal(parseMapEventsRequest({ region_id: "europe" }), null);
    assert.equal(parseMapEventsRequest(mapRequest({ min_lat: "95" }).query), null);
    const handler = createMapEventsHandler({ getSupabaseClient: () => createSupabaseResult([]).supabase });
    const res = createResponseRecorder();
    await handler(mapRequest({ max_lon: "not-a-number" }), res);
    assert.equal(res.statusCode, 400);
});

test("map longitude filters cover both sides of the antimeridian", () => {
    const options = parseMapEventsRequest(mapRequest({
        region_id: "oceania", min_lat: "-55", max_lat: "25", min_lon: "110", max_lon: "-120",
    }).query);
    const recorder = createSupabaseResult();
    buildMapEventsQuery(recorder.supabase, options);
    assert.ok(recorder.calls.some(([method, value]) => method === 'or' && value.includes('or(lon.gte.110,lon.lte.-120)') &&
        value.includes('or(metadata->event_location->regional_anchor_longitude.gte.110,metadata->event_location->regional_anchor_longitude.lte.-120)')));
    assert.equal(parseMapEventsRequest(mapRequest({ min_lon: "181" }).query), null);
});

test("map endpoint exposes the next page instead of silently truncating the region", async () => {
    const recorder = createSupabaseResult(Array.from({ length: 51 }, (_, i) => ({
        id: `event-${i}`, category: "strike", title: "Explosion in Kyiv", lat: 50.45, lon: 30.52,
        occurred_at: new Date().toISOString(),
    })));
    const handler = createMapEventsHandler({
        getSupabaseClient: () => recorder.supabase,
        attachSatellite: async (_db, rows) => rows,
        logger: { info() {} },
    });
    const response = createResponseRecorder();
    await handler(mapRequest({ limit: "50", offset: "50" }), response);
    assert.equal(response.body.events.length, 50);
    assert.equal(response.body.meta.has_more, true);
    assert.equal(response.body.meta.next_offset, 100);
    assert.deepEqual(recorder.calls.find(([name]) => name === "range"), ["range", 50, 100]);
});
