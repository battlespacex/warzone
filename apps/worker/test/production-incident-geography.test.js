import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { INCIDENT_GEOGRAPHY_POLICY } from '../../shared/event-location-policy.js';
import { productionIncidentEvidence } from './fixtures/production-incident-geography-evidence.js';
import { toPublicEvent, toPublicMapEvent } from '../../api/src/public-event-normalizer.js';
import { consolidateSyndicatedItems } from '../../api/src/public-event-quality.js';
import { retainReportedConflictMapEvent } from '../../shared/map-event-policy.js';
import { resolveDisplayCoordinates } from '../../../dev/assets/js/warzone-location-resolver.js';
import { aggregateEventQuality } from '../src/event-quality.js';
import { classifyConflictReport, normalizeEventRowForStorage } from '../src/intelligence-normalizer.js';
import { reconcileIntelligenceGeography } from '../src/intelligence-geography-reconciliation.js';

const input = process.env.STRATOPS_PRODUCTION_GEO_EXPORT;
const now = Date.parse('2026-12-30T09:02:00Z');
const parse = value => !value || value === 'null' ? null : JSON.parse(value);
const clean = value => value === 'null' ? null : value;
const format = (category, country, precision, eligible) => [category, country || '—', precision, eligible ? 'yes' : 'no'].join(' / ');

