import assert from "node:assert/strict";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { lookupLocalCountry } from "../../shared/country-reference.js";
import { resolveEventLocation, classifyConflictReport, isValidCoordinate, normalizeConflictFeedItemForStorage,
    normalizeConflictItemToEventPayload, normalizeEventRowForStorage } from "../src/intelligence-normalizer.js";
import { promoteConflictFeedItemsToEvents } from "../src/conflict-event-promoter.js";
import { dedupeConflictItems } from "../src/conflict-feed-runner.js";
import { upsertConflictFeedItems } from "../src/conflict-supabase-writer.js";
import { reconcileIntelligenceGeography } from "../src/intelligence-geography-reconciliation.js";
import { getReportScopes } from "../../shared/regional-intelligence.js";
import { getReportedAreaBounds, readEventLocation } from "../../shared/event-location-policy.js";
import { toPublicEvent } from "../../api/src/public-event-normalizer.js";
import { createIntelFeedHandler } from "../../api/src/routes.events.js";
import { conflictDatabase } from "./fixtures/conflict-database.js";

const now = Date.parse("2026-12-31T02:00:00Z");
const publishedAt = "2026-12-30T12:00:00Z";
const story = (title, index = 0) => ({
    title, summary: title, is_conflict_relevant: true, source_id: "fixture",
    source_name: "Fixture publisher", source_type: "rss", url: `https://example.org/story/${index}`,
    published_at: publishedAt, fetched_at: publishedAt,
});

test("the offline geography package covers every StratOps region with documented precision", () => {
    const index = JSON.parse(gunzipSync(readFileSync(new URL("../data/intelligence-geography.json.gz", import.meta.url))));
    assert.ok(index.cities.length > 170000);
    assert.ok(new Set(index.cities.map(city => city[1])).size >= 240);
    assert.ok(index.divisions.filter(division => division[4]).length > 4500);
    const examples = [
        ["Tampere, Finland", "FI", "europe"], ["Lethbridge, Canada", "CA", "north_america"],
        ["Cotonou, Benin", "BJ", "africa"], ["Suva, Fiji", "FJ", "oceania"],
        ["Cartagena, Colombia", "CO", "south_america"], ["Pokhara, Nepal", "NP", "south_asia"],
        ["Karakol, Kyrgyzstan", "KG", "central_asia"], ["Kobe, Japan", "JP", "east_asia"],
        ["Chernivtsi, Ukraine", "UA", "ukraine"], ["Mafraq, Jordan", "JO", "levant"],
        ["Salalah, Oman", "OM", "middle_east"], ["Belmopan, Belize", "BZ", "latin_america"],
    ];
    for (const [place, country, scope] of examples) {
        const input = story(`An explosion was reported in ${place}`);
        const payload = normalizeConflictItemToEventPayload(input);
        assert.equal(payload.event_eligible, true, place);
        assert.equal(payload.event.country_code, country, place);
        assert.ok(getReportScopes({ country }).scopes.includes(scope), place);
        const location = readEventLocation(payload.event);
        assert.ok(["city", "administrative"].includes(location.level), place);
        if (location.level === "city") assert.equal(payload.event.metadata.event_location.reference.startsWith("https://www.geonames.org/"), true, place);
        else assert.equal(payload.event.lat, null, place);
    }
});

test("the resolver preserves exact provider points, resolves alternate names, and falls back without fabricating points", () => {
    const exact = normalizeEventRowForStorage({ report_type: "notam", title: "Verified airspace notice has a published point",
        occurred_at: publishedAt, event_lat: 43.1, event_lon: 5.7 });
    assert.equal(exact.metadata.event_location.level, "exact");
    assert.equal(exact.lat, 43.1);
    const locality = normalizeConflictItemToEventPayload(story("A disruption was reported in Gdansk, Poland"));
    assert.equal(locality.event.metadata.event_location.level, "city");
    assert.equal(locality.event.metadata.event_location.city, "Gdańsk");
    const administrative = normalizeConflictItemToEventPayload(story("An outage was reported in Jalisco, Mexico"));
    assert.equal(administrative.event.metadata.event_location.level, "administrative");
    assert.equal(administrative.event.lat, null);
    assert.ok(getReportedAreaBounds(readEventLocation(administrative.event)));
    const country = normalizeConflictItemToEventPayload(story("Airstrikes were reported against Kyrgyzstan"));
    assert.equal(country.event.metadata.event_location.level, "country");
    assert.equal(country.event.lat, null);
    for (const title of ["Shelling was reported near Riverview", "A strike occurred at an undisclosed location",
        "Officials in Berlin discussed an attack", "An attack was reported in Paris and Lyon",
        "An explosion was reported in Tampere and Turku, Finland"]) {
        const location = resolveEventLocation(story(title), { conflictIntelligence: true });
        assert.equal(location.mapEligible, false, title);
        assert.equal(location.lat, null, title);
    }
});

