import { applyConflictRetentionQuery, CONFLICT_RETENTION_HOURS, CONFLICT_RETENTION_MS, isConflictIntelligenceEvent } from "./conflict-retention.js";
import { CYBER_RELEVANCE_VERSION } from "./cyber-relevance.js";

const MAP_EVENT_HISTORY_WINDOW_HOURS = 7 * 24;
const MAP_EVENT_FULL_RELEVANCE_WINDOW_HOURS = CONFLICT_RETENTION_HOURS;
const MAP_EVENT_HISTORY_WINDOW_MS = MAP_EVENT_HISTORY_WINDOW_HOURS * 60 * 60 * 1000;
const MAP_EVENT_FULL_RELEVANCE_WINDOW_MS = MAP_EVENT_FULL_RELEVANCE_WINDOW_HOURS * 60 * 60 * 1000;

const MAP_EVENT_HISTORICAL_MIN_PRIORITY_SCORE = 80;
const MAP_EVENT_HISTORICAL_MIN_CONFIDENCE = 65;
const MAP_EVENT_HISTORICAL_MIN_SOURCE_COUNT = 2;

const GENERAL_EVENT_REPORT_TYPE_FILTER =
  "report_type.is.null,report_type.not.in.(flight_tracking,aircraft_telemetry,aircraft_tracking)";
const GENERAL_EVENT_SOURCE_FILTER =
  "source_name.is.null,and(source_name.not.ilike.*ads-b*,source_name.not.ilike.*airplanes.live*,source_name.not.ilike.*opensky*)";
const PUBLIC_NAVAL_POSITION_WINDOW_MS = 24 * 60 * 60 * 1000;
const CONFLICT_REPORT_TYPES = new Set(["news", "osint", "conflict", "reddit", "strike"]);
const PROCUREMENT_HEADLINE_ACTION = /\b(?:awards?|awarded|signs?|signed|approves?|approved|announces?|announced|secures?|secured|wins?|won|agrees? to|agreed to)\b.{0,70}\b(?:contracts?|procurement|purchases?|arms sales?|weapons? sales?|sales? of|acquisition|orders?|defen[cs]e budgets?)\b/i;

function isProcurementHeadline(title = "") {
  return PROCUREMENT_HEADLINE_ACTION.test(String(title));
}

function isReportedConflictMapEvent(event = {}) {
  return isConflictIntelligenceEvent(event) || CONFLICT_REPORT_TYPES.has(String(event.report_type || "").toLowerCase());
}

function getReportedConflictMapTimestamp(event = {}) {
  const timeline = event.metadata?.timeline;
  const stored = getEventTimestampMs(event);
  const sourceTime = Date.parse(event.raw?._original_occurred_at ||
    (timeline?.timestamp_basis === "source_occurrence" ? timeline.occurred_at : timeline?.published_at) || "");
  if (!Number.isFinite(sourceTime)) return stored;
  return stored === null ? sourceTime : Math.min(stored, sourceTime);
}

function retainReportedConflictMapEvent(event, now = Date.now()) {
  if (!isReportedConflictMapEvent(event)) return true;
  const timestamp = getReportedConflictMapTimestamp(event);
  return timestamp !== null && timestamp > now - CONFLICT_RETENTION_MS && timestamp <= now;
}

function isArchivedNavalSignal(event = {}, now = Date.now()) {
  const isAis = event.report_type === "signal" &&
    (String(event.source_key || "").startsWith("ais-") || String(event.dedupe_key || "").startsWith("ais-"));
  if (!isAis) return false;
  const observedAt = Date.parse(event.occurred_at || "");
  return !Number.isFinite(observedAt) || observedAt < now - PUBLIC_NAVAL_POSITION_WINDOW_MS;
}

function applyPublicNavalSignalQueryFilter(query, now = Date.now()) {
  const cutoff = new Date(now - PUBLIC_NAVAL_POSITION_WINDOW_MS).toISOString();
  return query.or(
    `occurred_at.gte.${cutoff},report_type.neq.signal,and(or(source_key.is.null,source_key.not.like.ais-*),or(dedupe_key.is.null,dedupe_key.not.like.ais-*))`
  );
}

function getEventTimestampMs(event = {}) {
  const value = event.occurred_at || event.occurredAt || event.published_at || event.publishedAt;
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : null;
}

function getEventSourceCount(event = {}) {
  const metadata = event.metadata && typeof event.metadata === "object" ? event.metadata : {};
  const corroboration = metadata.corroboration && typeof metadata.corroboration === "object"
    ? metadata.corroboration
    : {};
  const values = [
    event.source_count,
    event.independent_source_count,
    metadata.source_count,
    metadata.independent_source_count,
    corroboration.source_count,
    corroboration.independent_source_count,
  ]
    .map(Number)
    .filter(Number.isFinite);
  return values.length ? Math.max(...values) : 1;
}

