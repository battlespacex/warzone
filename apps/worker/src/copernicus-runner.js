import { readCopernicusConfig, getCopernicusConfigStatus } from "./copernicus-config.js";
import { buildObservationCacheKey, CopernicusHttpError, findBestObservation } from "./copernicus-service.js";
import { deleteSatellitePreviewFromS3 } from "./copernicus-storage.js";
import { isSatelliteSourcePreviewUrl, resolveSatelliteSourcePreview } from "../../shared/satellite-source-preview.js";
import { INCIDENT_GEOGRAPHY_POLICY, hasTrustedMapCoordinates, isPublicNewsReport, readEventLocation } from "../../shared/event-location-policy.js";
import {
  canCreateSatellitePreview,
  canStartSatelliteJob,
  getCopernicusStatusSummary,
  getUsageRow,
  incrementUsage,
  setRateLimitedUntil,
  summarizeCopernicusUsage,
} from "./copernicus-usage.js";
import {
  getSatelliteExpiresAt,
  isEventEligibleForCopernicus,
  sanitizeForLog,
} from "./copernicus-utils.js";

const TERMINAL_STATUSES = new Set(["available", "unavailable", "permanent_error", "expired"]);
const WORKING_STATUSES = new Set(["searching", "processing"]);

function toIso(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function getBackoffIso(attemptCount = 0, baseMs = 15 * 60 * 1000) {
  const attempt = Math.max(0, Number(attemptCount || 0));
  const exponential = Math.min(8 * 60 * 60 * 1000, baseMs * (2 ** attempt));
  const jitter = Math.floor(Math.random() * Math.min(10 * 60 * 1000, exponential * 0.25));
  return new Date(Date.now() + exponential + jitter).toISOString();
}

function nextUtcDayIso() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

function prioritizeCandidateEvents(candidates) {
  return [...candidates].sort((a, b) => {
    const priority = (event) => (event.category === "strike" ? 0 : 2) + (event.severity === "critical" ? 0 : 1);
    return priority(a) - priority(b) || Date.parse(b.occurred_at) - Date.parse(a.occurred_at);
  });
}

function buildStorageKey(config, event, cacheKey, mimeType = "image/png") {
  const eventTime = new Date(event.occurred_at || Date.now());
  const yyyy = String(eventTime.getUTCFullYear());
  const mm = String(eventTime.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(eventTime.getUTCDate()).padStart(2, "0");
  const ext = mimeType.includes("jpeg") || mimeType.includes("jpg") ? "jpg" : "png";
  const safeEventId = String(event.id || "event").replace(/[^a-z0-9_-]+/gi, "-").slice(0, 80);
  return `${config.s3Prefix}/${yyyy}/${mm}/${dd}/${safeEventId}/${cacheKey}.${ext}`;
}

function sanitizeErrorCode(error) {
  if (error instanceof CopernicusHttpError && error.status) return `http_${error.status}`;
  const message = String(error?.message || error || "").toLowerCase();
  if (message.includes("authentication")) return "auth_failed";
  if (message.includes("s3")) return "s3_failed";
  if (message.includes("too large")) return "image_too_large";
  return "processing_failed";
}

function sanitizeErrorMessage(error) {
  return sanitizeForLog(error?.message || error || "unknown error");
}

async function listCandidateEvents(supabase, config) {
  const cutoffIso = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("events")
    .select("id, category, subcategory, severity, title, summary, occurred_at, created_at, lat, lon, location_label, weapon_type, report_type, source_name, country_code, metadata, dedupe_key")
    .gte("occurred_at", cutoffIso)
    .in("severity", ["high", "critical"])
    .not("lat", "is", null)
    .not("lon", "is", null)
    .order("occurred_at", { ascending: false })
    .limit(Math.max(config.batchSize * 6, 500));
  if (error) throw error;
  return (data || []).filter(event => !isPublicNewsReport(event) ||
    readEventLocation(event).policyVersion === INCIDENT_GEOGRAPHY_POLICY && hasTrustedMapCoordinates(event));
}

async function getObservationForEvent(supabase, eventId) {
  const { data, error } = await supabase
    .from("event_satellite_observations")
    .select("id, status, attempt_count, next_retry_at")
    .eq("event_id", eventId)
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length ? data[0] : null;
}

function shouldAttemptObservation(row, config) {
  if (!row) return true;
  if (WORKING_STATUSES.has(String(row.status))) return false;
  if (row.status === "available") return false;
  if (row.status === "permanent_error" || row.status === "expired") return false;
  if (Number(row.attempt_count || 0) >= config.maxRetries) return false;
  const nextRetryAt = Date.parse(row.next_retry_at || "");
  return !Number.isFinite(nextRetryAt) || nextRetryAt <= Date.now();
}

async function upsertInitialObservation(supabase, event, status = "pending", reason = "") {
  const nowIso = new Date().toISOString();
  const payload = {
    event_id: event.id,
    status,
    provider: "copernicus",
    centre_latitude: Number(event.lat),
    centre_longitude: Number(event.lon),
    expires_at: getSatelliteExpiresAt(event),
    last_attempt_at: status === "pending" ? null : nowIso,
    updated_at: nowIso,
    error_code: reason || null,
  };
  const { data, error } = await supabase
    .from("event_satellite_observations")
    .upsert(payload, { onConflict: "event_id" })
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function claimObservation(supabase, row, event) {
  const baseRow = row || await upsertInitialObservation(supabase, event);
  const { data, error } = await supabase
    .from("event_satellite_observations")
    .update({
      status: "searching",
      last_attempt_at: new Date().toISOString(),
      attempt_count: Number(baseRow.attempt_count || 0) + 1,
      error_code: null,
      error_message_sanitized: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", baseRow.id)
    .in("status", ["pending", "retryable_error", "unavailable"])
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function updateObservation(supabase, id, payload) {
  const { data, error } = await supabase
    .from("event_satellite_observations")
    .update({
      ...payload,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function findCachedObservation(supabase, cacheKey, sourceItemId) {
  const { data, error } = await supabase
    .from("event_satellite_observations")
    .select("*")
    .eq("cache_key", cacheKey)
    .eq("status", "available")
    .gt("expires_at", new Date().toISOString())
    .limit(20);
  if (error) throw error;
  const exact = data?.find((row) => isSatelliteSourcePreviewUrl(row.image_url));
  if (exact) return exact;
  if (!sourceItemId) return null;
  // Copernicus QUICKLOOK is a product asset, independent of event bbox or preview dimensions.
  const byProduct = await supabase
    .from("event_satellite_observations")
    .select("*")
    .eq("source_item_id", sourceItemId)
    .eq("status", "available")
    .gt("expires_at", new Date().toISOString())
    .limit(20);
  if (byProduct.error) throw byProduct.error;
  return byProduct.data?.find((row) => isSatelliteSourcePreviewUrl(row.image_url)) || null;
}

function copyCachedPayload(cached, event, observation, cacheKey) {
  return {
    status: "available",
    provider: cached.provider || "copernicus",
    collection: cached.collection || observation.collection,
    observation_type: cached.observation_type || observation.observationType,
    acquisition_time: cached.acquisition_time || observation.acquisitionTime,
    event_time_relation: observation.eventTimeRelation,
    cloud_cover: cached.cloud_cover ?? observation.cloudCover,
    bbox: observation.bbox,
    centre_latitude: Number(event.lat),
    centre_longitude: Number(event.lon),
    source_item_id: cached.source_item_id || observation.sourceItemId,
    image_url: cached.image_url,
    storage_key: cached.storage_key,
    mime_type: cached.mime_type,
    width: cached.width,
    height: cached.height,
    byte_size: cached.byte_size,
    checksum: cached.checksum || null,
    etag: cached.etag || null,
    cache_key: cacheKey,
    next_retry_at: null,
    error_code: null,
    error_message_sanitized: null,
    expires_at: getSatelliteExpiresAt(event),
  };
}

async function markRetryableError(supabase, row, error, config) {
  const attemptCount = Number(row.attempt_count || 1);
  const maxed = attemptCount >= config.maxRetries;
  await updateObservation(supabase, row.id, {
    status: maxed ? "permanent_error" : "retryable_error",
    next_retry_at: maxed ? null : getBackoffIso(attemptCount),
    error_code: sanitizeErrorCode(error),
    error_message_sanitized: sanitizeErrorMessage(error),
  });
}

async function processOneEvent(supabase, event, config, logger = console, { checkCatalogQuota = false } = {}) {
  const existing = await getObservationForEvent(supabase, event.id);
  if (!shouldAttemptObservation(existing, config)) {
    return { ok: true, skipped: true, reason: "existing_state" };
  }
  if (checkCatalogQuota) {
    const guard = canStartSatelliteJob(await getUsageRow(supabase), config);
    if (!guard.ok) return { ok: true, quotaGuard: guard.reason };
  }

  const claimed = await claimObservation(supabase, existing, event);
  if (!claimed) return { ok: true, skipped: true, reason: "claim_lost" };

  try {
    logger.log?.(`[copernicus] catalog search started event=${event.id}`);
    const observation = await findBestObservation(config, event, {
      onCatalogRequest: () => incrementUsage(supabase, { catalog_requests_attempted: 1 }),
    });
    if (!observation) {
      await updateObservation(supabase, claimed.id, {
        status: "unavailable",
        next_retry_at: new Date(Date.now() + config.eventRefreshHours * 60 * 60 * 1000).toISOString(),
        error_code: "no_suitable_observation",
        error_message_sanitized: "No suitable recent Copernicus observation found",
      });
      return { ok: true, unavailable: true };
    }

    logger.log?.(`[copernicus] observation selected event=${event.id} collection=${observation.collection} acquisition=${observation.acquisitionTime}`);
    const cacheKey = buildObservationCacheKey(config, observation);
    const cached = await findCachedObservation(supabase, cacheKey, observation.sourceItemId);
    if (isSatelliteSourcePreviewUrl(cached?.image_url)) {
      await updateObservation(supabase, claimed.id, copyCachedPayload(cached, event, observation, cacheKey));
      await incrementUsage(supabase, { cache_hits: 1 });
      logger.log?.(`[copernicus] image cache hit event=${event.id} cache_key=${cacheKey}`);
      return { ok: true, cacheHit: true };
    }

    const previewGuard = canCreateSatellitePreview(await getUsageRow(supabase), config);
    if (!previewGuard.ok) {
      await updateObservation(supabase, claimed.id, {
        status: "pending",
        attempt_count: Math.max(0, Number(claimed.attempt_count || 1) - 1),
        next_retry_at: nextUtcDayIso(),
        error_code: previewGuard.reason,
      });
      return { ok: true, skipped: true, reason: previewGuard.reason };
    }

    await updateObservation(supabase, claimed.id, {
      status: "processing",
      collection: observation.collection,
      observation_type: observation.observationType,
      acquisition_time: observation.acquisitionTime,
      event_time_relation: observation.eventTimeRelation,
      cloud_cover: observation.cloudCover,
      bbox: observation.bbox,
      source_item_id: observation.sourceItemId,
      cache_key: cacheKey,
    });

    const imageUrl = await resolveSatelliteSourcePreview({ source_item_id: observation.sourceItemId });
    if (!imageUrl) throw new Error("Source-hosted Copernicus quicklook is unavailable");

    await updateObservation(supabase, claimed.id, {
      status: "available",
      provider: "copernicus",
      collection: observation.collection,
      observation_type: observation.observationType,
      acquisition_time: observation.acquisitionTime,
      event_time_relation: observation.eventTimeRelation,
      cloud_cover: observation.cloudCover,
      bbox: observation.bbox,
      centre_latitude: Number(event.lat),
      centre_longitude: Number(event.lon),
      source_item_id: observation.sourceItemId,
      image_url: imageUrl,
      storage_key: null,
      mime_type: null,
      width: null,
      height: null,
      byte_size: null,
      checksum: null,
      etag: null,
      cache_key: cacheKey,
      next_retry_at: null,
      error_code: null,
      error_message_sanitized: null,
      expires_at: getSatelliteExpiresAt(event),
    });
    await incrementUsage(supabase, { successful_images_generated: 1 });
    logger.log?.(`[copernicus] source quicklook available event=${event.id}`);
    return { ok: true, available: true };
  } catch (error) {
    const retryAfterMs = error instanceof CopernicusHttpError ? Number(error.retryAfterMs || 0) : 0;
    if (error instanceof CopernicusHttpError && error.status === 429) {
      const until = new Date(Date.now() + Math.max(retryAfterMs, 15 * 60 * 1000));
      await setRateLimitedUntil(supabase, until, "http_429");
      await incrementUsage(supabase, { http_429_responses: 1, failed_requests: 1, last_error_code: "http_429" });
      logger.warn?.(`[copernicus] rate limited until=${until.toISOString()}`);
    } else {
      await incrementUsage(supabase, { failed_requests: 1, last_error_code: sanitizeErrorCode(error) });
    }

    if (error instanceof CopernicusHttpError && error.permanent) {
      await updateObservation(supabase, claimed.id, {
        status: "permanent_error",
        error_code: sanitizeErrorCode(error),
        error_message_sanitized: sanitizeErrorMessage(error),
        next_retry_at: null,
      });
    } else {
      await markRetryableError(supabase, claimed, error, config);
    }
    logger.warn?.(`[copernicus] event=${event.id} failed code=${sanitizeErrorCode(error)} message=${sanitizeErrorMessage(error)}`);
    return { ok: false, error: sanitizeErrorCode(error) };
  }
}

async function runCopernicusSatelliteSync({ supabase, logger = console, config = readCopernicusConfig() } = {}) {
  const configStatus = getCopernicusConfigStatus(config);
  if (!config.enabled) return { ok: true, skipped: true, reason: "disabled" };
  if (!configStatus.ready) {
    logger.warn?.(`[copernicus] disabled by missing server config: ${configStatus.missing.join(", ")}`);
    return { ok: false, skipped: true, reason: "missing_config", missing: configStatus.missing };
  }

  const usage = await getUsageRow(supabase);
  const guard = canStartSatelliteJob(usage, config);
  if (!guard.ok) {
    logger.log?.(`[copernicus] quota guard activated reason=${guard.reason}`);
    return { ok: true, skipped: true, reason: guard.reason, status: summarizeCopernicusUsage(usage, config) };
  }

  const candidates = prioritizeCandidateEvents(await listCandidateEvents(supabase, config));
  const results = {
    ok: true,
    considered_count: candidates.length,
    examined_count: 0,
    eligible_count: 0,
    ineligible_count: 0,
    skip_reasons: {},
    processed_count: 0,
    skipped_count: 0,
    available_count: 0,
    cache_hit_count: 0,
    error_count: 0,
  };

  for (const event of candidates) {
    if (results.processed_count >= config.batchSize) break;
    results.examined_count += 1;
    const eligibility = isEventEligibleForCopernicus(event, config);
    if (!eligibility.eligible) {
      results.ineligible_count += 1;
      results.skipped_count += 1;
      results.skip_reasons[eligibility.reason] = (results.skip_reasons[eligibility.reason] || 0) + 1;
      continue;
    }
    results.eligible_count += 1;
    const result = await processOneEvent(supabase, event, config, logger, { checkCatalogQuota: true });
    if (result.quotaGuard) break;
    if (result.skipped) {
      if (result.reason === "daily_limit") results.processed_count += 1;
      results.skipped_count += 1;
      results.skip_reasons[result.reason] = (results.skip_reasons[result.reason] || 0) + 1;
      continue;
    }
    results.processed_count += 1;
    if (result.available) results.available_count += 1;
    if (result.cacheHit) results.cache_hit_count += 1;
    if (!result.ok) results.error_count += 1;
  }

  if (results.ineligible_count) await incrementUsage(supabase, { skipped_events: results.ineligible_count });
  results.status = await getCopernicusStatusSummary(supabase, config);
  if (results.error_count > 0) results.ok = false;
  logger.log?.(`[copernicus] cycle summary ${JSON.stringify({
    candidates: results.considered_count,
    examined: results.examined_count,
    eligible: results.eligible_count,
    requests: results.processed_count,
    available: results.available_count,
    cache_hits: results.cache_hit_count,
    skipped: results.skip_reasons,
    errors: results.error_count,
  })}`);
  return results;
}

async function cleanupExpiredSatelliteObservations({ supabase, logger = console, config = readCopernicusConfig() } = {}) {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("event_satellite_observations")
    .select("id, event_id, storage_key, status")
    .lt("expires_at", nowIso)
    .or("status.neq.expired,and(status.eq.expired,storage_key.not.is.null)")
    .limit(200);
  if (error) throw error;

  let expired = 0;
  let deleted = 0;
  for (const row of data || []) {
    const storageKey = row.storage_key;
    if (storageKey) {
      const pinned = await supabase.rpc("stratops_satellite_preview_is_pinned", { p_event_id: row.event_id, p_storage_key: storageKey });
      if (pinned.error || pinned.data !== false) {
        logger.warn?.("[copernicus] preview retained: report dependency review required");
        continue;
      }
    }
    await updateObservation(supabase, row.id, {
      status: "expired",
      error_code: null,
      error_message_sanitized: null,
    });
    expired += 1;

    if (!storageKey) continue;
    const refs = await supabase
      .from("event_satellite_observations")
      .select("id")
      .eq("storage_key", storageKey)
      .neq("status", "expired")
      .gt("expires_at", nowIso)
      .limit(1);
    if (!refs.error && (!refs.data || refs.data.length === 0)) {
      const deleteResult = await deleteSatellitePreviewFromS3(config, storageKey);
      if (deleteResult.ok) {
        deleted += 1;
        // Keep the key retryable unless the database atomically records proof of
        // successful object retirement and clears the image references.
        if (!await recordPreviewRetirement(supabase, row.id, storageKey)) {
          logger.warn?.('[copernicus] Preview retirement receipt unavailable; storage reference retained for retry.');
        }
      }
      else logger.warn?.(`[copernicus] cleanup delete failed key=${storageKey} error=${sanitizeForLog(deleteResult.error)}`);
    }
  }

  if (expired || deleted) {
    logger.log?.(`[copernicus] cleanup completed expired=${expired} deleted=${deleted}`);
  }
  return { ok: true, expired_count: expired, deleted_count: deleted };
}

export async function recordPreviewRetirement(supabase, observationId, storageKey) {
  try {
    const result = await supabase.rpc('stratops_record_preview_retirement', {
      p_observation_id: observationId, p_storage_key: storageKey,
    });
    return !result.error && result.data === true;
  } catch { return false; }
}

export {
  cleanupExpiredSatelliteObservations,
  listCandidateEvents,
  prioritizeCandidateEvents,
  processOneEvent,
  runCopernicusSatelliteSync,
};