test('the complete 23-row production export replays through storage, reconciliation and public delivery', { skip: !input }, async () => {
    const original = JSON.parse(readFileSync(input, 'utf8').replace(/^\uFEFF/, ''));
    const notes = productionIncidentEvidence;
    assert.equal(original.length, notes.length);
    assert.equal(new Set(original.map(row => row.id)).size, 23);
    assert.equal(original.filter(row => !clean(row.country_code)).length, 18);
    assert.equal(original.filter(row => row.category === 'military').length, 15);
    assert.deepEqual(original.map(row => clean(row.country_code)).filter(Boolean).sort(), ['CU', 'HT', 'IR', 'IR', 'TR']);
    const rows = original.map(row => ({ ...row, lat: parse(row.lat), lon: parse(row.lon), country_code: clean(row.country_code),
        metadata: { event_location: parse(row.event_location), normalization: parse(row.normalization), cyber_relevance: parse(row.cyber_relevance) } }));
    const reviewed = [];
    const lines = [];
    let headlineMarkers = 0;
    for (const [index, row] of rows.entries()) {
        const note = notes[index];
        assert.equal(row.source_name, note.source, `CSV row ${index + 1}`);
        const message = `${index + 1} ${row.title}`;
        const headline = normalizeEventRowForStorage(row);
        const item = { ...row, summary: note.summary || undefined };
        const after = normalizeEventRowForStorage(item);
        assert.ok(!headline.country_code || headline.country_code === 'CU', message);
        assert.equal(after.id, row.id, message);
        assert.equal(Date.parse(after.occurred_at), Date.parse(row.occurred_at), message);
        assert.equal(after.source_name, row.source_name, message);
        assert.equal(after.metadata.event_location.policy_version, INCIDENT_GEOGRAPHY_POLICY, message);
        const level = after.metadata.event_location.level;
        const projected = toPublicMapEvent(after);
        const marker = projected.map_eligible;
        const display = resolveDisplayCoordinates(projected);
        assert.equal(Number.isFinite(display.lat) && Number.isFinite(display.lon), marker, message);
        assert.equal(level, note.level, message);
        assert.equal(marker, note.level !== 'unresolved', message);
        assert.equal(after.country_code, note.level === 'unresolved' ? null : 'CU', message);
        assert.equal(after.category, note.category, message);
        if (level === 'city') {
            assert.equal(after.metadata.event_location.city, 'Havana', message);
            assert.equal(projected.location_precision, 'LOCAL', message);
        }
        else {
            assert.deepEqual([after.lat, after.lon], [null, null], message);
            if (level === 'country') {
                assert.equal(projected.location_precision, 'REGIONAL', message);
                assert.ok(projected.display_anchor, message);
                assert.equal(projected.satellite_available ?? false, false, message);
            }
        }
        const classification = classifyConflictReport(item);
        assert.equal(classification.disposition, note.disposition, message);
        const before = format(row.category, row.country_code, row.metadata.event_location.level, row.metadata.normalization.map_eligible);
        const headlineResult = format(headline.category, headline.country_code, headline.metadata.event_location.level, toPublicMapEvent(headline).map_eligible);
        headlineMarkers += Number(toPublicMapEvent(headline).map_eligible);
        const afterResult = format(after.category, after.country_code, level, marker);
        lines.push(`| ${index + 1} | ${row.source_name} | ${before} | ${headlineResult} | ${afterResult} | ${note.review} |`);
        reviewed.push(after);
    }

    const writes = new Map();
    const db = { from(table) {
        let id, patch;
        const chain = Object.fromEntries(['select', 'or', 'order', 'limit', 'abortSignal'].map(key => [key, () => chain]));
        chain.eq = (key, value) => { if (key === 'id') id = value; return chain; };
        chain.update = value => { patch = value; return chain; };
        chain.then = resolve => {
            if (patch) writes.set(id, patch);
            resolve({ data: table === 'events' && !patch ? rows.map((row, index) => ({ ...row, summary: notes[index].summary })) : [] });
        };
        return chain;
    } };
    const preview = await reconcileIntelligenceGeography(db, { now, dryRun: true });
    assert.equal(preview.events, rows.length);
    assert.equal(writes.size, 0);
    const applied = await reconcileIntelligenceGeography(db, { now });
    assert.deepEqual(applied.failed, []);
    assert.equal(writes.size, rows.length);
    for (const row of reviewed) {
        const patch = writes.get(row.id);
        assert.equal(patch.category, row.category);
        assert.equal(patch.country_code, row.country_code);
        assert.equal(patch.lat, row.lat);
        assert.equal(patch.lon, row.lon);
        for (const key of ['id', 'occurred_at', 'source_name', 'source_url']) assert.equal(Object.hasOwn(patch, key), false);
    }
    for (const event of reviewed.slice(4, 6).map(toPublicEvent)) {
        assert.equal(event.location_level, 'country');
        assert.equal(event.event_country, 'Cuba');
        assert.equal(event.map_eligible, false);
    }
    const editions = reviewed.slice(16, 19);
    assert.equal(consolidateSyndicatedItems(editions).length, 1);
    const quality = aggregateEventQuality(editions);
    assert.equal(quality.raw_report_count, 3);
    assert.equal(quality.independent_source_family_count, 1);
    // The CSV does not export report_type. Use the news delivery path for this window check.
    assert.equal(reviewed.some(event => retainReportedConflictMapEvent({ ...event, report_type: 'news' }, now + 72 * 3600_000)), false);

    if (process.env.STRATOPS_PRODUCTION_GEO_TABLE) {
        const beforeMarkers = rows.filter(row => row.metadata.normalization.map_eligible).length;
        const afterMarkers = reviewed.filter(row => toPublicMapEvent(row).map_eligible).length;
        const withoutLocation = reviewed.filter(row => row.metadata.event_location.level === 'unresolved').length;
        writeFileSync(process.env.STRATOPS_PRODUCTION_GEO_TABLE, [
            '# Incident-v4 production export comparison', '',
            'Each cell shows category / country / precision / marker eligibility. The before column records the stored flag. The CSV-only replay uses the original headlines and metadata. Source-backed replay adds only the reviewed evidence notes documented with the test.', '',
            `All ${rows.length} original event IDs were retained. Marker eligibility was ${beforeMarkers} stored rows, ${headlineMarkers} in the CSV-only replay and ${afterMarkers} with source notes. ${withoutLocation} rows had no defensible incident location after review.`, '',
            'The CSV is an events export without source URLs or underlying report IDs. It cannot establish a complete production article funnel, distinct incident count or browser-rendered count. The separate correlation tests exercise incidence identity, syndicated editions and late enrichment.', '',
            '| CSV row | Source | Before | CSV-only | With retrieved source evidence | Evidence review |',
            '| ---: | --- | --- | --- | --- | --- |', ...lines, '',
        ].join('\n'));
    }
});
