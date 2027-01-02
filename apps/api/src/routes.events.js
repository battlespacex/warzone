import express from "express";
import { query } from "./db.js";
import { createClient } from "@supabase/supabase-js";
import { getIntelWireMediaAsset, toPublicIntelWireItem } from "./intel-source-sanitizer.js";
import { createRegionalIntelligenceSummary } from "./regional-intelligence-summary.js";
import { createResearchSnapshotsHandler } from "./research-snapshots.js";
import { getPublicGnssInterferenceCells } from "./gnss-interference-public.js";
import { getGpsInterferenceSnapshot, getRollingGpsInterferenceSnapshot, selectGpsInterferenceRegion } from "./gnss-gpsinterference.js";
import { gnssRasterStore, gnssRasterRoutes } from "./gnss-raster.js";
import { gnssBoundary } from "../../shared/gnss-geometry.js";
import { toPublicStatusSignal, evaluateCountryStatuses } from "../../shared/status-signal-policy.js";
import { classifyCyberRelevance, cyberIsPublishable, filterCyberEvent, filterCyberReport } from "../../shared/cyber-relevance.js";
import { attachEventMediaToEvents } from "./event-media-context.js";
import { attachAvailableSatelliteContextToEvents, attachSatelliteContextToEvents, listIndependentSatelliteObservations } from "./satellite-context.js";
import { createSatelliteObservationService, deduplicateObservations } from './satellite-observation-service.js';
import { hasCurrentIncidentGeography, hasTrustedMapCoordinates, isUnverifiedSirenReport } from '../../shared/event-location-policy.js';
import { toPublicEvent, toPublicMapEvent } from "./public-event-normalizer.js";
import { consolidateSyndicatedItems } from "./public-event-quality.js";
import { civilianObservationLayer, isCurrentCivilianObservation } from "../../shared/civilian-map-observations.js";
import { authorizeNavalHistory } from "./naval-history-access.js";
import { NAVAL_CONTACT_AGE_MS } from "../../shared/naval-contact-lifecycle.js";
import { applyEventMapBounds } from "../../shared/event-region-membership.js";
import { applyConflictRetentionQuery, CONFLICT_RETENTION_HOURS, CONFLICT_RETENTION_MS } from "../../shared/conflict-retention.js";
import {
    MAP_EVENT_HISTORY_WINDOW_HOURS,
    applyGeneralEventDeliveryFilters,
    applyMapEventHistoricalQueryFilter,
    applyPublicNavalSignalQueryFilter,
    isArchivedNavalSignal,
    retainReportedConflictMapEvent,
} from "../../shared/map-event-policy.js";
import {
    getAircraftIdentifierAliases,
    getAircraftIdentifierCandidates,
    normalizeAircraftIdentifier,
} from "../../shared/aircraft-identifiers.js";
const DEFAULT_EVENTS_WINDOW_HOURS = MAP_EVENT_HISTORY_WINDOW_HOURS;
const MIN_EVENTS_WINDOW_HOURS = 6;
const MAX_EVENTS_WINDOW_HOURS = MAP_EVENT_HISTORY_WINDOW_HOURS;
const DEFAULT_EVENTS_LIMIT = 2000;
const MIN_EVENTS_LIMIT = 200;
const MAX_EVENTS_LIMIT = 4000;
export const MAP_EVENTS_WINDOW_HOURS = CONFLICT_RETENTION_HOURS;
export const MAP_EVENTS_MAX_WINDOW_HOURS = CONFLICT_RETENTION_HOURS;
export const MAP_EVENTS_LIMIT = 800;
export const MAP_EVENTS_SELECT_COLUMNS = [
    "id",
    "created_at",
    "occurred_at",
    "category",
    "subcategory",
    "report_type",
    "title",
    "summary",
    "source_name",
    "source_url",
    "location_label",
    "country_code",
    "severity",
    "confidence",
    "lat",
    "lon",
    "weapon_type",
    "source_count",
    "priority_score",
    "is_breaking",
    "dedupe_key",
    "tags",
    "metadata",
].join(", ");
const DEFAULT_EVENTS_SINCE_LIMIT = 200;
const MAX_EVENTS_SINCE_LIMIT = 500;
const AIRCRAFT_HISTORY_WINDOW_HOURS = 72;
const AIRCRAFT_HISTORY_LIMIT = 1000;
const AIRCRAFT_FOCUSED_HISTORY_WINDOW_HOURS = 24;
const AIRCRAFT_FOCUSED_HISTORY_LIMIT = 1200;
const DEFAULT_INTEL_FEED_LIMIT = 120;
const MAX_INTEL_FEED_LIMIT = 300;
const DEFAULT_GNSS_CELL_LIMIT = 240;
const MAX_GNSS_CELL_LIMIT = 12_000;
const DEFAULT_PUBLIC_API_BASE_URL = "https://api.battlespacex.com/";

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function getSupabase() {
    return createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_SERVICE_ROLE_KEY
    );
}

