import crypto from "crypto";
import { classifyCyberRelevance, filterCyberEvent, readCyberIncidentGeography } from "../../shared/cyber-relevance.js";
import { lookupLocalCountry } from "../../shared/country-reference.js";
import { isConsistentReportCountry } from "../../shared/report-country-geometry.js";
import { isStrategicIntelligence, summarizeIntelligenceTopic } from "../../shared/regional-intelligence.js";
import { isConflictIntelligenceEvent } from "../../shared/conflict-retention.js";
import { isProcurementHeadline } from "../../shared/map-event-policy.js";
import {
  LOCATION_PRECISION,
  INCIDENT_GEOGRAPHY_POLICY,
  cleanStructuredPlace,
  getReportedGeography,
  getReportedAreaAnchor,
  hasFiniteCoordinates,
  isPublicNewsReport,
  isMapMarkerPrecision,
  isUnsafeLocationMethod,
  normalizeLocationPrecision,
  readEventLocation
} from "../../shared/event-location-policy.js";
import { OPERATIONAL_LOCATION_CATALOG } from "./operational-location-catalog.js";
import { getIntelligenceGeographyVersion, resolveOfflineIntelligenceLocation } from "./offline-intelligence-geography.js";
import { classifyReportedStrike, classifyUnknownStrike, incidentWeaponType } from "../../shared/incident-classification.js";
import { parseAbsolutePublicationDate } from "./conflict-article-publication.js";
import { aggregateEventQuality, readEventQuality } from "./event-quality.js";
import { CORROBORATION_STATES, resolveSourceProfile } from "../../shared/source-quality-policy.js";

const NORMALIZATION_VERSION = "2026-08-10.location-v3";

const UNKNOWN_TEXT_RE =
  /^(unknown|unknown source|unknown location|unknown origin|reported location|untitled|untitled event|n\/a|null|undefined|-)+$/i;

const OPERATIONAL_EVENT_SIGNAL_RE =
  /\b(airstrike|air strike|missile strike|drone strike|strike|strikes|struck|attack|attacks|attacked|shelling|artillery|bombardment|explosion|explosions|exploded|explodes|blast|blasts|detonation|detonated|launched|launches|fired|fires|intercepted|interception|shot down|shoots down|downed|crash|crashed|hit|hits|impact|killed|wounded|casualties|clash|clashes|fighting|combat|offensive|incursion|raid|raids|troop movement|deployed|deployment|convoy|patrol|sortie|scramble|air raid|siren|red alert|take shelter|notam|airspace closed|airspace restricted|closure|restriction|blockade|seized|spotted|detected|cyberattack|cyber attack|outage|disrupted|disruption|ransomware|malware|power grid attack|infrastructure attack)\b/i;

const LIVE_HAPPENING_SIGNAL_RE =
  /\b(airstrike|air strike|missile strike|drone strike|strikes|struck|attacks|attacked|shelling|bombardment|explosion|explosions|exploded|explodes|blast|blasts|detonation|detonated|launched|launches|fired|fires|intercepted|interception|shot down|shoots down|downed|crash|crashed|hit|hits|impact|killed|wounded|casualties|clash|clashes|fighting|combat|offensive|incursion|raid|raids|air raid|siren|red alert|take shelter|notam|airspace closed|airspace restricted|closure|restriction|blockade|seized|cyberattack|cyber attack|outage|disrupted|disruption|ransomware|malware|power grid attack|infrastructure attack)\b/i;

