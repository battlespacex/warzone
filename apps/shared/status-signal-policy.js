import { noticeStatus } from './geospatial-notices.js';
import { lookupLocalCountry, listLocalCountries } from './country-reference.js';
import { classifyCyberRelevance, readCyberIncidentGeography } from './cyber-relevance.js';
// Public status contract. These records inform widgets; they never create map attacks.
export function toPublicStatusSignal(item = {}, now = Date.now()) {
  const signal = item.raw?.status_signal || {};
  const category = String(item.category || "");
  const domain = signal.domain || (/airspace|aviation/.test(category) ? "airspace" : /cyber|internet/.test(category) ? "cyber" : "");
  if (!domain || !item.title) return null;
  const cyber = classifyCyberRelevance(item);
  if (cyber.cyber && cyber.verdict !== 'relevant') return null;
  const cyberCountry = cyber.cyber ? readCyberIncidentGeography(item, cyber)?.country : null;
  const published = Date.parse(item.published_at || "");
  const fetched = Date.parse(item.fetched_at || "");
  const maximumAge = signal.kind === "vulnerability" ? 30 * 86400000 : domain === "airspace" ? 86400000 : 7 * 86400000;
  const validBulletin = signal.kind === 'aviation_advisory' && signal.authoritative === true && Number.isFinite(Date.parse(signal.effective_until)) && Date.parse(signal.effective_until) > now;
  if (!Number.isFinite(published) || (!validBulletin && now - published > maximumAge) || published > now + 300000) return null;
  let url;
  try { url = new URL(item.url); if (!["http:", "https:"].includes(url.protocol)) return null; } catch { return null; }
  const stale = !Number.isFinite(fetched) || now - fetched >= (domain === "airspace" ? 3600000 : 86400000);
  const result = {
    id: item.guid || item.id || item.url, domain, kind: signal.kind || "reported_signal",
    status: stale ? "stale" : signal.status || "reported", stale, cached: item.raw?.cached === true,
    sourceAvailability: ['last_known_valid', 'source_backoff'].includes(item.raw?.cache_reason) ? 'unavailable' : 'available',
    title: String(item.title).slice(0, 300), summary: String(item.summary || "").slice(0, 1200),
    source_name: String(item.source_name || ""), source_url: url.href,
    published_at: item.published_at, fetched_at: item.fetched_at,
    country: cyber.cyber ? cyberCountry || null : item.country || null,
    coverage: cyber.cyber ? cyberCountry || "Geographic attribution unavailable" : signal.coverage || item.region || "Geographic attribution unavailable",
    evidence: {
      scope: signal.kind === 'airport_restriction' || item.raw?.airport ? 'airport' : signal.scope_level || 'unknown',
      authoritative: signal.authoritative === true, verified: signal.verified === true,
      comprehensive: signal.comprehensive === true,
      confidence: signal.confidence || (['otx.alienvault.com', 'radar.cloudflare.com', 'nasstatus.faa.gov'].includes(url.hostname) ? 'medium' : 'unknown'),
      reliability: signal.reliability || 'unknown', incident_id: signal.incident_id || null,
      state: signal.incident_state || (item.raw?.endDate ? 'resolved' : 'unknown'),
      impact: signal.operational_status || signal.status || 'unknown', severity: signal.severity || 'unknown',
      observed_at: signal.observed_at || item.published_at,
      effective_from: signal.effective_from || null, effective_until: signal.effective_until || item.raw?.endDate || null,
    }
  };
  result.assessment = assessStatusSignal(result, now);
  return result;
}