function getRequestBaseUrl(req) {
    const host = String(req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim();
    if (!host) return "";
    const forwardedProto = String(req.get("x-forwarded-proto") || "").split(",")[0].trim();
    const proto = forwardedProto || req.protocol || "http";
    return `${proto}://${host}/`;
}

function normalizeBaseUrl(value = "") {
    try {
        const url = new URL(String(value || "").trim());
        return `${url.origin}/`;
    } catch {
        return "";
    }
}

function isLocalNetworkHost(hostname = "") {
    const host = String(hostname || "").trim().toLowerCase();
    if (!host) return false;
    if (host === "localhost" || host === "::1" || host === "[::1]") return true;
    if (host.startsWith("127.") || host.startsWith("10.") || host.startsWith("192.168.")) return true;
    const private172 = /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
    return private172;
}

function getPublicMediaBaseUrl(req) {
    const configured = normalizeBaseUrl(
        process.env.EVENTS_MEDIA_PUBLIC_URL ||
        process.env.STRATOPS_API_PUBLIC_URL ||
        process.env.API_PUBLIC_URL ||
        ""
    );
    if (configured) return configured;

    const requestBase = normalizeBaseUrl(getRequestBaseUrl(req));
    if (!requestBase) return DEFAULT_PUBLIC_API_BASE_URL;

    try {
        const requestUrl = new URL(requestBase);
        const originUrl = new URL(String(req.get("origin") || ""));
        if (!isLocalNetworkHost(originUrl.hostname) && isLocalNetworkHost(requestUrl.hostname)) {
            return DEFAULT_PUBLIC_API_BASE_URL;
        }
    } catch {
        // No Origin header or malformed Origin: fall back to the request base below.
    }

    if (process.env.NODE_ENV === "production" && isLocalNetworkHost(new URL(requestBase).hostname)) {
        return DEFAULT_PUBLIC_API_BASE_URL;
    }

    return requestBase;
}

function toAirspaceStatusRow(event = {}) {
    const status = String(event.airspace_status || "").toLowerCase();
    if (!status || status === "unknown") return null;
    const publicEvent = toPublicEvent(event);
    return {
        id: publicEvent.id,
        region: publicEvent.display_location_label || "",
        country_code: publicEvent.country_code || "",
        status,
        title: publicEvent.display_title || "",
        summary: publicEvent.display_summary || "",
        source_name: publicEvent.display_source_name || "",
        source_url: publicEvent.source_url || "",
        fir_code: publicEvent.fir_code || "",
        updated_at: publicEvent.occurred_at || publicEvent.created_at || new Date().toISOString(),
        expires_at: null,
        lat: publicEvent.lat,
        lon: publicEvent.lon
    };
}

export function buildGeneralEventsQuery(supabase, options = {}) {
    let eventsQuery = supabase.from("events").select("*");
    if (options.cutoffIso) {
        eventsQuery = eventsQuery.gte("occurred_at", options.cutoffIso);
    }
    if (options.sinceIso) {
        eventsQuery = eventsQuery.gt("occurred_at", options.sinceIso);
    }
    eventsQuery = applyGeneralEventDeliveryFilters(eventsQuery);
    eventsQuery = applyMapEventHistoricalQueryFilter(eventsQuery, { now: options.now });
    eventsQuery = applyPublicNavalSignalQueryFilter(eventsQuery, options.now);
    return eventsQuery
        .order("occurred_at", { ascending: false })
        .limit(options.limit);
}

function readMapBounds(queryParams = {}) {
    const bounds = {
        minLat: Number(queryParams.min_lat),
        maxLat: Number(queryParams.max_lat),
        minLon: Number(queryParams.min_lon),
        maxLon: Number(queryParams.max_lon),
    };
    if (!Object.values(bounds).every(Number.isFinite)) return null;
    if (bounds.minLat < -90 || bounds.maxLat > 90 || Math.abs(bounds.minLon) > 180 || Math.abs(bounds.maxLon) > 180) return null;
    if (bounds.minLat > bounds.maxLat) return null;
    return bounds;
}

export function parseMapEventsRequest(queryParams = {}, now = Date.now()) {
    const regionId = String(queryParams.region_id || "").trim().slice(0, 64);
    const bounds = readMapBounds(queryParams);
    if (!regionId || !bounds) return null;
    const requestedWindowHours = Number(queryParams.window_hours);
    const windowHours = Number.isFinite(requestedWindowHours)
        ? clamp(requestedWindowHours, MIN_EVENTS_WINDOW_HOURS, MAP_EVENTS_MAX_WINDOW_HOURS)
        : MAP_EVENTS_WINDOW_HOURS;
    const requestedLimit = Number(queryParams.limit);
    const limit = Number.isFinite(requestedLimit)
        ? clamp(Math.floor(requestedLimit), 50, MAP_EVENTS_LIMIT)
        : MAP_EVENTS_LIMIT;
    return {
        regionId,
        bounds,
        now,
        windowHours,
        limit,
        offset: clamp(Math.floor(Number(queryParams.offset) || 0), 0, 1_000_000),
        cutoffIso: new Date(now - (windowHours * 60 * 60 * 1000)).toISOString(),
    };
}

export function buildMapEventsQuery(supabase, options = {}) {
    const bounds = options.bounds || {};
    let eventsQuery = supabase
        .from("events")
        .select(MAP_EVENTS_SELECT_COLUMNS)
        .gte("occurred_at", options.cutoffIso);
    eventsQuery = applyEventMapBounds(eventsQuery, bounds);
    eventsQuery = applyGeneralEventDeliveryFilters(eventsQuery);
    eventsQuery = applyPublicNavalSignalQueryFilter(eventsQuery, options.now);
    eventsQuery = applyConflictRetentionQuery(eventsQuery, options.now);
    return eventsQuery
        .order("is_breaking", { ascending: false })
        .order("priority_score", { ascending: false, nullsFirst: false })
        .order("occurred_at", { ascending: false })
        .order("id", { ascending: true })
        .range(options.offset || 0, (options.offset || 0) + options.limit);
}

export function createMapEventsHandler({
    getSupabaseClient = getSupabase,
    attachSatellite = attachAvailableSatelliteContextToEvents,
    clock = () => Date.now(),
    logger = console,
} = {}) {
    return async (req, res) => {
        const requestStartedAt = clock();
        try {
            const options = parseMapEventsRequest(req.query, requestStartedAt);
            if (!options) return res.status(400).json({ error: "Valid region bounds are required" });
            const supabase = getSupabaseClient();
            const databaseStartedAt = clock();
            const { data, error } = await buildMapEventsQuery(supabase, options);
            const databaseDurationMs = Math.max(0, clock() - databaseStartedAt);
            if (error) return res.status(500).json({ error: "Failed" });

            const serializationStartedAt = clock();
            const hasMore = (data || []).length > options.limit;
            const page = (data || []).slice(0, options.limit);
            const eligibleRows = page.map(filterCyberEvent).filter((event) => event && hasCurrentIncidentGeography(event) &&
                (event.category !== 'cyber' || event.lat != null) && retainReportedConflictMapEvent(event, requestStartedAt) &&
                (!civilianObservationLayer(event) || isCurrentCivilianObservation(event, requestStartedAt)) &&
                !isArchivedNavalSignal(event, requestStartedAt) && !isUnverifiedSirenReport(event));
            const [eventsWithSatellite, observations] = await Promise.all([
                attachSatellite(supabase, eligibleRows, options),
                options.offset === 0 ? listIndependentSatelliteObservations(supabase, options) : null,
            ]);
            const events = eventsWithSatellite.map(toPublicMapEvent);
            const payload = JSON.stringify({
                events,
                ...(observations && { satellite_observations: observations }),
                meta: {
                    region_id: options.regionId,
                    civilian_observations_delivered: events.filter(event => event.map_eligible && civilianObservationLayer(event)).length,
                    window_hours: options.windowHours,
                    limit: options.limit,
                    rows: events.length,
                    offset: options.offset,
                    has_more: hasMore,
                    next_offset: hasMore ? options.offset + options.limit : null,
                },
            });
            const serializationDurationMs = Math.max(0, clock() - serializationStartedAt);
            const totalDurationMs = Math.max(0, clock() - requestStartedAt);
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.setHeader(
                "Server-Timing",
                `db;dur=${databaseDurationMs}, serialize;dur=${serializationDurationMs}, total;dur=${totalDurationMs}`
            );
            if (process.env.NODE_ENV !== "production") {
                logger.info?.("[events/map]", {
                    regionId: options.regionId,
                    rows: events.length,
                    databaseDurationMs,
                    serializationDurationMs,
                    totalDurationMs,
                });
            }
            return res.send(payload);
        } catch {
            return res.status(500).json({ error: "Failed" });
        }
    };
}

export function createEventDetailHandler({
    getSupabaseClient = getSupabase,
    attachSatellite = attachSatelliteContextToEvents,
    attachMedia = attachEventMediaToEvents,
} = {}) {
    return async (req, res) => {
        try {
            const eventId = String(req.params.id || "").trim();
            if (!eventId || eventId.length > 200) return res.status(400).json({ error: "Invalid event id" });
            const supabase = getSupabaseClient();
            const { data, error } = await supabase
                .from("events")
                .select("*")
                .eq("id", eventId)
                .maybeSingle();
            if (error) return res.status(500).json({ error: "Failed" });
            const safeEvent = data && filterCyberEvent(data);
            if (!safeEvent || isArchivedNavalSignal(safeEvent)) return res.status(404).json({ error: "Not found" });
            const mediaBaseUrl = getPublicMediaBaseUrl(req);
            const [eventWithSatellite] = await attachSatellite(supabase, [safeEvent]);
            const [eventWithMedia] = await attachMedia(supabase, [eventWithSatellite], { mediaBaseUrl });
            return res.json({ event: toPublicEvent(eventWithMedia) });
        } catch {
            return res.status(500).json({ error: "Failed" });
        }
    };
}

function getAircraftHistoryTrackKeys(identifier = "") {
    const normalized = normalizeAircraftIdentifier(identifier).toLowerCase();
    if (!normalized) return [];
    const keys = new Set([normalized]);
    const hex = normalized.replace(/^manual-aircraft-/, "").replace(/^adsb-/, "");
    if (/^[0-9a-f]{6}$/.test(hex)) {
        keys.add(hex);
        keys.add(`adsb-${hex}`);
        keys.add(`manual-aircraft-${hex}`);
    }
    return [...keys];
}

export function createAircraftHistoryHandler({
    getSupabaseClient = getSupabase,
    clock = () => Date.now(),
} = {}) {
    return async (req, res) => {
        const identifier = normalizeAircraftIdentifier(req.params.identifier);
        if (!/^[A-Z0-9-]{2,64}$/.test(identifier)) {
            return res.status(400).json({ error: "Invalid aircraft identifier" });
        }
        try {
            const cutoffIso = new Date(clock() - AIRCRAFT_FOCUSED_HISTORY_WINDOW_HOURS * 60 * 60 * 1000).toISOString();
            const { data, error } = await getSupabaseClient()
                .from("aircraft_tracks_log")
                .select("track_key, subtype, lat, lon, altitude_ft, speed_kts, heading_deg, status, last_seen_at, ended_at")
                .in("track_key", getAircraftHistoryTrackKeys(identifier))
                .gte("last_seen_at", cutoffIso)
                .order("last_seen_at", { ascending: true })
                .limit(AIRCRAFT_FOCUSED_HISTORY_LIMIT);
            if (error) return res.status(500).json({ error: "Aircraft history lookup failed" });
            const points = (data || []).map((row) => ({
                track_key: row.track_key,
                lat: row.lat == null ? Number.NaN : Number(row.lat),
                lon: row.lon == null ? Number.NaN : Number(row.lon),
                altitude_ft: Number(row.altitude_ft || 0),
                speed_kts: Number(row.speed_kts || 0),
                heading_deg: Number(row.heading_deg || 0),
                status: String(row.status || ""),
                on_ground: String(row.status || "").toLowerCase() === "ground",
                ts: new Date(row.last_seen_at || 0).getTime(),
            })).filter((point) =>
                Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
                Number.isFinite(point.lon) && Math.abs(point.lon) <= 180 &&
                Number.isFinite(point.ts) && point.ts > 0
            );
            return res.json({
                points,
                meta: {
                    identifier,
                    source: "aircraft_tracks_log",
                    count: points.length,
                    earliest_timestamp: points[0]?.ts || null,
                    latest_timestamp: points[points.length - 1]?.ts || null,
                },
            });
        } catch {
            return res.status(500).json({ error: "Aircraft history lookup failed" });
        }
    };
}

export function createNavalHistoryHandler({
    getSupabaseClient = getSupabase,
    authorize = authorizeNavalHistory,
    clock = () => Date.now(),
} = {}) {
    return async (req, res) => {
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Access-Control-Allow-Credentials", "true");
        const access = await authorize(req, { getSupabaseClient });
        if (!access.allowed) return res.status(access.status).json({ error: "Naval history unavailable" });
        const bounds = readMapBounds(req.query);
        const search = String(req.query.search || "").trim();
        if ((search && !/^[\p{L}\p{N} ._-]{2,64}$/u.test(search)) || (!bounds && !search)) {
            return res.status(400).json({ error: "Valid region bounds or search are required" });
        }
        const status = String(req.query.status || "all").toLowerCase();
        if (!["all", "recent", "live", "delayed", "last_known", "historical", "archived"].includes(status)) {
            return res.status(400).json({ error: "Invalid contact status" });
        }
        const limit = clamp(Math.floor(Number(req.query.limit) || 100), 1, 200);
        const offset = clamp(Math.floor(Number(req.query.offset) || 0), 0, 100_000);
        const before = (age) => new Date(clock() - age).toISOString();
        try {
            let dbQuery = getSupabaseClient().from("naval_asset_history")
                .select("asset_key, mmsi, imo, callsign, vessel_name, vessel_class, operator, country, aliases, first_seen_at, last_seen_at, lat, lon, speed_kts, heading_deg, source_name, source_confidence, qualification_level, qualification_reason")
                .gte("lat", bounds?.minLat ?? -90).lte("lat", bounds?.maxLat ?? 90)
                .gte("lon", bounds?.minLon ?? -180).lte("lon", bounds?.maxLon ?? 180);
            if (search) dbQuery = dbQuery.ilike("search_text", `%${search}%`);
            if (status === "recent") dbQuery = dbQuery.gte("last_seen_at", before(NAVAL_CONTACT_AGE_MS.LAST_KNOWN));
            else if (status === "live") dbQuery = dbQuery.gte("last_seen_at", before(NAVAL_CONTACT_AGE_MS.LIVE));
            else if (status === "delayed") dbQuery = dbQuery.lt("last_seen_at", before(NAVAL_CONTACT_AGE_MS.LIVE)).gte("last_seen_at", before(NAVAL_CONTACT_AGE_MS.DELAYED));
            else if (status === "last_known") dbQuery = dbQuery.lt("last_seen_at", before(NAVAL_CONTACT_AGE_MS.DELAYED)).gte("last_seen_at", before(NAVAL_CONTACT_AGE_MS.LAST_KNOWN));
            else if (status === "historical") dbQuery = dbQuery.lt("last_seen_at", before(NAVAL_CONTACT_AGE_MS.LAST_KNOWN)).gte("last_seen_at", before(NAVAL_CONTACT_AGE_MS.HISTORICAL));
            else if (status === "archived") dbQuery = dbQuery.lt("last_seen_at", before(NAVAL_CONTACT_AGE_MS.HISTORICAL));
            const { data, error } = await dbQuery.order("last_seen_at", { ascending: false })
                .range(offset, offset + limit - 1);
            if (error) return res.status(503).json({ error: "Naval history unavailable" });
            return res.json({ assets: data || [], meta: { offset, limit, has_more: (data || []).length === limit } });
        } catch {
            return res.status(503).json({ error: "Naval history unavailable" });
        }
    };
}

export function createNavalPositionHistoryHandler({
    getSupabaseClient = getSupabase,
    authorize = authorizeNavalHistory,
} = {}) {
    return async (req, res) => {
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Access-Control-Allow-Credentials", "true");
        const access = await authorize(req, { getSupabaseClient });
        if (!access.allowed) return res.status(access.status).json({ error: "Naval history unavailable" });
        const assetKey = String(req.params.assetKey || "").trim();
        if (!/^[a-z0-9:_-]{2,80}$/i.test(assetKey)) return res.status(400).json({ error: "Invalid asset" });
        try {
            const { data, error } = await getSupabaseClient().from("naval_position_history")
                .select("observed_at, lat, lon, speed_kts, heading_deg, source_name, source_confidence")
                .eq("asset_key", assetKey)
                .order("observed_at", { ascending: false })
                .limit(1000);
            if (error) return res.status(503).json({ error: "Naval history unavailable" });
            return res.json({ points: data || [] });
        } catch {
            return res.status(503).json({ error: "Naval history unavailable" });
        }
    };
}

export function createGnssInterferenceHandler({
    getSnapshot = getGpsInterferenceSnapshot,
    selectRegion = selectGpsInterferenceRegion,
    getFallback = getPublicGnssInterferenceCells,
    getFallbackClient = getSupabase,
    rasterStore = gnssRasterStore,
} = {}) {
    // Share raster preparation between concurrent users, without changing provider
    // refresh/period semantics. Weak references do not pin additional full datasets.
    const rasterDescriptors = new Map();
    return async (req, res) => {
        try {
            const requestedLimit = Number(req.query.limit);
            const raster = req.query.format === "raster";
            if (raster) res.set?.("Cache-Control", "no-store");
            const limit = Number.isFinite(requestedLimit)
                ? clamp(Math.floor(requestedLimit), 12, MAX_GNSS_CELL_LIMIT)
                : DEFAULT_GNSS_CELL_LIMIT;
            const date = typeof req.query.date === "string" ? req.query.date : "latest";
            const rollingPeriod = ["24h", "48h", "72h"].includes(date);
            const completedDays = rollingPeriod && req.query.window === "utc-days";
            if (date !== "latest" && !rollingPeriod) {
                const parsed = new Date(`${date}T00:00:00Z`);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime())
                    || parsed.toISOString().slice(0, 10) !== date
                    || date > new Date().toISOString().slice(0, 10)) {
                    return res.status(400).json({ error: "Invalid GNSS date" });
                }
            }
            const keys = ["minLat", "maxLat", "minLon", "maxLon"];
            const hasBounds = keys.every((key) => typeof req.query[key] === "string" && req.query[key].trim() !== "");
            const bounds = hasBounds ? Object.fromEntries(keys.map((key) => [key, Number(req.query[key])])) : null;
            if (bounds && (!Object.values(bounds).every(Number.isFinite)
                || bounds.minLat > bounds.maxLat || bounds.minLon > bounds.maxLon
                || bounds.minLat < -90 || bounds.maxLat > 90
                || bounds.minLon < -180 || bounds.maxLon > 180)) {
                return res.status(400).json({ error: "Invalid GNSS bounds" });
            }
            const representation = async payload => {
                if (!raster || !payload.cells?.length) return payload;
                const genuine = payload.cells.filter(cell => cell.isDemo !== true && cell.is_demo !== true)
                    .map(cell => ({ ...cell, polygon: gnssBoundary(cell) }));
                if (!genuine.length) return { ...payload, cells: [], totalCells: 0, severityCounts: null, regionalObservationDates: [],
                    measurement: "unavailable", demoMode: false, sourceMode: "unavailable", sourceHealth: "unavailable",
                    liveAvailable: false, message: "No genuine GNSS observations are available." };
                const { cells, totalCells, severityCounts } = selectGpsInterferenceRegion({ cells: genuine }, { bounds, includeAll: true });
                return rasterStore.publish({ ...payload, cells, totalCells, severityCounts, demoMode: false });
            };
            const snapshot = rollingPeriod
                ? await getRollingGpsInterferenceSnapshot(date, { getSnapshot, completedDays })
                : await getSnapshot(date);
            if (snapshot) {
                if (!raster) return res.json(selectRegion(snapshot, { bounds, limit }));
                const key = JSON.stringify([date, completedDays, bounds]);
                const metadata = JSON.stringify({ ...snapshot, cells: undefined });
                const cached = rasterDescriptors.get(key);
                const cachedCells = cached?.cells.deref();
                if (cached && Date.now() < cached.expires && cached.metadata === metadata
                    && cachedCells?.length === snapshot.cells.length && cachedCells.every((cell, i) => cell === snapshot.cells[i])) {
                    return res.json(await cached.result);
                }
                const entry = { cells: new WeakRef(snapshot.cells), metadata, expires: Date.now() + 60_000 };
                entry.result = representation(selectRegion(snapshot, { bounds, limit, includeAll: true }));
                rasterDescriptors.set(key, entry);
                while (rasterDescriptors.size > 32) rasterDescriptors.delete(rasterDescriptors.keys().next().value);
                try { return res.json(await entry.result); }
                catch (error) { if (rasterDescriptors.get(key) === entry) rasterDescriptors.delete(key); throw error; }
            }
            if (date !== "latest") return res.json({
                cells: [], sourceMode: "unavailable", liveAvailable: false,
                sourceHealth: "unavailable", message: "Historical GNSS data is unavailable from the provider.",
            });
            const fallback = await getFallback({ supabase: getFallbackClient(), limit });
            return res.json(await representation({ ...fallback, sourceHealth: fallback.cells?.length ? "degraded" : "unavailable",
                message: fallback.cells?.length ? "Primary GNSS source unavailable; showing existing records."
                    : "GNSS providers are unavailable; an empty map does not establish absence of interference." }));
        } catch (error) {
            return res.status(error.status || 500).json({ error: error.status ? error.message : "Failed" });
        }
    };
}

