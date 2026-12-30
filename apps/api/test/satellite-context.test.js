import test from "node:test";
import assert from "node:assert/strict";
import { attachAvailableSatelliteContextToEvents, attachSatelliteContextToEvents, toPublicSatelliteContext } from "../src/satellite-context.js";
import { toPublicEvent, toPublicMapEvent } from "../src/public-event-normalizer.js";
import { buildEventBbox } from "../../worker/src/copernicus-utils.js";
const sourcePreview = "https://catalogue.dataspace.copernicus.eu/odata/v1/Assets(2fb65e32-21ba-423b-ab39-959fe37e4c81)/$value";
const now = Date.parse("2026-08-28T00:00:00Z");
const expires = "2026-08-30T00:00:00Z";

test("publishes only safe available satellite image URLs", () => {
    const context = toPublicSatelliteContext({
        id: "obs-1",
        status: "available",
        collection: "sentinel-2-l2a",
        observation_type: "true_color",
        source_item_id: "S2A_public_product",
        acquisition_time: "2026-07-26T18:19:01Z",
        expires_at: "2026-07-29T18:19:01Z",
        event_time_relation: "after",
        cloud_cover: 12,
        image_url: sourcePreview,
        updated_at: "2026-07-26T18:20:00Z"
    });

    assert.equal(context.status, "available");
    assert.equal(context.provider, "Copernicus");
    assert.equal(context.productId, "S2A_public_product");
    assert.equal(context.expiresAt, "2026-07-29T18:19:01Z");
    assert.equal(context.imageUrl, sourcePreview);
    assert.equal(context.imageryType, "Natural colour");
    assert.equal(context.updatedAt, "2026-07-26T18:20:00Z");
});

test("does not publish failed or malformed satellite image rows", () => {
    assert.equal(toPublicSatelliteContext({
        id: "obs-2",
        status: "permanent_error",
        image_url: "https://example.com/image.png"
    }), null);

    assert.equal(toPublicSatelliteContext({
        id: "obs-3",
        status: "available",
        image_url: "/copernicus/local-file.png"
    }), null);
});

test("attaches satellite context in bounded event-id batches", async () => {
    const events = Array.from({ length: 205 }, (_, index) => ({ id: `event-${index}`, lat: 45.764, lon: 4.8357 }));
    const requestedBatches = [];
    const supabase = {
        from() {
            const query = {
                eventIds: [],
                select() { return query; },
                in(column, values) {
                    if (column === "event_id") query.eventIds = values;
                    return query;
                },
                order() {
                    requestedBatches.push(query.eventIds);
                    return Promise.resolve({
                        data: query.eventIds.includes("event-204") ? [{
                            id: "observation-204",
                            event_id: "event-204",
                            status: "available",
                            image_url: sourcePreview,
                            centre_latitude: 45.764, centre_longitude: 4.8357, expires_at: expires,
                            updated_at: "2026-08-27T20:00:00Z",
                        }] : [],
                        error: null,
                    });
                },
            };
            return query;
        },
    };

    const attached = await attachSatelliteContextToEvents(supabase, events, { now });

    assert.deepEqual(requestedBatches.map((batch) => batch.length), [100, 100, 5]);
    assert.equal(attached[204].satellite_context.id, "observation-204");
    assert.equal(attached[0].satellite_context, undefined);
});

