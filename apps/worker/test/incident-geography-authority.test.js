import assert from 'node:assert/strict';
import test from 'node:test';
import { INCIDENT_GEOGRAPHY_POLICY, matchesObservationCentre, shareIncidentGeography } from '../../shared/event-location-policy.js';
import { normalizeConflictFeedItemForStorage, normalizeEventRowForStorage } from '../src/intelligence-normalizer.js';
import { toPublicEvent, toPublicMapEvent } from '../../api/src/public-event-normalizer.js';
import { toPublicIntelWireItem } from '../../api/src/intel-source-sanitizer.js';
import { resolveDisplayCoordinates } from '../../../dev/assets/js/warzone-location-resolver.js';
import { reconcileIntelligenceGeography } from '../src/intelligence-geography-reconciliation.js';
import { summarizeRegionalIntelligence } from '../../api/src/regional-intelligence-summary.js';
import { enrichConflictItem } from '../src/conflict-filter.js';

const date = '2026-12-30T09:00:00Z';
const evidence = (title, summary, extra = {}) => ({
    id: 'unchanged-id', report_type: 'news', occurred_at: date, published_at: date,
    title, summary, is_conflict_relevant: true, source_url: 'https://example.org/article',
    url: 'https://example.org/article', source_country: 'United States', country_code: 'US', ...extra,
});

test('Kyiv and Havana incident evidence replaces the legacy publisher coordinates across storage, API and renderer', () => {
    for (const [place, city, code, publisherCity, lat, lon] of [
        ['Kyiv, Ukraine', 'Kyiv', 'UA', 'Decatur', 33.77, -84.30],
        ['Havana, Cuba', 'Havana', 'CU', 'Washington, DC', 38.90, -77.04],
    ]) {
        const input = evidence(`${publisherCity} — Officials confirm attacks on ${place}`,
            `The attacks damaged buildings in ${place}. The outlet is headquartered in the United States.`, {
                lat, lon, location_label: `${publisherCity}, United States`, publication_location: publisherCity,
                metadata: { event_location: { method: 'text_city', precision: 'LOCAL', country: 'United States', city: publisherCity } },
                raw: { publisher_lat: lat, publisher_lon: lon, mentioned_locations: ['United States', place] },
            });
        const healed = normalizeEventRowForStorage(input);
        assert.equal(healed.id, input.id);
        assert.equal(Date.parse(healed.occurred_at), Date.parse(date));
        assert.equal(healed.source_url, input.source_url);
        assert.equal(healed.country_code, code);
        assert.equal(healed.metadata.event_location.city, city);
        assert.equal(healed.metadata.normalization.publication_location, publisherCity);
        assert.equal(healed.metadata.event_location.policy_version, INCIDENT_GEOGRAPHY_POLICY);
        const wire = toPublicIntelWireItem(normalizeConflictFeedItemForStorage(input));
        assert.ok(wire.location.startsWith(city));
        const map = toPublicMapEvent(healed);
        assert.equal(map.map_eligible, true);
        assert.equal(resolveDisplayCoordinates(map).lat, map.lat);
        assert.equal(toPublicEvent(input).map_eligible, false);
        assert.equal(matchesObservationCentre(healed, { centre_latitude: lat, centre_longitude: lon }), false);
        assert.equal(matchesObservationCentre(healed, { centre_latitude: healed.lat, centre_longitude: healed.lon }), true);
    }
});

test('actors, datelines and coverage mentions do not resolve an incident and cross-border groupings stay separate', () => {
    for (const input of [
        evidence('An attack was reported at an undisclosed location', 'A publisher based in Washington commented about Ukraine.'),
        evidence('An explosion was reported near Riverview', 'The reporting organization operates from London.'),
        evidence('Officials discussed possible attacks on Kyiv, Ukraine', 'The meeting took place in Washington.'),
        evidence('Missile attacks were reported in Tampere, Finland and Turku, Finland', 'The report describes multiple incidents.'),
    ]) {
        const normalized = normalizeEventRowForStorage(input);
        assert.equal(normalized.lat, null, input.title);
        assert.equal(toPublicEvent(normalized).map_eligible, false);
    }
    assert.equal(shareIncidentGeography({ country_code: 'UA' }, { country_code: 'US' }), false);
    assert.equal(shareIncidentGeography({ event_country: 'Canada', event_region: 'Ontario' },
        { event_country: 'Canada', event_region: 'Quebec' }), false);
});

