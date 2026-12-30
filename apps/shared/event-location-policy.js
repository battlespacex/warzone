import { lookupLocalCountry } from "./country-reference.js";
import { PUBLIC_REPORT_COUNTRY_BOUNDS } from "./public-report-country-bounds.js";
export const INCIDENT_GEOGRAPHY_POLICY = "incident-v4";

export function isReviewedIncidentGeography(version) {
  return /^incident-v(?:[2-9]|[1-9]\d+)$/.test(String(version || ''));
}

export function hasCurrentIncidentGeography(event) {
  return !isPublicNewsReport(event) || isReviewedIncidentGeography(readEventLocation(event).policyVersion) ||
    event.metadata?.cyber_relevance?.verdict === 'relevant';
}

export function shareIncidentGeography(left, right) {
  const a = readEventLocation(left), b = readEventLocation(right);
  const aCountry = lookupLocalCountry(a.event_country || left.country_code)?.alpha2;
  const bCountry = lookupLocalCountry(b.event_country || right.country_code)?.alpha2;
  return !(aCountry && bCountry && aCountry !== bCountry) &&
    !(aCountry && aCountry === bCountry && a.event_region && b.event_region && a.event_region !== b.event_region);
}

export function matchesObservationCentre(event, observation) {
  if (!isPublicNewsReport(event)) return true;
  if (!isReviewedIncidentGeography(readEventLocation(event).policyVersion) || !hasTrustedMapCoordinates(event) ||
      !hasFiniteCoordinates(observation.centre_latitude, observation.centre_longitude)) return false;
  return Math.abs(Number(event.lat) - Number(observation.centre_latitude)) < 0.0001 &&
    Math.abs(Number(event.lon) - Number(observation.centre_longitude)) < 0.0001;
}

const LOCATION_PRECISION = Object.freeze({
  EXACT: "EXACT",
  LOCAL: "LOCAL",
  REGIONAL: "REGIONAL",
  UNKNOWN: "UNKNOWN",
});

const MAP_MARKER_PRECISIONS = new Set([
  LOCATION_PRECISION.EXACT,
  LOCATION_PRECISION.LOCAL,
]);

const UNSAFE_LOCATION_METHOD_RE =
  /(?:^|_)(?:source|publisher|feed_region|country_center|country_centroid|hotspot|synthetic)(?:_|$)/i;

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function normalizeLocationPrecision(value, fallback = LOCATION_PRECISION.UNKNOWN) {
  const normalized = String(value || "").trim().toUpperCase();
  if (["EXACT", "EXACT_COORDINATES", "FACILITY", "AIRPORT", "PORT", "MILITARY_BASE"].includes(normalized)) {
    return LOCATION_PRECISION.EXACT;
  }
  if (["LOCAL", "CITY", "TOWN", "DISTRICT", "CAPITAL", "NEAR_CITY", "NEAR_LOCALITY"].includes(normalized)) {
    return LOCATION_PRECISION.LOCAL;
  }
  if (["REGIONAL", "REGION", "AREA", "PROVINCE", "STATE", "MARITIME_AREA", "COUNTRY_HINT", "COUNTRY"].includes(normalized)) {
    return LOCATION_PRECISION.REGIONAL;
  }
  if (["UNKNOWN", "NONE", "MISSING", "NOT_FOUND"].includes(normalized)) {
    return LOCATION_PRECISION.UNKNOWN;
  }
  return fallback;
}

function readEventLocation(event = {}) {
  const metadata = asObject(event.metadata);
  const normalization = asObject(metadata.normalization);
  const eventLocation = asObject(metadata.event_location);
  const precision = normalizeLocationPrecision(
    event.location_precision ||
    event.locationPrecision ||
    eventLocation.precision ||
    normalization.location_precision,
    ""
  );
  const method = String(
    event.location_method ||
    event.locationMethod ||
    eventLocation.method ||
    normalization.location_method ||
    normalization.location_source ||
    ""
  ).trim();
  const confidenceValue = Number(
    event.location_confidence ??
    event.locationConfidence ??
    eventLocation.confidence ??
    normalization.location_confidence ??
    NaN
  );

  return {
    precision: precision || null,
    method: method || null,
    confidence: Number.isFinite(confidenceValue) ? confidenceValue : null,
    event_country: event.event_country || event.eventCountry || eventLocation.country || normalization.event_country || null,
    level: event.location_level || eventLocation.level || normalization.location_level || null,
    policyVersion: event.location_policy_version || eventLocation.policy_version || normalization.geography_policy_version || null,
    bounds: event.location_bounds || eventLocation.bounds || null,
    event_region: event.event_region || event.eventRegion || eventLocation.region || normalization.event_region || null,
    event_city: event.event_city || event.eventCity || eventLocation.city || normalization.event_city || null,
    event_place: event.event_place || event.eventPlace || eventLocation.place || normalization.event_place || null,
    source_country: event.source_country || event.sourceCountry || normalization.source_country || normalization.publisher_country || null,
    source_region: event.source_region || event.sourceRegion || normalization.source_region || normalization.publisher_region || null,
  };
}

