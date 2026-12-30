import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyCyberRelevance, cyberIsPublishable, filterCyberEvent } from '../../shared/cyber-relevance.js';
import { toPublicStatusSignal } from '../../shared/status-signal-policy.js';
import { enrichStatusItem } from '../src/status-filter.js';
import { normalizeConflictFeedItemForStorage, normalizeEventRowForStorage } from '../src/intelligence-normalizer.js';
import { prepareStatusItemForDb } from '../src/status-supabase-writer.js';
import { reviewCyberIntelligence } from '../src/cyber-reclassification.js';
import { summarizeRegionalIntelligence } from '../../api/src/regional-intelligence-summary.js';

const now = Date.parse('2026-12-30T12:00:00Z');
const publishedAt = '2026-12-30T08:00:00Z';
const report = (title, summary = 'An independent published report.', extra = {}) => ({
    title, summary, category: 'cyber', occurred_at: publishedAt, published_at: publishedAt, fetched_at: publishedAt,
    source_id: 'arbitrary-provider', source_name: 'Publisher', url: 'https://example.org/cyber/report',
    source_url: 'https://example.org/cyber/report', is_status_relevant: true, is_conflict_relevant: true,
    country: 'United States', country_code: 'US', lat: 38.8977, lon: -77.0365, location_label: 'Washington, DC', ...extra,
});

test('relevance uses state attribution, documented strategic impact or affected systems across providers', () => {
    const cases = [
        ['State-backed actors conducted cyber espionage against regional institutions', '', true],
        ['Ransomware disrupted electricity grid in Norway', '', true],
        ['A cyber intrusion compromised satellite control', '', true],
        ['A ransomware operation targeted defence contractors', '', true],
        ['Digital sabotage linked to the war disrupted service', '', true],
        ['An advisory documents CVE-2026-42001', 'The vulnerability affects air traffic control in Australia', true],
        ['High CVSS CISA KEV advisory for commercial email software', 'A security patch is available', false],
        ['A CVE could expose military communications', '', false],
        ['Defence agency published ransomware guidance for retailers', '', false],
        ['Ransomware hit a furniture retailer', '', false],
        ['A communications vendor disclosed a corporate data breach', '', false],
        ['Unconfirmed cyber attack targeted the power grid', '', false],
    ];
    for (const [title, summary, expected] of cases) {
        for (const source of ['agency-publisher', 'rss-publisher', 'future-provider']) {
            const row = report(title, summary, { source_id: source });
            assert.equal(cyberIsPublishable(row), expected, title);
            assert.equal(Boolean(normalizeEventRowForStorage(row)), expected, title);
            assert.equal(normalizeConflictFeedItemForStorage(row).is_conflict_relevant, expected, title);
            assert.equal(enrichStatusItem(row).is_status_relevant, expected, title);
            assert.equal(prepareStatusItemForDb(row).is_status_relevant, expected, title);
        }
    }
    assert.equal(classifyCyberRelevance(report('State-backed actors conducted cyber espionage', '', { category: 'general' })).verdict, 'relevant');
    assert.equal(cyberIsPublishable(report('Internet outage', 'Independent availability measurement', {
        raw: { status_signal: { domain: 'cyber', kind: 'internet_outage' } },
    })), true);
});

test('accepted reports qualify for the Cyber panel with unresolved geography, without false regional counts or points', () => {
    const unknown = report('State-sponsored cyber espionage targeted contractor records');
    const known = report('Ransomware disrupted the power grid in Norway');
    const generic = report('A ransomware attack hit a retailer', 'Routine recovery');
    const projected = filterCyberEvent(known);
    assert.equal(projected.metadata.event_location.country, 'Norway');
    assert.equal(projected.metadata.event_location.level, 'country');
    assert.equal(projected.lat, null);
    assert.equal(filterCyberEvent(unknown).country_code, null);
    assert.equal(toPublicStatusSignal(unknown, now).country, null);
    assert.equal(toPublicStatusSignal(generic, now), null);
    assert.equal(toPublicStatusSignal(known, now).country, 'Norway');
    assert.equal(summarizeRegionalIntelligence([unknown, known, generic], now)[24].global.reports, 2);
});

test('the worker reclassifies stored rows in place and clears old generic alerts', async () => {
    const rejected = report('CISA lists a commercial CVE-2026-42002', 'Routine commercial update', { id: 'legacy', alert_key: 'old-alert' });
    const valid = report('Ransomware disrupted the power grid in Norway', undefined, { id: 'retained' });
    const updates = [];
    const db = { from(table) {
        let update;
        const chain = Object.fromEntries(['select', 'or', 'order', 'limit', 'abortSignal', 'eq', 'gte'].map(key => [key, () => chain]));
        chain.update = patch => { update = patch; return chain; };
        chain.then = (resolve, reject) => {
            if (update) updates.push({ table, update });
            const data = update ? null : table === 'events' ? [rejected, valid] : [rejected];
            return Promise.resolve({ data }).then(resolve, reject);
        };
        return chain;
    } };
    const counts = await reviewCyberIntelligence(db, { now });
    assert.equal(counts.events, 2);
    assert.equal(updates[0].update.metadata.cyber_relevance.verdict, 'irrelevant');
    assert.equal(updates[1].update.lat, null);
    assert.equal(updates[1].update.country_code, 'NO');
    assert.equal(updates[2].update.is_conflict_relevant, false);
    assert.equal(updates[3].update.is_status_relevant, false);
    assert.equal(updates[4].update.status, 'cleared');
});