export function createSatelliteObservationsHandler({getSupabaseClient=getSupabase,service=createSatelliteObservationService(),attachSatellite=attachSatelliteContextToEvents}={}) {
    return async(req,res)=>{
        const controller=new AbortController();
        res.once('close',()=>{if(!res.writableEnded)controller.abort();});
        try{
            const id=String(req.params.id||'');
            if(!/^[a-f0-9-]{36}$/i.test(id))return res.status(400).json({error:'Invalid event id'});
            const supabase=getSupabaseClient();
            const {data,error}=await supabase.from('events').select('*').eq('id',id).maybeSingle();
            if(error)return res.status(503).json({error:'Observation metadata unavailable'});
            const safeEvent = data && filterCyberEvent(data);
            if(!safeEvent||isArchivedNavalSignal(safeEvent))return res.status(404).json({error:'Not found'});
            if(!hasCurrentIncidentGeography(safeEvent)||!hasTrustedMapCoordinates(safeEvent))return res.status(422).json({error:'Reliable event location required'});
            const payload=await service.search(safeEvent,{signal:controller.signal});
            const [event]=await attachSatellite(supabase,[safeEvent]);
            const existing=event?.satellite_context;
            const copernicus=existing?.status==='available'?[{...existing,providerId:'copernicus',uniqueKey:existing.productId?`sentinel:${existing.productId.replace(/[.]SAFE$/i,'')}`:`copernicus:${existing.id}`,previewAvailable:true,attribution:'Contains Copernicus Sentinel data',license:'Copernicus Sentinel data terms',authentication:'Public quicklook'}]:[];
            const providers=payload.providers.map(p=>p.id==='copernicus'?{...p,status:copernicus.length?'operational':'no_imagery',enabled:copernicus.length>0}:p);
            res.set('Cache-Control','private, max-age=60');
            return res.json({...payload,providers,observations:deduplicateObservations([...copernicus,...payload.observations])});
        }catch(error){if(!controller.signal.aborted)return res.status(error.status||503).json({error:error.status===422?'Reliable event location and time required':'Satellite observations temporarily unavailable'});}
    };
}

