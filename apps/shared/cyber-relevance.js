import { lookupLocalCountry } from './country-reference.js';
import { hasFiniteCoordinates, isPointWithinReportCountry } from './event-location-policy.js';

export const CYBER_RELEVANCE_VERSION = 2;

const CYBER_ACTIVITY = /\b(?:cyber[ -]?(?:attack|espionage|incident|operation|warfare|intrusion)s?|ransomware|malware|data breach|denial of service|ddos|digital sabotage|computer intrusions?|hack(?:ed|ers?)|CVE-\d{4}-\d+)\b/i;
const VULNERABILITY = /\b(?:CVE-\d{4}-\d+|vulnerabilit(?:y|ies)|security (?:patch|update|advisory)|known exploited)\b/i;
const INTRUSION = /\b(?:cyber[ -]?(?:attack|espionage|incident|operation|warfare|intrusion)s?|ransomware|hack(?:ed|ers?)|breach(?:ed)?|compromis(?:e[ds]?|ing)|intrusions?|ddos|denial of service|malware|digital sabotage|espionage)\b/i;
const STATE_OPERATION = /\b(?:(?:state|government)[- ](?:sponsored|backed|linked)|(?:government|military|foreign) intelligence (?:agency|service)|(?:government|military) hackers)\b/i;
const DOCUMENTED_ACTIVITY = /\b(?:conducted|carried out|targeted|identified|attributed|compromised|responsible for|deployed|stole|detected|investigated|intrusions?|espionage)\b/i;
const CONFLICT_OPERATION = /\b(?:as part of|in support of|in retaliation for|linked to)\b.{0,64}\b(?:armed conflict|invasion|war|military campaign|geopolitical conflict)\b/i;
const DEFENCE_TARGET = /\b(?:(?:military|armed forces|defen[cs]e|naval|air force|national security|government security)[- ](?:communications|contractors?|networks?|systems?|installations?|operations?|agenc(?:y|ies))|intelligence service|satellite (?:command|ground stations?|communications|control|networks?|operators?))\b/i;
const CRITICAL_TARGET = /\b(?:power grid|electricity grid|grid operator|energy transmission|oil (?:pipeline|refinery)|gas pipeline|nuclear (?:plant|facility)|telecommunications? (?:network|operator|provider|infrastructure)|telecom (?:network|operator|provider|infrastructure)|national rail(?:way)?|rail signal(?:l)?ing|air traffic control|airport operations|port (?:authority|operations)|water (?:treatment|supply)|critical infrastructure)\b/i;
const TARGET_BEFORE = /\b(?:target(?:ed|ing|s)?|against|attack(?:ed|s)? on|hit|hacked|breached|stole data from|compromis(?:ed|es|ing)|knocked out|disrupt(?:ed|ing|ion of)|shut down|halted|disabled|used by|deployed (?:at|by|in)|affect(?:s|ed|ing)?|exposed)\b[^,;]{0,45}$/i;
const TARGET_AFTER = /^(?:\s+\S+){0,4}\s+(?:suffered|was hit|were hit|was targeted|were targeted|was compromised|were compromised|was disrupted|were disrupted|reported (?:an? |being )?(?:attack|intrusion|breach|outage)|confirmed (?:an? )?(?:attack|intrusion|breach))\b/i;
const HYPOTHETICAL = /\b(?:could|might|may (?:be|have|allow|enable|affect|target|disrupt)|hypothetical|potentially|theoretical|simulation|exercise|fictional|unconfirmed|unverified|alleged|denied|no evidence)\b/i;
const AVAILABILITY = new Set(['network_activity', 'internet_outage', 'network_blocking']);
const PHYSICAL_CATEGORY = /^(?:strike|airstrike|missile|missiles|rocket|drone|uav|maritime|naval|naval_activity|military|conflict|ground_activity|air_activity|air_defence|air_defense)$/i;
const PHYSICAL_INCIDENT = /\b(?:air[- ]?strikes?|(?:missile|drone|aircraft) strikes?|(?:armed|military|missile|drone|artillery|naval) attacks?|shelling|bombardment|armed clashes?|naval blockade|(?:vessels?|ships?|tankers?)\s+(?:(?:were|was)\s+)?(?:seized|intercepted|boarded|attacked|struck)|(?:missiles?|rockets?|drones?|aircraft)\s+(?:(?:were|was)\s+)?(?:fired|launched|hit|struck|intercepted))\b/i;