// Country rows describe the assessed country. Local evidence remains available
// as reports, but cannot establish a nationwide attack, outage, closure or recovery.
export const STATUS_PRECEDENCE = Object.freeze({
  cyber: ['critical', 'disrupted', 'active', 'recovering', 'elevated', 'monitoring', 'normal', 'unknown'],
  airspace: ['closed', 'hazardous', 'disrupted', 'partial', 'restricted', 'advisory', 'open', 'unknown'],
});
const time = value => { const n = typeof value === 'string' ? Date.parse(value) : NaN; return Number.isFinite(n) ? n : null; };
export function assessStatusSignal(item = {}, now = Date.now()) {
  item ||= {};
  const e = item.evidence || {}, domain = item.domain;
  const observed = time(e.observed_at || item.published_at), fetched = time(item.fetched_at);
  const start = time(e.effective_from || item.effective_from), end = time(e.effective_until || item.effective_until);
  const age = domain === 'airspace' ? 86400000 : 7 * 86400000, freshness = domain === 'airspace' ? 3600000 : 86400000;
  const scope = item.kind === 'airport_restriction' ? 'airport' : ['country', 'national'].includes(e.scope) ? 'country' : ['airport', 'area', 'region', 'organization'].includes(e.scope) ? e.scope : 'unknown';
  const result = {
    status: 'unknown', scope, confidence: 'unknown', reason: 'Insufficient current evidence',
    observed_at: observed === null ? null : new Date(observed).toISOString(), effective_until: end === null ? null : new Date(end).toISOString(),
    last_successful_refresh: item.fetched_at || null, nextEvaluationAt: Infinity
  };
  if (!STATUS_PRECEDENCE[domain] || !item.country) return result;
  let url; try { url = new URL(item.source_url); if (!['https:', 'http:'].includes(url.protocol)) return result; } catch { return result; }
  const validNotice = item.kind === 'published_notice' && domain === 'airspace';
  const validBulletin = item.kind === 'aviation_advisory' && domain === 'airspace' && e.authoritative === true && end !== null;
  // Permanent notices may have old issue dates, but require a current successful retrieval and valid start.
  const began = validNotice ? start : observed;
  if (began === null || fetched === null || fetched > now + 300000 || item.stale || now - fetched >= freshness ||
    (!validNotice && !validBulletin && (observed > now + 300000 || now - observed >= age))) return result;
  result.nextEvaluationAt = Math.min(fetched + freshness, validNotice || validBulletin ? Infinity : observed + age, start !== null && start > now ? start : Infinity, end !== null && end > now ? end : Infinity);
  if (start !== null && start > now) { result.reason = 'Not yet effective'; return result; }
  if (end !== null && end <= now || ['resolved', 'historical', 'cancelled', 'superseded'].includes(e.state)) {
    result.reason = 'Expired or historical evidence'; return result;
  }
  if (validNotice) {
    const daily = String(e.schedule || '').match(/^DAILY\s+(\d{2})(\d{2})-(\d{2})(\d{2})\s*(?:UTC)?$/i);
    if (daily) {
      const day = new Date(now); day.setUTCHours(0, 0, 0, 0); for (const minute of [+daily[1] * 60 + +daily[2], +daily[3] * 60 + +daily[4]]) {
        let boundary = day.getTime() + minute * 60000; if (boundary <= now) boundary += 86400000; result.nextEvaluationAt = Math.min(result.nextEvaluationAt, boundary);
      }
    }
    const current = noticeStatus({
      effectiveFrom: item.effective_from || e.effective_from, effectiveUntil: item.effective_until || e.effective_until,
      schedule: e.schedule || '', isCancellation: ['cancelled', 'superseded'].includes(item.notice_status), metadata: { permanent: e.permanent === true, estimated: e.estimated === true }
    }, now);
    if (current !== 'active') return result;
  }
  if (!['medium', 'high'].includes(e.confidence) || ['low', 'unreliable'].includes(e.reliability)) return result;
  const strong = e.verified === true && e.confidence === 'high';
  const country = scope === 'country', authority = e.authoritative === true;
  const impact = String(e.impact || item.status || '').toLowerCase();
  const assign = (status, reason, confidence = 'medium') => Object.assign(result, { status, reason, confidence });
  if (domain === 'cyber') {
    if (['vulnerability'].includes(item.kind)) return result;
    if (country && strong) {
      if (e.state === 'recovering') return assign('recovering', 'Verified country-scope restoration', 'high');
      if (e.state === 'ongoing') {
        if (impact === 'critical' && ['high', 'critical'].includes(e.severity)) return assign('critical', 'Verified severe country-scope incident', 'high');
        if (impact === 'disrupted') return assign('disrupted', 'Verified country-scope service disruption', 'high');
        if (impact === 'active') return assign('active', 'Verified ongoing country-scope malicious activity', 'high');
      }
      if (impact === 'elevated' && e.state === 'ongoing') return assign('elevated', 'Corroborated country-scope threat indicators', 'high');
      if (impact === 'normal' && e.state === 'normal' && authority && e.comprehensive === true) return assign('normal', 'Comprehensive authoritative normal assessment', 'high');
    }
    // Reports/top-country traffic shares are monitoring context, never proof of an attack.
    if (['threat_intelligence', 'network_activity', 'internet_outage', 'reported_signal'].includes(item.kind)) return assign('monitoring', 'Current country-associated report; nationwide impact unconfirmed');
  } else {
    if (authority && strong) {
      if (country && impact === 'open' && e.comprehensive === true) return assign('open', 'Comprehensive authoritative normal operations', 'high');
      if (country && impact === 'closed' && e.comprehensive === true) return assign('closed', 'Authoritative closure of complete assessed country airspace', 'high');
      if (['country', 'area', 'region'].includes(scope)) {
        if (impact === 'hazardous') return assign('hazardous', 'Verified aviation hazard in stated scope', 'high');
        if (impact === 'disrupted') return assign('disrupted', 'Verified aviation disruption in stated scope', 'high');
        if (impact === 'partial' || impact === 'closed' && !country) return assign('partial', 'Authoritative closure of part of assessed airspace', 'high');
        if (impact === 'restricted') return assign('restricted', 'Authoritative restriction in stated area/altitude scope', 'high');
      }
    }
    if (validNotice || ['airport_restriction', 'advisory', 'aviation_advisory'].includes(item.kind)) return assign('advisory', 'Current aviation notice/advisory; check operator, route and altitude applicability; wider airspace condition unconfirmed');
  }
  return result;
}

