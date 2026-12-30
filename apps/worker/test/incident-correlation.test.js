import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConflictItemToEventPayload } from '../src/intelligence-normalizer.js';
import { promoteConflictFeedItemsToEvents } from '../src/conflict-event-promoter.js';
import { toPublicEvent, toPublicMapEvent } from '../../api/src/public-event-normalizer.js';
import { getEventDisplayAnchor, hasTrustedMapCoordinates, matchesObservationCentre } from '../../shared/event-location-policy.js';
import { resolveDisplayCoordinates } from '../../../dev/assets/js/warzone-location-resolver.js';
import { conflictDatabase } from './fixtures/conflict-database.js';
import { buildEnrichedItem } from '../src/conflict-media-enricher.js';
import { buildSpatialEventClusters } from '../../../dev/assets/js/warzone-event-cluster-model.js';

const now = Date.parse('2026-12-30T21:00:00Z');
const published = '2026-12-30T19:00:00Z';
const occurred = '2026-12-30T17:00:00Z';
const report = (id, fields) => ({ url: `https://${id.toLowerCase().replaceAll(' ', '-')}.example/article`, source_name: id,
    source_type: 'rss', published_at: published, is_conflict_relevant: true, ...fields });

test('named sites and an explicit occurrence time correlate substantive updates without joining nearby attacks', async () => {
    const db = conflictDatabase();
    const first = report('First source', { title: 'Shelling reported in Kharkiv, Ukraine',
        occurred_at: occurred, summary: 'Shelling struck the North Terminal in Kharkiv, Ukraine. Firefighters brought the fire under control.' });
    const later = report('Second source', { title: 'Emergency crews evacuated nearby homes after the terminal attack',
        occurred_at: occurred, summary: 'Shelling hit the North Terminal in Kharkiv, Ukraine. Emergency crews evacuated residents and repaired damaged power lines.' });
    const separate = report('Third source', { title: 'Shelling reported in Kharkiv, Ukraine',
        occurred_at: occurred, summary: 'Shelling struck the South Terminal in Kharkiv, Ukraine.' });
    assert.equal((await promoteConflictFeedItemsToEvents([first], { db, now })).promoted_count, 1);
    const originalId = db.tables.events[0].id;
    const updated = await promoteConflictFeedItemsToEvents([later, separate], { db, now });
    assert.equal(updated.merged_count, 1);
    assert.equal(updated.promoted_count, 1);
    const [event] = db.tables.events;
    assert.equal(event.id, originalId);
    assert.equal(Date.parse(event.occurred_at), Date.parse(occurred));
    assert.match(event.summary, /fire under control/);
    assert.match(event.summary, /Second source reports:.*evacuated residents/);
    assert.equal(event.metadata.event_quality.source_provenance.length, 2);
    assert.equal((await promoteConflictFeedItemsToEvents([later], { db, now })).updated_count, 0);
});

test('distinct reported incidents in an article keep separate stable events and the same source URL', async () => {
    const db = conflictDatabase();
    const article = report('Regional news', { title: 'Military and security briefing',
        summary: 'Shelling damaged buildings in Cotonou, Benin. Separately, an explosion damaged a military facility in Accra, Ghana.' });
    assert.equal((await promoteConflictFeedItemsToEvents([article], { db, now })).promoted_count, 2);
    assert.deepEqual(db.tables.events.map(event => event.country_code), ['BJ', 'GH']);
    assert.ok(db.tables.events.every(event => event.source_url === article.url));
    assert.equal(new Set(db.tables.events.map(event => event.dedupe_key)).size, 2);
    assert.equal((await promoteConflictFeedItemsToEvents([article], { db, now })).promoted_count, 0);
    assert.equal(db.tables.events.length, 2);
});

test('area representations use the original map path with null incident coordinates and no imagery evidence', () => {
    for (const [title, level] of [['Shelling was reported in Saudi Arabia', 'country'],
        ['An explosion was reported in Jalisco, Mexico', 'administrative']]) {
        const { event } = normalizeConflictItemToEventPayload(report('Sri Lankan publisher', { title, source_country: 'Sri Lanka' }));
        assert.deepEqual([event.lat, event.lon], [null, null]);
        const detail = toPublicEvent(event);
        const map = toPublicMapEvent(event);
        assert.deepEqual([detail.lat, detail.lon], [null, null]);
        assert.equal(map.location_level, level);
        assert.equal(map.location_precision, 'REGIONAL');
        assert.equal(map.map_eligible, true);
        assert.deepEqual(getEventDisplayAnchor(map), map.display_anchor);
        assert.equal(resolveDisplayCoordinates(map).reason, 'reported_area_anchor');
        assert.equal(hasTrustedMapCoordinates(map), false);
        assert.equal(matchesObservationCentre(map, { centre_latitude: map.lat, centre_longitude: map.lon }), false);
        const [cluster] = buildSpatialEventClusters([{ id: title, ...map }], { nowMs: now });
        assert.equal(cluster.actual_event_count, 1);
    }
});

test('mixed geography versions keep validated city records eligible and exclude conflicting coordinates', () => {
    const { event } = normalizeConflictItemToEventPayload(report('Sri Lankan publisher', {
        title: 'Shelling damaged buildings in Riyadh, Saudi Arabia', source_country: 'Sri Lanka' }));
    for (const policy of ['incident-v2', 'incident-v3', 'incident-v9']) {
        const row = structuredClone(event);
        row.metadata.event_location.policy_version = policy;
        const projected = toPublicMapEvent(row);
        assert.equal(projected.map_eligible, true);
        assert.equal(resolveDisplayCoordinates(projected).lat, row.lat);
        assert.equal(toPublicMapEvent({ ...row, country_code: 'LK' }).map_eligible, false);
    }
});

test('public article body contributes evidence behind a generic headline and restricted pages stay withheld', () => {
    const item = report('Regional news', { title: 'Morning military briefing', summary: 'News updates.' });
    const enriched = buildEnrichedItem(item, '<article><p>Artillery shelling damaged buildings in Tampere, Finland.</p></article>');
    const result = normalizeConflictItemToEventPayload(enriched);
    assert.equal(result.event_eligible, true);
    assert.equal(result.event.country_code, 'FI');
    const restricted = buildEnrichedItem(item, '<script type="application/ld+json">{"isAccessibleForFree":false}</script><article>Shelling damaged buildings.</article>');
    assert.equal(restricted.raw.full_content, undefined);
});
