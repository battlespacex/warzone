import { cleanStructuredPlace, getReportedAreaBounds, getReportedGeography, hasFiniteCoordinates, hasTrustedMapCoordinates, readEventLocation } from "../../../apps/shared/event-location-policy.js";
import { isProcurementHeadline } from "../../../apps/shared/map-event-policy.js";

export function readReplayLocationEvidence(event) {
    const location = readEventLocation(event);
    const geography = getReportedGeography(event, location);
    const usableName = !geography.conflicting && !geography.publisherPoint && !geography.unsafeMethod;
    const label = location.precision === 'LOCAL'
        ? location.event_city || event.location_label || event.locationLabel
        : location.precision === 'REGIONAL'
            ? location.event_region || geography.country
            : event.location_label || event.locationLabel;
    return {
        locationPrecision: location.precision,
        locationMethod: location.method,
        eventCountry: location.event_country || geography.country,
        eventRegion: usableName ? location.event_region : null,
        reportedLocationLabel: usableName ? cleanStructuredPlace(label) : null,
        reportedPosition: hasTrustedMapCoordinates(event)
            ? { lat: Number(event.lat ?? event.latitude), lon: Number(event.lon ?? event.longitude) }
            : null,
    };
}
import { resolveReplayCountryReference } from "./warzone-location-resolver.js";
import { reportedStrikeOrigin, strikeArcCategory } from './warzone-strike-arc-profile.js';