export function createCountryStatusClassifier(resolveCountry = value => String(value || '').trim().toLowerCase()) {
  let previous = null, index = new Map(), cache = new Map(); const history = new Map();
  const countryKey = value => lookupLocalCountry(value)?.alpha2 || resolveCountry(value);
  return (items, country, domain, now = Date.now()) => {
    if (items !== previous) {
      previous = items; index = new Map(); cache = new Map(); for (const item of items || []) {
        const name = countryKey(item.country); if (!name) continue; const key = item.domain + '|' + name;
        if (!index.has(key)) index.set(key, []); index.get(key).push(item);
      }
    }
    const key = domain + '|' + countryKey(country), old = cache.get(key); if (old && now < old.nextEvaluationAt) return old;
    const all = index.get(key) || [], latest = new Map();
    for (const item of all) if (item.evidence?.incident_id) {
      const id = item.source_name + '|' + item.evidence.incident_id, prior = latest.get(id);
      if (!prior || (time(item.evidence.observed_at || item.published_at) || 0) > (time(prior.evidence.observed_at || prior.published_at) || 0)) latest.set(id, item);
    }
    const supporting = all.map(item => ({
      item, assessment: item.evidence?.incident_id && latest.get(item.source_name + '|' + item.evidence.incident_id) !== item ?
        { status: 'unknown', scope: item.evidence.scope, reason: 'Superseded incident state', nextEvaluationAt: Infinity } : assessStatusSignal(item, now)
    }));
    const order = STATUS_PRECEDENCE[domain] || ['unknown']; supporting.sort((a, b) => order.indexOf(a.assessment.status) - order.indexOf(b.assessment.status) || (time(b.assessment.observed_at) || 0) - (time(a.assessment.observed_at) || 0));
    const winner = supporting.find(row => row.assessment.status !== 'unknown');
    const staleEvidence = all.filter(item => {
      if (item.evidence?.incident_id && latest.get(item.source_name + '|' + item.evidence.incident_id) !== item) return false;
      const fetched = time(item.fetched_at), until = time(item.evidence?.effective_until || item.effective_until);
      if (fetched === null || fetched > now || until !== null && until <= now || ['resolved', 'cancelled', 'superseded', 'historical'].includes(item.evidence?.state)) return false;
      return (item.stale || now - fetched >= (domain === 'airspace' ? 3600000 : 86400000)) && assessStatusSignal({ ...item, stale: false }, fetched + 1).status !== 'unknown';
    });
    const rawStatus = winner?.assessment.status;
    const aliases = domain === 'airspace' ? { open: 'normal', partial: 'restricted', hazardous: 'advisory', disrupted: 'restricted' } : { active: 'elevated', disrupted: 'elevated', recovering: 'monitoring' };
    const status = rawStatus ? (aliases[rawStatus] || rawStatus) : staleEvidence.length ? 'stale_data' : 'limited_data';
    const prior = history.get(key), valid = winner?.item || staleEvidence[0];
    const value = {
      country, countryCode: lookupLocalCountry(country)?.alpha2 || null, domain, status, evaluatedAt: new Date(now).toISOString(), confidence: winner?.assessment.confidence || 'unknown',
      priority: winner ? order.length - order.indexOf(winner.assessment.status) : 0,
      reason: winner?.assessment.reason || (staleEvidence.length ? 'Previously supported information is no longer sufficiently recent' : 'Insufficient monitoring coverage; absence of reports does not establish normal operations'), scope: winner?.assessment.scope || staleEvidence[0]?.evidence?.scope || 'unknown',
      lastSuccessfulEvaluation: valid?.fetched_at || null, sourcePublicationTime: valid?.published_at || null,
      sourceAvailability: valid ? (valid.sourceAvailability === 'unavailable' ? 'unavailable' : status === 'stale_data' ? 'stale' : 'available') : 'insufficient_data',
      coverage: valid?.coverage || 'No sufficient country-specific monitoring evidence', previousClassification: prior?.status !== status ? prior?.status || null : prior?.previousClassification || null,
      evidence: supporting.map(({ item, assessment }) => ({
        id: item.id, source: item.source_name, url: item.source_url, status: assessment.status, scope: assessment.scope,
        severity: item.evidence?.severity || 'unknown', confidence: assessment.confidence || 'unknown',
        observed_at: assessment.observed_at, effective_until: assessment.effective_until, last_successful_refresh: assessment.last_successful_refresh, reason: assessment.reason
      })),
      reportCount: supporting.length, nextEvaluationAt: Math.min(...supporting.map(row => row.assessment.nextEvaluationAt), ...staleEvidence.map(item => time(item.evidence?.effective_until || item.effective_until) || Infinity))
    };
    cache.set(key, value); history.set(key, value); return value;
  };
}