export function createIntelFeedHandler({ getSupabaseClient = getSupabase, clock = Date.now } = {}) {
    return async (req, res) => {
        try {
            const requestedLimit = Number(req.query.limit);
            const limit = Number.isFinite(requestedLimit)
                ? clamp(Math.floor(requestedLimit), 25, MAX_INTEL_FEED_LIMIT) : DEFAULT_INTEL_FEED_LIMIT;
            const db = getSupabaseClient();
            const now = clock();
            const cutoff = new Date(now - CONFLICT_RETENTION_MS).toISOString();
            const end = new Date(now).toISOString();
            const mediaBaseUrl = getPublicMediaBaseUrl(req);
            const results = await Promise.allSettled([
                db.from("conflict_feed_items")
                    .select("id, source_id, source_name, source_type, source_category, title, summary, url, published_at, fetched_at, region, country, category, confidence_score, is_conflict_relevant, raw")
                    .eq("is_conflict_relevant", true).gt("published_at", cutoff).lte("published_at", end)
                    .order("published_at", { ascending: false }).order("fetched_at", { ascending: false })
                    .order("id").limit(limit).abortSignal(AbortSignal.timeout(8000)),
                applyGeneralEventDeliveryFilters(db.from("events")
                    .select("id, source_name, source_url, report_type, dedupe_key, title, summary, occurred_at, lat, lon, location_label, country_code, category, severity, metadata")
                    .or("and(lat.is.null,lon.is.null),metadata->normalization->>retained_in_feed.eq.true")
                    .gt("occurred_at", cutoff).lte("occurred_at", end))
                    .order("occurred_at", { ascending: false }).order("id").limit(limit).abortSignal(AbortSignal.timeout(8000)),
            ]);
            const [reports, events] = results.map(result =>
                result.status === "fulfilled" && !result.value.error ? result.value.data : null);
            if (!Array.isArray(reports) && !Array.isArray(events)) return res.status(503).json({ error: "Intel feed unavailable" });
            const visibleReports = (reports || []).map(filterCyberReport).filter(Boolean);
            const items = visibleReports.map(item => toPublicIntelWireItem(item, { mediaBaseUrl }));
            const reportUrls = new Map(visibleReports.filter(item => item.url).map(item => [item.url, item.title]));
            for (const event of (events || []).map(filterCyberEvent).filter(Boolean)) {
                const reportTitle = reportUrls.get(event.source_url);
                const alreadyRepresented = reportTitle && (reportTitle === event.title || String(event.dedupe_key || "").startsWith("conflict-feed:"));
                if (isUnverifiedSirenReport(event) || isArchivedNavalSignal(event, now) || alreadyRepresented) continue;
                const detail = toPublicEvent(event);
                const location = { ...event.metadata?.event_location, country: detail.event_country,
                    region: detail.event_region, latitude: null, longitude: null };
                items.push(toPublicIntelWireItem({
                    id: event.id, title: event.title, summary: detail.summary, source_name: detail.source_name,
                    source_type: "event", url: detail.source_url, published_at: detail.metadata?.timeline?.published_at || detail.occurred_at,
                    category: detail.category, country: detail.event_country, is_conflict_relevant: true,
                    raw: { _event_location: location, _incident_classification: detail.incident_classification,
                        event_quality: detail.metadata.event_quality },
                }));
            }
            items.sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
            return res.json({ items: consolidateSyndicatedItems(items).slice(0, limit), partial: !reports || !events });
        } catch {
            return res.status(503).json({ error: "Intel feed unavailable" });
        }
    };
}

