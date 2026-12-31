import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyReportedStrike } from '../../shared/incident-classification.js';
import { toPublicIntelWireItem } from '../../api/src/intel-source-sanitizer.js';
import { toPublicEvent, toPublicMapEvent } from '../../api/src/public-event-normalizer.js';
import { classifyEventDomain } from '../../../dev/assets/js/warzone-event-cluster-model.js';
import { classifyEventReplay } from '../../../dev/assets/js/warzone-event-replay-policy.js';
import { getPlatformCategoryLabel } from '../../../dev/assets/js/warzone-taxonomy.js';
import { classifyConflictReport, normalizeConflictFeedItemForStorage, normalizeEventRowForStorage } from '../src/intelligence-normalizer.js';
import { repairIncidentBySource } from '../src/intelligence-geography-reconciliation.js';
import { upsertConflictFeedItems } from '../src/conflict-supabase-writer.js';

const now = Date.parse('2026-12-31T00:00:00Z');
const article = {
    id: '549c2461-5e7b-4223-920f-b76599227835',
    title: 'Air Force F-35s Lead Bombing of Cuba Drone Site',
    summary: 'Aircraft dropped bombs on targets at the Havana Port. Officials discussed the attack at a press conference in Florida. They identified a potential threat to critical infrastructure in Florida. The site stored drones and missiles.',
    source_url: 'https://www.airandspaceforces.com/us-strikes-cuba-drone-site/',
    source_name: 'Air & Space Forces Magazine', report_type: 'news', category: 'air_activity',
    occurred_at: '2026-12-28T19:24:12Z', weapon_type: 'drone', subcategory: 'drone',
    lat: 21.52536, lon: -78.2258, location_label: 'Florida, Cuba', country_code: 'CU',
    metadata: { event_location: { city: 'Florida', country: 'Cuba', precision: 'LOCAL', policy_version: 'incident-v4', method: 'text_city' } },
};

test('a threatened namesake and briefing venue cannot displace the affected site or decide the attack method', async () => {
    const event = normalizeEventRowForStorage(article);
    assert.equal(event.country_code, 'CU');
    assert.equal(event.metadata.event_location.city, 'Havana');
    assert.equal(event.metadata.event_location.precision, 'LOCAL');
    assert.notEqual(event.lat, article.lat);
    assert.equal(event.category, 'strike');
    assert.equal(event.weapon_type, 'air strike');

    const detail = toPublicEvent(event);
    const marker = toPublicMapEvent(event);
    const item = toPublicIntelWireItem(normalizeConflictFeedItemForStorage({ ...article, url: article.source_url,
        published_at: article.occurred_at, raw: { allowPublicUrl: true } }));
    for (const surface of [detail, marker, item]) {
        assert.equal(surface.category, 'strike');
        assert.equal(surface.incident_classification.method, 'airstrike');
        assert.equal(getPlatformCategoryLabel(surface, { surface: 'popup' }), 'Air-delivered strike');
    }
    for (const surface of [detail, item]) assert.equal(classifyEventReplay(surface, now).animationKind, 'airstrike');
    assert.equal(classifyEventDomain(marker), 'AIR');
    const originalGlobals = { window: globalThis.window, __STRATOPS_DEV_TOOLS__: globalThis.__STRATOPS_DEV_TOOLS__ };
    try {
        globalThis.window ||= {};
        globalThis.__STRATOPS_DEV_TOOLS__ = false;
        const { getEventLayerId } = await import('../../../dev/assets/js/warzone-layers.js');
        assert.equal(getEventLayerId(marker), 'airstrikes');
    } finally {
        for (const [key, value] of Object.entries(originalGlobals)) {
            if (value === undefined) delete globalThis[key];
            else globalThis[key] = value;
        }
    }
    assert.equal(classifyEventReplay(detail, now).available, true);
    assert.equal(classifyEventReplay(item, now).available, true);
});

test('country-only evidence leaves the incident coordinate unknown', () => {
    const event = normalizeEventRowForStorage({ ...article,
        summary: 'Officials discussed the attack at a press conference in Florida. Cuba drone stockpiles were described as a potential threat to critical infrastructure in Florida.' });
    assert.equal(event.country_code, 'CU');
    assert.equal(event.metadata.event_location.level, 'country');
    assert.equal(event.lat, null);
    assert.equal(event.lon, null);
    assert.equal(classifyEventReplay(toPublicEvent(event), now).available, false);
});

