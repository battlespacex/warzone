import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSpatialEventClusters,
  calculateEventActivityScore,
  determineDominantDomain,
  scoreToRadius,
} from "../../../dev/assets/js/warzone-event-cluster-model.js";

const NOW = Date.parse("2026-08-08T12:00:00.000Z");

function event(id, lat, lon, overrides = {}) {
  return {
    id,
    title: "Operational incident",
    category: "strike",
    severity: "medium",
    confidence: 70,
    occurred_at: "2026-08-08T10:00:00.000Z",
    location_precision: "LOCAL",
    map_eligible: true,
    corroboration_state: "REPORTED",
    independent_source_family_count: 1,
    lat,
    lon,
    ...overrides,
  };
}

test("shared incident keys count once and missing or regional coordinates never form a point", () => {
  const first = event("a", 10, 20, { dedupe_key: "fixture-incident", independent_source_family_count: 2 });
  const same = event("b", 10, 20, { dedupe_key: first.dedupe_key });
  const separate = event("c", 10, 20);
  const regional = event("d", 10, 20, { location_precision: "REGIONAL" });
  const missing = event("e", null, 20);
  const clusters = buildSpatialEventClusters([first, same, separate, regional, missing], { nowMs: NOW, distanceKm: 50 });
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].actual_event_count, 2);
  assert.deepEqual(clusters[0].event_ids, ["a", "c"]);
  assert.equal(clusters[0]._clusterEvents[0].independent_source_family_count, 2);
});

test("historical clusters cap their diameter and split on zoom", () => {
  const reports = [
    event("west", 38, 0, { report_type: "news" }),
    event("middle", 38, 1.3, { report_type: "news" }),
    event("east", 38, 2.6, { report_type: "news" }),
  ];
  const theater = buildSpatialEventClusters(reports, { nowMs: NOW, zoomBucket: "theater" });
  assert.deepEqual(theater.map((cluster) => cluster.actual_event_count), [2, 1]);
  const district = buildSpatialEventClusters(reports, { nowMs: NOW, zoomBucket: "district" });
  assert.equal(district.length, 3);
});

test("accepted conflict points cluster at 15 km and separate at 10 km without promoting context", () => {
  const reports = [
    event("west", 38, 1, { report_type: "conflict" }),
    event("east", 38.11, 1, { report_type: "conflict" }),
    event("context", 38, 1, { report_type: "conflict", metadata: { display_surface: "intel_wire" } }),
    event("withheld", 38, 1, { report_type: "conflict", metadata: { normalization: { map_eligible: false } } }),
    event("regional", 38, 1, { report_type: "conflict", location_precision: "REGIONAL" }),
  ];
  const local = buildSpatialEventClusters(reports, { nowMs: NOW, zoomBucket: "local" });
  assert.deepEqual(local.map(cluster => cluster.actual_event_count), [2]);
  const district = buildSpatialEventClusters(reports, { nowMs: NOW, zoomBucket: "district" });
  assert.deepEqual(district.map(cluster => cluster.actual_event_count), [1, 1]);
  assert.deepEqual(district.map(({ lat, lon }) => ({ lat, lon })).sort((a, b) => a.lat - b.lat),
    [{ lat: 38, lon: 1 }, { lat: 38.11, lon: 1 }]);
});

test("three activity centers retain counts across a coarse-to-local zoom and the date line", () => {
  const groups = [[179, 3], [179.95, 2], [-179.05, 3]];
  const rows = groups.flatMap(([lon, count], group) => Array.from({ length: count }, (_, index) =>
    event(`${group}-${index}`, 1, lon, { country_code: group === 1 ? "FJ" : "TO" })));
  const theater = buildSpatialEventClusters(rows, { nowMs: NOW, zoomBucket: "theater" });
  assert.equal(theater.reduce((sum, cluster) => sum + cluster.actual_event_count, 0), 8);
  const regional = buildSpatialEventClusters(rows, { nowMs: NOW, zoomBucket: "regional" });
  assert.deepEqual(regional.map(cluster => cluster.actual_event_count).sort(), [2, 3, 3]);
  const street = buildSpatialEventClusters(rows, { nowMs: NOW, zoomBucket: "street" });
  assert.deepEqual(street.map(cluster => cluster.actual_event_count).sort(), [2, 3, 3]);
  assert.equal(new Set(street.flatMap(cluster => cluster.event_ids)).size, 8);
});

