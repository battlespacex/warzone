import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "acorn";
import { runInNewContext } from "node:vm";
import { assessRegionalActivity } from "../../../dev/assets/js/warzone-regional-assessment.js";
import { buildSpatialEventClusters, getPulseModeAt } from "../../../dev/assets/js/warzone-event-cluster-model.js";
import { aircraftObservationTime, isCurrentAircraftObservation, trackerDeliveryIssue } from "../../../dev/assets/js/warzone-aircraft-feed-state.js";
import { getNavalContactStatus, matchesNavalContactStatus } from "../../shared/naval-contact-lifecycle.js";

const now = Date.parse("2026-08-08T12:00:00Z");
const at = (minutes) => new Date(now - minutes * 60_000).toISOString();
const ready = { now, delivery: "ready", collection: "available" };

test("retained articles and a capped summary cannot become an empty incident assessment", () => {
    assert.equal(assessRegionalActivity([], { ...ready, retainedReports: 0 }).state, "empty");
    for (const options of [{ retainedReports: 12 }, { retainedReports: 0, reportSampleLimited: true }]) {
        const result = assessRegionalActivity([], { ...ready, ...options });
        assert.equal(result.state, "limited");
        assert.equal(result.level, null);
    }
});
function report(id, { title = `Strike report ${id}`, state, minutes = 10, known = false, ...rest } = {}) {
    return { id, title, report_type: "news", category: "strike", severity: "high", lat: 32, lon: 45,
        location_precision: "EXACT", country: "Fixture region", ...rest,
        metadata: { timeline: { timestamp_basis: known ? "source_occurrence" : "source_publication",
            occurred_at: known ? at(minutes) : undefined, published_at: at(5) },
        event_quality: { corroboration_state: state } } };
}

test("publication-only and syndicated reporting surface limited evidence without producing a numeric level", () => {
    const first = report("a", { title: "Strike reported near port" });
    const results = assessRegionalActivity([first, { ...first, id: "syndicated", title: "STRIKE REPORTED NEAR PORT!" },
        report("b"), report("c"), report("context", { title: "Opinion: why leaders threaten to strike" })], { ...ready, mappedCount: 2 });
    assert.equal(results.state, "limited");
    assert.match(results.label, /Significant reported activity/);
    assert.equal(results.counts.relevant, 4);
    assert.equal(results.counts.mapped, 2);
    assert.equal(results.counts.reported, 3);
    assert.equal(results.counts.publicationOnly, 3);
    assert.equal(results.counts.confirmed, 0);
    assert.equal(results.excluded.duplicates, 1);
    assert.equal(results.excluded.context, 1);
    assert.equal(results.score, null);
    assert.equal(results.level, null);
});

test("known and corroborated evidence scores once, with explicit incomplete coverage states", () => {
    const events = [report("confirmed", { known: true, state: "CONFIRMED" }),
        report("corroborated", { known: true, state: "CORROBORATED" }),
        report("unknown-timing", { state: "CORROBORATED" }),
        { id: "legacy", report_type: "news", title: "Strike in fixture region", category: "strike", occurred_at: at(10) },
        report("old", { known: true, minutes: 4500 })];
    const result = assessRegionalActivity(events, ready);
    assert.equal(result.score, 20);
    assert.equal(result.counts.confirmed, 1);
    assert.equal(result.counts.corroborated, 2);
    assert.equal(result.counts.eligible, 2);
    assert.equal(result.excluded.missingTime, 1);
    assert.equal(result.excluded.outsideWindow, 1);
    for (const delivery of ["partial", "stale", "unavailable", "loading"]) {
        const incomplete = assessRegionalActivity(events, { ...ready, delivery });
        assert.equal(incomplete.state, delivery);
        assert.equal(incomplete.score, null);
        assert.equal(incomplete.level, null);
    }
    assert.equal(assessRegionalActivity([], ready).state, "empty");
    assert.equal(assessRegionalActivity([], { ...ready, collection: "unknown" }).state, "limited");
});

test("coincident reports remain distinct while only one marker can pulse, with timed downgrade and expiry", () => {
    const records = [report("a"), report("b", { title: "Naval vessel struck" })];
    const detail = buildSpatialEventClusters(records, { nowMs: now, distanceKm: 0 });
    assert.equal(detail.length, 2);
    assert.equal(detail.filter((item) => item.pulse_eligible).length, 1);
    const [group] = buildSpatialEventClusters(records, { nowMs: now, distanceKm: 10 });
    assert.equal(group._clusterEvents.length, 2);
    assert.equal(group.dominant_domain, "MIXED");
    assert.equal(getPulseModeAt(group.pulse_windows, now), "strong");
    assert.equal(getPulseModeAt(group.pulse_windows, now + 26 * 60_000), "subtle");
    assert.equal(getPulseModeAt(group.pulse_windows, now + 176 * 60_000), "none");
    const [old] = buildSpatialEventClusters([report("old", { known: true, minutes: 240 })], { nowMs: now });
    assert.equal(old.pulse_eligible, false);
});