function evidenceClauses(item) {
    return [item.title, item.summary || item.description].filter(value => typeof value === 'string')
        .flatMap(value => value.slice(0, 1800).replace(/<[^>]*>/g, ' ')
            .replace(/\b(?:[A-Za-z]\.){2,}/g, abbreviation => abbreviation.replaceAll('.', '')).split(/[.!?;](?:\s|$)/))
        .map(value => value.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

export function classifyCyberRelevance(item = {}) {
    const signal = item.raw?.status_signal || {};
    const kind = signal.kind || item.report_type;
    const category = String(item.category || item.source_category || '').toLowerCase();
    const clauses = evidenceClauses(item);
    const lead = clauses[0] || '';
    const physical = lead.search(PHYSICAL_INCIDENT);
    const digital = lead.search(CYBER_ACTIVITY);
    // An incidental cyber reference cannot turn a kinetic or maritime report into a cyber advisory.
    const explicitlyCyber = signal.domain === 'cyber' || kind === 'cyber' || kind === 'vulnerability';
    if (PHYSICAL_CATEGORY.test(category) && !explicitlyCyber && !VULNERABILITY.test(lead) ||
        physical >= 0 && (digital < 0 || physical < digital)) {
        return { cyber: false, verdict: 'outside-domain', reason: null };
    }
    const cyber = /(?:^|[_ -])cyber(?:$|[_ -])/.test(category) || explicitlyCyber || digital >= 0;
    if (!cyber || AVAILABILITY.has(kind) && !clauses.some(clause => INTRUSION.test(clause))) {
        return { cyber: false, verdict: 'outside-domain', reason: null };
    }
    const advisory = kind === 'vulnerability' || VULNERABILITY.test(clauses[0] || '');
    for (const clause of clauses) {
        if (HYPOTHETICAL.test(clause)) continue;
        const relatedTarget = [DEFENCE_TARGET, CRITICAL_TARGET].some(pattern => {
            const target = pattern.exec(clause);
            return target && (TARGET_BEFORE.test(clause.slice(0, target.index)) ||
                TARGET_AFTER.test(clause.slice(target.index + target[0].length)));
        });
        if (advisory) {
            if (relatedTarget && /\b(?:exploited|deployed (?:at|by|in)|used by|affects?|exposed|compromised|disrupted)\b/i.test(clause)) {
                return { cyber: true, verdict: 'relevant', reason: 'documented-strategic-exposure', clause };
            }
        } else if (INTRUSION.test(clause) && (relatedTarget ||
            STATE_OPERATION.test(clause) && DOCUMENTED_ACTIVITY.test(clause) || CONFLICT_OPERATION.test(clause))) {
            return { cyber: true, verdict: 'relevant', reason: relatedTarget ? 'strategic-target' : 'state-or-conflict-operation', clause };
        }
    }
    return { cyber: true, verdict: advisory ? 'irrelevant' : 'uncertain', reason: 'strategic-evidence-missing' };
}

export function isRecoverableCyberMisclassification(item) {
    const stamp = item.metadata?.cyber_relevance || item.raw?.cyber_relevance;
    return (stamp?.previously_suppressed === true ||
        Number(stamp?.version) === 1 && ['uncertain', 'irrelevant'].includes(stamp.verdict)) &&
        !classifyCyberRelevance(item).cyber;
}

export function cyberIsPublishable(item) {
    const result = classifyCyberRelevance(item);
    return !result.cyber || result.verdict === 'relevant';
}

export function readCyberIncidentGeography(item, result = classifyCyberRelevance(item)) {
    if (result.verdict !== 'relevant') return null;
    // A source may supply an explicit verified affected site. Generic event coordinates,
    // author geography and provider coverage do not establish an incident location.
    const site = item.metadata?.cyber_incident_location || item.raw?.status_signal?.incident_location;
    const verified = site?.verified === true && site.basis === 'affected_site' && lookupLocalCountry(site.country);
    const countryLabel = result.reason === 'state-or-conflict-operation' || /\b(?:headquarter(?:s|ed)|based|reported from|announced in|published in|vendor in)\b/i.test(result.clause) ? '' :
        result.clause.match(/\b(?:in|across|within)\s+([\p{Lu}][\p{L}’'-]*(?:\s+[\p{Lu}][\p{L}’'-]*){0,4})\s*$/u)?.[1];
    const country = verified || lookupLocalCountry(countryLabel);
    const hasPoint = verified && hasFiniteCoordinates(site.lat, site.lon) && isPointWithinReportCountry(site.lat, site.lon, country.alpha2);
    return { country: country?.name || null, code: country?.alpha2 || null,
        lat: hasPoint ? Number(site.lat) : null, lon: hasPoint ? Number(site.lon) : null };
}

export function filterCyberEvent(event) {
    const result = classifyCyberRelevance(event);
    if (!result.cyber) return event;
    if (result.verdict !== 'relevant') return null;
    const { country, code, lat, lon } = readCyberIncidentGeography(event, result);
    const level = lat != null ? 'exact' : country ? 'country' : 'unresolved';
    const precision = lat != null ? 'EXACT' : country ? 'REGIONAL' : 'UNKNOWN';
    const method = lat != null ? 'verified_affected_site' : country ? 'text_country_context' : 'not_found';
    const cleared = Object.fromEntries(['impact_lat', 'impact_lon', 'origin_lat', 'origin_lon', 'impact_label',
        'origin_label', 'location_level', 'location_precision', 'location_method', 'event_country', 'event_city', 'event_region',
        'event_place', 'event_country_code', 'location_bounds', 'latitude', 'longitude', 'region', 'city']
        .filter(key => Object.hasOwn(event, key)).map(key => [key, null]));
    return { ...event, ...cleared, category: 'cyber', lat, lon,
        ...(Object.hasOwn(event, 'country') && { country }),
        location_label: country, country_code: code,
        metadata: { ...event.metadata, event_location: { country, latitude: lat, longitude: lon, level, precision, method },
            normalization: { ...event.metadata?.normalization, map_eligible: lat != null, location_level: level,
                location_precision: precision, event_country: country, event_region: null, event_city: null, event_place: null,
                retained_in_feed: true },
            cyber_relevance: { version: CYBER_RELEVANCE_VERSION, verdict: result.verdict, reason: result.reason } },
    };
}

export function filterCyberReport(report) {
    const result = classifyCyberRelevance(report);
    if (!result.cyber) return report;
    if (result.verdict !== 'relevant') return null;
    const { country } = readCyberIncidentGeography(report, result);
    const location = { country, region: null, city: null, place: null, latitude: null, longitude: null,
        level: country ? 'country' : 'unresolved', precision: country ? 'REGIONAL' : 'UNKNOWN',
        method: country ? 'text_country_context' : 'not_found' };
    return { ...report, category: 'cyber', country, region: null, lat: null, lon: null,
        location_level: location.level, raw: { ...report.raw, _event_location: location } };
}