export function evaluateCountryStatuses(items, countries = listLocalCountries(), now = Date.now(), classify = createCountryStatusClassifier()) {
  return countries.flatMap(country => ['airspace', 'cyber'].map(domain => classify(items, country.name || country, domain, now)));
}
export function countryStatusTooltip(assessment, collection = 'available') {
  const a = assessment || {};
  const evidence = Array.isArray(a.evidence) ? a.evidence : [];
  const supporting = evidence.filter(e => e.status && e.status !== 'unknown');
  const sources = [...new Set((supporting.length ? supporting : evidence).map(e => e.source).filter(Boolean))];
  const limited = a.status === 'limited_data' || a.status === 'unknown';
  const date = value => {
    const ms = Date.parse(value || '');
    return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : null;
  };
  const parts = [limited ? 'Insufficient country-specific monitoring evidence.' : a.reason || 'Current assessment.'];
  if (sources.length) parts.push('Source: ' + sources.slice(0, 3).join(', ') + (sources.length > 3 ? ' (+' + (sources.length - 3) + ' more)' : '') + '.');
  else parts.push('Source: no supporting country-specific source.');
  const updated = date(a.lastSuccessfulEvaluation);
  const published = date(a.sourcePublicationTime);
  if (updated) parts.push('Last update: ' + updated + '.');
  if (published && published !== updated) parts.push('Publication: ' + published + '.');
  if (!limited && a.coverage) parts.push('Coverage: ' + a.coverage + '.');
  if (a.confidence && a.confidence !== 'unknown') parts.push('Confidence: ' + a.confidence + '.');
  if (collection === 'unavailable' || a.sourceAvailability === 'unavailable') parts.push('Collection unavailable.');
  else if (collection === 'loading') parts.push('Collection loading.');
  else if (a.status === 'stale_data') parts.push('Previously retrieved data.');
  parts.push(a.domain === 'airspace' ? 'Not for flight planning.' : 'Connectivity anomalies do not establish a cyberattack.');
  if (limited) parts.push('No reports does not mean normal operations.');
  return parts.join(' ');
}