function getLocationLevel(location = {}) {
  if (["exact", "city", "administrative", "country", "unresolved"].includes(location.level)) return location.level;
  if (location.precision === LOCATION_PRECISION.EXACT) return "exact";
  if (location.precision === LOCATION_PRECISION.LOCAL) return "city";
  if (location.event_country) return location.event_region && location.method !== "text_country_context" ? "administrative" : "country";
  return "unresolved";
}

function getReportedAreaBounds(location = {}) {
  const level = getLocationLevel(location);
  if (!["country", "administrative"].includes(level)) return null;
  const countryCode = lookupLocalCountry(location.event_country)?.alpha2;
  const bounds = location.bounds || (level === "country" && PUBLIC_REPORT_COUNTRY_BOUNDS[countryCode]);
  if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isFinite)) return null;
  const [west, south, east, north] = bounds;
  if (west < -180 || east > 180 || south < -90 || north > 90 ||
      east <= west || east - west > 180 || north <= south) return null;
  const centerLat = (south + north) / 2, centerLon = (west + east) / 2;
  return isPointWithinReportCountry(centerLat, centerLon, countryCode) ? bounds : null;
}

// A bounds midpoint is a display reference for the named area only.
export function getReportedAreaAnchor(location) {
  const bounds = getReportedAreaBounds(location);
  return bounds ? { lon: (bounds[0] + bounds[2]) / 2, lat: (bounds[1] + bounds[3]) / 2 } : null;
}

export function getEventDisplayAnchor(event) {
  if (isUnverifiedSirenReport(event) || event.category === 'cyber') return null;
  const stored = asObject(event.metadata?.event_location);
  const location = readEventLocation(event);
  if (!isReviewedIncidentGeography(location.policyVersion) || location.precision !== LOCATION_PRECISION.REGIONAL ||
      !/^text_(?:administrative|country_context)$/.test(location.method || '') ||
      event.metadata?.normalization?.incident_disposition && event.metadata.normalization.incident_disposition !== 'reported_incident') return null;
  const geo = getReportedGeography(event, location);
  if (!geo.code || geo.conflicting || geo.publisherPoint || geo.malformed || geo.unsafeMethod) return null;
  const anchor = getReportedAreaAnchor(location);
  if (!anchor) return null;
  const lat = event.display_anchor?.lat ?? stored.regional_anchor_latitude;
  const lon = event.display_anchor?.lon ?? stored.regional_anchor_longitude;
  return hasFiniteCoordinates(lat, lon) && Math.abs(Number(lat) - anchor.lat) < 0.0001 &&
    Math.abs(Number(lon) - anchor.lon) < 0.0001 ? anchor : null;
}

function isMapMarkerPrecision(value) {
  return MAP_MARKER_PRECISIONS.has(normalizeLocationPrecision(value));
}

function isUnsafeLocationMethod(value) {
  return UNSAFE_LOCATION_METHOD_RE.test(String(value || ""));
}

function hasFiniteCoordinates(latValue, lonValue) {
  if (!["number", "string"].includes(typeof latValue) || !["number", "string"].includes(typeof lonValue) ||
    (typeof latValue === "string" && !latValue.trim()) ||
    (typeof lonValue === "string" && !lonValue.trim())) return false;
  const lat = Number(latValue);
  const lon = Number(lonValue);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 && lat <= 90 &&
    lon >= -180 && lon <= 180 &&
    !(Math.abs(lat) < 0.000001 && Math.abs(lon) < 0.000001)
  );
}

function hasTrustedMapCoordinates(event = {}, options = {}) {
  if (isUnverifiedSirenReport(event)) return false;
  const location = readEventLocation(event);
  if (location.method && isUnsafeLocationMethod(location.method)) return false;
  if (location.precision && !isMapMarkerPrecision(location.precision)) return false;
  const lat = options.lat ?? event.lat ?? event.latitude;
  const lon = options.lon ?? event.lon ?? event.longitude;
  return hasFiniteCoordinates(lat, lon) && (!isPublicNewsReport(event) || publicReportMapEligible(event, lat, lon));
}

function isUnverifiedSirenReport(event = {}) {
  return /^oref\|iwr:/i.test(event.dedupe_key || "") || /^iwr:/i.test(event.alert_key || "") ||
    event.metadata?.geography_status === "unverified_alert" ||
    (/^oref\|/i.test(event.dedupe_key || "") && Number(event.lat) === 31.5 && Number(event.lon) === 35);
}

function isPublicNewsReport(event = {}) {
  return /^(news|osint|conflict|reddit|strike)$/i.test(event.report_type || "") ||
    /^GDELT$/i.test(event.source_name || "") ||
    isReviewedIncidentGeography(event.location_policy_version) ||
    isReviewedIncidentGeography(event.metadata?.normalization?.geography_reconciled_version) ||
    event.metadata?.intelligence_pipeline === "conflict" || /^conflict-feed:/i.test(event.dedupe_key || "");
}