export function eventsRouter({ broadcast }) {
    const router = express.Router();

    // Region-scoped, non-enriched payload used only for operational map bootstrap.
    router.get("/map", createMapEventsHandler());

    // ── Events — initial load ──────────────────────────────────────
    router.get("/", async (req, res) => {
        try {
            const requestedWindowHours = Number(req.query.window_hours);
            const windowHours = Number.isFinite(requestedWindowHours)
                ? clamp(requestedWindowHours, MIN_EVENTS_WINDOW_HOURS, MAX_EVENTS_WINDOW_HOURS)
                : DEFAULT_EVENTS_WINDOW_HOURS;
            const requestedLimit = Number(req.query.limit);
            const limit = Number.isFinite(requestedLimit)
                ? clamp(Math.floor(requestedLimit), MIN_EVENTS_LIMIT, MAX_EVENTS_LIMIT)
                : DEFAULT_EVENTS_LIMIT;
            const cutoffIso = new Date(Date.now() - (windowHours * 60 * 60 * 1000)).toISOString();
            const supabase = getSupabase();
            const { data, error } = await buildGeneralEventsQuery(supabase, {
                cutoffIso,
                limit,
            });
            if (error) return res.status(500).json({ error: "Failed" });
            const mediaBaseUrl = getPublicMediaBaseUrl(req);
            const eventsWithSatellite = await attachSatelliteContextToEvents(supabase, (data || []).map(filterCyberEvent).filter((event) => event && !isArchivedNavalSignal(event)));
            const eventsWithMedia = await attachEventMediaToEvents(supabase, eventsWithSatellite, { mediaBaseUrl });
            const events = eventsWithMedia.map(toPublicEvent);
            res.json({ events });
        } catch {
            res.status(500).json({ error: "Failed" });
        }
    });

    // ── Events — polling for new ones ──────────────────────────────
    router.get("/since", async (req, res) => {
        try {
            const since = req.query.t;
            if (!since) return res.status(400).json({ error: "Missing t param" });
            const requestedLimit = Number(req.query.limit);
            const limit = Number.isFinite(requestedLimit)
                ? clamp(Math.floor(requestedLimit), 25, MAX_EVENTS_SINCE_LIMIT)
                : DEFAULT_EVENTS_SINCE_LIMIT;
            const supabase = getSupabase();
            const { data, error } = await buildGeneralEventsQuery(supabase, {
                sinceIso: since,
                limit,
            });
            if (error) return res.status(500).json({ error: "Failed" });
            const mediaBaseUrl = getPublicMediaBaseUrl(req);
            const eventsWithSatellite = await attachSatelliteContextToEvents(supabase, (data || []).map(filterCyberEvent).filter((event) => event && !isArchivedNavalSignal(event)));
            const eventsWithMedia = await attachEventMediaToEvents(supabase, eventsWithSatellite, { mediaBaseUrl });
            const events = eventsWithMedia.map(toPublicEvent);
            res.json({ events });
        } catch {
            res.status(500).json({ error: "Failed" });
        }
    });

    // ── Active alerts ──────────────────────────────────────────────
    router.get("/alerts", async (req, res) => {
        try {
            const supabase = getSupabase();
            const { data, error } = await supabase
                .from("active_alerts")
                .select("*")
                .eq("status", "active")
                .order("updated_at", { ascending: false });
            if (error) return res.status(500).json({ error: "Failed" });
            res.json({ alerts: (data || []).filter(alert => cyberIsPublishable(alert) && !isUnverifiedSirenReport(alert))
                .map(alert => classifyCyberRelevance(alert).cyber ? { ...alert, region: 'Geographic attribution unavailable' } : alert) });
        } catch {
            res.status(500).json({ error: "Failed" });
        }
    });

    // ── Airspace status rows for status widgets ────────────────────
    router.get("/airspace-status", async (req, res) => {
        try {
            const supabase = getSupabase();
            const { data, error } = await supabase
                .from("events")
                .select("id, created_at, occurred_at, location_label, country_code, airspace_status, title, summary, source_name, source_url, fir_code, lat, lon")
                .not("airspace_status", "is", null)
                .neq("airspace_status", "unknown")
                .order("occurred_at", { ascending: false })
                .limit(500);
            if (error) return res.status(500).json({ error: "Failed" });
            res.json({ statuses: (data || []).map(toAirspaceStatusRow).filter(Boolean) });
        } catch {
            res.status(500).json({ error: "Failed" });
        }
    });

    // ── Aircraft tracks ────────────────────────────────────────────
    router.get("/aircraft/lookup", async (req, res) => {
        const identifier = normalizeAircraftIdentifier(req.query.identifier);
        if (!/^[A-Z0-9-]{2,24}$/.test(identifier)) {
            return res.status(400).json({ error: "Invalid aircraft identifier" });
        }
        const baseUrl = "https://api.adsb.lol/v2";
        const candidates = getAircraftIdentifierCandidates(identifier);
        const candidateSet = new Set(candidates);
        const paths = [...new Set(candidates.flatMap((candidate) => {
            const candidatePaths = [`callsign/${candidate}`, `registration/${candidate}`];
            if (candidate === identifier && /^[0-9A-F]{6}$/.test(candidate)) candidatePaths.unshift(`hex/${candidate}`);
            return candidatePaths;
        }))];
        try {
            const responses = await Promise.allSettled(paths.map(async (path) => {
                const { createQuotaFetch } = await import('../../shared/provider-quota.js');
                const response = await createQuotaFetch()(`${baseUrl}/${path}`, {
                    headers: { Accept: "application/json", "User-Agent": "stratops-warzone/1.0" },
                    signal: AbortSignal.timeout(6000),
                });
                if (!response.ok) return [];
                const data = await response.json();
                const cacheAgeSeconds=Math.max(0,Number(response.headers.get('x-stratops-cache-age-ms')) || 0)/1000;
                return Array.isArray(data?.ac) ? data.ac.map(row=>({...row,seen_pos:Number(row.seen_pos ?? row.seen ?? Infinity)+cacheAgeSeconds})) : [];
            }));
            const matches = responses.flatMap((result) => result.status === "fulfilled" ? result.value : [])
                .filter((aircraft) => [String(aircraft.hex || "").replace(/^~/, ""), aircraft.flight, aircraft.r]
                .some((value) => candidateSet.has(normalizeAircraftIdentifier(value))));
            const aircraft = matches.find((item) => {
                const lat = Number(item.lat);
                const lon = Number(item.lon);
                const age = Number(item.seen_pos ?? item.seen ?? Infinity);
                return Number.isFinite(lat) && Number.isFinite(lon) &&
                    Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0) &&
                    Number.isFinite(age) && age <= 90;
            });
            if (!aircraft) {
                const held=responses.filter(result=>result.status==='rejected'&&result.reason?.code==='QUOTA_HELD');
                if(held.length){res.setHeader('Retry-After',String(Math.ceil(Math.min(...held.map(result=>result.reason.retryAfterMs))/1000)));return res.status(503).json({error:'Aircraft lookup temporarily unavailable; shared provider budget is reserved for live ingestion'});}
                if (process.env.NODE_ENV !== "production") {
                    console.info("[AIR SEARCH] result", { identifier, aliases: getAircraftIdentifierAliases(identifier), result: "not_found" });
                }
                return res.status(404).json({ error: "No live aircraft position found" });
            }
            const seenSeconds = Number(aircraft.seen_pos ?? aircraft.seen ?? 0);
            const track = {
                icao24: String(aircraft.hex || "").replace(/^~/, "").toLowerCase(),
                callsign: String(aircraft.flight || "").trim(),
                flight: String(aircraft.flight || "").trim(),
                registration: String(aircraft.r || "").trim(),
                lat: Number(aircraft.lat),
                lon: Number(aircraft.lon),
                altitude_ft: aircraft.alt_baro === "ground" ? 0 : Number(aircraft.alt_baro ?? aircraft.alt_geom ?? 0),
                speed_kts: Number(aircraft.gs || 0),
                heading_deg: Number(aircraft.track ?? aircraft.true_heading ?? aircraft.mag_heading ?? 0),
                on_ground: aircraft.alt_baro === "ground",
                type_code: String(aircraft.t || "").trim(),
                model_name: String(aircraft.desc || "").trim(),
                operator: String(aircraft.ownOp || "").trim(),
                updated_at: new Date(Date.now() - seenSeconds * 1000).toISOString(),
            };
            if (process.env.NODE_ENV !== "production") {
                console.info("[AIR SEARCH] result", {
                    identifier, aliases: getAircraftIdentifierAliases(identifier),
                    sourceResponseCount: matches.length, callsign: track.callsign,
                    icao24: track.icao24, registration: track.registration,
                    lat: track.lat, lon: track.lon, result: "matched",
                });
            }
            res.json({
                track,
                meta: {
                    original_query: identifier,
                    aliases: getAircraftIdentifierAliases(identifier),
                    source: "adsb.lol",
                    source_response_count: matches.length,
                },
            });
        } catch {
            res.status(502).json({ error: "Aircraft lookup unavailable" });
        }
    });
    router.get("/aircraft/:identifier/history", createAircraftHistoryHandler());
    router.get("/naval/history/:assetKey/positions", createNavalPositionHistoryHandler());
    router.get("/naval/history", createNavalHistoryHandler());
    router.get("/aircraft", async (req, res) => {
        try {
            const supabase = getSupabase();
            const cutoff = new Date(Date.now() - AIRCRAFT_HISTORY_WINDOW_HOURS * 60 * 60 * 1000).toISOString();
            const { data, error } = await supabase
                .from("tracks")
                .select("*")
                .eq("track_type", "aircraft")
                .eq("category", "military")
                .gte("updated_at", cutoff)
                .order("updated_at", { ascending: false })
                .limit(AIRCRAFT_HISTORY_LIMIT);
            if (error) return res.status(500).json({ error: "Failed" });
            res.json({ tracks: data || [] });
        } catch {
            res.status(500).json({ error: "Failed" });
        }
    });

    router.get("/status-feed", async (req, res) => {
        try {
            const db = getSupabase();
            const now = Date.now();
            const cutoff = new Date(now - 7 * 86400000).toISOString();
            const [status, conflict, general] = (await Promise.allSettled([
                db.from("status_feed_items").select("id, guid, title, summary, category, source_name, url, published_at, fetched_at, country, region, raw")
                    .eq("is_status_relevant", true).gte("fetched_at", new Date(now - 30 * 86400000).toISOString())
                    .order("fetched_at", { ascending: false }).limit(300),
                db.from("conflict_feed_items").select("id,title,summary,category,source_name,url,published_at,fetched_at,raw")
                    .eq("is_conflict_relevant", true).eq("category", "cyber").gte("published_at", cutoff)
                    .order("published_at", { ascending: false }).limit(80),
                db.from("events").select("id,title,summary,category,report_type,source_name,source_url,occurred_at,created_at,metadata")
                    .eq("category", "cyber").gte("occurred_at", cutoff).order("occurred_at", { ascending: false }).limit(80),
            ])).map(result => result.status === 'fulfilled' && !result.value.error ? result.value.data : null);
            let noticeItems=[];
            let noticeAvailable = false;
            let noticeIncomplete = false;
            if (req.query?.include_notices === 'true' && ['minLat','maxLat','minLon','maxLon'].every(k => Number.isFinite(Number(req.query[k])))) {
                try {
                    const { getSharedNoticeService, toNoticeStatusSignals } = await import('./routes.notices.js');
                    const result = await getSharedNoticeService().list({ ...req.query, military: 'all' });
                    noticeItems = toNoticeStatusSignals(result.notices);
                    noticeAvailable = result.state === 'ready' || result.state === 'stale';
                    noticeIncomplete = result.state !== 'ready' || result.partial || result.pagination?.hasMore;
                } catch {
                    noticeIncomplete = true;
                }
            }
            if (!status && !conflict && !general && !noticeAvailable) return res.status(503).json({ error: "Status sources unavailable", state: "unavailable" });
            const cyberReports = [...(conflict || []), ...(general || []).map(event => ({
                ...event, url: event.source_url, published_at: event.occurred_at, fetched_at: event.created_at,
            }))].flatMap(item => {
                const cyber = classifyCyberRelevance(item);
                if (cyber.verdict !== 'relevant') return [];
                const signal = { domain: 'cyber', kind: cyber.reason === 'documented-strategic-exposure' ? 'vulnerability' : 'reported_signal' };
                return [{ ...item, raw: { ...item.raw, status_signal: { ...item.raw?.status_signal, ...signal } } }];
            });
            const seen = new Set();
            const items = [...(status || []), ...cyberReports].map(item => toPublicStatusSignal(item, now)).filter(Boolean)
                .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at)).filter(item => {
                    const key = JSON.stringify([item.domain, item.source_url, item.title]);
                    if (seen.has(key)) return false;
                    seen.add(key); return true;
                });
            res.setHeader("Cache-Control", "public, max-age=60");
            const combined=[...items,...noticeItems];
            const state = !status || !conflict || !general || noticeIncomplete || status.length === 300 || conflict.length === 80 || general.length === 80
                ? 'partial' : combined.length ? 'ready' : 'limited_data';
            res.json({ items:combined,country_evaluations:evaluateCountryStatuses(combined),state,refreshAfterMs:15*60*1000 });
        } catch {
            res.status(503).json({ error: "Status sources unavailable", state: "unavailable" });
        }
    });

    // ── Intel Wire feed items ─────────────────────────────────────
    router.get("/regional-intelligence-summary", createRegionalIntelligenceSummary({ getSupabase }));
    router.get("/historical-research", createResearchSnapshotsHandler({ getSupabase }));
    router.get("/intel-feed", createIntelFeedHandler());

    router.get("/intel-feed/media/:itemId/:kind/:index/:variant", async (req, res) => {
        try {
            const itemId = String(req.params.itemId || "").trim();
            const kind = String(req.params.kind || "").trim().toLowerCase();
            const variant = String(req.params.variant || "").trim().toLowerCase();
            const index = Math.max(0, Number(req.params.index) || 0);
            if (!itemId || !["image", "video"].includes(kind)) {
                return res.status(404).end();
            }
            const allowedVariants = kind === "image"
                ? new Set(["thumb", "full"])
                : new Set(["thumb", "stream"]);
            if (!allowedVariants.has(variant)) {
                return res.status(404).end();
            }
            const supabase = getSupabase();
            const { data, error } = await supabase
                .from("conflict_feed_items")
                .select("id, raw")
                .eq("id", itemId)
                .maybeSingle();
            if (error || !data) return res.status(404).end();
            const asset = getIntelWireMediaAsset(data, kind, index, variant);
            if (!asset?.url || !asset?.type) return res.status(404).end();
            const upstream = await fetch(asset.url, {
                redirect: "follow",
                headers: {
                    "user-agent": "StratOpsMediaProxy/1.0",
                    "accept": asset.type === "video"
                        ? "video/*,application/octet-stream;q=0.8,*/*;q=0.5"
                        : "image/*,*/*;q=0.5",
                },
            });
            if (!upstream.ok || !upstream.body) return res.status(404).end();
            const contentType = String(upstream.headers.get("content-type") || "").toLowerCase();
            if (asset.type === "image" && !contentType.startsWith("image/")) {
                return res.status(404).end();
            }
            if (asset.type === "video" && !contentType.startsWith("video/")) {
                return res.status(404).end();
            }
            res.setHeader("Content-Type", contentType || (asset.type === "video" ? "video/mp4" : "image/jpeg"));
            res.setHeader("Cache-Control", "public, max-age=900, stale-while-revalidate=3600");
            const contentLength = upstream.headers.get("content-length");
            if (contentLength) res.setHeader("Content-Length", contentLength);
            const lastModified = upstream.headers.get("last-modified");
            if (lastModified) res.setHeader("Last-Modified", lastModified);
            const etag = upstream.headers.get("etag");
            if (etag) res.setHeader("ETag", etag);
            if (typeof upstream.body.pipeTo === "function") {
                const writer = new WritableStream({
                    write(chunk) {
                        res.write(Buffer.from(chunk));
                    },
                    close() {
                        res.end();
                    },
                    abort() {
                        res.end();
                    },
                });
                await upstream.body.pipeTo(writer);
                return;
            }
            const arrayBuffer = await upstream.arrayBuffer();
            res.end(Buffer.from(arrayBuffer));
        } catch {
            res.status(500).json({ error: "Failed" });
        }
    });

    // ── GNSS jamming cells (sanitized public payload) ─────────
    // Server-side shared cache prevents a provider request for each browser.
    router.get("/gnss-interference", createGnssInterferenceHandler());
    gnssRasterRoutes(router);

    // Full event enrichment is loaded only when a user opens a marker detail.
    router.get('/:id/observations',createSatelliteObservationsHandler());
    router.get("/:id", createEventDetailHandler());

    // ── Admin event insert (existing, keep as-is) ──────────────────
    router.post("/", express.json(), async (req, res) => {
        try {
            const adminKey = process.env.ADMIN_API_KEY || "";
            if (!adminKey || req.headers["x-admin-key"] !== adminKey) {
                return res.status(403).json({ error: "Forbidden" });
            }
            const input = req.body || {};
            const e = filterCyberEvent(input);
            if (!e) return res.status(422).json({ error: "Strategic cyber evidence is required" });
            if (!e.title || !e.occurred_at || (!classifyCyberRelevance(input).cyber &&
                (typeof e.lat !== "number" || typeof e.lon !== "number"))) {
                return res.status(400).json({ error: "Missing required fields" });
            }
            const sql = `
                INSERT INTO events (category, title, summary, source_name, source_url,
                occurred_at, lat, lon, location_label, confidence, dedupe_key)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                RETURNING id, category, title, summary, source_name, source_url,
                occurred_at, lat, lon, location_label, confidence
            `;
            const vals = [
                e.category || "strike", e.title, e.summary || null,
                e.source_name || null, e.source_url || null,
                new Date(e.occurred_at), e.lat, e.lon,
                e.location_label || null,
                Number.isFinite(e.confidence) ? e.confidence : 50,
                e.dedupe_key || null
            ];
            const inserted = (await query(sql, vals)).rows[0];
            const event = toPublicEvent(inserted);
            broadcast({ type: "event:new", event });
            res.json({ event });
        } catch (err) {
            if (String(err?.message || "").includes("dedupe_key")) {
                return res.status(409).json({ error: "Duplicate event" });
            }
            res.status(500).json({ error: "Failed to create event" });
        }
    });

    return router;
}