test('nearby reports from different verified jurisdictions remain separate', () => {
  const rows = [event('a', 1, 179, { country_code: 'TO' }), event('b', 1, 179.01, { country_code: 'FJ' })];
  assert.equal(buildSpatialEventClusters(rows, { nowMs: NOW, distanceKm: 50 }).length, 2);
});

test("only a proven incident key deduplicates historical reports with matching location and timing", () => {
  const fingerprint = { event_fingerprint: "synthetic-incident-key" };
  const reports = [
    event("first", 38, 1, { report_type: "news", event_quality: fingerprint, metadata: { incident_correlation: 'known-incident' } }),
    event("second", 38, 1, { report_type: "osint", title: "Another headline", metadata: { event_quality: fingerprint, incident_correlation: 'known-incident' } }),
    event("distinct", 38, 1, { report_type: "news", title: "Separate incident" }),
    event("duplicate-public", 38, 1, { report_type: "osint", title: "Separate incident" }),
    event("industry", 38, 1, { report_type: "news", title: "Agency announces procurement contract" }),
    event("old", 38, 1, { report_type: "news", occurred_at: "2026-08-05T11:59:59.000Z" }),
  ];
  const [cluster] = buildSpatialEventClusters(reports, { nowMs: NOW, zoomBucket: "theater" });
  assert.deepEqual(cluster.event_ids, ["distinct", "duplicate-public", "first"]);
});

test("cluster center is an underlying incident coordinate and inputs are not mutated", () => {
  const incidents = [
    event("a", 24.7136, 46.6753),
    event("b", 24.9576, 46.6988, { severity: "critical" }),
    event("c", 26.4207, 50.0888),
  ];
  const snapshot = structuredClone(incidents);
  const [cluster] = buildSpatialEventClusters(incidents, { nowMs: NOW, distanceKm: 450, zoomBucket: "theater" });

  assert.equal(cluster.actual_event_count, 3);
  assert.ok(incidents.some((item) => item.lat === cluster.lat && item.lon === cluster.lon));
  assert.deepEqual(incidents, snapshot);
});

test("an exact facility remains at its accepted coordinates when rendered individually", () => {
  const airport = event("kkia", 24.9576, 46.6988, {
    title: "Attack reported at King Khalid International Airport",
    location_precision: "EXACT",
  });
  const [result] = buildSpatialEventClusters([airport], { nowMs: NOW, distanceKm: 0.5, zoomBucket: "street" });

  assert.equal(result.lat, airport.lat);
  assert.equal(result.lon, airport.lon);
  assert.equal(result.location_precision, "EXACT");
  assert.equal(result.actual_event_count, 1);
});

test("recent corroborated critical incidents outweigh numerous old weak reports", () => {
  const recent = Array.from({ length: 8 }, (_, index) => event(`recent-${index}`, 32 + index * 0.01, 35, {
    severity: "critical",
    confidence: 92,
    corroboration_state: "CORROBORATED",
    source_tier: "TIER_1",
    independent_source_family_count: 3,
    occurred_at: "2026-08-08T11:45:00.000Z",
  }));
  const old = Array.from({ length: 20 }, (_, index) => event(`old-${index}`, 32 + index * 0.01, 35, {
    severity: "low",
    confidence: 30,
    corroboration_state: "UNVERIFIED",
    source_tier: "TIER_3",
    occurred_at: "2026-08-02T12:00:00.000Z",
  }));
  const recentScore = recent.reduce((sum, item) => sum + calculateEventActivityScore(item, { nowMs: NOW }), 0);
  const oldScore = old.reduce((sum, item) => sum + calculateEventActivityScore(item, { nowMs: NOW }), 0);

  assert.ok(recentScore > oldScore);
  assert.ok(scoreToRadius(recentScore) > scoreToRadius(oldScore));
});

test("cluster counts unique incidents, not raw article/report volume", () => {
  const incidents = Array.from({ length: 5 }, (_, index) => event(`incident-${index}`, 33.9 + index * 0.01, 35.5, {
    raw_report_count: 4,
  }));
  const [cluster] = buildSpatialEventClusters(incidents, { nowMs: NOW, distanceKm: 30 });

  assert.equal(cluster.actual_event_count, 5);
  assert.equal(cluster.cluster_count, 5);
});

