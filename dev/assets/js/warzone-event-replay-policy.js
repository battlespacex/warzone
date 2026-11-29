import { hasTrustedMapCoordinates } from "../../../apps/shared/event-location-policy.js";
import { resolveReplayCountryReference } from "./warzone-location-resolver.js";

function reportText(event) {
    return [event.display_title,event.displayTitle,event.title,event.display_summary,event.displaySummary,event.summary]
        .filter(Boolean).join(' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
}
function illustrativeCountry(event,text) {
    const metadata=event.metadata || {};
    for(const value of [event.reported_origin_country,metadata.reported_origin_country,event.reported_origin_region,metadata.reported_origin_region]) {
        const country=resolveReplayCountryReference(value);if(country)return {country,basis:'reported origin country'};
    }
    for(const value of [event.reported_responsible_party,metadata.reported_responsible_party]) {
        const country=resolveReplayCountryReference(value);if(country)return {country,basis:'reported attribution; launch location unknown'};
    }
    // Only an adjective immediately describing the reported weapon is considered.
    // Destination countries and the conflict region never supply this anchor.
    const matches=[...text.matchAll(/\b([a-z]+)\s+(?:(?:ballistic|cruise|attack|unmanned|aerial|one-way|suicide|kamikaze)\s+)*(?:missiles?|drones?|uavs?)\b/gi)];
    const countries=new Set(matches.map(match=>resolveReplayCountryReference(match[1])).filter(Boolean));
    return countries.size===1?{country:[...countries][0],basis:'reported weapon association; launch location unknown'}:null;
}
// Categories may be supported by the report text when structured weapon data is absent.
export function classifyEventReplay(event = {}, now = Date.now()) {
    const weapon = String(event.weapon_type || event.weaponType || event.metadata?.weapon_type || "").toLowerCase().replace(/[_-]/g, " ");
    const category = String(event.subcategory || event.category || "").toLowerCase();
    const text=reportText(event);
    const attackContext=/strike|attack|hit|intercept|launch|fired|impact|killed|shot down/i.test(text+' '+category);
    const kindOf=value=> /\bcruise\b|\btomahawk\b/i.test(value) ? "cruise"
        : /\bone[ -]way[ -](?:attacks?|drones?|uavs?|munitions?)\b|\bloitering[ -]munitions?\b|\bkamikaz\w*\b|\bsuicide drones?\b|\bshahed[ -]*(?:131|136)\b/i.test(value) ? "drone"
        : /\bmissiles?\b|\bballistic\b|\brockets?\b/i.test(value) ? "missile"
        : /air.?strike|aerial attack/i.test(value) || attackContext && /\bdrones?\b|\buavs?\b|unmanned (?:aerial vehicle|aircraft)/i.test(value) ? "neutral" : "";
    const typedKind=kindOf(weapon),reportedKind=attackContext?kindOf(text):"";
    const kind=(typedKind==='neutral'&&reportedKind?reportedKind:typedKind) || reportedKind || (/air.?strike|aerial attack/.test(category)?"neutral":"");
    const date = event.occurred_at || event.occurredAt || event.published_at || null;
    const timestamp = Date.parse(date || "");
    const references = event.source_references || event.sources;
    const sources = Array.isArray(references) && references.length ? references : (event.source_url || event.sourceUrl ? [{url:event.source_url || event.sourceUrl, name:event.source_name || event.sourceName || null}] : []);
    const eligible = !!kind && Number.isFinite(timestamp) && timestamp <= now && sources.length > 0 && !event.is_simulation && !event.isSimulation;
    const located = eligible && hasTrustedMapCoordinates(event);
    const country=eligible?illustrativeCountry(event,text):null;
    return {
        id: String(event.id || ""), eligible, available: located, kind,
        category: event.category || null, weapon: weapon || null, date,
        impact: located ? {lat:Number(event.lat ?? event.latitude),lon:Number(event.lon ?? event.longitude)} : null,
        impactRegion: event.location_label || event.locationLabel || null,
        originRegion: event.reported_origin_region || event.metadata?.reported_origin_region || null,
        responsibleParty: event.reported_responsible_party || event.metadata?.reported_responsible_party || null,
        sources, verification: event.verification_state || event.verificationState || "Unverified",
        illustrativeCountry:country,
        classification: located ? country ? "Country-centre illustration — launch site and actual trajectory unknown" : "Historical illustration — impact location only; no observed trajectory" : "Summary only — insufficient documented location",
    };
}
