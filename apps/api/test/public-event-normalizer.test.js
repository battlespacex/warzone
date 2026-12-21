import test from "node:test";
import assert from "node:assert/strict";
import {
    cleanLocationLabel,
    cleanSourceName,
    isCoarseCountryCentroid,
    isValidCoordinate,
    toPublicEvent,
    toPublicMapEvent
} from "../src/public-event-normalizer.js";

test("removes unsafe public fallback strings", () => {
    assert.equal(cleanSourceName("Unknown Source"), null);
    assert.equal(cleanLocationLabel("Unknown location"), null);
    assert.equal(cleanLocationLabel("Reported location"), null);
});

test("the historical Telegram siren misclassified as official is withheld at the API boundary", () => {
    const row = { id: "fixture", title: "ALERT — Jeddah, Saudi Arabia, the Saudi-led coalition says",
        source_name: "Pikud HaOref", source_url: "https://www.oref.org.il/", report_type: "siren_alert",
        dedupe_key: "OREF|iwr:fixture|unverified", country_code: "IL", lat: 31.5, lon: 35, confidence: 95,
        location_label: "Jeddah, Saudi Arabia, the Saudi-led coalition says" };
    const detail = toPublicEvent(row);
    const map = toPublicMapEvent(row);
    for (const response of [detail, map]) {
        assert.equal(response.lat, null);
        assert.equal(response.lon, null);
        assert.equal(response.map_eligible, false);
        assert.equal(response.location_label, null);
        assert.equal(response.confidence, null);
        assert.equal(response.location_confidence, null);
        assert.equal(response.source_name, "IsraelWarRoom (Telegram)");
    }
    assert.equal(detail.source_url, null);
});

test("public news requires consistent locality evidence before exposing map coordinates and confidence", () => {
    const row = { report_type: "news", title: "Damage reported in Riyadh, Saudi Arabia",
        location_label: "Riyadh, Saudi Arabia", country_code: "SA", source_country: "Israel",
        lat: 24.63, lon: 46.72, confidence: 84,
        metadata: { event_location: { country: "Saudi Arabia", city: "Riyadh", method: "text_city", precision: "LOCAL", confidence: 84 } } };
    assert.equal(toPublicMapEvent(row).map_eligible, true);
    for (const invalid of [
        { ...row, lat: 31.6, lon: 35.1 },
        { ...row, source_lat: row.lat, source_lon: row.lon },
        { ...row, event_country: "Israel" },
        { ...row, location_label: "Riyadh, Saudi Arabia, officials said" },
        { ...row, metadata: {} },
    ]) {
        const result = toPublicMapEvent(invalid);
        assert.equal(result.map_eligible, false);
        assert.equal(result.location_confidence, null);
        assert.equal(result.confidence, null);
    }
});
test("sanitizes public event display fields while preserving attribution separately", () => {
    const event = toPublicEvent({
        id: "evt-1",
        category: "strike",
        severity: "Unknown",
        title: "Untitled event",
        summary: "<p>Drone strike reported near Chuhuiv</p>",
        source_name: "Unknown Source",
        location_label: "Unknown location",
        lat: 49.84,
        lon: 36.69
    });

    assert.equal(event.title, "Strike update");
    assert.equal(event.summary, "Drone strike reported near Chuhuiv");
    assert.equal(event.source_name, null);
    assert.equal(event.location_label, null);
    assert.equal(event.severity, "medium");
    assert.equal(event.map_eligible, true);
});

test("invalid coordinates are not public map eligible", () => {
    assert.equal(isValidCoordinate(0, 0), false);

    const event = toPublicEvent({
        id: "evt-2",
        category: "military",
        title: "Naval activity reported",
        lat: 0,
        lon: 0
    });

    assert.equal(event.lat, null);
    assert.equal(event.lon, null);
    assert.equal(event.map_eligible, false);
});

test("broad country centroid coordinates are not public map eligible", () => {
    assert.equal(isCoarseCountryCentroid(31.8, 35.0, "Israel"), true);

    const event = toPublicEvent({
        id: "evt-3",
        category: "strike",
        title: "Senior Iranian source says Tehran will halt attacks as long as US holds fire",
        summary: "Diplomatic report mentioning Israel and Iran without a specific impact location.",
        location_label: "Israel",
        lat: 31.8,
        lon: 35.0
    });

    assert.equal(event.lat, null);
    assert.equal(event.lon, null);
    assert.equal(event.map_eligible, false);
});

test("legacy feed-region placeholder coordinates are not public map eligible", () => {
    const event = toPublicEvent({
        title: "Reported operational activity",
        summary: "No usable incident place was identified.",
        source_name: "Regional feed",
        location_label: "Middle East",
        lat: 29.5,
        lon: 45
    });

    assert.equal(event.map_eligible, false);
    assert.equal(event.lat, null);
    assert.equal(event.lon, null);
});

test("regional metadata preserves geography but suppresses marker coordinates", () => {
    const event = toPublicEvent({
        id: "evt-regional",
        category: "strike",
        title: "Strikes reported in southern Lebanon",
        location_label: "Southern Lebanon",
        lat: 33.25,
        lon: 35.45,
        metadata: {
            normalization: {
                location_precision: "REGIONAL",
                location_confidence: 52,
                location_method: "text_region",
                event_country: "Lebanon",
                event_region: "Southern Lebanon",
                source_country: "United Kingdom"
            }
        }
    });

    assert.equal(event.lat, null);
    assert.equal(event.lon, null);
    assert.equal(event.map_eligible, false);
    assert.equal(event.location_precision, "REGIONAL");
    assert.equal(event.event_country, "Lebanon");
    assert.equal(event.event_region, "Southern Lebanon");
    assert.equal(event.source_country, "United Kingdom");
});

