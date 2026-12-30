import { CYBER_RELEVANCE_VERSION, classifyCyberRelevance, filterCyberEvent, filterCyberReport, isRecoverableCyberMisclassification } from '../../shared/cyber-relevance.js';

const BATCH = 40;
const common = 'category.ilike.*cyber*,title.ilike.*cyber*,title.ilike.*ransomware*,title.ilike.*espionage*,title.ilike.*CVE-*,title.ilike.*malware*,title.ilike.*data breach*';
const collections = [
    { table: 'events', time: 'occurred_at', field: 'metadata', criteria: `${common},report_type.eq.cyber` },
    { table: 'conflict_feed_items', time: 'published_at', field: 'raw', criteria: common, relevant: 'is_conflict_relevant' },
    { table: 'status_feed_items', time: 'published_at', field: 'raw', criteria: `${common},raw->status_signal->>domain.eq.cyber`, relevant: 'is_status_relevant' },
];

export async function reviewCyberIntelligence(db, { now = Date.now(), logger = console } = {}) {
    const counts = {};
    for (const { table, time, field, criteria, relevant } of collections) {
        try {
            const version = `${field}->cyber_relevance->>version`;
            const { data, error } = await db.from(table).select('*').or(`${criteria},${version}.eq.1`)
                .or(`${version}.is.null,${version}.neq.${CYBER_RELEVANCE_VERSION}`)
                .order(time, { ascending: false, nullsFirst: false }).order('id').limit(BATCH)
                .abortSignal(AbortSignal.timeout(8000));
            if (error) throw error;
            counts[table] = 0;
            for (const row of data || []) {
                const { cyber, verdict, reason } = classifyCyberRelevance(row);
                const stamp = { version: CYBER_RELEVANCE_VERSION, verdict, reason,
                    ...(isRecoverableCyberMisclassification(row) && { previously_suppressed: true }) };
                const projected = !cyber || verdict !== 'relevant' ? null :
                    table === 'events' ? filterCyberEvent(row) : filterCyberReport(row);
                const patch = { [field]: { ...(projected || row)[field], cyber_relevance: stamp } };
                if (relevant && cyber && verdict !== 'relevant') patch[relevant] = false;
                if (projected) {
                    Object.assign(patch, { lat: projected.lat, lon: projected.lon });
                    if (table === 'events') {
                        Object.assign(patch, { location_label: projected.location_label, country_code: projected.country_code, category: 'cyber' });
                        if (row.lat !== projected.lat || row.lon !== projected.lon || row.country_code !== projected.country_code) {
                            patch.metadata.previous_cyber_location ||= { lat: row.lat, lon: row.lon, country_code: row.country_code, label: row.location_label };
                        }
                    } else Object.assign(patch, { country: projected.country, region: null,
                        category: table === 'status_feed_items' ? 'cyber_advisory' : 'cyber' });
                }
                let write = db.from(table).update(patch).eq('id', row.id);
                const revision = relevant ? 'fetched_at' : 'updated_at';
                if (row[revision]) write = write.eq(revision, row[revision]);
                const saved = await write.abortSignal(AbortSignal.timeout(8000));
                if (saved.error) throw saved.error;
                counts[table]++;
            }
        } catch (error) {
            logger.warn?.('[cyber] Reclassification incomplete', table, error.code || 'database');
        }
    }
    try {
        const { data, error } = await db.from('active_alerts').select('alert_key,category,title,summary,source_url,updated_at')
            .eq('status', 'active').or(common).gte('updated_at', new Date(now - 7 * 86400000).toISOString())
            .order('updated_at', { ascending: false }).limit(BATCH).abortSignal(AbortSignal.timeout(8000));
        if (error) throw error;
        const rejected = (data || []).filter(row => {
            const policy = classifyCyberRelevance(row);
            return policy.cyber && policy.verdict !== 'relevant';
        });
        for (const row of rejected) {
            const { error: writeError } = await db.from('active_alerts').update({ status: 'cleared' })
                .eq('alert_key', row.alert_key).eq('updated_at', row.updated_at).abortSignal(AbortSignal.timeout(8000));
            if (writeError) throw writeError;
        }
        counts.active_alerts = rejected.length;
    } catch (error) {
        logger.warn?.('[cyber] Alert reclassification incomplete', error.code || 'database');
    }
    return counts;
}
