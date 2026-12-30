import { isSatelliteSourcePreviewUrl, resolveSatelliteSourcePreview } from "../../shared/satellite-source-preview.js";
import { isPublicNewsReport, matchesObservationCentre, readEventLocation } from "../../shared/event-location-policy.js";

const PUBLIC_SATELLITE_STATUSES = new Set(["available", "pending", "searching", "processing", "retryable_error"]);
const SATELLITE_CONTEXT_EVENT_BATCH_SIZE = 100;

function matchesStoredObservation(event, row) {
  const { level, precision } = readEventLocation(event);
  if (event.display_anchor || precision === "REGIONAL" ||
      ["administrative", "country", "unresolved"].includes(level)) return false;
  if (matchesObservationCentre(event, row)) return true;
  if (row.centre_latitude != null || row.centre_longitude != null ||
      row.status !== "available" || !isSatelliteSourcePreviewUrl(row.image_url) ||
      !Array.isArray(row.bbox) || row.bbox.length !== 4 || !row.bbox.every(Number.isFinite)) return false;

  // The Copernicus worker stores the event-centred search box, not the scene footprint.
  // A box clipped at a geographic limit cannot recover the original centre.
  const [west, south, east, north] = row.bbox;
  if (west <= -180 || east >= 180 || south <= -90 || north >= 90 || east <= west || north <= south) return false;
  return matchesObservationCentre(event, {
    centre_latitude: (south + north) / 2,
    centre_longitude: (west + east) / 2,
  });
}

function toPublicSatelliteContext(row = {}) {
  const status = String(row.status || "").toLowerCase();
  if (!PUBLIC_SATELLITE_STATUSES.has(status)) return null;
  if (status === "available" && !isSatelliteSourcePreviewUrl(row.image_url)) return null;

  const isRadar = String(row.observation_type || "").toLowerCase() === "sar_radar" ||
    String(row.collection || "").toLowerCase() === "sentinel-1-grd";

  return {
    id: row.id,
    status,
    provider: "Copernicus",
    collection: row.collection || "",
    productId: row.source_item_id || null,
    observationType: row.observation_type || "",
    acquisitionTime: row.acquisition_time || null,
    expiresAt: row.expires_at || null,
    eventTimeRelation: row.event_time_relation || "unknown",
    cloudCover: !isRadar && row.cloud_cover != null && Number.isFinite(Number(row.cloud_cover)) ? Number(row.cloud_cover) : null,
    imageUrl: status === "available" ? row.image_url : null,
    mimeType: row.mime_type || null,
    width: Number.isFinite(Number(row.width)) ? Number(row.width) : null,
    height: Number.isFinite(Number(row.height)) ? Number(row.height) : null,
    byteSize: Number.isFinite(Number(row.byte_size)) ? Number(row.byte_size) : null,
    updatedAt: row.updated_at || null,
    imageryType: isRadar ? "SAR radar" : "Natural colour",
    approximateResolution: "Source quicklook (reduced resolution)",
    disclaimer: "Source-hosted satellite scene quicklook, not an event-centred crop or live imagery. It does not independently confirm the reported event or its cause.",
    radarDisclaimer: isRadar
      ? "Synthetic-aperture radar imagery. Brightness and contrast do not represent natural visible colour."
      : null,
  };
}

async function attachSatelliteContextToEvents(supabase, events = [], { availableOnly = false } = {}) {
  const source = Array.isArray(events) ? events : [];
  const eventsById = new Map(source.map(event => [event.id, event]));
  const eventIds = [...new Set(source.map((event) => event?.id).filter(Boolean))];
  if (!eventIds.length) return source;

  try {
    const batches = [];
    for (let index = 0; index < eventIds.length; index += SATELLITE_CONTEXT_EVENT_BATCH_SIZE) {
      batches.push(eventIds.slice(index, index + SATELLITE_CONTEXT_EVENT_BATCH_SIZE));
    }
    const batchResults = await Promise.all(batches.map((batch) => {
      let query = supabase
        .from("event_satellite_observations")
        .select("id, event_id, status, collection, observation_type, acquisition_time, event_time_relation, cloud_cover, source_item_id, image_url, expires_at, mime_type, width, height, byte_size, updated_at, centre_latitude, centre_longitude, bbox")
        .in("event_id", batch);
      query = availableOnly
        ? query.eq("status", "available")
        : query.in("status", [...PUBLIC_SATELLITE_STATUSES]);
      return query.order("updated_at", { ascending: false });
    }));
    const data = batchResults
      .filter((result) => !result.error)
      .flatMap((result) => result.data || [])
      .sort((left, right) => String(right.updated_at || "").localeCompare(String(left.updated_at || "")));

    const byEvent = new Map();
    for (const row of data || []) {
      if (!eventsById.has(row.event_id) || byEvent.has(row.event_id) || !matchesStoredObservation(eventsById.get(row.event_id), row)) continue;
      const sourceImageUrl = row.status === "available"
        ? availableOnly ? row.image_url : await resolveSatelliteSourcePreview(row)
        : null;
      const publicContext = toPublicSatelliteContext(row.status === "available"
        ? { ...row, image_url: sourceImageUrl, width: null, height: null, byte_size: null, mime_type: null }
        : row);
      if (publicContext) byEvent.set(row.event_id, publicContext);
    }

    return source.map((event) => {
      const satelliteContext = byEvent.get(event.id);
      return satelliteContext ? { ...event, satellite_context: satelliteContext } :
        isPublicNewsReport(event) && (event.satellite_context || event.satelliteContext)
          ? { ...event, satellite_context: null, satelliteContext: null } : event;
    });
  } catch {
    return source;
  }
}

function attachAvailableSatelliteContextToEvents(supabase, events = []) {
  return attachSatelliteContextToEvents(supabase, events, { availableOnly: true });
}

export {
  attachAvailableSatelliteContextToEvents,
  attachSatelliteContextToEvents,
  toPublicSatelliteContext,
};