test("map satellite attachment uses stored available previews without source requests", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => { fetchCalls += 1; throw new Error("unexpected source request"); };
    const statuses = [];
    const supabase = {
        from() {
            const query = {
                select() { return this; },
                in() { return this; },
                eq(column, value) { statuses.push([column, value]); return this; },
                order() { return Promise.resolve({ data: [{
                    id: "obs-map", event_id: "evt-map", status: "available",
                    source_item_id: "unused-source-item", image_url: sourcePreview,
                    centre_latitude: 45.764, centre_longitude: 4.8357,
                    expires_at: "2026-09-25T00:00:00Z",
                }], error: null }); },
            };
            return query;
        },
    };
    try {
        const attached = await attachAvailableSatelliteContextToEvents(supabase, [{ id: "evt-map", lat: 45.764, lon: 4.8357 }], { now });
        assert.equal(attached[0].satellite_context.imageUrl, sourcePreview);
        assert.equal(attached[0].satellite_context.productId, "unused-source-item");
        assert.equal(attached[0].satellite_context.expiresAt, "2026-09-25T00:00:00Z");
        assert.deepEqual(statuses, [["status", "available"]]);
        assert.equal(fetchCalls, 0);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("existing previews reach the map and event detail only at matching reviewed locations", async () => {
    const acquisitionTime = "2026-08-27T19:00:00Z";
    const event = {
        occurred_at: "2026-08-27T18:00:00Z",
        report_type: "news",
        title: "Officials report an incident in Lyon",
        location_label: "Lyon, France",
        country_code: "FR",
        lat: 45.764,
        lon: 4.8357,
        metadata: { event_location: { policy_version: "incident-v4", country: "France", city: "Lyon",
            level: "city", precision: "LOCAL", method: "text_city" } },
    };
    const bbox = buildEventBbox(event.lat, event.lon);
    const broadLocation = { ...event.metadata.event_location, level: "administrative", precision: "REGIONAL", method: "text_administrative" };
    const events = [
        { ...event, id: "legacy-box" },
        { ...event, id: "stored-centre" },
        { ...event, id: "moved-incident" },
        { ...event, id: "nearby-box" },
        { ...event, id: "partial-centre" },
        { ...event, id: "clipped-box" },
        { ...event, id: "regional", metadata: { event_location: broadLocation }, lat: null, lon: null,
            display_anchor: { lat: event.lat, lon: event.lon } },
        { ...event, id: "unreviewed", metadata: { event_location: { ...event.metadata.event_location, policy_version: null } } },
    ];
    const rows = events.map(({ id }) => ({
        id: `obs-${id}`, event_id: id, status: "available", image_url: sourcePreview,
        acquisition_time: acquisitionTime, event_time_relation: "after", source_item_id: "S2A_Lyon",
        centre_latitude: null, centre_longitude: null, bbox, expires_at: expires,
    }));
    Object.assign(rows[1], { centre_latitude: event.lat, centre_longitude: event.lon, bbox: null });
    Object.assign(rows[2], { centre_latitude: 48.8566, centre_longitude: 2.3522 });
    rows[3].bbox = buildEventBbox(event.lat + 0.01, event.lon);
    rows[4].centre_latitude = event.lat;
    rows[5].bbox = [-180, bbox[1], bbox[2], bbox[3]];
    const supabase = {
        from() {
            return {
                select(columns) { assert.ok(columns.endsWith(", bbox")); return this; },
                in() { return this; },
                eq() { return this; },
                order() { return Promise.resolve({ data: rows, error: null }); },
            };
        },
    };
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => { fetchCalls += 1; throw new Error("unexpected source request"); };
    try {
        const map = (await attachAvailableSatelliteContextToEvents(supabase, events, { now })).map(toPublicMapEvent);
        const details = (await attachSatelliteContextToEvents(supabase, events, { now })).map(toPublicEvent);
        assert.deepEqual(map.filter(item => item.satellite_available).map(item => item.id), ["legacy-box", "stored-centre"]);
        assert.deepEqual(details.filter(item => item.satellite_available).map(item => item.id), ["legacy-box", "stored-centre"]);
        assert.equal(map[0].satellite_context.imageUrl, sourcePreview);
        assert.equal(details[0].satellite_context.acquisitionTime, acquisitionTime);
        assert.equal(details[0].satellite_context.provider, "Copernicus");
        assert.equal(details[0].satellite_context.eventTimeRelation, "after");
        assert.match(details[0].satellite_context.disclaimer, /does not independently confirm/);
        assert.equal(fetchCalls, 0);
    } finally {
        globalThis.fetch = originalFetch;
    }
});