function isMapEventHistoricallyRelevant(event = {}, options = {}) {
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  if (isReportedConflictMapEvent(event)) return retainReportedConflictMapEvent(event, now);
  const timestamp = getEventTimestampMs(event);
  if (!Number.isFinite(timestamp)) return true;

  const ageMs = Math.max(0, now - timestamp);
  if (ageMs <= MAP_EVENT_FULL_RELEVANCE_WINDOW_MS) return true;
  if (ageMs > MAP_EVENT_HISTORY_WINDOW_MS) return false;

  const severity = String(event.severity || "").trim().toLowerCase();
  if (severity === "high" || severity === "critical") return true;
  if (event.is_breaking === true || event.isBreaking === true) return true;
  if (getEventSourceCount(event) >= MAP_EVENT_HISTORICAL_MIN_SOURCE_COUNT) return true;

  const metadata = event.metadata && typeof event.metadata === "object" ? event.metadata : {};
  const priority = Number(event.priority_score ?? event.priorityScore ?? metadata.priority_score);
  const confidence = Number(event.confidence ?? event.confidence_score ?? metadata.confidence_score);
  return (
    Number.isFinite(priority) &&
    priority >= MAP_EVENT_HISTORICAL_MIN_PRIORITY_SCORE &&
    Number.isFinite(confidence) &&
    confidence >= MAP_EVENT_HISTORICAL_MIN_CONFIDENCE
  );
}

function buildMapEventHistoricalQueryFilter(options = {}) {
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const fullRelevanceCutoff = new Date(now - MAP_EVENT_FULL_RELEVANCE_WINDOW_MS).toISOString();
  return [
    `occurred_at.gte.${fullRelevanceCutoff}`,
    "severity.in.(high,critical)",
    `source_count.gte.${MAP_EVENT_HISTORICAL_MIN_SOURCE_COUNT}`,
    "is_breaking.eq.true",
    `and(priority_score.gte.${MAP_EVENT_HISTORICAL_MIN_PRIORITY_SCORE},confidence.gte.${MAP_EVENT_HISTORICAL_MIN_CONFIDENCE})`,
  ].join(",");
}

function applyGeneralEventDeliveryFilters(query) {
  return query
    .or(GENERAL_EVENT_REPORT_TYPE_FILTER)
    .or(GENERAL_EVENT_SOURCE_FILTER)
    .or(`metadata->cyber_relevance->>version.is.null,metadata->cyber_relevance->>version.neq.${CYBER_RELEVANCE_VERSION},metadata->cyber_relevance->>verdict.in.(relevant,outside-domain)`);
}

function applyMapEventHistoricalQueryFilter(query, options = {}) {
  const now = options.now ?? Date.now();
  const cutoff = new Date(now - CONFLICT_RETENTION_MS).toISOString();
  return applyConflictRetentionQuery(query, now)
    .or(`report_type.is.null,report_type.not.in.(${[...CONFLICT_REPORT_TYPES].join(",")}),and(occurred_at.gt.${cutoff},occurred_at.lte.${new Date(now).toISOString()})`)
    .or(buildMapEventHistoricalQueryFilter({ now }));
}

export {
  GENERAL_EVENT_REPORT_TYPE_FILTER,
  GENERAL_EVENT_SOURCE_FILTER,
  MAP_EVENT_FULL_RELEVANCE_WINDOW_HOURS,
  MAP_EVENT_FULL_RELEVANCE_WINDOW_MS,
  MAP_EVENT_HISTORICAL_MIN_CONFIDENCE,
  MAP_EVENT_HISTORICAL_MIN_PRIORITY_SCORE,
  MAP_EVENT_HISTORICAL_MIN_SOURCE_COUNT,
  MAP_EVENT_HISTORY_WINDOW_HOURS,
  MAP_EVENT_HISTORY_WINDOW_MS,
  PUBLIC_NAVAL_POSITION_WINDOW_MS,
  applyGeneralEventDeliveryFilters,
  applyMapEventHistoricalQueryFilter,
  applyPublicNavalSignalQueryFilter,
  buildMapEventHistoricalQueryFilter,
  getEventTimestampMs,
  isArchivedNavalSignal,
  isMapEventHistoricallyRelevant,
  isProcurementHeadline,
  getReportedConflictMapTimestamp,
  isReportedConflictMapEvent,
  retainReportedConflictMapEvent,
};