function readFunction(file, name) {
    const source = readFileSync(new URL(`../../../dev/assets/js/${file}`, import.meta.url), "utf8");
    const node = parse(source, { ecmaVersion: "latest", sourceType: "module" }).body
        .map((entry) => entry.declaration || entry).find((entry) => entry.id?.name === name);
    return source.slice(node.start, node.end);
}

test("detail pulses unregister when they expire or the camera leaves detail zoom", () => {
    const first = { billboard: { show: true }, __wzPulseSettings: { expiresAt: 8_000 } };
    const second = { billboard: { show: true }, __wzPulseSettings: { expiresAt: 12_000 } };
    const active = new Set([first, second]);
    let zoom = "detail";
    let frames = 0;
    const update = runInNewContext(`${readFunction("warzone-globe.js", "updateEventPulseFrame")}\nupdateEventPulseFrame`, {
        Date: { now: () => 10_000 }, getEventZoomState: () => zoom, ZOOM_UX_STATES: { EVENT: "detail" },
        shouldShowEventMarkerPulseAtCurrentZoom: () => true, boolVar: () => true,
        prefersImmersiveReducedMotion: () => false, __eventPulseEntities: active,
        unregisterEventPulseEntity: (entity) => active.delete(entity), isEventPresentationFocused: () => false,
        applyEventPulseFrame: () => { frames++; },
    });
    update({});
    assert.equal(first.billboard.show, false);
    assert.deepEqual([...active], [second]);
    assert.equal(frames, 1);
    zoom = "regional";
    update({});
    assert.equal(second.billboard.show, false);
    assert.equal(active.size, 0);
    assert.equal(frames, 1);
});

test("the actual meter passes one assessment to the header and clears the previous region level", () => {
    const badge = { dataset: {} };
    const level = {};
    const meter = { dataset: {} };
    const values = {};
    const breakdown = { replaceChildren(...items) { this.items = items; } };
    const fields = { "wz-defcon-badge": badge, "wz-defcon-level": level, "escalation-breakdown": breakdown,
        "escalation-score": { closest: () => meter } };
    const render = runInNewContext(`${readFunction("warzone-ui.js", "updateDefcon")}\n${readFunction("essential.js", "renderEscalation")}\nrenderEscalation`, {
        document: { getElementById: (id) => fields[id], createElement: () => ({}) },
        setText: (id, text) => { values[id] = text; },
    });
    const strong = assessRegionalActivity(Array.from({ length: 6 }, (_, index) => report(index, { known: true, state: "CONFIRMED" })), ready);
    render(strong, { id: "one", label: "First region" });
    assert.equal(values["escalation-score"], strong.score);
    assert.equal(badge.dataset.level, String(strong.level));
    render(assessRegionalActivity([], { delivery: "loading" }), { id: "two", label: "Second region" });
    assert.equal(level.textContent, "Loading");
    assert.equal(badge.dataset.level, "unavailable");
    assert.equal(values["escalation-label"], "Loading regional data");
    assert.equal(values["escalation-score"], "Loading");
    assert.equal(breakdown.items[0].textContent, "Second region");
    const limited = assessRegionalActivity([report("one")], { ...ready, mappedCount: 2, approximateMappedCount: 1 });
    render(limited, { id: "two", label: "Second region" });
    assert.equal(values["escalation-score"], "Limited evidence");
    assert.equal(badge.dataset.level, "unavailable");
    assert.ok(breakdown.items.some(item => item.textContent ===
        "Map-eligible records: 2 (approximate areas or localities: 1, other point records: 1)"));
    assert.ok(breakdown.items.every(item => !item.textContent.includes("?")));
});

test("tracker freshness uses observation timestamps and preserves naval delayed status", () => {
    assert.equal(isCurrentAircraftObservation(aircraftObservationTime({ occurred_at: at(25), updated_at: at(0) }), 8 * 60_000, now), false);
    assert.equal(isCurrentAircraftObservation(aircraftObservationTime({ updated_at: at(0) }), 8 * 60_000, now), false);
    const delayed = getNavalContactStatus(at(25), now);
    assert.equal(delayed, "DELAYED");
    assert.equal(matchesNavalContactStatus(delayed, "live"), false);
    assert.equal(matchesNavalContactStatus(delayed, "recent"), true);
    assert.equal(trackerDeliveryIssue({ status: 401 }, "Naval").state, "authentication-error");
    assert.equal(trackerDeliveryIssue({ status: 429 }, "Naval").state, "rate-limited");
});