test("affected-side demonyms and official country aliases resolve before the gazetteer across regions", () => {
    for (const [title, code] of [
        ['Crews struck a Kyrgyz airfield', 'KG'],
        ['An aircraft attacked South African military facilities', 'ZA'],
        ['Missiles struck a Swedish airbase', 'SE'],
        ['Shelling hit a military facility in the Republic of Cabo Verde', 'CV'],
        ['An aircraft attacked a New Zealand airfield', 'NZ'],
    ]) {
        const { event } = normalizeConflictItemToEventPayload(story(title));
        assert.equal(event.country_code, code, title);
        assert.equal(event.metadata.event_location.level, 'country', title);
        assert.equal(event.lat, null, title);
    }
});

test("structured outage and conflict adapters hand records without coordinates to shared storage", async () => {
    const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
    const names = ["normalizeAcledEvent", "normalizeUcdpEvent", "finalizeNetworkEvent"];
    const adapters = names.map(name => source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^\\}`, "m"))[0]);
    const { normalizeAcledEvent, normalizeUcdpEvent, finalizeNetworkEvent } = runInNewContext(
        `${adapters.join("\n")}\n({ normalizeAcledEvent, normalizeUcdpEvent, finalizeNetworkEvent })`, {
            Date: class extends Date { static now() { return now; } },
            earliestConflictDate: date => date,
            isValidCoordinate,
            lookupLocalCountry,
            normalizeText: text => text,
            uniqueTags: tags => tags,
        });
    const outage = await finalizeNetworkEvent({ title: "An internet outage was confirmed", occurred_at: publishedAt },
        { name: "Fixture Radar" }, { country_code: "FI", report_type: "internet_outage" });
    const unknownOutage = await finalizeNetworkEvent({ title: "An internet outage was confirmed", occurred_at: publishedAt },
        { name: "Fixture Radar" });
    const acled = normalizeAcledEvent({ event_type: "Armed clashes", country: "Finland", event_date: publishedAt, latitude: null }, {});
    const ucdp = normalizeUcdpEvent({ conflict_name: "Armed clashes", country: "Finland", date_start: publishedAt, latitude: null }, {});
    for (const input of [outage, unknownOutage, acled, ucdp]) {
        assert.ok(input);
        const event = normalizeEventRowForStorage(input);
        assert.equal(event.occurred_at, new Date(publishedAt).toISOString());
        assert.equal(event.lat, null);
        assert.equal(event.lon, null);
        assert.equal(event.metadata.event_location.level, input === unknownOutage ? "unresolved" : "country", input.source_name);
    }
});

test("classification, storage and Intel Wire survive unresolved geography and later upgrade the same event", async () => {
    const unknown = story("Drone strikes were reported, but officials withheld the location");
    const resolved = { ...unknown, summary: "The strikes were reported near Cotonou, Benin." };
    const guess = { ...unknown, source_country: "Germany", publisher_country: "Germany" };
    assert.deepEqual(classifyConflictReport(guess), classifyConflictReport(unknown));
    const db = conflictDatabase();
    const first = await upsertConflictFeedItems([unknown], { db, now });
    assert.equal(first.inserted_count, 1);
    assert.equal(first.items[0].raw._event_location.level, "unresolved");
    const stats = await promoteConflictFeedItemsToEvents(first.items, { db, now, logger: {} });
    assert.equal(stats.retained_without_point_count, 1);
    assert.equal(db.tables.events.length, 1);
    const original = db.tables.events[0];
    const id = original.id;
    const time = original.occurred_at;
    assert.equal(original.lat, null);
    assert.equal(toPublicEvent(original).map_eligible, false);
    assert.equal(toPublicEvent(original).location_level, "unresolved");
    assert.equal(toPublicEvent(original).satellite_available, false);

    const { items } = await getIntelFeed(db.tables.conflict_feed_items, db.tables.events);
    assert.equal(items.length, 1);
    assert.equal(items[0].location_level, "unresolved");
    assert.equal(items[0].published_at, publishedAt.replace("Z", ".000Z"));
    const next = await upsertConflictFeedItems([resolved], { db, now });
    assert.ok(next.items[0].raw._geography_resolution.key);
    assert.equal(normalizeConflictFeedItemForStorage(next.items[0]).raw._event_location.city, "Cotonou");
    await promoteConflictFeedItemsToEvents(next.items, { db, now, logger: {} });
    assert.equal(db.tables.events.length, 1);
    assert.equal(db.tables.events[0].id, id);
    assert.equal(db.tables.events[0].occurred_at, time);
    assert.equal(db.tables.events[0].country_code, "BJ");
    assert.equal(db.tables.events[0].metadata.event_location.level, "city");
    assert.equal(toPublicEvent(db.tables.events[0]).map_eligible, true);
    await promoteConflictFeedItemsToEvents(first.items, { db, now, logger: {} });
    assert.equal(db.tables.events[0].metadata.event_location.level, "city");
});

test("the feed keeps unresolved operational events available when the report query fails", async () => {
    const unknown = normalizeConflictItemToEventPayload(story("An explosion was reported at an undisclosed location"));
    const res = await getIntelFeed(null, [{ ...unknown.event, id: "not-on-map" }]);
    assert.equal(res.partial, true);
    assert.equal(res.items[0].id, "not-on-map");
    assert.equal(res.items[0].location_level, "unresolved");
});

test("Intel Wire preserves city and administrative precision without publishing marker coordinates", async () => {
    const city = normalizeConflictFeedItemForStorage(story("An outage was reported in Tampere, Finland", 11));
    const area = normalizeConflictFeedItemForStorage(story("An outage was reported in Jalisco, Mexico", 12));
    const { items } = await getIntelFeed([{ ...city, id: "city" }, { ...area, id: "area" }], []);
    const [cityItem, areaItem] = ["city", "area"].map(id => items.find(item => item.id === id));
    assert.equal(cityItem.location_level, "city");
    assert.equal(cityItem.location_precision, "LOCAL");
    assert.equal(cityItem.lat, undefined);
    assert.equal(areaItem.location_level, "administrative");
    assert.equal(areaItem.location_precision, "REGIONAL");
    assert.equal(areaItem.location_bounds.length, 4);
    assert.equal(areaItem.lat, undefined);
});

test("unresolved events with a common provider URL keep their individual feed entries", async () => {
    const report = story("An outage was reported at an undisclosed location");
    const event = { id: "second-outage", title: "A second communications outage was confirmed", occurred_at: publishedAt,
        category: "network", source_name: "Fixture publisher", source_url: report.url, report_type: "network" };
    const res = await getIntelFeed([{ ...report, id: "first-outage" }], [event]);
    assert.deepEqual(new Set(res.items.map(row => row.id)), new Set(["first-outage", "second-outage"]));
});

test("similar reports with no reliable location retain separate source records", () => {
    const title = "Officials confirmed a communications outage at an undisclosed location";
    const first = { ...story(title, 21), summary: "Service disruption affected residential customers during the morning outage." };
    const second = { ...story(title, 22), summary: "Service disruption affected commercial customers during the morning outage." };
    assert.equal(resolveEventLocation(first, { conflictIntelligence: true }).mapEligible, false);
    assert.equal(dedupeConflictItems([first, second]).length, 2);
    assert.equal(dedupeConflictItems([first, { ...first, url: second.url }]).length, 2);
});

async function getIntelFeed(reports, events) {
    let payload;
    const db = { from(table) {
        const rows = table === "events" ? events : reports;
        const query = Object.fromEntries(["select", "is", "eq", "gt", "lte", "or", "order", "limit", "abortSignal"]
            .map(key => [key, () => query]));
        query.then = (resolve, reject) => Promise.resolve(rows ? { data: rows } : { error: new Error("unavailable") }).then(resolve, reject);
        return query;
    } };
    await createIntelFeedHandler({ getSupabaseClient: () => db, clock: () => now })({ query: {}, get() { return ""; } }, {
        json(value) { payload = value; }, status(code) { assert.fail(String(code)); },
    });
    return payload;
}

test("reconciliation defers a failed database stage until its existing worker backoff expires", async () => {
    const attempts = [];
    const db = {
        from(table) {
            attempts.push(table);
            const query = Object.fromEntries(["select", "is", "eq", "in", "or", "order", "limit", "abortSignal"]
                .map(key => [key, () => query]));
            query.then = (resolve, reject) => Promise.resolve(table === "conflict_feed_items"
                ? { error: { code: "08006" } } : { data: [] }).then(resolve, reject);
            return query;
        },
    };
    const first = await reconcileIntelligenceGeography(db, { now, logger: {} });
    assert.deepEqual(first.failed, ["reports"]);
    const next = await reconcileIntelligenceGeography(db, { now: now + 60_000, logger: {} });
    assert.deepEqual(next.deferred, ["reports"]);
    assert.equal(attempts.filter(table => table === "conflict_feed_items").length, 1);
});

test("a stored report previously rejected for missing geography is recoverable without changing its age", async () => {
    const oldDate = "2026-12-24T12:00:00.000Z";
    const row = { ...story("Shelling was reported near Cotonou, Benin"), id: "legacy", published_at: oldDate,
        lat: null, lon: null, raw: {} };
    const stored = conflictDatabase({ conflict_feed_items: [row] });
    let archivePending = true;
    const db = { from(table) {
        if (table === "conflict_feed_items" && !archivePending) return stored.from(table);
        const query = Object.fromEntries(["select", "is", "eq", "in", "or", "order", "limit", "abortSignal"]
            .map(key => [key, () => query]));
        query.then = (resolve, reject) => {
            const data = table === "conflict_feed_items" ? [row] : [];
            if (table === "conflict_feed_items") archivePending = false;
            return Promise.resolve({ data }).then(resolve, reject);
        };
        return query;
    } };
    const result = await reconcileIntelligenceGeography(db, { now, logger: {} });
    assert.equal(result.reports, 1);
    const [repaired] = stored.tables.conflict_feed_items;
    assert.equal(repaired.published_at, oldDate);
    assert.ok(repaired.raw._geography_version);
    assert.equal(repaired.raw._event_location.city, "Cotonou");
    assert.ok(Number.isFinite(repaired.lat));
    const promotion = await promoteConflictFeedItemsToEvents([repaired], { db: stored, now, logger: {} });
    assert.equal(promotion.promoted_count, 0);
    assert.equal(promotion.rejection_reasons.expired, 1);
});