const REPORTED_ATTACK_RE = /\b(?:ambushed|ambush|opened fire|came under fire|clashed|(?:vessels?|ships?|tankers?)\s+(?:(?:was|were)\s+)?boarded)\b/i;
const REPORTED_AIRSTRIKE_RE = /\bair ?strikes?\b/i;
const INCIDENT_AREA_PREFIX_RE =
  /\b(?:in|near|at|around|outside|over|across)\s+(?:(?:the (?:city|town) of|the outskirts of|[a-z]+(?:\s+[a-z]+)?['\u2019]s)\s+)?$/i;

const INTEL_WIRE_ONLY_NEWS_RE =
  /\b(contract|contract award|procurement|acquisition|arms deal|arms sale|arms sales|weapons? sale|defen[cs]e sale|missile sale|foreign military sale|foreign military sales|fms|budget|funding|lawmakers|approved (?:the )?sale|sale of|sell(?:ing)?|purchase|order|program|prototype|production|manufacturing|shipbuilding|industry|startup|military aid package|security assistance|arms transfer|weapons? transfer|replenish(?:ment|ing)?)\b/i;

const LEGACY_EVENT_LOCATION_CATALOG = [
  {
    label: "Gaza",
    lat: 31.5,
    lon: 34.45,
    country: "Palestinian Territories",
    region: "Middle East",
    theatre: "Israel-Gaza",
    precision: "area",
    aliases: ["gaza", "rafah", "khan younis", "deir al-balah", "jabalia"]
  },
  {
    label: "West Bank",
    lat: 31.9,
    lon: 35.2,
    country: "Palestinian Territories",
    region: "Middle East",
    theatre: "Israel-West Bank",
    precision: "area",
    aliases: ["west bank", "jenin", "nablus", "tulkarm", "ramallah"]
  },
  {
    label: "Israel",
    lat: 31.8,
    lon: 35.0,
    country: "Israel",
    region: "Middle East",
    theatre: "Israel",
    precision: "country_hint",
    mapEligible: false,
    aliases: ["israel", "israeli"]
  },
  {
    label: "Lebanon",
    lat: 33.9,
    lon: 35.8,
    country: "Lebanon",
    region: "Middle East",
    theatre: "Lebanon",
    precision: "country_hint",
    mapEligible: false,
    aliases: ["lebanon", "lebanese"]
  },
  {
    label: "Beirut, Lebanon",
    lat: 33.89,
    lon: 35.5,
    country: "Lebanon",
    region: "Middle East",
    theatre: "Lebanon",
    precision: "city",
    aliases: ["beirut"]
  },
  {
    label: "Syria",
    lat: 35.0,
    lon: 38.5,
    country: "Syria",
    region: "Middle East",
    theatre: "Syria",
    precision: "country_hint",
    mapEligible: false,
    aliases: ["syria", "syrian"]
  },
  {
    label: "Damascus, Syria",
    lat: 33.51,
    lon: 36.29,
    country: "Syria",
    region: "Middle East",
    theatre: "Syria",
    precision: "city",
    aliases: ["damascus"]
  },
  {
    label: "Aleppo, Syria",
    lat: 36.2,
    lon: 37.16,
    country: "Syria",
    region: "Middle East",
    theatre: "Syria",
    precision: "city",
    aliases: ["aleppo"]
  },
  {
    label: "Iraq",
    lat: 33.2,
    lon: 43.7,
    country: "Iraq",
    region: "Middle East",
    theatre: "Iraq",
    precision: "country_hint",
    mapEligible: false,
    aliases: ["iraq", "iraqi"]
  },
  {
    label: "Erbil, Iraq",
    lat: 36.19,
    lon: 44.01,
    country: "Iraq",
    region: "Middle East",
    theatre: "Iraq",
    precision: "city",
    aliases: ["erbil"]
  },
  {
    label: "Iran",
    lat: 32.0,
    lon: 53.0,
    country: "Iran",
    region: "Middle East",
    theatre: "Iran",
    precision: "country_hint",
    mapEligible: false,
    aliases: ["iran", "iranian"]
  },
  {
    label: "Tehran, Iran",
    lat: 35.69,
    lon: 51.39,
    country: "Iran",
    region: "Middle East",
    theatre: "Iran",
    precision: "city",
    aliases: ["tehran"]
  },
  {
    label: "Isfahan, Iran",
    lat: 32.65,
    lon: 51.67,
    country: "Iran",
    region: "Middle East",
    theatre: "Iran",
    precision: "city",
    aliases: ["isfahan", "isfahan"]
  },
  {
    label: "Yemen",
    lat: 15.5,
    lon: 47.5,
    country: "Yemen",
    region: "Middle East",
    theatre: "Yemen",
    precision: "country_hint",
    mapEligible: false,
    aliases: ["yemen", "yemeni", "houthi", "houthis"]
  },
  {
    label: "Red Sea",
    lat: 18.0,
    lon: 39.0,
    country: null,
    region: "Middle East",
    theatre: "Red Sea",
    precision: "maritime_area",
    aliases: ["red sea", "gulf of aden", "aden gulf", "bab el-mandeb", "bab al-mandab"]
  },
  {
    label: "Constanta, Romania",
    lat: 44.16,
    lon: 28.64,
    country: "Romania",
    region: "Europe",
    theatre: "Black Sea",
    precision: "city",
    aliases: ["constanta", "romanian port"]
  },
  {
    label: "Black Sea",
    lat: 44.0,
    lon: 35.0,
    country: null,
    region: "Europe",
    theatre: "Black Sea",
    precision: "maritime_area",
    aliases: ["black sea"]
  },
  {
    label: "Crimea",
    lat: 45.3,
    lon: 34.2,
    country: "Ukraine",
    region: "Europe",
    theatre: "Ukraine",
    precision: "area",
    aliases: ["crimea", "sevastopol"]
  },
  {
    label: "Kharkiv, Ukraine",
    lat: 49.99,
    lon: 36.23,
    country: "Ukraine",
    region: "Europe",
    theatre: "Ukraine",
    precision: "city",
    aliases: ["kharkiv", "kharkov"]
  },
  {
    label: "Chuhuiv, Ukraine",
    lat: 49.84,
    lon: 36.69,
    country: "Ukraine",
    region: "Europe",
    theatre: "Ukraine",
    precision: "city",
    aliases: ["chuhuiv", "chuguev"]
  },
  {
    label: "Chernihiv, Ukraine",
    lat: 51.5,
    lon: 31.29,
    country: "Ukraine",
    region: "Europe",
    theatre: "Ukraine",
    precision: "city",
    aliases: ["chernihiv", "chernigov"]
  },
  {
    label: "Kyiv, Ukraine",
    lat: 50.45,
    lon: 30.52,
    country: "Ukraine",
    region: "Europe",
    theatre: "Ukraine",
    precision: "city",
    aliases: ["kyiv", "kiev"]
  },
  {
    label: "Odesa, Ukraine",
    lat: 46.48,
    lon: 30.73,
    country: "Ukraine",
    region: "Europe",
    theatre: "Ukraine",
    precision: "city",
    aliases: ["odesa", "odessa"]
  },
  {
    label: "Donetsk, Ukraine",
    lat: 48.02,
    lon: 37.8,
    country: "Ukraine",
    region: "Europe",
    theatre: "Ukraine",
    precision: "city",
    aliases: ["donetsk", "bakhmut", "avdiivka", "pokrovsk"]
  },
  {
    label: "Zaporizhzhia, Ukraine",
    lat: 47.84,
    lon: 35.14,
    country: "Ukraine",
    region: "Europe",
    theatre: "Ukraine",
    precision: "city",
    aliases: ["zaporizhzhia", "zaporizhia", "enerhodar"]
  },
  {
    label: "Kherson, Ukraine",
    lat: 46.64,
    lon: 32.62,
    country: "Ukraine",
    region: "Europe",
    theatre: "Ukraine",
    precision: "city",
    aliases: ["kherson"]
  },
  {
    label: "Ukraine",
    lat: 49.0,
    lon: 32.0,
    country: "Ukraine",
    region: "Europe",
    theatre: "Ukraine",
    precision: "country_hint",
    mapEligible: false,
    aliases: ["ukraine", "ukrainian"]
  },
  {
    label: "Russia",
    lat: 55.0,
    lon: 38.0,
    country: "Russia",
    region: "Europe",
    theatre: "Russia",
    precision: "country_hint",
    mapEligible: false,
    aliases: ["russia", "russian"]
  },
  {
    label: "Belgorod, Russia",
    lat: 50.6,
    lon: 36.59,
    country: "Russia",
    region: "Europe",
    theatre: "Russia",
    precision: "city",
    aliases: ["belgorod"]
  },
  {
    label: "Kursk, Russia",
    lat: 51.73,
    lon: 36.19,
    country: "Russia",
    region: "Europe",
    theatre: "Russia",
    precision: "city",
    aliases: ["kursk"]
  },
  {
    label: "Taiwan Strait",
    lat: 24.0,
    lon: 119.5,
    country: null,
    region: "Indo-Pacific",
    theatre: "Taiwan Strait",
    precision: "maritime_area",
    aliases: ["taiwan strait"]
  },
  {
    label: "Taiwan",
    lat: 23.8,
    lon: 121.0,
    country: "Taiwan",
    region: "Indo-Pacific",
    theatre: "Taiwan",
    precision: "country_hint",
    mapEligible: false,
    aliases: ["taiwan", "taipei"]
  },
  {
    label: "South China Sea",
    lat: 12.0,
    lon: 114.0,
    country: null,
    region: "Indo-Pacific",
    theatre: "South China Sea",
    precision: "maritime_area",
    aliases: ["south china sea", "spratly", "scarborough shoal", "paracel"]
  },
  {
    label: "Kashmir",
    lat: 34.0,
    lon: 75.0,
    country: null,
    region: "South Asia",
    theatre: "Kashmir",
    precision: "area",
    aliases: ["kashmir", "line of control", "jammu"]
  }
];

const EVENT_LOCATION_CATALOG = [
  ...OPERATIONAL_LOCATION_CATALOG,
  ...LEGACY_EVENT_LOCATION_CATALOG
];

const COARSE_COUNTRY_CENTROIDS = [
  { label: "Israel", lat: 31.8, lon: 35.0 },
  { label: "Iran", lat: 32.0, lon: 53.0 },
  { label: "Yemen", lat: 15.5, lon: 47.5 },
  { label: "Syria", lat: 35.0, lon: 38.5 },
  { label: "Iraq", lat: 33.2, lon: 43.7 },
  { label: "Ukraine", lat: 49.0, lon: 32.0 },
  { label: "Russia", lat: 55.0, lon: 38.0 },
  { label: "Taiwan", lat: 23.8, lon: 121.0 },
  { label: "Lebanon", lat: 33.9, lon: 35.8 },
  { label: "Middle East", lat: 29.5, lon: 45.0 },
  { label: "Middle East & Gulf", lat: 27.5, lon: 48.0 },
  { label: "Eastern Europe", lat: 49.0, lon: 30.0 },
  { label: "Europe", lat: 52.0, lon: 15.0 },
  { label: "East Asia", lat: 31.0, lon: 121.0 },
  { label: "Asia Pacific", lat: 24.0, lon: 121.0 },
  { label: "South Asia", lat: 28.0, lon: 78.0 },
  { label: "North America", lat: 39.0, lon: -98.0 },
  { label: "Africa", lat: 12.0, lon: 20.0 },
  { label: "Latin America", lat: 12.0, lon: -75.0 }
];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function safeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function isBlankOrUnknown(value) {
  const cleaned = String(value ?? "").replace(/\s+/g, " ").trim();
  return !cleaned || UNKNOWN_TEXT_RE.test(cleaned);
}

function stripHtml(value = "") {
  return String(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanDisplayText(value = "", maxLength = 900) {
  const cleaned = stripHtml(value)
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+\|\s+[^|]{2,40}$/g, "")
    .replace(/\s+-\s+(Reuters|AP|AFP|TASS|Interfax|BBC|CNN|Al Jazeera|The Guardian)$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (isBlankOrUnknown(cleaned)) return null;
  return cleaned.slice(0, maxLength);
}

function cleanTitle(value = "") {
  const title = cleanDisplayText(value, 240);
  if (!title) return null;
  if (/^(breaking|update|live)\s*:?$/i.test(title)) return null;
  return title;
}

function safeDate(value) {
  if (!value) return null;
  const cleaned = String(value)
    .replace(" - ", " ")
    .replace(/\s+/g, " ")
    .trim();
  const parsed = new Date(cleaned);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function normalizeSourceName(value = "") {
  const source = cleanDisplayText(value, 120);
  if (!source) return null;
  return source
    .replace(/^rss\s*feed$/i, "OSINT Feed")
    .replace(/^conflict\s*feed$/i, "OSINT Feed");
}

function getItemText(item = {}) {
  return [item.title, item.summary, item.source_category]
    .filter(Boolean)
    .join(" ");
}

function getEventNarrativeText(item = {}) {
  const raw = getNestedObject(item.raw);
  return [
    item.title,
    item.summary,
    item.description,
    item.content,
    item.original_source_content,
    item.text,
    item.message,
    raw.title,
    raw.summary,
    raw.description,
    raw.contentSnippet,
    raw['content:encoded'],
    raw.full_content,
    raw._latest_article_update,
    raw.content,
    raw.raw_text,
    raw.text,
    raw.message,
  ]
    .map((value) => cleanDisplayText(value, 2200))
    .filter(Boolean)
    .join(" ");
}

function hasOperationalEventSignal(text = "") {
  return OPERATIONAL_EVENT_SIGNAL_RE.test(text) || REPORTED_AIRSTRIKE_RE.test(text) ||
    REPORTED_ATTACK_RE.test(text) || hasReportedAirspaceViolation(text);
}

function hasLiveHappeningSignal(text = "") {
  return LIVE_HAPPENING_SIGNAL_RE.test(text) || REPORTED_AIRSTRIKE_RE.test(text) ||
    REPORTED_ATTACK_RE.test(text) || hasReportedAirspaceViolation(text);
}

function hasReportedAirspaceViolation(text) {
  return /\b(?:violated (?:the |its )?(?:[\w-]+['’]s )?airspace|(?:confirmed|reported|detected) (?:an? )?airspace violation)\b/i.test(String(text || ""));
}

function isIntelWireOnlyNewsText(text = "") {
  const value = String(text || "");
  return INTEL_WIRE_ONLY_NEWS_RE.test(value) && !hasLiveHappeningSignal(value);
}

function isValidCoordinate(latValue, lonValue) {
  return hasFiniteCoordinates(latValue, lonValue);
}

function isCoarseCountryCentroid(latValue, lonValue, labelValue = "") {
  const lat = safeNumber(latValue);
  const lon = safeNumber(lonValue);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const label = normalizeLocationLabel(labelValue);
  return COARSE_COUNTRY_CENTROIDS.some((entry) => {
    const coordinateMatch =
      Math.abs(lat - entry.lat) < 0.000001 &&
      Math.abs(lon - entry.lon) < 0.000001;
    if (!coordinateMatch) return false;
    return !label || label.toLowerCase() === entry.label.toLowerCase();
  });
}

function escapeRegex(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const aliasPatterns = new Map();
function aliasPattern(alias, flags) {
  const key = flags + ":" + alias;
  if (!aliasPatterns.has(key)) { if (aliasPatterns.size >= 4096) aliasPatterns.delete(aliasPatterns.keys().next().value); aliasPatterns.set(key, new RegExp(`\\b${escapeRegex(alias)}\\b`, flags)); }
  const pattern = aliasPatterns.get(key); pattern.lastIndex = 0; return pattern;
}
function matchAlias(text = "", alias = "") {
  const pattern = aliasPattern(alias, "i");
  const match = pattern.exec(text);
  return match ? match.index : -1;
}

function scoreLocationMatch(entry, alias, source, index) {
  let score =
    source === "title" ? 76 :
    source === "summary" ? 60 :
    source === "description" ? 54 :
    source === "entities" ? 50 :
    44;
  const precision = normalizeLocationPrecision(entry.precision);
  if (precision === LOCATION_PRECISION.EXACT) score += 34;
  else if (precision === LOCATION_PRECISION.LOCAL) score += 20;
  else if (precision === LOCATION_PRECISION.REGIONAL) score += 8;
  if (entry.precision === "country_hint") score -= 28;
  score += Math.min(12, alias.length);
  if (index >= 0 && index < 80) score += 5;
  return score;
}

function hasIncidentLocationContext(text = "", alias = "", index = -1, options = {}) {
  if (index < 0) return false;
  const before = String(text || "").slice(Math.max(0, index - 70), index).toLowerCase();
  const after = String(text || "").slice(index + String(alias || "").length, index + String(alias || "").length + 55).toLowerCase();
  if (/\b(?:source|official|government|ministry|newspaper|agency)\s+(?:says?|said|reports?|reported)\s*$/.test(before)) return false;
  if (/\b(?:will|could|may|might)\s+(?:halt|stop|end|resume|launch)\b/.test(after)) return false;
  if (/\b(?:in|near|at|around|outside|over|from|toward|towards|into|across|north of|south of|east of|west of)\s*$/.test(before)) return true;
  if (options.conflictIntelligence && /\b(?:in|near|at|around|outside)\s+[a-z]+['’]s\s+(?:(?:houthi-held|rebel-held|government-held|northern|southern|eastern|western)\s+)?$/.test(before)) return true;
  if (options.conflictIntelligence && /\b(?:in|near|at|around|outside)\s+(?:northern|southern|eastern|western|central)\s+$/.test(before)) return true;
  if (/\b(?:strike|strikes|struck|attack|attacked|hit|hits|explosion|blast|intercepted|shelling|artillery|raid|crash|fire)\s+(?:reported\s+)?$/.test(before)) return true;
  if (/^\s*[,;:\-]?\s*(?:was|were|is|has been|hit|struck|attacked|shelled|bombed|exploded|intercepted|reports?|reported)\b/.test(after)) return true;
  if (!before.trim() && /^\s*[,;:\-]?\s*(?:drone|missile|rocket|airstrike|strike|attack|explosion|blast|shelling|artillery|raid|fire)\b/.test(after)) return true;
  return false;
}

function hasExplicitLocationPreposition(text = "", index = -1) {
  if (index < 0) return false;
  const before = String(text || "").slice(Math.max(0, index - 28), index).toLowerCase();
  return /\b(?:in|near|at|around|outside|over|from|toward|towards|into|across|north of|south of|east of|west of)\s*$/.test(before);
}

function findTextLocationCandidates(text = "", source = "summary", options = {}) {
  const candidates = [];
  const input = String(text);
  const folded = input.toLowerCase();
  for (const entry of EVENT_LOCATION_CATALOG) {
    if (entry.conflictOnly && !options.conflictIntelligence) continue;
    for (const alias of entry.aliases || []) {
      // The regex still verifies boundaries and context for every possible match.
      if (!folded.includes(alias.toLowerCase()) && /^[\x00-\x7f]+$/.test(alias)) continue;
      // A publisher/actor mention may precede the actual incident location.
      for (const match of input.matchAll(aliasPattern(alias, "gi"))) {
      const index = match.index;
      if (!options.conflictIntelligence && index !== matchAlias(text, alias)) break;
      const precision = normalizeLocationPrecision(entry.precision);
      const incidentContext = hasIncidentLocationContext(text, alias, index, options);
      const prefix = input.slice(Math.max(0, index - 50), index);
      const incidentArea = INCIDENT_AREA_PREFIX_RE.test(prefix);
      if (entry.requireIncidentArea && !incidentArea) continue;
      if (entry.requireIncidentArea && entry.precision === "city" &&
          /^\s+(?:district|province|region|state|division)\b/i.test(input.slice(index + alias.length))) continue;
      if (options.conflictIntelligence && entry.precision === "country_hint" && ![entry.country, entry.label].some((name) => String(name || "").toLowerCase() === alias.toLowerCase())) continue;
      if (entry.precision === "country_hint" && !hasExplicitLocationPreposition(text, index)) {
        continue;
      }
      if (
        (precision === LOCATION_PRECISION.EXACT || precision === LOCATION_PRECISION.LOCAL) &&
        !incidentContext && !(entry.requireIncidentArea && incidentArea)
      ) {
        continue;
      }
      candidates.push({
        ...entry,
        matched_alias: alias,
        match_source: source,
        match_index: index,
        proximity_qualified: /\b(?:near|around|outside|outskirts of)\s*$/i.test(
          prefix
        ),
        incident_context: incidentContext,
        score: scoreLocationMatch(entry, alias, source, index)
      });
      }
    }
  }
  return candidates;
}

function extractCoordinatesFromText(text = "", conflictIntelligence = false) {
  const pattern = conflictIntelligence
    ? /\b(?:incident|event|impact)\s+coordinates\s*[:=]?\s*\(?(-?\d{1,2}\.\d{2,8})\s*,\s*(-?\d{1,3}\.\d{2,8})(?!\d|\.\d)/i
    : /(-?\d{1,2}\.\d{2,8})\s*[, ]\s*(-?\d{1,3}\.\d{2,8})/;
  const match = String(text || "").match(pattern);
  if (!match) return null;
  const lat = safeNumber(match[1]);
  const lon = safeNumber(match[2]);
  if (!isValidCoordinate(lat, lon) || (conflictIntelligence && isCoarseCountryCentroid(lat, lon))) return null;
  return {
    lat,
    lon,
    label: `${lat}, ${lon}`,
    country: null,
    region: null,
    theatre: null,
    precision: LOCATION_PRECISION.EXACT,
    detail: "exact_coordinates",
    method: "text_coordinates",
    source: "text_coordinates",
    confidence: 100,
    city: null,
    place: null,
    quality: "exact",
    mapEligible: true
  };
}

function normalizeLocationLabel(value = "") {
  const label = cleanDisplayText(value, 120);
  return label && !/reported location/i.test(label) && !/^coordinates$/i.test(label) ? label : null;
}

function normalizeSeverity(value = "", fallback = "medium") {
  const severity = String(value || "").trim().toLowerCase();
  return ["critical", "high", "medium", "low"].includes(severity) ? severity : fallback;
}

function normalizeCategory(value = "", fallback = "military") {
  const category = cleanDisplayText(value, 80);
  return category ? category.toLowerCase().replace(/[^a-z0-9_-]+/g, "_") : fallback;
}

function buildEventTitleFallback(event = {}) {
  const category = normalizeCategory(event.category, "activity").replace(/[_-]+/g, " ");
  const location = normalizeLocationLabel(
    event.location_label ||
    event.impact_label ||
    event.origin_label ||
    event.city ||
    event.country ||
    event.region
  );
  const label = category.replace(/\b\w/g, (char) => char.toUpperCase());
  return location ? `${label} near ${location}` : `${label} update`;
}

function getNestedObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function valuesShareCoordinates(latA, lonA, latB, lonB) {
  return (
    isValidCoordinate(latA, lonA) &&
    isValidCoordinate(latB, lonB) &&
    Math.abs(Number(latA) - Number(latB)) < 0.000001 &&
    Math.abs(Number(lonA) - Number(lonB)) < 0.000001
  );
}

function isSourceDerivedCoordinate(item = {}, latValue = item.lat, lonValue = item.lon) {
  const location = readEventLocation(item);
  if (location.method && isUnsafeLocationMethod(location.method)) return true;
  const metadata = getNestedObject(item.metadata);
  const normalization = getNestedObject(metadata.normalization);
  const sourceLat = item.source_lat ?? item.publisher_lat ?? normalization.source_lat ?? normalization.publisher_lat;
  const sourceLon = item.source_lon ?? item.publisher_lon ?? normalization.source_lon ?? normalization.publisher_lon;
  return valuesShareCoordinates(latValue, lonValue, sourceLat, sourceLon);
}

function collectEntityText(value, output = []) {
  if (!value || output.length >= 24) return output;
  if (typeof value === "string") {
    const cleaned = cleanDisplayText(value, 500);
    if (cleaned) output.push(cleaned);
    return output;
  }
  if (Array.isArray(value)) {
    value.slice(0, 16).forEach((entry) => collectEntityText(entry, output));
    return output;
  }
  if (typeof value !== "object") return output;
  ["name", "text", "label", "place", "location", "city", "region", "country", "description", "content", "message", "caption"]
    .forEach((key) => collectEntityText(value[key], output));
  return output;
}

function getLocationTextSources(item = {}, { conflictIntelligence = false } = {}) {
  const raw = getNestedObject(item.raw);
  const metadata = getNestedObject(item.metadata);
  const entityText = collectEntityText(
    item.entities || metadata.entities || raw.entities || raw.locations || raw.places
  );
  const sources = [
    ["title", item.title],
    ["summary", item.summary || item.normalized_summary],
    ["description", item.description],
    ["payload", item.text || item.message || item.caption || item.location_hint],
    ["payload", raw.title || raw.raw_title],
    ["payload", raw.summary || raw.description || raw.contentSnippet ||
      raw.content || raw.raw_text || raw.text || raw.message || raw.caption],
    ...(conflictIntelligence ? [["payload", raw.content || raw.raw_text || raw.text || raw.message || raw.caption]] : []),
    ...entityText.map((value) => ["entities", value])
  ]
    .map(([source, value]) => [source, cleanDisplayText(value, 2000) || ""])
    .filter(([, value]) => value);
  const seen = new Set();
  return sources.filter(([, value]) => {
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

function getCountryContextEntries() {
  const seen = new Set();
  const entries = [];
  for (const entry of EVENT_LOCATION_CATALOG) {
    if (entry.precision !== "country_hint" || !entry.country) continue;
    const country = cleanDisplayText(entry.country, 80);
    if (!country) continue;
    const key = country.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      country,
      label: entry.label || country,
      region: entry.region || null,
      theatre: entry.theatre || null,
      lat: entry.lat,
      lon: entry.lon,
      aliases: [...new Set([
        country.toLowerCase(),
        String(entry.label || "").toLowerCase(),
        ...(entry.aliases || []).map((alias) => String(alias || "").toLowerCase())
      ].filter(Boolean))]
    });
  }
  return entries;
}

const EVENT_COUNTRY_CONTEXTS = getCountryContextEntries();

function findExplicitCountryContexts(textSources = [], options = {}) {
  const matches = [];
  const seen = new Set();
  for (const [source, value] of textSources) {
    const text = String(value || "");
    const folded = text.toLowerCase();
    for (const entry of EVENT_COUNTRY_CONTEXTS) {
      // Country names describing the incident area can constrain a geocode;
      // attacker nationality or "Iran says" cannot veto a named foreign locality.
      const alias = entry.aliases.find((candidate) => {
        if (!folded.includes(candidate) && /^[\x00-\x7f]+$/.test(candidate)) return false;
        if (!options.conflictIntelligence) return matchAlias(text, candidate) !== -1;
        if (![entry.country, entry.label].some((name) => String(name || "").toLowerCase() === candidate)) return false;
        for (const match of text.matchAll(aliasPattern(candidate, "gi"))) {
          const before = text.slice(Math.max(0, match.index - 24), match.index);
          if (/\b(?:in|inside|within|across|throughout)\s*$/i.test(before)) return true;
        }
        return false;
      });
      if (!alias) continue;
      const key = entry.country.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({ ...entry, match_source: source, matched_alias: alias });
    }
    if (source === "title" && options.conflictIntelligence && matches.length === 1 && hasOperationalEventSignal(text)) return matches;
  }
  return matches;
}

function findCountryInLabel(value = "") {
  const label = normalizeLocationLabel(value);
  if (!label) return null;
  for (const entry of EVENT_COUNTRY_CONTEXTS) {
    if (entry.aliases.some((alias) => matchAlias(label, alias) !== -1)) {
      return entry.country;
    }
  }
  return null;
}

function conflictsWithExplicitCountryContext(locationCountry, explicitCountries = []) {
  if (!explicitCountries.length) return false;
  const country = cleanDisplayText(locationCountry, 80);
  // If the article explicitly identifies one or more countries, an older stored
  // point with no resolvable country must not be trusted. Falling back to
  // regional/non-marker context is safer than plotting an event in the wrong country.
  if (!country) return true;
  return !explicitCountries.some((entry) => entry.country.toLowerCase() === country.toLowerCase());
}

function buildCountryFallback(explicitCountries = []) {
  if (explicitCountries.length !== 1) return null;
  const country = explicitCountries[0];
  return {
    lat: null,
    lon: null,
    anchor_lat: isValidCoordinate(country.lat, country.lon) ? safeNumber(country.lat) : null,
    anchor_lon: isValidCoordinate(country.lat, country.lon) ? safeNumber(country.lon) : null,
    label: country.label || country.country,
    country: country.country,
    region: country.region || null,
    city: null,
    place: null,
    theatre: country.theatre || null,
    precision: LOCATION_PRECISION.REGIONAL,
    detail: "country_context",
    method: "text_country_context",
    source: country.match_source || "text",
    matched_alias: country.matched_alias || country.country,
    confidence: 44,
    quality: "regional",
    mapEligible: false,
    score: 30
  };
}

function findQualifiedIncidentCountry(title = "") {
  if (!hasLiveHappeningSignal(title) || isProcurementHeadline(title) ||
      /\b(?:plans?|threatens?|warns?|could|might|would|exercise|drill|simulation)\b/i.test(title)) return null;
  const folded = title.toLowerCase();
  const matches = EVENT_COUNTRY_CONTEXTS.filter((entry) => {
    const country = entry.country.toLowerCase();
    if (!folded.includes(country)) return false;
    for (const match of title.matchAll(aliasPattern(country, "gi"))) {
      const before = title.slice(Math.max(0, match.index - 32), match.index);
      if (/\b(?:in|inside|within|across|throughout)\s+(?:northern|southern|eastern|western|central|northeastern|northwestern|southeastern|southwestern)\s+$/i.test(before) ||
          /\b(?:air ?strikes?|missile strikes?|drone strikes?|military strikes?)\s+(?:on|against)\s+$/i.test(before)) return true;
    }
    return false;
  });
  return buildCountryFallback(matches.map((entry) => ({ ...entry, match_source: "title" })));
}

function getSourceGeography(item = {}) {
  const raw = getNestedObject(item.raw);
  const metadata = getNestedObject(item.metadata);
  const normalization = getNestedObject(metadata.normalization);
  return {
    country: cleanDisplayText(
      item.source_country || item.publisher_country || raw.source_country || raw.publisher_country || normalization.source_country || normalization.publisher_country,
      80
    ),
    region: cleanDisplayText(
      item.source_region || item.publisher_region || raw.source_region || raw.publisher_region || normalization.source_region || normalization.publisher_region,
      80
    )
  };
}

function getReportingGeography(item = {}) {
  const normalization = getNestedObject(getNestedObject(item.metadata).normalization);
  const raw = getNestedObject(item.raw);
  const provenance = getNestedObject(raw._geography_provenance);
  return {
    publisher_country: lookupLocalCountry(item.publisher_country || raw.publisher_country || normalization.publisher_country ||
      provenance.publisher_country || getSourceGeography(item).country)?.name || null,
    publisher_region: cleanStructuredPlace(item.publisher_region || raw.publisher_region || normalization.publisher_region ||
      provenance.publisher_region || getSourceGeography(item).region),
    reporting_country: lookupLocalCountry(item.reporting_country || raw.reporting_country || normalization.reporting_country ||
      provenance.reporting_country)?.name || null,
    reporting_region: cleanStructuredPlace(item.reporting_region || raw.reporting_region || normalization.reporting_region ||
      provenance.reporting_region),
    publication_location: cleanStructuredPlace(item.publication_location || raw.publication_location ||
      normalization.publication_location || provenance.publication_location),
    mentioned_locations: [item.mentioned_locations, raw.mentioned_locations, provenance.mentioned_locations]
      .filter(Array.isArray).flat().map(cleanStructuredPlace).filter(Boolean).slice(0, 30),
  };
}

function getEventGeographyHints(item = {}) {
  const raw = getNestedObject(item.raw);
  const metadata = getNestedObject(item.metadata);
  const normalization = getNestedObject(metadata.normalization);
  const reliefWebCountry = String(item.source_id || "").toLowerCase() === "reliefweb-reports"
    ? item.country
    : null;
  return {
    country: cleanDisplayText(item.event_country || raw.event_country || normalization.event_country || reliefWebCountry, 80),
    region: cleanDisplayText(item.event_region || raw.event_region || normalization.event_region, 120),
    city: cleanDisplayText(item.event_city || raw.event_city || normalization.event_city, 120),
    place: cleanDisplayText(item.event_place || raw.event_place || normalization.event_place, 160)
  };
}

function buildLocationMetadata(event = {}, location = {}) {
  const metadata = getNestedObject(event.metadata);
  const existingNormalization = getNestedObject(metadata.normalization);
  const sourceGeography = getSourceGeography(event);
  const hasEventPoint = isValidCoordinate(location.lat, location.lon);
  const hasRegionalAnchor = isValidCoordinate(location.anchor_lat, location.anchor_lon);
  return {
    ...metadata,
    event_location: {
      ...getNestedObject(metadata.event_location),
      country: location.country || null,
      region: location.region || null,
      city: location.city || null,
      place: location.place || null,
      latitude: hasEventPoint ? Number(location.lat) : null,
      longitude: hasEventPoint ? Number(location.lon) : null,
      regional_anchor_latitude: hasRegionalAnchor ? Number(location.anchor_lat) : null,
      regional_anchor_longitude: hasRegionalAnchor ? Number(location.anchor_lon) : null,
      precision: location.precision || LOCATION_PRECISION.UNKNOWN,
      level: getGeographicLevel(location),
      bounds: location.bounds || null,
      resolver_version: location.version || null,
      policy_version: location.policyVersion || null,
      confidence: Number.isFinite(Number(location.confidence)) ? Number(location.confidence) : 0,
      method: location.method || location.source || "not_found",
      reference: location.reference || null
    },
    normalization: {
      ...existingNormalization,
      version: NORMALIZATION_VERSION,
      map_eligible: location.mapEligible === true,
      location_quality: location.quality || "unknown",
      location_precision: location.precision || LOCATION_PRECISION.UNKNOWN,
      location_level: getGeographicLevel(location),
      geography_policy_version: location.policyVersion || null,
      ...(location.policyVersion && { geography_reconciled_version: location.policyVersion }),
      location_detail: location.detail || null,
      location_confidence: Number.isFinite(Number(location.confidence)) ? Number(location.confidence) : 0,
      location_method: location.method || location.source || "not_found",
      location_source: location.source || location.method || "not_found",
      matched_alias: location.matched_alias || null,
      location_score: Number.isFinite(Number(location.score)) ? Number(location.score) : 0,
      event_country: location.country || null,
      event_region: location.region || null,
      event_city: location.city || null,
      event_place: location.place || null,
      source_country: sourceGeography.country || null,
      source_region: sourceGeography.region || null,
      ...getReportingGeography(event)
    }
  };
}

function normalizeEventRowForStorage(event = {}) {
  if (!event || typeof event !== "object") return null;
  const cyber = classifyCyberRelevance(event);
  if (cyber.cyber && cyber.verdict !== 'relevant') return null;
  const location = resolveEventLocation(event);
  const publicReport = isPublicNewsReport(event);
  const classification = publicReport && !cyber.cyber ? classifyConflictReport(event) : null;
  const category = classification?.category || normalizeCategory(event.category, "military");
  const resolvedCode = lookupLocalCountry(location.country)?.alpha2;
  const locationLabel = publicReport ? cleanStructuredPlace(location.label) : normalizeLocationLabel(location.label || event.location_label);
  const title = cleanTitle(event.title) || buildEventTitleFallback(event);
  const summary = classification?.eventEligible ? buildIncidentSummary(event, cleanDisplayText(event.summary, 1500) || title)
    : cleanDisplayText(event.summary, 1500) || title;
  const impactLabel = publicReport ? null : normalizeLocationLabel(event.impact_label);
  const originLabel = publicReport ? null : normalizeLocationLabel(event.origin_label);
  const sourceName = normalizeSourceName(event.source_name);

  const locationMetadata = buildLocationMetadata(event, location);
  const existingQuality = readEventQuality(event);
  const baseQuality = Array.isArray(existingQuality.source_provenance)
    ? existingQuality
    : aggregateEventQuality([event]);
  const eventFingerprint = makeEventFingerprint(event, {
    category,
    location,
  });
  const normalized = {
    ...event,
    category,
    ...(classification?.incidentClassification && { weapon_type: classification.weaponType,
      subcategory: classification.weaponType || category }),
    title,
    summary,
    source_name: sourceName || null,
    lat: location.mapEligible ? safeNumber(location.lat) : null,
    lon: location.mapEligible ? safeNumber(location.lon) : null,
    ...((publicReport || resolvedCode) && { country_code: resolvedCode || null }),
    location_label: locationLabel,
    impact_label: impactLabel,
    origin_label: originLabel,
    severity: normalizeSeverity(event.severity, "medium"),
    occurred_at: safeDate(event.occurred_at) || new Date().toISOString(),
    confidence: (!publicReport || location.mapEligible) && event.confidence != null &&
      Number.isFinite(Number(event.confidence)) ? Number(event.confidence) : null,
    metadata: {
      ...locationMetadata,
      ...(classification && { incident_classification: classification.incidentClassification }),
      ...(classification && { normalization: { ...locationMetadata.normalization, incident_disposition: classification.disposition } }),
      event_quality: {
        ...baseQuality,
        event_fingerprint: publicReport ? eventFingerprint : baseQuality.event_fingerprint || eventFingerprint,
      }
    }
  };
  return cyber.cyber ? filterCyberEvent(normalized) : normalized;
}

function resolveCatalogLocation(item = {}, options = {}) {
  const geographyOptions = { conflictIntelligence: options.conflictIntelligence === true || isConflictIntelligenceEvent(item) || isPublicNewsReport(item) };
  const existingLocation = readEventLocation(item);
  const news = geographyOptions.conflictIntelligence;
  const geo = news ? getReportedGeography(item, existingLocation) : null;
  const withheld = { lat: null, lon: null, label: null, country: null, region: null, city: null, place: null,
    precision: LOCATION_PRECISION.UNKNOWN, confidence: null, method: "geography_unverified", mapEligible: false };
  if (news && (item.raw?._geography_unverified || geo.conflicting || geo.malformed || geo.publisherPoint || geo.unsafeMethod)) return withheld;
  const trustedStoredPoint = Boolean(
    existingLocation.precision &&
    isMapMarkerPrecision(existingLocation.precision) &&
    existingLocation.method &&
    !isUnsafeLocationMethod(existingLocation.method)
  );

  // Explicit incident/event/impact coordinates are authoritative because they
  // describe the incident itself, not the publisher/source.
  const explicitCoordinateCandidates = [
    [item.incident_lat, item.incident_lon, "incident_coordinates"],
    [item.event_lat ?? item.event_latitude, item.event_lon ?? item.event_longitude, "event_coordinates"],
    [item.impact_lat, item.impact_lon, "impact_coordinates"]
  ];
  for (const [latValue, lonValue, method] of news ? [] : explicitCoordinateCandidates) {
    if (latValue == null || lonValue == null || latValue === "" || lonValue === "") continue;
    if (!isValidCoordinate(latValue, lonValue)) continue;
    if (isCoarseCountryCentroid(latValue, lonValue, item.location_label)) continue;
    const hints = getEventGeographyHints(item);
    const storedPrecision = normalizeLocationPrecision(existingLocation.precision);
    const precision = isMapMarkerPrecision(storedPrecision) ? storedPrecision : LOCATION_PRECISION.EXACT;
    return {
      lat: safeNumber(latValue),
      lon: safeNumber(lonValue),
      label: normalizeLocationLabel(item.location_label) || "Coordinates",
      country: hints.country || null,
      region: hints.region || null,
      city: hints.city || null,
      place: hints.place || normalizeLocationLabel(item.location_label),
      theatre: null,
      precision,
      detail: precision === LOCATION_PRECISION.LOCAL ? "local_coordinates" : "exact_coordinates",
      method,
      source: method,
      confidence: existingLocation.confidence ?? (precision === LOCATION_PRECISION.EXACT ? 100 : 84),
      quality: precision === LOCATION_PRECISION.EXACT ? "exact" : "local",
      mapEligible: true,
      score: 110
    };
  }

  // Evaluate incident text before previously stored item coordinates. This
  // prevents stale/ambiguous geocodes from overriding a named incident place.
  const textSources = getLocationTextSources(item, geographyOptions);
  const textCoordinates = extractCoordinatesFromText(
    textSources.map(([, value]) => value).join(" "),
    geographyOptions.conflictIntelligence
  );
  if (textCoordinates && !news) return { ...textCoordinates, score: 110 };

  const explicitCountries = findExplicitCountryContexts(textSources, geographyOptions);
  if (news && (explicitCountries.length > 1 || (geo.code && explicitCountries.some(
    entry => lookupLocalCountry(entry.country)?.alpha2 !== geo.code)))) return withheld;
  const candidates = textSources
    .flatMap(([source, value]) => findTextLocationCandidates(value, source, geographyOptions))
    .filter((candidate) => (
      !candidate.country ||
      !explicitCountries.length ||
      explicitCountries.some((entry) => entry.country.toLowerCase() === String(candidate.country).toLowerCase())
    ))
    .sort((a, b) => b.score - a.score);

  const referenceCountry = geo?.code || lookupLocalCountry(explicitCountries[0]?.country)?.alpha2;
  const localCandidates = news ? candidates.filter(candidate => normalizeLocationPrecision(candidate.precision) === LOCATION_PRECISION.LOCAL) : [];
  const firstLocality = localCandidates[0];
  const title = cleanDisplayText(item.title, 240) || "";
  const firstMatch = firstLocality?.matched_alias ? matchAlias(title, firstLocality.matched_alias) : -1;
  const additionalPlaces = firstMatch < 0 ? [] : title.slice(firstMatch + firstLocality.matched_alias.length)
    .split(/(?:,|\b(?:and|or)\b)/i).slice(1).map(value => value.trim());
  const namedAlternative = additionalPlaces.length && EVENT_LOCATION_CATALOG.some(entry =>
    normalizeLocationPrecision(entry.precision) === LOCATION_PRECISION.LOCAL && entry.label !== firstLocality.label &&
    entry.aliases.some(alias => additionalPlaces.some(place => matchAlias(place, alias) === 0)));
  if (news && (localCandidates.some(candidate => referenceCountry &&
    lookupLocalCountry(candidate.country)?.alpha2 !== referenceCountry) ||
    namedAlternative || new Set(localCandidates.map(candidate => candidate.label)).size > 1)) return withheld;
  const best = news ? (localCandidates[0] || candidates.find(candidate =>
    normalizeLocationPrecision(candidate.precision) === LOCATION_PRECISION.REGIONAL)) : candidates[0];
  if (best) {
    const precision = normalizeLocationPrecision(best.precision);
    const mapEligible = best.mapEligible !== false && isMapMarkerPrecision(precision) && isValidCoordinate(best.lat, best.lon) &&
      (!news || (Boolean(lookupLocalCountry(best.country)) && isConsistentReportCountry(best.lat, best.lon, lookupLocalCountry(best.country)?.alpha2)));
    const nearLocality = best.proximity_qualified && precision === LOCATION_PRECISION.LOCAL;
    const method = nearLocality
      ? `text_near_${best.precision || "locality"}`
      : `text_${best.precision || "location"}`;
    const confidence = precision === LOCATION_PRECISION.EXACT
      ? 96
      : precision === LOCATION_PRECISION.LOCAL
        ? (nearLocality ? 72 : 84)
        : precision === LOCATION_PRECISION.REGIONAL
          ? 52
          : 0;
    return {
      lat: mapEligible && isValidCoordinate(best.lat, best.lon) ? best.lat : null,
      lon: mapEligible && isValidCoordinate(best.lat, best.lon) ? best.lon : null,
      anchor_lat: precision === LOCATION_PRECISION.REGIONAL && isValidCoordinate(best.lat, best.lon) ? best.lat : null,
      anchor_lon: precision === LOCATION_PRECISION.REGIONAL && isValidCoordinate(best.lat, best.lon) ? best.lon : null,
      label: best.label,
      country: best.country,
      region: best.region,
      city: best.city || null,
      place: best.place || (precision === LOCATION_PRECISION.EXACT ? best.label : null),
      theatre: best.theatre,
      precision,
      detail: best.precision || null,
      method,
      source: best.match_source,
      matched_alias: best.matched_alias,
      reference: best.reference || null,
      confidence,
      quality: precision.toLowerCase(),
      mapEligible,
      score: best.score
    };
  }

  // Only reuse an existing stored point after text extraction failed, and
  // reject it when the article explicitly names a different country.
  if (
    !news && trustedStoredPoint &&
    isValidCoordinate(item.lat, item.lon) &&
    !isCoarseCountryCentroid(item.lat, item.lon, item.location_label) &&
    !isSourceDerivedCoordinate(item, item.lat, item.lon)
  ) {
    const hints = getEventGeographyHints(item);
    const storedCountry = hints.country || findCountryInLabel(item.location_label);
    if (!conflictsWithExplicitCountryContext(storedCountry, explicitCountries)) {
      const precision = normalizeLocationPrecision(existingLocation.precision, LOCATION_PRECISION.EXACT);
      return {
        lat: safeNumber(item.lat),
        lon: safeNumber(item.lon),
        label: normalizeLocationLabel(item.location_label) || "Coordinates",
        country: storedCountry || null,
        region: hints.region || null,
        city: hints.city || null,
        place: hints.place || normalizeLocationLabel(item.location_label),
        theatre: null,
        precision,
        detail: precision === LOCATION_PRECISION.LOCAL ? "local_coordinates" : "exact_coordinates",
        method: existingLocation.method || "item_coordinates",
        source: existingLocation.method || "item_coordinates",
        confidence: existingLocation.confidence ?? (precision === LOCATION_PRECISION.EXACT ? 92 : 80),
        quality: precision === LOCATION_PRECISION.EXACT ? "exact" : "local",
        mapEligible: true,
        score: 82
      };
    }
  }

  // Country is the final text-derived fallback. Keep it as regional context
  // only; never promote a country centroid to an individual event marker.
  const countryFallback = buildCountryFallback(explicitCountries) ||
    (geographyOptions.conflictIntelligence && !explicitCountries.length ? findQualifiedIncidentCountry(item.title) : null);
  if (countryFallback) return countryFallback;

  if (news) return { ...withheld, method: "not_found" };
  const hints = getEventGeographyHints(item);
  return {
    lat: null,
    lon: null,
    label: null,
    country: hints.country || null,
    region: hints.region || null,
    city: hints.city || null,
    place: hints.place || null,
    theatre: null,
    precision: LOCATION_PRECISION.UNKNOWN,
    detail: "none",
    method: "not_found",
    source: "not_found",
    confidence: 0,
    quality: "unknown",
    mapEligible: false,
    score: 0
  };
}

function getGeographicLevel(location = {}) {
  if (location.level) return location.level;
  if (location.precision === LOCATION_PRECISION.EXACT) return "exact";
  if (location.precision === LOCATION_PRECISION.LOCAL) return "city";
  if (location.precision === LOCATION_PRECISION.REGIONAL) {
    return location.detail === "country_context" || location.method === "text_country_context" ? "country" : "administrative";
  }
  return "unresolved";
}

function resolveEventLocation(item = {}, options = {}) {
  const cyber = classifyCyberRelevance(item);
  if (cyber.cyber) {
    const geography = readCyberIncidentGeography(item, cyber);
    const country = geography?.country || null;
    const explicitPoint = options.conflictIntelligence !== true && geography?.lat != null;
    return { lat: explicitPoint ? geography.lat : null, lon: explicitPoint ? geography.lon : null,
      country, label: country, mapEligible: explicitPoint, precision: explicitPoint ? 'EXACT' : country ? 'REGIONAL' : 'UNKNOWN',
      level: explicitPoint ? 'exact' : country ? 'country' : 'unresolved',
      method: explicitPoint ? 'verified_affected_site' : country ? 'text_country_context' : 'not_found' };
  }
  if (options.conflictIntelligence === true || isPublicNewsReport(item)) {
    const raw = getNestedObject(item.raw);
    const unresolved = { lat: null, lon: null, country: null, label: null, mapEligible: false,
      precision: LOCATION_PRECISION.UNKNOWN, level: 'unresolved', method: 'not_found' };
    if (raw._context_only === true || classifyConflictReport(item).disposition !== 'reported_incident') {
      return { ...unresolved, policyVersion: INCIDENT_GEOGRAPHY_POLICY };
    }
    try {
      const version = getIntelligenceGeographyVersion();
      if (!version) return { ...unresolved, method: 'resolver_unavailable' };
      const reported = getNestedObject(item.metadata?.reported_incident || raw.reported_incident);
      const sources = [
        ['title', item.title], ['description', item.summary || item.description],
        ['article', item.metadata?.reviewed_incident_source_excerpt || raw._reviewed_incident_source_excerpt],
        ['article', item.original_source_content || item.metadata?.original_source_content || raw.full_content],
        ['article', item.content || item.description || item.text],
        ['article', raw.summary || raw.description],
        ['article', raw._latest_article_update],
        ['article', raw['content:encoded']],
        ['article', raw.content || raw.raw_text || raw.contentSnippet],
      ].map(([source, text]) => [source, cleanDisplayText(text, source === 'article' ? 16000 : 5000)])
        .filter(([, text], index, entries) => text && entries.findIndex(([, value]) => value === text) === index);
      const structuredPlace = cleanStructuredPlace(item.incident_location || (reported.role === 'affected_site' && reported.place));
      const countryHint = lookupLocalCountry(item.incident_country || (reported.role === 'affected_site' && reported.country))?.name;
      const exactCountry = lookupLocalCountry(reported.country);
      if (reported.role === 'affected_site' && reported.verified === true && exactCountry &&
          (!countryHint || countryHint === exactCountry.name) && hasFiniteCoordinates(reported.lat, reported.lon) &&
          isConsistentReportCountry(Number(reported.lat), Number(reported.lon), exactCountry.alpha2)) {
        return { lat: Number(reported.lat), lon: Number(reported.lon), country: exactCountry.name,
          label: [structuredPlace, exactCountry.name].filter(Boolean).join(', '), place: structuredPlace || null,
          precision: LOCATION_PRECISION.EXACT, level: 'exact', method: 'verified_affected_site', mapEligible: true,
          policyVersion: INCIDENT_GEOGRAPHY_POLICY };
      }
      const hints = { sources, structuredPlace, countryHint, strictIncident: true };
      const key = crypto.createHash('sha256').update(JSON.stringify([INCIDENT_GEOGRAPHY_POLICY, 'affected-clause-2', hints])).digest('hex');
      const stored = raw._geography_resolution;
      if (stored?.key === key && stored.version === version && stored.location?.policyVersion === INCIDENT_GEOGRAPHY_POLICY) {
        return stored.location;
      }
      const resolved = resolveOfflineIntelligenceLocation(hints);
      if (!resolved) return { ...unresolved, policyVersion: INCIDENT_GEOGRAPHY_POLICY };
      const code = lookupLocalCountry(resolved.country)?.alpha2;
      if (resolved.mapEligible && (!code || !isConsistentReportCountry(resolved.lat, resolved.lon, code))) {
        return { ...unresolved, country: resolved.country, label: resolved.country, level: 'country',
          precision: LOCATION_PRECISION.REGIONAL, method: 'text_country_context', policyVersion: INCIDENT_GEOGRAPHY_POLICY };
      }
      const anchor = getReportedAreaAnchor({ ...resolved, event_country: resolved.country });
      return { ...resolved, ...(anchor && { anchor_lat: anchor.lat, anchor_lon: anchor.lon }),
        cacheKey: key, policyVersion: INCIDENT_GEOGRAPHY_POLICY };
    } catch {
      return { ...unresolved, method: 'resolver_unavailable' };
    }
  }
  let current;
  try {
    current = resolveCatalogLocation(item, options);
  } catch {
    return { precision: LOCATION_PRECISION.UNKNOWN, mapEligible: false, method: "resolver_unavailable",
      lat: null, lon: null, country: null, confidence: null };
  }
  if (current.mapEligible || current.method === "geography_unverified" || item.raw?._context_only === true) return current;
  const publicReport = options.conflictIntelligence === true || isPublicNewsReport(item);
  const sources = getLocationTextSources(item, { conflictIntelligence: publicReport });
  try {
    const hints = {
      sources,
      countryHint: current.country || (publicReport ? getReportedGeography(item).country : lookupLocalCountry(item.country_code)?.name),
      structuredPlace: cleanStructuredPlace(item.incident_location || item.event_location_label ||
        (!publicReport ? item.location_label : "")),
    };
    const version = getIntelligenceGeographyVersion();
    if (!version && getGeographicLevel(current) === "unresolved") return { ...current, method: "resolver_unavailable" };
    const key = version && crypto.createHash("sha256").update(JSON.stringify(hints)).digest("hex");
    const cache = item.raw?._geography_resolution;
    if (key && cache?.key === key && cache?.version === version &&
        cache.location && ["country", "administrative", "city"].includes(cache.location.level)) return cache.location;
    const location = resolveOfflineIntelligenceLocation(hints);
    const currentLevel = getGeographicLevel(current);
    if (!location || location.level === "country" && currentLevel !== "unresolved" ||
        location.level === "administrative" && currentLevel === "administrative" && !location.bounds) return current;
    if (location.mapEligible && !isConsistentReportCountry(location.lat, location.lon, lookupLocalCountry(location.country)?.alpha2)) {
      return { ...location, lat: null, lon: null, city: null, label: location.country, region: null,
        mapEligible: false, precision: LOCATION_PRECISION.REGIONAL, level: "country", method: "text_country_context",
        detail: "country_context", confidence: 44, reference: null };
    }
    return { ...location, country: current.country || location.country, cacheKey: key };
  } catch {
    return current;
  }
}

function classifyCategory(text = "") {
  const value = String(text || "").toLowerCase();
  if (classifyCyberRelevance({ title: text }).cyber) return "cyber";
  if (/\b(notam|airspace closed|airspace restricted|airspace closure|flight ban|no-fly|no fly)\b/.test(value)) return "airspace";
  if (/\b(siren|red alert|take shelter|air raid)\b/.test(value)) return "alert";
  if (/\b(missile strikes?|drone strikes?|air ?strikes?|shelling|artillery|bombardment|explosions?|exploded|explodes|blasts?|strikes?|struck|attack|attacks|attacked|hit|hits|impact|(?:missiles?|rockets?)\s+(?:(?:was|were)\s+)?(?:fired|launched))\b/.test(value)) return "strike";
  if (/\b(red sea|gulf of aden|naval|warship|ship|vessel|tanker|submarine|frigate|destroyer|carrier|maritime|port|blockade|seized)\b/.test(value)) return "naval_activity";
  if (/\b(aircraft|fighter|helicopter|bomber|drone|uav|sortie|scramble|intercepted|interception|shot down|downed|crashed)\b/.test(value)) return "air_activity";
  if (/\b(troop|troops|convoy|ground offensive|clash|clashes|fighting|raid|incursion|combat)\b/.test(value)) return "ground_activity";
  return "military";
}

function inferWeaponType(text = "") {
  const value = String(text || "").toLowerCase();
  if (/\b(drone|uav|shahed|loitering munition)\b/.test(value)) return "drone";
  if (/\b(ballistic missile|cruise missile|missile)\b/.test(value)) return "missile";
  if (/\b(rocket)\b/.test(value)) return "rocket";
  if (/\b(artillery|shelling)\b/.test(value)) return "artillery";
  if (/\b(cyberattack|cyber attack|ransomware|malware)\b/.test(value)) return "cyber";
  if (/\b(air ?strikes?|fighter|bomber)\b/.test(value)) return "air strike";
  if (/\b(warship|submarine|frigate|destroyer|tanker|vessel)\b/.test(value)) return "naval";
  return null;
}

function inferSeverity(text = "") {
  const value = String(text || "").toLowerCase();
  if (/\b(nuclear|icbm|ballistic missile|mass casualties|dozens killed|critical infrastructure)\b/.test(value)) return "critical";
  if (/\b(killed|casualties|wounded|missile strike|airstrike|air strike|destroyed|major attack|explosion|blast)\b/.test(value)) return "high";
  if (/\b(drone|uav|rocket|shelling|artillery|intercepted|shot down|outage|disrupted)\b/.test(value)) return "medium";
  return "low";
}

function deriveConfidence(item = {}, severity = "medium", location = {}) {
  const quality = readEventQuality(item);
  const qualityConfidence = Number(quality.confidence);
  const legacyScore = Number(item.confidence_score);
  const base = Number.isFinite(qualityConfidence)
    ? qualityConfidence
    : Number.isFinite(legacyScore) ? clamp(legacyScore, 35, 88) : 62;
  const extractionConfidence = clamp(Number(item.extraction_confidence || 75), 20, 100);
  const locationConfidence = clamp(Number(location.confidence || 0), 0, 100);
  let score = base * 0.82 + extractionConfidence * 0.08 + locationConfidence * 0.1;
  if (quality.corroboration_state === CORROBORATION_STATES.UNVERIFIED) score = Math.min(score, 55);
  if (quality.corroboration_state === CORROBORATION_STATES.DISPUTED) score = Math.min(score, 62);
  return clamp(Math.round(score), 20, 96);
}

function derivePriorityScore(category, severity, location = {}) {
  let score = 40;
  if (category === "strike") score += 35;
  else if (category === "alert") score += 25;
  else if (category === "airspace") score += 22;
  else if (category === "cyber") score += 20;
  else if (category === "naval_activity") score += 18;
  else if (category === "air_activity") score += 18;
  else if (category === "ground_activity") score += 16;
  if (severity === "critical") score += 20;
  else if (severity === "high") score += 12;
  else if (severity === "medium") score += 6;
  if (!location.mapEligible) score -= 15;
  return clamp(score, 0, 100);
}

function normalizeForHash(value = "") {
  return String(value || "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(the|a|an|and|of|in|near|after|as|to|for|on)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function makeDedupeKey(item = {}, fields = {}) {
  const occurredAt = safeDate(item.occurred_at || item.published_at);
  const hourBucket = occurredAt ? occurredAt.slice(0, 13) : "unknown";
  const normalizedTitle = normalizeForHash(fields.title || item.title || item.url || item.guid || "");
  const locationKey = normalizeForHash(fields.location_label || "");
  const category = fields.category || "event";
  const rawKey = `${category}|${locationKey}|${normalizedTitle}|${hourBucket}`;
  const hash = crypto.createHash("sha1").update(rawKey).digest("hex").slice(0, 24);
  return `conflict-feed:${hash}`;
}

function canonicalizeConflictReportUrl(value = "") {
  const url = String(value).trim();
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"]) {
      parsed.searchParams.delete(key);
    }
    parsed.searchParams.sort();
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return url.toLowerCase();
  }
}

function getIncidentActionSignature(item = {}, category = "") {
  const text = normalizeForHash([item.title, item.summary, category].filter(Boolean).join(" "));
  if (/\b(?:air defense|air defence|intercept|shot down)\b/.test(text)) return "air-defence";
  if (/\b(?:explosion|blast|detonation)\b/.test(text)) return "explosion";
  if (/\b(?:airstrike|air strike|strike|struck|attack|attacked|hit)\b/.test(text)) return "strike";
  if (/\b(?:missile|rocket)\b/.test(text)) return "missile";
  if (/\b(?:drone|uav|shahed)\b/.test(text)) return "drone";
  if (/\b(?:artillery|shelling|bombardment)\b/.test(text)) return "artillery";
  return normalizeForHash(category || "event") || "event";
}

function makeEventFingerprint(item = {}, fields = {}) {
  const strictTimestamp = fields.conflictIntelligence === true || isConflictIntelligenceEvent(item);
  const occurredAtMs = Date.parse(item.occurred_at || item.raw?._original_occurred_at ||
    item.raw?._earliest_supporting_publication_at || item.published_at || (!strictTimestamp && item.fetched_at) || "");
  const sixHourBucket = Number.isFinite(occurredAtMs) ? Math.floor(occurredAtMs / (6 * 60 * 60 * 1000)) : "unknown";
  const location = fields.location || resolveEventLocation(item);
  const locationKey = normalizeForHash([
    location.place,
    location.city,
    location.region,
    location.country,
    location.label,
  ].filter(Boolean).join(" ")) || "unknown-location";
  const action = getIncidentActionSignature(item, fields.category || item.category);
  const rawKey = `${action}|${locationKey}|${sixHourBucket}`;
  return crypto.createHash("sha1").update(rawKey).digest("hex").slice(0, 24);
}

function readConflictOccurrence(item, narrative) {
  const value = item.occurred_at || item.raw?._original_occurred_at;
  const storedDay = item.raw?._occurrence_date;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value :
    storedDay && (!value || Date.parse(value) === Date.parse(`${storedDay}T00:00:00Z`)) ? storedDay : null;
  if (value || dateOnly) {
    return {
      timestamp: parseAbsolutePublicationDate(dateOnly ? `${dateOnly}T00:00:00Z` : value),
      dateOnly,
      supplied: true,
    };
  }
  // Only an absolute calendar date in the opening incident account can override publication time.
  const lead = String(narrative || "").slice(0, 360);
  const precise = lead.match(/\b(?:struck|attacked|exploded|shelled|occurred|hit)\b[^.!?;]{0,100}\b(20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2}))/i)?.[1];
  if (precise && parseAbsolutePublicationDate(precise)) return { timestamp: parseAbsolutePublicationDate(precise), supplied: true, precise: true };
  const match = lead.match(/\b(?:struck|attacked|shelled|exploded|carried out (?:an? )?(?:air ?strikes?|attacks?)|launched (?:an? )?(?:air ?strikes?|attacks?))\b[^.!?;]{0,65}\bon\s+(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\s+)?(?:(\d{1,2})\s+([a-z]{3,9})\s+(20\d{2})|([a-z]{3,9})\s+(\d{1,2}),?\s+(20\d{2}))/i);
  if (!match) return {};
  const month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
    .indexOf((match[2] || match[4]).slice(0, 3).toLowerCase()) + 1;
  if (!month) return {};
  const day = `${match[3] || match[6]}-${String(month).padStart(2, "0")}-${(match[1] || match[5]).padStart(2, "0")}`;
  const timestamp = parseAbsolutePublicationDate(`${day}T00:00:00Z`);
  return timestamp ? { timestamp, dateOnly: day, supplied: true } : {};
}

function normalizeConflictFeedItemForStorage(item = {}, reportLocation = resolveEventLocation(item, { conflictIntelligence: true })) {
  const cyber = classifyCyberRelevance(item);
  if (item.raw?._context_only === true) {
    reportLocation = { country: reportLocation.country, region: reportLocation.region, policyVersion: reportLocation.policyVersion,
      precision: LOCATION_PRECISION.UNKNOWN, method: "context_only", mapEligible: false };
  }
  const title = cleanTitle(item.title);
  const summary = cleanDisplayText(item.summary, 1200);
  const sourceName = normalizeSourceName(item.source_name);
  const rawSourceName = normalizeSourceName(item.raw?.source_name || item.raw?.source || item.feed_name);

  const sourceProfile = resolveSourceProfile(item);
  const existingQuality = readEventQuality(item);
  const hasExistingQuality = Array.isArray(existingQuality.source_provenance);
  const quality = hasExistingQuality
    ? existingQuality
    : aggregateEventQuality([item]);
  const raw = item.raw && typeof item.raw === "object" && !Array.isArray(item.raw) ? item.raw : {};
  const classification = cyber.cyber ? null : classifyConflictReport(item);
  const occurrence = readConflictOccurrence(item, getEventNarrativeText(item));
  const geographyVersion = getIntelligenceGeographyVersion();
  const provenance = getReportingGeography(item);
  return {
    ...item,
    source_name: sourceName || rawSourceName,
    title,
    summary,
    published_at: safeDate(item.published_at),
    fetched_at: safeDate(item.fetched_at) || new Date().toISOString(),
    lat: reportLocation.mapEligible ? safeNumber(reportLocation.lat) : null,
    lon: reportLocation.mapEligible ? safeNumber(reportLocation.lon) : null,
    region: reportLocation.region || null,
    country: reportLocation.country || null,
    category: cyber.cyber ? 'cyber' : classification.incidentClassification ? classification.category :
      item.category === 'cyber' ? classification.category : cleanDisplayText(item.category, 80) || "general",
    confidence_score: !hasExistingQuality && Number.isFinite(Number(item.confidence_score))
      ? Number(item.confidence_score)
      : Number.isFinite(Number(quality.confidence)) ? Number(quality.confidence) : 0,
    is_conflict_relevant: item.is_conflict_relevant === true && (!cyber.cyber || cyber.verdict === 'relevant'),
    source_class: sourceProfile.source_class,
    source_tier: sourceProfile.source_tier,
    source_reliability: sourceProfile.source_reliability,
    source_family: sourceProfile.source_family,
    official_status: sourceProfile.official_status,
    corroboration_state: quality.corroboration_state,
    raw: {
      ...raw,
      _incident_classification: classification?.incidentClassification || null,
      ...(geographyVersion && reportLocation.method !== "resolver_unavailable" && { _geography_version: geographyVersion }),
      ...(reportLocation.policyVersion && { _incident_geography_policy: reportLocation.policyVersion }),
      ...(reportLocation.cacheKey && { _geography_resolution: {
        key: reportLocation.cacheKey, version: geographyVersion, location: reportLocation
      } }),
      ...(Object.values(provenance).some(Boolean) ? { _geography_provenance: provenance } : {}),
      _original_occurred_at: occurrence.timestamp || null,
      ...(occurrence.dateOnly && { _occurrence_date: occurrence.dateOnly }),
      _event_quality: quality,
      _event_location: {
        country: reportLocation.country || null,
        region: reportLocation.region || null,
        city: reportLocation.city || null,
        place: reportLocation.place || null,
        latitude: reportLocation.mapEligible ? safeNumber(reportLocation.lat) : null,
        longitude: reportLocation.mapEligible ? safeNumber(reportLocation.lon) : null,
        regional_anchor_latitude: reportLocation.precision === LOCATION_PRECISION.REGIONAL
          ? safeNumber(reportLocation.anchor_lat)
          : null,
        regional_anchor_longitude: reportLocation.precision === LOCATION_PRECISION.REGIONAL
          ? safeNumber(reportLocation.anchor_lon)
          : null,
        precision: reportLocation.precision || LOCATION_PRECISION.UNKNOWN,
        level: getGeographicLevel(reportLocation),
        bounds: reportLocation.bounds || null,
        resolver_version: geographyVersion,
        policy_version: reportLocation.policyVersion || null,
        confidence: reportLocation.mapEligible && reportLocation.confidence != null &&
          Number.isFinite(Number(reportLocation.confidence)) ? Number(reportLocation.confidence) : null,
        method: reportLocation.method || reportLocation.source || "not_found",
        reference: reportLocation.reference || null
      }
    }
  };
}

function classifyConflictReport(item = {}, narrativeText = getEventNarrativeText(item)) {
  const title = cleanTitle(item.title);
  // Only narrative/article content can prove that an incident actually happened.
  // Source/feed categories are useful classification hints, but must never promote
  // ordinary news (for example an arms sale) into a map event.
  const classificationText = [narrativeText, item.source_category].filter(Boolean).join(" ");
  const headlineCategory = classifyCategory(title);
  const observedMaritime = /\b(?:warship|naval vessel|naval ship|frigate|destroyer|carrier)\b.{0,50}\b(?:presence|spotted|observed|sailed|deployed)\b/i.test(title || '');
  let category = observedMaritime ? 'naval_activity' : headlineCategory === "military" ? classifyCategory(classificationText) : headlineCategory;
  const severity = inferSeverity(narrativeText || classificationText);
  const reportedStrike = classifyReportedStrike(item);
  if (reportedStrike && !observedMaritime && !['airspace', 'alert', 'cyber'].includes(category)) category = "strike";
  const incidentClassification = category === "strike" ? reportedStrike || classifyUnknownStrike() : null;
  const weaponType = incidentClassification ? incidentWeaponType(incidentClassification) : inferWeaponType(classificationText);
  // Advocacy/roundups may mention attacks without reporting a new incident.
  const backgroundHeadline = /\b(?:roundup|opinion|anniversary|retrospective|look(?:s|ing)? back|simulated|simulation|drill|exercise|call(?:s|ed)? for (?:an? )?end|calling for (?:an? )?end|calling for end)\b/i.test(title || "");
  const explanatoryHeadline = /\?$|\b(?:what we know|what, where and why|does not mean|doesn['’]t support|to save (?:his|her|their) (?:presidency|government))\b/i;
  const reactionHeadline = /\b(?:(?:air ?)?strikes?|attacks?)\b.{0,55}\b(?:trigger(?:s|ed)? (?:global |international )?backlash|bring(?:s)? anxiety)\b|\bsays?\b.{1,85}\bafter\s+.{0,35}\b(?:(?:air ?)?strikes?|attacks?)\b|\bused\b.{1,45}\bin\b.{1,35}\bstrike\b.{0,35}\bsays?\b/i;
  const assessmentHeadline = /\b(?:slams?|condemns?|vows? to help|interventionists|aims? to conceal|(?:exposes?|reveals?|underscores?)\s+(?:[\w-]+\s+){0,3}(?:divisions|tensions)|(?:fears?|concerns?)\b.{0,35}\bafter\b|(?:strikes?|attacks?)\b.{0,60}:\s*.{0,50}\bescalation)\b/i;
  const followUpHeadline = explanatoryHeadline.test(title || "") || reactionHeadline.test(title || "") || assessmentHeadline.test(title || '');
  const prospectiveHeadline = /\b(?:threatens?|plans?|prepares?|vows?)\s+to\b|\b(?:possible|potential|proposed|imminent) (?:air ?strike|strike|attack)|\b(?:could|might|may|would|will)\s+(?:(?:soon|reportedly)\s+)?(?:launch|carry out|attack|strike|bomb)\b/i.test(title || "");
  const contradictedHeadline = /\b(?:false|unfounded) (?:claims?|reports?) of\b|\b(?:no (?:air ?strikes?|attacks?) (?:occurred|took place)|denies? (?:carrying out|launching)\b)/i.test(title || "");
  const speculative = /\b(?:never came|braces? for|(?:was |were )?briefed on|saw .{0,40}intelligence (?:suggesting|asserting)|intelligence (?:suggesting|asserting) .{0,40}threat)\b/i.test(title || '');
  const order = /\b(?:orders?|authoriz(?:es|ed)|approves?)\b.{0,40}\b(?:strike|attack)\b/i.test(title || '');
  const completed = /\b(?:(?:carried out|conducted|executed|launched)\s+(?:\w+\s+){0,4}(?:strikes?|attacks?)|dropped\s+(?:\w+\s+){0,4}(?:bombs?|munitions)|struck|hit|destroyed|bombed|bombs? landed)\b/i
    .test([item.summary, item.description, item.original_source_content, item.raw?.summary, item.raw?.full_content, item.raw?.content].filter(Boolean).join(' '));
  const hasIncidentSignal = Boolean(title && !backgroundHeadline && !prospectiveHeadline && !speculative && !(order && !completed) &&
    !contradictedHeadline && (observedMaritime || reportedStrike || hasOperationalEventSignal(narrativeText)));
  const intelWireOnly = followUpHeadline || item.raw?._context_only === true || isProcurementHeadline(title) || isIntelWireOnlyNewsText(narrativeText)
    || isStrategicIntelligence(summarizeIntelligenceTopic(title));
  const eventEligible = Boolean(hasIncidentSignal && !intelWireOnly);
  const disposition = eventEligible ? 'reported_incident' : !followUpHeadline && (prospectiveHeadline || speculative || order && !completed) ? 'prospective_or_unverified' : 'context';
  if (!eventEligible && category !== 'cyber') category = 'strategic';
  return { title, category, severity, weaponType: eventEligible ? weaponType : null, eventEligible, disposition,
    incidentClassification: eventEligible ? incidentClassification : null,
    rejection: !title ? "missing_title" : intelWireOnly ? "intel_wire_only_news" : !hasIncidentSignal ? "not_operational_incident" : null };
}

export function splitReportedIncidents(item) {
  const structured = item.reported_incidents || item.raw?.reported_incidents;
  const raw = item.raw || {};
  const body = cleanDisplayText(item.original_source_content || raw.full_content || raw['content:encoded'] || raw.content || item.summary, 16000);
  const passages = body?.split(/(?<=[.!?])\s+(?=(?:separately[, :]|in a separate (?:incident|attack|strike)[, :]|another (?:attack|strike|explosion)\b))/i) || [];
  const records = Array.isArray(structured) && structured.length > 1 ? structured : passages.length > 1
    ? passages.map(summary => ({ summary })) : [];
  if (!records.length) return [item];
  const segments = records.slice(0, 12).flatMap((record, index) => {
    const summary = cleanDisplayText(record?.summary || record?.description, 2400);
    const title = cleanTitle(record?.title || summary?.split(/(?<=[.!?])\s+/)[0]);
    if (!title || !summary) return [];
    const claim = record.reported_incident;
    const scoped = { ...item, title, summary, occurred_at: record.occurred_at || (index === 0 ? item.occurred_at : null),
      description: null, text: null, content: null, original_source_content: null,
      incident_location: null, incident_country: null, metadata: claim ? { reported_incident: claim } : {},
      raw: { _context_only: raw._context_only, allowPublicUrl: raw.allowPublicUrl } };
    if (!classifyConflictReport(scoped).eventEligible) return [];
    const location = resolveEventLocation(scoped, { conflictIntelligence: true });
    const site = location.place || location.city || location.region || location.country;
    if (!site && !claim?.reference_id) return [];
    const segment = normalizeForHash(claim?.reference_id || [index, location.country, site, scoped.occurred_at, getIncidentActionSignature(scoped)].join(' '));
    return [{ ...scoped, _incident_segment: segment }];
  });
  const distinct = new Map(segments.map(segment => [segment._incident_segment, segment]));
  if (!distinct.size) return [item];
  // Preserve the original article identity for its lead incident. Additional
  // incidents get their own stable keys and keep the source URL as evidence.
  return [...distinct.values()].map((segment, index) => index ? segment : { ...segment, _incident_segment: null });
}

function buildIncidentSummary(item, lead) {
  const body = [item.raw?.full_content || item.raw?.['content:encoded'] || item.original_source_content || item.content,
    item.raw?._latest_article_update].map(text => cleanDisplayText(text, 5000)).filter(Boolean).join(' ');
  return [lead, ...body.split(/(?<=[.!?])\s+/)
    .filter(sentence => /\b(?:struck|attacked|exploded|clashed|killed|injured|wounded|damaged|destroyed|displaced|evacuated|denied|disputed|intercepted|disrupted|confirmed)\b/i.test(sentence))]
    .filter((part, index, evidence) => evidence.indexOf(part) === index).join(' ').slice(0, 1800);
}

function normalizeConflictItemToEventPayload(item = {}, narrativeText = getEventNarrativeText(item)) {
  const classification = classifyConflictReport(item, narrativeText);
  const cyber = classifyCyberRelevance(item);
  const { title, severity, weaponType, rejection } = classification;
  const category = cyber.cyber ? 'cyber' : classification.category;
  const eventEligible = classification.eventEligible && (!cyber.cyber || cyber.verdict === 'relevant');
  const location = resolveEventLocation(item, { conflictIntelligence: true });
  const normalizedItem = normalizeConflictFeedItemForStorage(item, location);
  const summary = buildIncidentSummary(item, normalizedItem.summary || title);
  const confidence = deriveConfidence(normalizedItem, severity, location);
  const occurrence = readConflictOccurrence(item, narrativeText);
  const occurredAt = occurrence.supplied ? occurrence.timestamp :
    parseAbsolutePublicationDate(normalizedItem.raw?._earliest_supporting_publication_at || normalizedItem.published_at);
  const mapEligible = Boolean(location.mapEligible && eventEligible);
  const locationMetadata = buildLocationMetadata(normalizedItem, { ...location, mapEligible });
  const eventFingerprint = makeEventFingerprint(normalizedItem, { category, location, conflictIntelligence: true });
  const reportUrl = canonicalizeConflictReportUrl(normalizedItem.url || "");
  const claim = item.metadata?.reported_incident || item.raw?.reported_incident || {};
  const affectedSite = narrativeText.slice(0, 600).match(/\b(?:struck|attacked|bombed|hit)\s+(?:the\s+)?((?:[\p{Lu}][\p{L}-]*\s+){1,5}(?:[Aa]irport|[Bb]ase|[Ss]hipyard|[Rr]efinery|[Bb]ridge|[Ss]ubstation|[Tt]erminal|[Pp]lant))\b/u)?.[1];
  const namedSite = cleanStructuredPlace((claim.role === 'affected_site' && claim.place) || location.place || affectedSite);
  const preciseOccurrence = occurrence.precise || occurrence.supplied && !occurrence.dateOnly &&
    /(?:Z|[+-]\d{2}:?\d{2})$/i.test(String(item.occurred_at || item.raw?._original_occurred_at || ''));
  const correlationEvidence = claim.reference_id && claim.reference_namespace
    ? ['reference', claim.reference_namespace, claim.reference_id]
    : preciseOccurrence && namedSite && location.country && !['military', 'strategic'].includes(category)
      ? ['site', normalizeForHash(location.country), normalizeForHash(namedSite), occurredAt, category] : null;
  const eventQuality = {
    ...readEventQuality(normalizedItem),
    event_fingerprint: eventFingerprint,
  };

  return {
    map_eligible: mapEligible,
    event_eligible: eventEligible,
    reason: rejection || (mapEligible ? "eligible" : "unreliable_location"),
    event: {
      category,
      subcategory: weaponType || category,
      report_type: "osint",
      title,
      summary: summary || null,
      source_name: normalizedItem.source_name || null,
      source_url: normalizedItem.url || null,
      occurred_at: occurredAt,
      lat: mapEligible ? location.lat : null,
      lon: mapEligible ? location.lon : null,
      location_label: location.label || null,
      country_code: lookupLocalCountry(location.country)?.alpha2 || null,
      confidence: mapEligible ? confidence : null,
      severity,
      weapon_type: weaponType,
      priority_score: derivePriorityScore(category, severity, location),
      dedupe_key: reportUrl
        ? `conflict-feed:${crypto.createHash("sha256").update(reportUrl + (item._incident_segment ? `|${item._incident_segment}` : '')).digest("hex").slice(0, 24)}`
        : makeDedupeKey(normalizedItem, {
          title,
          location_label: location.label,
          category
        }),
      tags: ["rss", "conflict-feed", "operational", "normalized"],
      metadata: {
        ...locationMetadata,
        ...(classification.incidentClassification && { incident_classification: classification.incidentClassification }),
        intelligence_pipeline: "conflict",
        ...(item._incident_segment && { incident_segment: item._incident_segment }),
        ...(correlationEvidence && { incident_correlation: crypto.createHash('sha256').update(JSON.stringify(correlationEvidence)).digest('hex') }),
        timeline: {
          occurred_at: occurredAt,
          published_at: normalizedItem.published_at,
          ingested_at: normalizedItem.fetched_at,
          timestamp_basis: occurrence.supplied ? "source_occurrence" : "source_publication",
          ...(occurrence.dateOnly && { occurrence_date: occurrence.dateOnly }),
        },
        event_quality: eventQuality,
        normalization: {
          ...locationMetadata.normalization,
          incident_disposition: classification.disposition,
          reason: mapEligible ? "eligible" : `${String(location.precision || LOCATION_PRECISION.UNKNOWN).toLowerCase()}_location_not_marker_eligible`,
          operational_theatre: location.theatre,
          source_name: normalizedItem.source_name || null
        },
        source_id: normalizedItem.source_id || null,
        source_category: normalizedItem.source_category || null,
        guid: normalizedItem.guid || null,
        feed_category: normalizedItem.category || null
      }
    }
  };
}

export {
  NORMALIZATION_VERSION,
  classifyConflictReport,
  canonicalizeConflictReportUrl,
  cleanDisplayText,
  cleanTitle,
  getEventNarrativeText,
  hasOperationalEventSignal,
  isIntelWireOnlyNewsText,
  isCoarseCountryCentroid,
  isValidCoordinate,
  makeDedupeKey,
  makeEventFingerprint,
  normalizeConflictFeedItemForStorage,
  normalizeConflictItemToEventPayload,
  normalizeEventRowForStorage,
  normalizeSourceName,
  resolveEventLocation,
  safeDate,
  stripHtml
};