function cleanStructuredPlace(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 120 ||
      /[^\p{L}\p{M}\p{N} .,'’&()\-]/u.test(value) ||
      /\b(?:says?|said|according to|report(?:s|ed|edly)?|announc(?:es|ed)|attack(?:s|ed)?|strike(?:s|s? hit)|claims?|coalition|coordinates|unknown)\b/i.test(value)) return null;
  const parts = value.trim().split(/,\s*/);
  if (parts.length > 4 || parts.some(part => !/\p{L}/u.test(part) || part.trim().split(/\s+/).length > 7)) return null;
  return parts.join(", ");
}

function explicitPlaceCountry(value) {
  // Only a delimited country name counts here. Broad narrative mentions and
  // publisher/operator names must not become event countries.
  if (typeof value !== "string") return null;
  for (const part of value.slice(0, 250).split(",").slice(1, 4)) {
    const country = lookupLocalCountry(part.trim().replace(/[.;:]$/, ""));
    if (country && part.trim().length > 3) return country;
  }
  return null;
}

function getReportedGeography(event = {}, location = readEventLocation(event)) {
  const raw = asObject(event.raw);
  const rawLocation = asObject(raw._event_location);
  const reviewedRaw = isReviewedIncidentGeography(rawLocation.policy_version);
  const authoritative = isReviewedIncidentGeography(location.policyVersion) || reviewedRaw;
  const metadataLocation = asObject(event.metadata?.event_location);
  const normalization = asObject(event.metadata?.normalization);
  const labelCountry = !reviewedRaw ? explicitPlaceCountry(event.location_label) : null;
  const countryFields = reviewedRaw ? [rawLocation.country, event.country] :
    [location.event_country, rawLocation.country, event.country_code, event.country, labelCountry?.name];
  const country = countryFields
    .map(lookupLocalCountry).find(Boolean) || null;
  const namedCountry = !authoritative ? explicitPlaceCountry(event.title) : null;
  const countries = new Set([
    country?.alpha2, namedCountry?.alpha2, labelCountry?.alpha2,
    ...(reviewedRaw ? countryFields : [...countryFields, event.event_country_code, metadataLocation.country, normalization.event_country])
      .map(value => lookupLocalCountry(value)?.alpha2),
  ].filter(Boolean));
  const code = country?.alpha2 || namedCountry?.alpha2;
  const sourceLat = event.publisher_lat ?? event.source_lat ?? normalization.publisher_lat ?? normalization.source_lat ??
    raw.publisher_lat ?? raw.source_lat;
  const sourceLon = event.publisher_lon ?? event.source_lon ?? normalization.publisher_lon ?? normalization.source_lon ??
    raw.publisher_lon ?? raw.source_lon;
  const explicitMethod = location.method || rawLocation.method;
  return {
    authoritative,
    code,
    country: country?.name || namedCountry?.name || null,
    namedCountry: namedCountry?.alpha2 || null,
    conflicting: countries.size > 1,
    publisherPoint: hasFiniteCoordinates(sourceLat, sourceLon) &&
      Math.abs(Number(event.lat ?? rawLocation.latitude ?? NaN) - Number(sourceLat)) < 0.000001 &&
      Math.abs(Number(event.lon ?? rawLocation.longitude ?? NaN) - Number(sourceLon)) < 0.000001,
    malformed: [...(reviewedRaw ? [] : [event.location_label, location.event_city, location.event_place, location.event_region]),
      rawLocation.city, rawLocation.place, rawLocation.region].some(value => value != null && value !== "" && !cleanStructuredPlace(value)),
    unsafeMethod: isUnsafeLocationMethod(explicitMethod),
  };
}

function isPointWithinReportCountry(lat, lon, code) {
  const bounds = code && PUBLIC_REPORT_COUNTRY_BOUNDS[code];
  if (!bounds) return true;
  const [west, south, east, north] = bounds;
  const margin = 0.25;
  return Number(lat) >= south - margin && Number(lat) <= north + margin &&
    (east - west > 180 || Number(lon) >= west - margin && Number(lon) <= east + margin);
}

function publicReportMapEligible(event, lat, lon) {
  const location = readEventLocation(event);
  const geo = getReportedGeography(event, location);
  return event.map_eligible !== false && event.mapEligible !== false && event.metadata?.normalization?.map_eligible !== false &&
    !geo.conflicting && !geo.publisherPoint && !geo.malformed && !geo.unsafeMethod &&
    Boolean(geo.code && (location.precision === LOCATION_PRECISION.LOCAL && /^text_(?:near_)?(?:city|capital|locality|town)$/i.test(location.method || "") ||
      location.precision === LOCATION_PRECISION.EXACT && location.method === 'verified_affected_site')) &&
    isPointWithinReportCountry(lat, lon, geo.code);
}

export {
  LOCATION_PRECISION,
  hasFiniteCoordinates,
  hasTrustedMapCoordinates,
  isMapMarkerPrecision,
  isUnsafeLocationMethod,
  normalizeLocationPrecision,
  readEventLocation,
  cleanStructuredPlace,
  getReportedGeography,
  getLocationLevel,
  getReportedAreaBounds,
  isPointWithinReportCountry,
  isPublicNewsReport,
  isUnverifiedSirenReport,
};