test('supported methods, including missile variants, choose the existing matching illustration', () => {
    const cases = [
        ['Drones struck a depot near the town', 'drone', 'drone'],
        ['One-way attack drones hit a depot', 'kamikaze', 'kamikaze'],
        ['Missiles hit a depot after nightfall', 'missile', 'missile'],
        ['Ballistic missiles struck a depot', 'ballistic', 'missile'],
        ['Cruise missiles struck a depot', 'cruise', 'cruise'],
        ['Supersonic missiles struck a depot', 'supersonic', 'missile'],
        ['Subsonic missiles struck a depot', 'subsonic', 'missile'],
        ['Hypersonic missiles struck a depot', 'hypersonic', 'missile'],
        ['Warplanes bombed a drone base', 'airstrike', 'airstrike'],
        ['Air-delivered strike hit a depot', 'airstrike', 'airstrike'],
    ];
    for (const [title, method, animationKind] of cases) {
        assert.equal(classifyReportedStrike({ title })?.method, method, title);
        const replay = classifyEventReplay({ ...article, title, summary: '', category: 'strike',
            reportedPosition: { lat: 23.1, lon: -82.3 } }, now);
        assert.equal(replay.animationKind, animationKind, title);
        assert.match(replay.classification, /no verified impact point or flight path/i);
    }
});

test('target mentions, commentary, hypothetical launches and disputed strikes cannot start playback', () => {
    for (const title of ['Army unveils a new cruise missile', 'Could fighter jets bomb the drone site?',
        'Government condemns missile strike', 'Drone intercepted near the harbor', 'Engineers launched a missile during the test',
        'Attack destroys a drone facility', 'Unknown explosion at a missile depot', 'Aircraft carried out a reconnaissance flight']) {
        assert.equal(classifyEventReplay({ ...article, title, summary: '', reportedPosition: { lat: 23.1, lon: -82.3 } }, now).animationKind, null, title);
    }
    assert.equal(classifyEventReplay({ ...article, verification_state: 'DISPUTED' }, now).animationKind, null);
    assert.equal(classifyConflictReport({ ...article, raw: { _context_only: true } }).incidentClassification, null);
    assert.equal(classifyConflictReport({ ...article, title: 'Missiles struck the depot', summary: '' }).weaponType, 'missile');
});

test('single-incident repair previews then patches only the matched event and its retained source', async () => {
    const other = { ...article, id: '20000000-0000-0000-0000-000000000000' };
    const report = { ...article, id: 'source-row', url: article.source_url, published_at: article.occurred_at,
        raw: { allowPublicUrl: true, retained_media: true } };
    const rows = { events: [article, other].map(row => structuredClone(row)), conflict_feed_items: [report] };
    const touched = [];
    const db = { from(table) {
        let selected = rows[table], patch;
        const query = {
            select() { return query; },
            eq(key, value) { selected = selected.filter(row => row[key] === value); return query; },
            is(key, value) { return query.eq(key, value); },
            limit(limit) { selected = selected.slice(0, limit); return query; },
            update(value) { patch = value; return query; },
            abortSignal() {
                if (patch) for (const row of selected) {
                    touched.push(row.id);
                    Object.assign(row, patch);
                }
                return { data: selected, error: null };
            },
        };
        return query;
    } };
    const argumentsForRepair = { eventId: article.id, sourceUrl: article.source_url, sourceEvidence: article.summary };
    const preview = await repairIncidentBySource(db, argumentsForRepair);
    assert.deepEqual(touched, []);
    assert.deepEqual(preview.after, { category: 'strike', method: 'air strike', location: 'Havana, Cuba', level: 'city' });
    await repairIncidentBySource(db, { ...argumentsForRepair, apply: true });
    assert.deepEqual(touched.sort(), [article.id, report.id].sort());
    assert.equal(rows.events[0].occurred_at, article.occurred_at);
    assert.equal(rows.events[0].source_url, article.source_url);
    assert.equal(rows.events[1].location_label, 'Florida, Cuba');
    assert.equal(rows.conflict_feed_items[0].raw.retained_media, true);

    const shortened = { ...report, raw: {}, summary: 'The military briefed reporters in Florida.' };
    const feedWriter = { from() { return {
        select() { return this; },
        in: async () => ({ data: rows.conflict_feed_items }),
        upsert: updates => ({ select: async () => ({ data: updates }) }),
    }; } };
    const refreshed = await upsertConflictFeedItems([shortened], { db: feedWriter, now });
    assert.equal(refreshed.ok, true);
    assert.equal(refreshed.items[0].raw._event_location.city, 'Havana');
    assert.equal(refreshed.items[0].raw._incident_classification.method, 'airstrike');
});