test('existing misplaced rows are repaired in place and dry runs do not write', async () => {
    const source = evidence('Russian missiles struck Kyiv, Ukraine', 'The strike damaged buildings in Kyiv, Ukraine.');
    const original = { ...source, lat: 33.77, lon: -84.30, country: 'United States', location_label: 'Decatur' };
    const writes = [];
    const db = { from(table) {
        let patch;
        const chain = Object.fromEntries(['select', 'or', 'eq', 'order', 'limit', 'abortSignal'].map(key => [key, () => chain]));
        chain.update = value => { patch = value; return chain; };
        chain.then = (resolve, reject) => {
            if (patch) writes.push({ table, patch });
            return Promise.resolve({ data: patch ? [] : [original] }).then(resolve, reject);
        };
        return chain;
    } };
    assert.equal((await reconcileIntelligenceGeography(db, { now: Date.parse(date), dryRun: true })).events, 1);
    assert.deepEqual(writes, []);
    const result = await reconcileIntelligenceGeography(db, { now: Date.parse(date) });
    assert.deepEqual(result.failed, []);
    assert.equal(writes[0].patch.country, 'Ukraine');
    assert.equal(writes[1].patch.country_code, 'UA');
    for (const { patch } of writes) for (const field of ['id', 'source_url', 'url', 'published_at', 'occurred_at', 'fetched_at']) {
        assert.equal(Object.hasOwn(patch, field), false, field);
    }
});

test('single-source maritime and missile reports survive incidental cyber references at broad precision', () => {
    const examples = [
        evidence('A tanker was boarded off the coast of Cuba', 'The incident occurred off the coast of Cuba. Cyberattacks were discussed separately.',
            { id: 'maritime-example', category: 'maritime', country: 'United States', region: 'Washington DC' }),
        evidence('Missiles were launched in Cuba as officials investigate a separate cyberattack', 'Missiles were launched in Cuba.',
            { id: 'missile-example', category: 'missile', country: 'United States', region: 'Washington DC' }),
        evidence('A convoy was attacked in Kyiv Oblast, Ukraine', '', { id: 'administrative-example', category: 'military' }),
        evidence('A missile was launched from an undisclosed location', 'Officials in Washington commented.', { id: 'unresolved-example', category: 'missile' }),
        evidence('CISA flags CVE-2026-1234 in a commercial router', '', { id: 'cyber-example', category: 'cyber' }),
    ];
    const now = Date.parse(date) + 25 * 3600_000;
    const rows = examples.map(item => normalizeConflictFeedItemForStorage(enrichConflictItem(item)));
    const eventOnly = normalizeEventRowForStorage(evidence('A convoy was ambushed in Pakistan', '', {
        id: 'event-only', category: 'ground_activity', metadata: { event_quality: { corroboration_state: 'UNVERIFIED' } },
    }));
    const summary = summarizeRegionalIntelligence(rows.map(row => ({ ...row, location_level: row.raw._event_location.level })), now);
    assert.equal(summary[72].latin_america.countryLevel, 2);
    assert.equal(summary[72].europe.regionLevel, 1);
    assert.equal(summary[24].latin_america, undefined);
    assert.equal(summary[72].north_america, undefined);
    assert.ok(rows.slice(0, 2).map(row => toPublicIntelWireItem(row)).every(item => item.location_level === 'country' && item.raw_report_count === 1));
    const detail = toPublicEvent(eventOnly);
    assert.equal(detail.location_level, 'country');
    assert.equal(detail.map_eligible, false);
    assert.equal(detail.verification_state, 'UNVERIFIED');
    assert.equal(toPublicIntelWireItem(rows[3]).location_level, 'unresolved');
    assert.ok(rows.slice(0, 4).every(row => row.lat === null && row.lon === null));
    assert.equal(rows[4].is_conflict_relevant, false);
});

test('recovery reactivates a physical report in place and leaves a civilian cyber advisory suppressed', async () => {
    const stamp = { version: 1, verdict: 'irrelevant' };
    const old = evidence('U.S. aircraft strike facilities in Havana, Cuba amid separate reports of a cyberattack', 'The airstrikes were reported in Havana, Cuba.', {
        id: 'suppressed', category: 'cyber', country: 'United States', region: 'Washington DC',
        is_conflict_relevant: false, raw: { cyber_relevance: stamp },
    });
    const advisory = { ...old, id: 'advisory', title: 'CISA adds CVE-2026-9876 affecting consumer routers' };
    assert.equal(toPublicIntelWireItem({ ...old, raw: { ...old.raw, _event_location: {
        country: 'United States', level: 'country', method: 'text_country_context',
    } } }).location_level, 'unresolved');
    const writes = new Map();
    const db = { from(table) {
        let patch, id;
        const chain = Object.fromEntries(['select', 'or', 'order', 'limit', 'abortSignal'].map(key => [key, () => chain]));
        chain.eq = (key, value) => { if (key === 'id') id = value; return chain; };
        chain.update = value => { patch = value; return chain; };
        chain.then = resolve => {
            if (patch) writes.set(id, patch);
            resolve({ data: table === 'conflict_feed_items' && !patch ? [old, advisory] : [] });
        };
        return chain;
    } };
    const result = await reconcileIntelligenceGeography(db, { now: Date.parse(date) });
    assert.deepEqual(result.failed, []);
    assert.equal(result.recovered, 1);
    const restored = writes.get('suppressed');
    assert.equal(restored.is_conflict_relevant, true);
    assert.equal(restored.category, 'strike');
    assert.equal(restored.country, 'Cuba');
    assert.notEqual(restored.region, 'Washington DC');
    for (const field of ['id', 'url', 'published_at', 'fetched_at']) assert.equal(Object.hasOwn(restored, field), false);
    assert.notEqual(writes.get('advisory').is_conflict_relevant, true);
});