test("source-derived coordinates are never public map eligible", () => {
    const event = toPublicEvent({
        id: "evt-source-location",
        category: "strike",
        title: "Explosion reported in Iran",
        location_label: "Seoul",
        lat: 37.5667,
        lon: 126.9783,
        metadata: {
            normalization: {
                location_precision: "EXACT",
                location_method: "publisher_coordinates",
                source_country: "South Korea",
                event_country: "Iran"
            }
        }
    });

    assert.equal(event.lat, null);
    assert.equal(event.lon, null);
    assert.equal(event.map_eligible, false);
    assert.equal(event.event_country, "Iran");
    assert.equal(event.source_country, "South Korea");
});

test("hides low-information GDELT fragments from the operational map", () => {
    const event = toPublicEvent({
        id: "evt-gdelt-fragment",
        category: "strike",
        severity: "medium",
        title: ": drones - 12",
        summary: "20260727T044500Z",
        source_name: "GDELT",
        location_label: "Unknown location",
        weapon_type: "drone",
        lat: 29.5,
        lon: 45
    });

    assert.equal(event.display_title, "Drone activity signal");
    assert.equal(event.display_summary, null);
    assert.equal(event.source_name, "GDELT");
    assert.equal(event.map_eligible, false);
});

test("removes timestamp-only GDELT summaries when the headline is useful", () => {
    const event = toPublicEvent({
        id: "evt-gdelt-headline",
        category: "strike",
        severity: "medium",
        title: "Drone attack reported near port facility",
        summary: "20260727T044500Z",
        source_name: "GDELT",
        location_label: "Port area",
        lat: 29.6,
        lon: 45.2
    });

    assert.equal(event.display_title, "Drone attack reported near port facility");
    assert.equal(event.display_summary, null);
    assert.equal(event.map_eligible, true);
});

test("preserves normalized media and satellite availability fields", () => {
    const event = toPublicEvent({
        id: "evt-4",
        category: "strike",
        severity: "high",
        title: "Drone strike on retail store",
        summary: "Article summary",
        source_name: "Ukrinform",
        location_label: "Mykolaiv region, Ukraine",
        lat: 47.0,
        lon: 32.0,
        media: {
            images: [
                {
                    thumb_url: "https://example.com/thumb.jpg",
                    preview_url: "https://example.com/thumb.jpg",
                    full_url: "https://example.com/full.jpg",
                    alt: "Damaged storefront",
                },
            ],
            videos: [],
        },
        primary_image: {
            preview_url: "https://example.com/thumb.jpg",
            full_url: "https://example.com/full.jpg",
            alt: "Damaged storefront",
        },
        additional_images: [
            {
                preview_url: "https://example.com/second-thumb.jpg",
                full_url: "https://example.com/second-full.jpg",
                alt: "Aftermath view",
            },
        ],
        image_source: "Ukrinform",
        image_caption: "Damage after the reported strike",
        image_credit: "Ukrinform",
        image_type: "News Image",
        satellite_context: {
            status: "available",
        },
    });

    assert.equal(event.media.images.length, 1);
    assert.equal(event.primary_image.preview_url, "https://example.com/thumb.jpg");
    assert.equal(event.additional_images.length, 1);
    assert.equal(event.image_type, "News Image");
    assert.equal(event.satellite_available, true);
});

test("publishes event corroboration state and counts without raw provenance", () => {
    const event = toPublicEvent({
        id: "evt-quality",
        category: "strike",
        title: "Confirmed strike report",
        source_name: "Reuters",
        lat: 32.65,
        lon: 51.67,
        metadata: {
            event_quality: {
                corroboration_state: "CORROBORATED",
                raw_report_count: 4,
                independent_source_family_count: 2,
                direct_evidence: true,
                source_provenance: [{ url: "https://internal.example/report" }],
            },
        },
    });

    assert.equal(event.corroboration_state, "CORROBORATED");
    assert.equal(event.raw_report_count, 4);
    assert.equal(event.independent_source_family_count, 2);
    assert.equal(event.direct_evidence, true);
    assert.equal("source_provenance" in event, false);
    assert.equal("source_provenance" in event.metadata.event_quality, false);
});

test("map normalization excludes detail-only media, source URLs, and raw provenance", () => {
    const event = toPublicMapEvent({
        id: "evt-map-dto",
        category: "strike",
        title: "Missile strike reported",
        summary: "Operational summary",
        source_name: "Reuters",
        source_url: "https://example.com/article",
        lat: 32.65,
        lon: 51.67,
        media: { images: [{ full_url: "https://example.com/image.jpg" }] },
        satellite_context: { status: "available", imageUrl: "https://example.com/satellite.jpg" },
        raw: { private: true },
        metadata: {
            normalization: { location_precision: "EXACT", location_method: "incident_coordinates" },
            mmsi: "123456789",
            source_provenance: [{ url: "https://internal.example" }],
        },
    });

    assert.equal(event.id, "evt-map-dto");
    assert.equal(event.metadata.mmsi, "123456789");
    assert.equal("source_url" in event, false);
    assert.equal("media" in event, false);
    assert.equal("satellite_context" in event, false);
    assert.equal("raw" in event, false);
    assert.equal("source_provenance" in event.metadata, false);
});