function reportText(event) {
    return [event.display_title,event.displayTitle,event.title,event.display_summary,event.displaySummary,event.summary,event.original_source_content,event.metadata?.original_source_content,event.source_content,event.raw?.content,event.raw?.description]
        .filter(value=>typeof value==='string').map(value=>value.slice(0,64000)).join(' ').slice(0,64000).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
}
export function classifyStrikeIntelligence(event={}){
    const metadata=event.metadata||{},text=reportText(event),weapon=String(event.weapon_type||event.weaponType||metadata.weapon_type||'').replace(/[_-]/g,' ');
    const combined=weapon+' '+text;
    const incidentType=/\bdebris\b|\bwreckage\b|\bfragments?\b/i.test(combined)?'Reported debris incident'
        :/\bintercept\w*\b|\bshot down\b/i.test(combined)?(/drone|uav|unmanned/i.test(combined)?'Reported drone interception':/missile|rocket/i.test(combined)?'Reported missile interception':'Reported interception')
        :/\bunconfirmed\b|\balleged\b|\bunverified\b/i.test(combined)?'Unconfirmed strike report'
        :/\bcruise\b|\btomahawk\b/i.test(combined)?'Reported cruise missile strike'
        :/\bdrone\b|\buav\b|\bunmanned\b/i.test(combined)?'Reported drone strike'
        :/\bmissile\b|\brocket\b/i.test(combined)?'Reported missile strike'
        :/\bexplosion\b|\bblast\b/i.test(combined)?'Reported explosion — cause unidentified':'Reported activity';
    const references=event.source_references||event.sources|| ((event.source_url||event.sourceUrl)?[{url:event.source_url||event.sourceUrl}]:[]);
    const launchMatch=text.match(/\b(?:launched|fired|originated)\s+from\s+([^,.;]+?)(?=\s+(?:towards?|into|at|to|on|and|was|were)\b|[,.;]|$)/i);
    const explicitLaunch=launchMatch&&!/\b(?:not|never|denied|unconfirmed|alleged)\b[^.!?]{0,60}$/i.test(text.slice(0,launchMatch.index))?launchMatch[1].trim():null;
    const origin=reportedStrikeOrigin(event),reportedRegion=event.reported_origin_region||metadata.reported_origin_region||explicitLaunch,reportedCountry=event.reported_origin_country||metadata.reported_origin_country||(explicitLaunch?resolveReplayCountryReference(explicitLaunch)||null:null);
    const association=illustrativeCountry(event,text);
    const associatedCountry=(!association?.basis?.startsWith('reported origin')?association?.country:null)||event.associated_country||metadata.associated_country||null,associatedRegion=event.associated_region||metadata.associated_region||null;
    const originStatus=references.length&&(origin||reportedRegion||reportedCountry)?'Reported':association||associatedCountry||associatedRegion?'Inferred':'Unknown';
    const groundImpact = !/intercept|debris|Unconfirmed/.test(incidentType) && /\b(?:hit|hits|struck|impact(?:ed)?|explod(?:ed|es)|detonat(?:ed|es))\b/i.test(text) && !/\b(?:no|not|unconfirmed|alleged|unverified)\b[^.!?]{0,60}\b(?:hit|impact|struck|explod)/i.test(text);
    return {incidentType,originStatus,reportedOrigin:origin,reportedOriginRegion:reportedRegion,reportedOriginCountry:reportedCountry,
        visualizationEffect:groundImpact?'reported-impact':'reported-location',
        associatedCountry,associatedRegion,associationBasis:association?.basis||null,originPrecision:event.origin_location_precision||event.reported_origin?.precision||metadata.origin_location_precision||null,
        attackingParty:event.reported_responsible_party||event.attacking_party||metadata.reported_responsible_party||null,affectedParty:event.affected_party||metadata.affected_party||null,
        incidentLocation:event.location_label||event.locationLabel||event.location||null,incidentPrecision:event.location_precision||event.locationPrecision||null,
        sources:references,sourceReliability:event.source_reliability||metadata.source_reliability||null,corroboration:event.verification_state||event.corroboration_status||null,
        geographicalConfidence:event.geographical_confidence??metadata.geographical_confidence??null,
        visualizationType:origin&&incidentType.includes('strike')&&!incidentType.startsWith('Unconfirmed')?'reported-endpoint-relationship':'incident-only'};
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

function reportedStrikeLead(event) {
    const title = event.display_title || event.displayTitle || event.title || '';
    const summary = event.display_summary || event.displaySummary || event.summary || '';
    const speculative = /\b(?:will|would|could|might|plans?|propos\w*|expected to|threaten\w*|capable of|simulat\w*|exercises?|drills?|trials?|test[- ](?:launch|firing)|unconfirmed|alleged|denied)\b/i;
    const nonIncident = /\b(?:contracts?|procurement|sales?|purchases?|acquisitions?|prototypes?|unveil\w*|demonstrat\w*|develops?|developing|upgrades?|upgrading)\b/i;
    if (isProcurementHeadline(title) || speculative.test(title) || nonIncident.test(title)) return '';
    return [title, summary].map(value => value.replace(/<[^>]*>/g, ' ').split(/[.!?;](?:\s|$)/, 1)[0])
        .find(lead => !speculative.test(lead) && !nonIncident.test(lead) &&
            /\b(?:drones?|uavs?|missiles?|rockets?|tomahawks?|loitering munitions?)\b/i.test(lead) &&
            /\b(?:hit|hits|struck|attacked|bombed|fired|launched|targeted|detonated|(?:strikes?|attacks?)\s+(?:on|against|in|near|reported|confirmed)|(?:reported|confirmed)\b[^.!?;]{0,45}\b(?:strikes?|attacks?))\b/i.test(lead)) || '';
}

// Categories may be supported by the report text when structured weapon data is absent.
export function classifyEventReplay(event = {}, now = Date.now(), { allowIncidentArea = false } = {}) {
    const weapon = String(event.weapon_type || event.weaponType || event.metadata?.weapon_type || "").toLowerCase().replace(/[_-]/g, " ");
    const category = String(event.subcategory || event.category || "").toLowerCase();
    const text=reportText(event);
    const attackContext=/strike|attack|hit|intercept|launch|fired|impact|killed|shot down/i.test(text+' '+category);
    const kindOf=value=> /\bcruise\b|\btomahawk\b/i.test(value) ? "cruise"
        : /\bone[ -]way[ -](?:attacks?|drones?|uavs?|munitions?)\b|\bloitering[ -]munitions?\b|\bkamikaz\w*\b|\bsuicide drones?\b|\bshahed[ -]*(?:131|136)\b/i.test(value) ? "drone"
        : /\bmissiles?\b|\bballistic\b|\brockets?\b/i.test(value) ? "missile"
        : /air.?strike|aerial attack/i.test(value) || attackContext && /\bdrones?\b|\buavs?\b|unmanned (?:aerial vehicle|aircraft)/i.test(value) ? "neutral" : "";
    const typedKind=kindOf(weapon),reportedKind=attackContext?kindOf(text):"";
    const originPoint=reportedStrikeOrigin(event);
    const incidentArea = allowIncidentArea && (getReportedAreaBounds(readEventLocation(event)) ||
        /\b(?:border clashes?|airspace violations?|incursions?|intercept(?:ed|ion)|shelling|explosions?)\b/i.test(text));
    const kind=(typedKind==='neutral'&&reportedKind?reportedKind:typedKind) || reportedKind || (incidentArea||/air.?strike|aerial attack/.test(category)||originPoint&&/^(?:strike|missiles?|rockets?|drone|uav)$/.test(category)?"neutral":"");
    const date = event.occurred_at || event.occurredAt || event.published_at || null;
    const timestamp = Date.parse(date || "");
    const references = event.source_references || event.sources;
    const sources = Array.isArray(references) && references.length ? references : (event.source_url || event.sourceUrl ? [{url:event.source_url || event.sourceUrl, name:event.source_name || event.sourceName || null}] : []);
    const eligible = !!kind && Number.isFinite(timestamp) && timestamp <= now && sources.length > 0 && !event.is_simulation && !event.isSimulation;
    const location = Object.hasOwn(event, 'reportedPosition') ? event : readReplayLocationEvidence(event);
    const located = eligible && hasFiniteCoordinates(location.reportedPosition?.lat, location.reportedPosition?.lon);
    const country=eligible?illustrativeCountry(event,text):null;
    const origin=eligible?originPoint:null;
    const intelligence=classifyStrikeIntelligence(event);
    const strikeLead = reportedStrikeLead(event);
    const evidenceKind = kindOf(strikeLead);
    const disputed = /^(?:disputed|unverified)$/i.test(event.verification_state || event.corroboration_status || '');
    if (!strikeLead && /^Reported .* strike$/.test(intelligence.incidentType)) {
        intelligence.incidentType = 'Reported activity';
        intelligence.visualizationEffect = 'reported-location';
        intelligence.visualizationType = 'incident-only';
    }
    const animationKind = !eligible || !strikeLead || disputed ? null
        : intelligence.incidentType === 'Reported drone strike' && [kind, evidenceKind].every(value => value === 'drone' || value === 'neutral') ? 'drone'
        : intelligence.incidentType === 'Reported cruise missile strike' && kind === 'cruise' &&
            (evidenceKind === 'cruise' || typedKind === 'cruise' && evidenceKind === 'missile') ? 'cruise'
        : intelligence.incidentType === 'Reported missile strike' && kind === 'missile' && evidenceKind === 'missile' ? 'missile'
        : null;
    return {
        id: String(event.id || ""), eligible, available: located, kind, animationKind,
        category: event.category || null, weapon: weapon || null, date,
        impact: located ? location.reportedPosition : null,
        reportedLocationLabel: location.reportedLocationLabel,
        impactRegion: event.location_label || event.locationLabel || null,
        originRegion: event.reported_origin_region || event.metadata?.reported_origin_region || null,
        responsibleParty: event.reported_responsible_party || event.metadata?.reported_responsible_party || null,
        sources, verification: event.verification_state || event.verificationState || "Unverified",
        illustrativeCountry:country,
        reportedOrigin:origin,arcCategory:strikeArcCategory(event),intelligence,
        classification: located ? intelligence.visualizationType==='reported-endpoint-relationship' ? "Illustrative reported endpoint relationship — actual trajectory unknown" : "Reported event location only — no observed trajectory or confirmed ground impact inferred" : "Summary only — insufficient documented location",
    };
}