test("dominant domain and MIXED threshold are based on weighted composition", () => {
  const airDominant = [
    ...Array.from({ length: 10 }, (_, index) => event(`air-${index}`, 31, 35, { category: "air_activity", title: "Air activity reported" })),
    ...Array.from({ length: 3 }, (_, index) => event(`missile-${index}`, 31, 35, { category: "strike", title: "Missile launch reported" })),
    ...Array.from({ length: 2 }, (_, index) => event(`cyber-${index}`, 31, 35, { category: "cyber", title: "Cyber incident reported" })),
  ];
  const evenMix = [
    event("mix-air", 31, 35, { category: "air_activity", title: "Air activity reported" }),
    event("mix-missile", 31, 35, { category: "strike", title: "Missile launch reported" }),
    event("mix-cyber", 31, 35, { category: "cyber", title: "Cyber incident reported" }),
  ];

  assert.equal(determineDominantDomain(airDominant, { nowMs: NOW }).domain, "AIR");
  assert.equal(determineDominantDomain(evenMix, { nowMs: NOW }).domain, "MIXED");
});

test("domain color input and severity remain separate cluster properties", () => {
  const incidents = [
    event("air-critical", 31, 35, {
      category: "air_activity",
      title: "Fighter air activity reported",
      severity: "critical",
    }),
    event("air-high", 31.01, 35.01, {
      category: "air_activity",
      title: "Military aircraft activity reported",
      severity: "high",
    }),
  ];
  const [cluster] = buildSpatialEventClusters(incidents, { nowMs: NOW, distanceKm: 30 });

  assert.equal(cluster.dominant_domain, "AIR");
  assert.equal(cluster.severity, "critical");
});

test("pulse policy is selective and globally capped", () => {
  const recent = Array.from({ length: 20 }, (_, index) => event(`pulse-${index}`, 20 + index, 20, {
    severity: "critical",
    occurred_at: "2026-08-08T11:50:00.000Z",
  }));
  const oldRoutine = event("routine", -20, -20, {
    severity: "low",
    occurred_at: "2026-08-06T12:00:00.000Z",
  });
  const clusters = buildSpatialEventClusters([...recent, oldRoutine], {
    nowMs: NOW,
    distanceKm: 0,
    pulseCap: 12,
  });

  assert.equal(clusters.filter((cluster) => cluster.pulse_eligible).length, 12);
  assert.equal(clusters.find((cluster) => cluster.id === "routine").pulse_mode, "none");
  assert.equal(clusters.find((cluster) => cluster.id === "routine").pulse_eligible, false);
});

test("zoom distance merges and splits the same immutable event coordinates", () => {
  const incidents = [
    event("riyadh", 24.7136, 46.6753),
    event("dammam", 26.4207, 50.0888),
    event("doha", 25.2854, 51.5310),
  ];
  const far = buildSpatialEventClusters(incidents, { nowMs: NOW, distanceKm: 900, zoomBucket: "world" });
  const close = buildSpatialEventClusters(incidents, { nowMs: NOW, distanceKm: 85, zoomBucket: "local" });

  assert.equal(far.length, 1);
  assert.equal(close.length, 3);
  assert.deepEqual(close.map((cluster) => [cluster.lat, cluster.lon]).sort(), incidents.map((item) => [item.lat, item.lon]).sort());
});

test("regional, unknown and dedicated aircraft telemetry do not become point clusters", () => {
  const candidates = [
    event("regional", 33.2, 35.4, { location_precision: "REGIONAL" }),
    event("unknown", 35.6, 51.4, { location_precision: "UNKNOWN" }),
    event("aircraft", 32, 34, { location_precision: "EXACT", report_type: "flight_tracking" }),
    event("valid", 50.45, 30.52),
  ];
  const clusters = buildSpatialEventClusters(candidates, { nowMs: NOW, distanceKm: 1000 });

  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].id, "valid");
});

test("global clustering keeps distant operational theatres independent", () => {
  const incidents = [
    event("ukraine", 50.4501, 30.5234),
    event("middle-east", 33.8938, 35.5018),
    event("taiwan", 25.0330, 121.5654),
  ];
  const clusters = buildSpatialEventClusters(incidents, { nowMs: NOW, distanceKm: 900, zoomBucket: "world" });

  assert.equal(clusters.length, 3);
  assert.deepEqual(new Set(clusters.flatMap((cluster) => cluster.event_ids)), new Set(["ukraine", "middle-east", "taiwan"]));
});

test("radius scoring is logarithmic and clamped", () => {
  assert.equal(scoreToRadius(0, { min: 48, max: 96, scoreAtMax: 80 }), 48);
  assert.equal(scoreToRadius(10000, { min: 48, max: 96, scoreAtMax: 80 }), 96);
  assert.ok(scoreToRadius(8, { min: 48, max: 96, scoreAtMax: 80 }) < scoreToRadius(40, { min: 48, max: 96, scoreAtMax: 80 }));
});
