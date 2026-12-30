// Promotes strict live operational conflict-feed items into map events.
// Broad defense/procurement items remain in conflict_feed_items for Intel Wire only.

import { supabase } from "./supabase.js";
import { isDeepStrictEqual } from "node:util";
import {
  getEventNarrativeText,
  classifyConflictReport,
  hasOperationalEventSignal,
  isIntelWireOnlyNewsText,
  normalizeConflictItemToEventPayload,
  splitReportedIncidents,
  safeDate
} from "./intelligence-normalizer.js";
import { isActiveConflictItem, originalConflictTimestamp, CONFLICT_EVENT_LOOKUP_FILTER } from "../../shared/conflict-retention.js";
import { shareIncidentGeography } from '../../shared/event-location-policy.js';
import { haveMatchingConflictEvidence, mergeEventQuality, readEventQuality } from "./event-quality.js";
import { CORROBORATION_STATES } from "../../shared/source-quality-policy.js";

const DEFAULT_PROMOTION_LIMIT = 40;
const EVENT_SELECTION = "id, title, summary, category, subcategory, severity, weapon_type, occurred_at, metadata, confidence, status, source_count, dedupe_key, source_url, country_code,lat,lon";
const EVENT_LOOKUP_BATCH_SIZE = 32;

function readPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(String(value || ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const PROMOTION_LIMIT = readPositiveInteger(
  process.env.CONFLICT_EVENT_PROMOTION_LIMIT,
  DEFAULT_PROMOTION_LIMIT
);

function getPromotionRejection(item, text) {
  if (item?.raw?._context_only === true) return "intel_wire_only_news";
  if (item?.is_conflict_relevant === false) return "not_conflict_relevant";
  if (!item?.title || !item?.url) return "missing_title_or_url";
  return classifyConflictReport(item, text).rejection;
}

function isPromotableOperationalItem(item = {}) {
  return !getPromotionRejection(item, item && getEventNarrativeText(item));
}

function pickCoreEventPayload(payload = {}) {
  return {
    category: payload.category || "strike",
    title: payload.title,
    summary: payload.summary || null,
    source_name: payload.source_name || null,
    source_url: payload.source_url || null,
    occurred_at: payload.occurred_at,
    lat: payload.lat,
    lon: payload.lon,
    location_label: payload.location_label || null,
    confidence: Number.isFinite(payload.confidence) ? payload.confidence : 50,
    dedupe_key: payload.dedupe_key || null
  };
}

function isSchemaColumnError(error) {
  const message = String(error?.message || error || "");
  return /column|schema cache|priority_score|metadata|tags|weapon_type|subcategory|severity|report_type/i.test(message);
}

async function findExistingEvent(payload = {}, db = supabase) {
  const dedupeKey = payload.dedupe_key;
  if (dedupeKey) {
    const { data, error } = await db
      .from("events")
      .select(EVENT_SELECTION)
      .or(CONFLICT_EVENT_LOOKUP_FILTER)
      .eq("dedupe_key", dedupeKey)
      .limit(1);
    if (error) throw error;
    if (Array.isArray(data) && data.length > 0) return data[0];
  }

  if (payload.source_url && !payload.metadata?.incident_segment) {
    const { data, error } = await db
      .from("events")
      .select(EVENT_SELECTION)
      .or(CONFLICT_EVENT_LOOKUP_FILTER)
      .eq("source_url", payload.source_url)
      .limit(8);
    if (error) throw error;
    const matches = (data || []).filter(row => !row.metadata?.incident_segment);
    if (matches.length === 1) return matches[0];
  }

  if (payload.metadata?.incident_correlation) {
    const { data, error } = await db.from('events').select(EVENT_SELECTION).or(CONFLICT_EVENT_LOOKUP_FILTER)
      .eq('metadata->>incident_correlation', payload.metadata.incident_correlation).limit(8);
    if (error) throw error;
    const matches = (data || []).filter(row => shareIncidentGeography(row, payload));
    if (matches.length === 1) return matches[0];
  }

  const fingerprint = readEventQuality(payload).event_fingerprint;
  if (fingerprint) {
    const { data, error } = await db
      .from("events")
      .select(EVENT_SELECTION)
      .or(CONFLICT_EVENT_LOOKUP_FILTER)
      .eq("metadata->event_quality->>event_fingerprint", fingerprint)
      .order("id", { ascending: true })
      .limit(32);
    if (error) throw error;
    // A time bucket and locality can contain several incidents. Require report
    // identity or the same substantive text before merging their evidence.
    const matches = (data || []).filter(row => shareIncidentGeography(row, payload) && haveMatchingConflictEvidence(row, payload));
    if (matches.length === 1) return matches[0];
  }

  return null;
}

async function readPromotionMatches(candidates, column, db) {
  const keys = [...new Set(candidates.map(payload => payload[column]).filter(Boolean))];
  const matches = new Map();
  if (!keys.length) return matches;
  try {
    const { data, error } = await db.from("events").select(EVENT_SELECTION)
      .or(CONFLICT_EVENT_LOOKUP_FILTER).in(column, keys);
    if (error) return matches;
    for (const row of data || []) {
      const key = row[column];
      matches.set(key, matches.has(key) ? null : row);
    }
  } catch {
    // A failed batch is retried through the existing per-item authoritative lookup.
    matches.clear();
  }
  return matches;
}

function promotionUpdate(existing, incoming) {
  const existingQuality = readEventQuality(existing);
  const quality = mergeEventQuality(existing, incoming, {
    event_fingerprint: existingQuality.event_fingerprint || readEventQuality(incoming).event_fingerprint,
  });
  const metadata = existing.metadata && typeof existing.metadata === "object" ? existing.metadata : {};
  const confidence = quality.corroboration_state === CORROBORATION_STATES.DISPUTED
    ? quality.confidence
    : Math.min(96, Math.max(Number(existing.confidence || 0), Number(incoming.confidence || 0), quality.confidence));
  const status = quality.corroboration_state === CORROBORATION_STATES.CONFIRMED
    ? "verified"
    : quality.corroboration_state === CORROBORATION_STATES.UNVERIFIED || quality.corroboration_state === CORROBORATION_STATES.DISPUTED
      ? "signal"
      : "developing";
  const occurredAt = existing.occurred_at || incoming.occurred_at;
  const evidenceKey = text => String(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const oldSummary = existing.summary || '';
  const newSummary = incoming.summary || '';
  const updates = Array.isArray(metadata.incident_updates) ? metadata.incident_updates : [];
  const known = evidenceKey([oldSummary, ...updates.map(update => update.text)].join(' '));
  const additions = newSummary.split(/(?<=[.!?])\s+/).filter(sentence => {
    const key = evidenceKey(sentence);
    return key.split(' ').length >= 4 && !known.includes(key);
  });
  const attributed = additions.length && oldSummary && incoming.source_name ? `${incoming.source_name} reports: ${additions.join(' ')}` : additions.join(' ');
  const summary = !oldSummary || evidenceKey(oldSummary) === evidenceKey(existing.title || '') && newSummary.length > oldSummary.length
    ? newSummary || oldSummary : [oldSummary, attributed].filter(Boolean).join(' ').slice(0, 2400);
  const additionalEvidence = existing.id && additions.length && incoming.source_url && summary.length >= 2400
    ? { text: additions.join(' ').slice(0, 600), source_url: incoming.source_url, source_name: incoming.source_name } : null;
  const severityRank = { low: 0, medium: 1, high: 2, critical: 3 };
  const severity = quality.corroboration_state !== CORROBORATION_STATES.DISPUTED &&
    severityRank[incoming.severity] > (severityRank[existing.severity] ?? -1) ? incoming.severity : existing.severity;
  const improveCategory = incoming.category && incoming.category !== 'military' && ['military', 'general', 'unknown_activity'].includes(existing.category);
  const ranks = { unresolved: 0, country: 1, administrative: 2, city: 3, exact: 4 };
  const oldLocation = metadata.event_location || {};
  const incomingLocation = incoming.metadata?.event_location || {};
  const oldRank = ranks[oldLocation.level] ?? (existing.lat != null ? 3 : existing.country_code ? 1 : 0);
  const newRank = ranks[incomingLocation.level] ?? 0;
  const improveLocation = existing.id && newRank > oldRank &&
    (!existing.country_code || !incoming.country_code || existing.country_code === incoming.country_code);
  if (isDeepStrictEqual(quality, existingQuality) &&
      confidence === existing.confidence && status === existing.status &&
      quality.raw_report_count === existing.source_count && occurredAt === existing.occurred_at &&
      (!incoming.country_code || existing.country_code) && !improveLocation && !improveCategory &&
      summary === oldSummary && !additionalEvidence && severity === existing.severity && (metadata.incident_correlation || !incoming.metadata?.incident_correlation)) {
    return null;
  }
  return {
    metadata: {
      ...metadata, intelligence_pipeline: "conflict", event_quality: quality,
      ...(additionalEvidence && { incident_updates: [...updates.filter(update => update.source_url !== additionalEvidence.source_url), additionalEvidence].slice(-8) }),
      ...(!metadata.incident_correlation && incoming.metadata?.incident_correlation && { incident_correlation: incoming.metadata.incident_correlation }),
      ...(incoming.metadata?.incident_segment && { incident_segment: incoming.metadata.incident_segment }),
      timeline: { ...incoming.metadata?.timeline, ...metadata.timeline, occurred_at: occurredAt },
      ...(improveLocation && { event_location: incomingLocation, normalization: incoming.metadata.normalization }),
    },
    confidence,
    status,
    source_count: quality.raw_report_count,
    occurred_at: occurredAt,
    ...(summary !== oldSummary && { summary }),
    ...(severity && severity !== existing.severity && { severity }),
    ...(improveCategory && { category: incoming.category, subcategory: incoming.subcategory, weapon_type: incoming.weapon_type }),
    ...(improveLocation && { lat: incoming.lat, lon: incoming.lon, location_label: incoming.location_label }),
    ...(incoming.country_code && !existing.country_code ? { country_code: incoming.country_code } : {}),
  };
}

async function insertPromotedEvent(payload = {}, db = supabase) {
  const quality = promotionUpdate({}, payload);
  const initial = { ...payload, ...quality, metadata: { ...payload.metadata, ...quality.metadata } };
  let result = await db.from("events").insert([initial]);
  if (result.error && isSchemaColumnError(result.error)) {
    result = await db.from("events").insert([pickCoreEventPayload(initial)]);
  }
  return result;
}

async function promoteConflictFeedItemsToEvents(items = [], options = {}) {
  const logger = options.logger || console;
  const db = options.db || supabase;
  const now = options.now ?? Date.now();
  const limit = readPositiveInteger(options.limit, PROMOTION_LIMIT);
  const result = {
    ok: true,
    considered_count: 0,
    candidate_count: 0,
    promoted_count: 0,
    merged_count: 0,
    duplicate_count: 0,
    skipped_non_operational_count: 0,
    skipped_old_count: 0,
    skipped_future_count: 0,
    skipped_missing_timestamp_count: 0,
    deferred_count: 0,
    updated_count: 0,
    eligible_event_count: 0,
    failed_normalization_count: 0,
    insufficient_evidence_count: 0,
    rejection_reasons: {},
    eligible_report_regions: {},
    skipped_low_relevance_count: 0,
    skipped_no_location_count: 0,
    retained_without_point_count: 0,
    error_count: 0,
    errors: []
  };

  const sourceItems = Array.isArray(items) ? items : [];
  const eligible = [];
  const reject = (reason) => { result.rejection_reasons[reason] = (result.rejection_reasons[reason] || 0) + 1; };

  for (const item of sourceItems.flatMap(item => item?.is_conflict_relevant === true && item.url && !item.raw?._context_only ? splitReportedIncidents(item) : [item])) {
    result.considered_count += 1;

    const narrative = item?.title && item.url && item.is_conflict_relevant !== false && item.raw?._context_only !== true
      ? getEventNarrativeText(item) : "";
    const rejection = getPromotionRejection(item, narrative);
    if (rejection) {
      result.skipped_non_operational_count += 1;
      result.insufficient_evidence_count += 1;
      reject(rejection);
      continue;
    }

    if (!safeDate(item.occurred_at || item.raw?._original_occurred_at || item.published_at)) {
      result.skipped_missing_timestamp_count += 1;
      reject("missing_original_timestamp");
      continue;
    }
    if (!isActiveConflictItem(item, now)) {
      if (originalConflictTimestamp(item) > now) { result.skipped_future_count += 1; reject("future_timestamp"); }
      else { result.skipped_old_count += 1; reject("expired"); }
      continue;
    }

    result.candidate_count += 1;

    let normalized;
    try {
      normalized = options.memoize
        ? options.memoize("promotion", item, () => normalizeConflictItemToEventPayload(item, narrative))
        : normalizeConflictItemToEventPayload(item, narrative);
    } catch {
      result.failed_normalization_count += 1;
      result.error_count += 1;
      reject("normalization_failed");
      continue;
    }
    if (!normalized.event_eligible) {
      result.insufficient_evidence_count += 1;
      reject(normalized.reason);
      continue;
    }

    const payload = normalized.event;
    if (!isActiveConflictItem(payload, now)) {
      result.skipped_low_relevance_count += 1;
      reject("expired_original_occurrence");
      continue;
    }
    result.eligible_event_count += 1;
    if (!normalized.map_eligible) result.retained_without_point_count += 1;
    const region = payload.metadata?.normalization?.event_region || "unassigned";
    result.eligible_report_regions[region] = (result.eligible_report_regions[region] || 0) + 1;
    eligible.push(payload);
    if (eligible.length === EVENT_LOOKUP_BATCH_SIZE) await flushPromotions();
  }
  if (eligible.length) await flushPromotions();

  async function flushPromotions() {
    const exactMatches = options.memoize ? await readPromotionMatches(eligible, "dedupe_key", db) : new Map();
    const urlMatches = options.memoize
      ? await readPromotionMatches(eligible.filter(payload => !exactMatches.get(payload.dedupe_key)), "source_url", db)
      : new Map();
    for (const payload of eligible) {
      try {
        const cached = exactMatches.get(payload.dedupe_key) || (!payload.metadata?.incident_segment && urlMatches.get(payload.source_url));
        if (cached && !promotionUpdate(cached, payload)) {
          result.duplicate_count += 1;
          continue;
        }
        const existing = await findExistingEvent(payload, db);
        if (existing) {
          const update = promotionUpdate(existing, payload);
          if (!update) {
            result.duplicate_count += 1;
            continue;
          }
          exactMatches.delete(existing.dedupe_key);
          urlMatches.delete(existing.source_url);
          const { error } = await db.from("events").update(update).eq("id", existing.id);
          if (error) {
            result.error_count += 1;
            result.errors.push(error.message || String(error));
          } else if (update.source_count > Number(readEventQuality(existing).raw_report_count || 0)) {
            result.updated_count += 1;
            result.merged_count += 1;
          } else {
            result.updated_count += 1;
            result.duplicate_count += 1;
          }
          continue;
        }

        if (result.promoted_count >= limit) {
          result.deferred_count += 1;
          continue;
        }
        const { error } = await insertPromotedEvent(payload, db);
        if (error) {
          if (error.code === "23505") {
            const existing = await findExistingEvent(payload, db);
            if (existing) { result.duplicate_count += 1; continue; }
          }
          result.error_count += 1;
          result.errors.push(error.message || String(error));
          logger.warn?.(`[conflict] event promotion insert failed: ${error.message || error}`);
          continue;
        }

        result.promoted_count += 1;
      } catch (error) {
        result.error_count += 1;
        result.errors.push(error?.message || String(error));
        logger.warn?.(`[conflict] event promotion failed: ${error?.message || error}`);
      }
    }
    eligible.length = 0;
  }

  if (result.error_count > 0) result.ok = false;
  return result;
}

export {
  findExistingEvent,
  promotionUpdate,
  hasOperationalEventSignal,
  isIntelWireOnlyNewsText,
  isPromotableOperationalItem,
  promoteConflictFeedItemsToEvents
};
