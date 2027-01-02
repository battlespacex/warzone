// apps/worker/src/index.js
import "./env-bootstrap.js";
import { isProductionSeedEndpoint } from "./env.js";
import { isExcludedTrainerAircraftText } from "../../shared/aircraft-trainer-exclusions.js";
import http from "http";
import {pollingDelay, ExpiringCache} from "./runtime-bounds.js";
import cron from "node-cron";
import axiosBase from "axios";
import { createQuotaAxios } from "../../shared/provider-quota-axios.js";
const axios = createQuotaAxios(axiosBase);
import fs from "fs";
import { createWorkerHealth } from "./worker-health.js";
import { getAllConflictSources, getLiveHtmlSources } from "./conflict-sources.js";
import { configuredConflictSources, conflictSourceControls, probeConfiguredConflictSource, readConflictSourceControls } from "./conflict-source-controls.js";
import { canManageExistingFeed, createManagedRegistrySync, managedRssDefinition, mergeManagedConflictSources } from "./managed-conflict-sources.js";
import { publicSourceUrl } from "../../shared/managed-source-registry.js";
import { publicSourceFetch } from "./public-source-fetch.js";
import { probeConflictRssSource } from "./conflict-rss-fetcher.js";
import { readSharedRss, registerSharedRssUrls } from "./shared-rss-download.js";
import { getStatusSources } from "./status-sources.js";
import { getOptionalStatusSources, readRadarToken } from "./official-status-adapters.js";
import path from "path";
import { fileURLToPath } from "url";
import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { supabase } from "./supabase.js";
import { createSourceRegistryCache } from "./source-registry-cache.js";
import { conflictEscalationLifetime } from "../../shared/conflict-alert-lifecycle.js";
import { lookupLocalCountry } from "../../shared/country-reference.js";
import { parseAbsolutePublicationDate } from "./conflict-article-publication.js";
import { parseCivilianObservations, storeCivilianObservations } from "./civilian-observations.js";
import { linkEventSources } from "./event-source-links.js";
import { saveRawEvidence } from "./raw-evidence-writer.js";
import { createProviderPacer, describeCollectionOperation, readGdeltArticles } from "./collection-diagnostics.js";
import crypto from "crypto";
async function saveRawItem({
    source_name,
    source_type,
    parser,
    external_id,
    url,
    title,
    text,
    payload,
    published_at,
    location_hint,
    requireStorage = false
}) {
    try {
        const hash = crypto
            .createHash("md5")
            .update((text || "") + (external_id || ""))
            .digest("hex");
        const { data, error, deduplicated } = await saveRawEvidence(supabase, {
                    source_name,
                    source_type,
                    parser,
                    external_id,
                    url,
                    raw_title: title,
                    raw_text: text,
                    raw_payload: payload,
                    published_at,
                    location_hint,
                    hash
                });
        if (error) {
            if (requireStorage) throw error;
            console.error("RAW INSERT ERROR:", error);
            return null;
        }
        return data ? { ...data, deduplicated } : null;
    } catch (err) {
        if (requireStorage) throw new Error("Database raw evidence write failed", { cause: err });
        console.error("RAW ITEM FAIL:", err);
        return null;
    }
}
import { getAircraftProviderStates, runAdsbWorker } from "./adsb-worker.js";
import { providerPipelineSnapshot } from "./tracking/provider-health.js";
import {
    createAircraftLivePoller,
    readAircraftLivePollConfig,
    shouldRunAircraftInGeneralCycle,
} from "./aircraft-live-poller.js";
import { runAisWorker } from "./ais-worker.js";
import { createNavalIntelRunner } from './naval-intel/ingest.js';
import {
    createNavalLivePoller,
    readNavalLivePollConfig,
    shouldRunNavalInGeneralCycle,
} from "./naval-live-poller.js";
import { createNavalProviders } from "./tracking/naval/registry.js";
import { canReadNavalDiagnostics, navalProviderDiagnostics } from "./naval-diagnostics.js";
import { startOrefPoller, handleIsraelWarRoomMessage } from "./warzone-siren-poller.js";
import { runConflictFeedSync } from "./conflict-feed-runner.js";
import { findExistingEvent as findConflictEvent, promotionUpdate } from './conflict-event-promoter.js';
import { reconcileIntelligenceGeography } from "./intelligence-geography-reconciliation.js";
import { getStatusFeedHealth, runStatusFeedSync } from "./status-feed-runner.js";
import { reviewCyberIntelligence } from "./cyber-reclassification.js";
import { classifyCyberRelevance, cyberIsPublishable } from "../../shared/cyber-relevance.js";
import {
    formatSourceFailure,
    getSourceHealth,
    recordSourceFailure,
    recordSourceSuccess,
    shouldAttemptSource,
    shouldLogSourceFailure,
} from "./source-health.js";
import { readCopernicusConfig } from "./copernicus-config.js";
import { cleanupExpiredSatelliteObservations, runCopernicusSatelliteSync } from "./copernicus-runner.js";
import { MAP_EVENT_HISTORY_WINDOW_MS } from "../../shared/map-event-policy.js";
import { earliestConflictDate, isActiveConflictItem, isConflictIntelligenceEvent, CONFLICT_EVENT_LOOKUP_FILTER } from "../../shared/conflict-retention.js";
import { readReportingConfig } from "../../shared/reporting-config.js";
import { generateScheduledReports } from "../../shared/reporting-service.js";
import { generateScheduledDailyPipelines } from "./reporting-pipeline-service.js";

import { normalizeSourceDefinition } from "../../shared/source-quality-policy.js";
import {
    classifyConflictReport,
    getEventNarrativeText,
    cleanDisplayText,
    isValidCoordinate,
    makeEventFingerprint,
    normalizeEventRowForStorage,
    normalizeSourceName,
    resolveEventLocation
} from "./intelligence-normalizer.js";
import { haveMatchingConflictEvidence, mergeEventQuality, readEventQuality } from "./event-quality.js";
import { CORROBORATION_STATES } from "../../shared/source-quality-policy.js";
const sourceRegistryCache = createSourceRegistryCache({ db: supabase });
const workerHealth = createWorkerHealth({
    version: JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version,
});
async function getSourceConfig(sourceName) { return sourceRegistryCache.get(sourceName); }
function buildSourceRegistryRows(feeds = []) {
    return (Array.isArray(feeds) ? feeds : [])
        .filter((feed) => feed && (feed.source_name || feed.name))
        .map((feed) => ({
            source_key: sanitizeTag(feed.source_name || feed.name || ""),
            source_name: normalizeSourceName(feed.source_name || feed.name) || "Worker Feed",
            source_type: feed.type || feed.parser || "feed",
            enabled: feed.enabled !== false,
            trust_score: Number.isFinite(Number(feed.trust_score))
                ? Number(feed.trust_score)
                : Number(feed.source_reliability || 50),
            publish_mode: feed.publish_mode || "normal",
            category_default: feed.category || null,
            tags: Array.isArray(feed.tags) ? feed.tags : null,
            default_confidence: Number.isFinite(Number(feed.default_confidence))
                ? Number(feed.default_confidence)
                : null,
            promotion_mode: feed.promotion_mode || "normal",
        }));
}
async function syncSourceRegistryFromConfig() {
    const rows = buildSourceRegistryRows(sources?.feeds);
    if (!rows.length) return;
    const { error } = await supabase
        .from("source_registry")
        .upsert(rows, { onConflict: "source_name", ignoreDuplicates: false });
    if (error) {
        workerHealth.setDatabaseState("unconfirmed");
        console.error("Source registry sync error:", error.message);
        return;
    }
    workerHealth.setDatabaseState("reachable");
    console.log(`[sources] Synced ${rows.length} configured sources into source_registry`);
    sourceRegistryCache.invalidate();
}
const PORT = process.env.PORT || 3000;
let readNavalDiagnostics = () => ({ status: "starting" });
let conflictSourceOverrides = new Map();
let conflictControlsReady = false;
const managedRegistry = createManagedRegistrySync({ db: supabase, snapshotPath: process.env.STRATOPS_SOURCE_REGISTRY_SNAPSHOT });
const recentSourceProbes = new Map();
let sourceProbeInFlight = false;
let lastSourceProbeAt = 0;
function generalSourceDefinitions() {
    const feeds = sources.feeds.filter(feed => feed.parser || feed.type);
    const channels = new Map();
    for (const feed of feeds) {
        if (feed.parser !== "telegram") continue;
        for (const value of Array.isArray(feed.channels) ? feed.channels : []) {
            const handle = String(value).replace(/^@/, "");
            if (!/^[a-z][a-z0-9_]{3,31}$/i.test(handle)) continue;
            const id = "telegram-channel-" + handle.toLowerCase();
            const existing = channels.get(id);
            channels.set(id, { id, name: "Telegram / " + handle, type: "telegram", source_family: feed.name,
                category: feed.category, region_scope: feed.region_scope, url: "https://t.me/" + handle,
                enabled: existing?.enabled === true || feed.enabled !== false });
        }
    }
    return [...feeds, ...channels.values()];
}
function activeConflictSourceDefinitions(registry) {
    const reserved = [...generalSourceDefinitions(), ...getStatusSources()].map(source => source.url);
    return mergeManagedConflictSources(configuredConflictSources(conflictSourceOverrides), registry, reserved);
}
function sourceDiagnosticsInventory() {
    const definitions = [
        ["general", generalSourceDefinitions(), true],
        ["conflict", activeConflictSourceDefinitions(managedRegistry.current()), CONFLICT_FEED_ENABLED],
        ["status", getStatusSources(), STATUS_FEED_ENABLED],
        ["copernicus", [{ id: "copernicus", name: "Copernicus Data Space", type: "api", category: "satellite imagery",
            enabled: COPERNICUS_CONFIG.enabled, url: "https://dataspace.copernicus.eu/",
            interval: `${COPERNICUS_INTERVAL_MS / 60000} min` }], COPERNICUS_CONFIG.enabled],
    ];
    return definitions.flatMap(([job, feeds, enabled]) => feeds.map(feed => ({
        job, id: feed.id || feed.name, publisher: feed.source_name || feed.name || feed.id, name: feed.name || feed.source_name || feed.id,
        scope: feed.region_scope || feed.collection_scope || feed.region || null,
        type: feed.parser || feed.type, category: feed.category || null,
        publisherKey: diagnosticPublisherKey(feed),
        ...(feed.activation && { activation: feed.activation }),
        ...(job === "conflict" && feed.sourceControl && {
            sourceControl: { ...feed.sourceControl, manageable: conflictControlsReady && feed.sourceControl.manageable },
        }),
        ...(job === "conflict" && ["rss", "html", "telegram"].includes(feed.type) && { endpoint: diagnosticSourceEndpoint(feed.url) }),
        publicEndpoint: job === "general" && privateGeneralEndpointNames.has(feed.name) ? null : publicSourceUrl(feed.url),
        canManageEndpoint: job === "conflict" && canManageExistingFeed(feed),
        articlePath: job === "conflict" && canManageExistingFeed(feed) ? feed.context_article_policy.paths[0] : null,
        contextReuseHold: feed.context_reuse_hold === true,
        contextOnly: feed.context_only === true, mapEligible: typeof feed.map_eligible === "boolean" ? feed.map_eligible : null,
        official: typeof feed.official_status === "boolean" ? feed.official_status : null,
        country: feed.country_code || feed.country || null, language: feed.language || null,
        family: feed.source_family || null, interval: job === "conflict" ? (feed.context_only ? "At most once per hour" :
            `${CONFLICT_FEED_INTERVAL_MS / 60000} min conflict cycle`) : feed.interval || null,
        notes: feed.note || null,
        managedSource: feed.managedSource === true,
        ...(job === "conflict" && feed.reuseDocumentation && {
            reuseDocumentation: feed.reuseDocumentation,
        }),
        ...(feed.enabled === false && feed.disabled_reason ? { disabledReason: feed.disabled_reason } : {}),
        ...(feed.context_article_source_id && { articleSourceId: feed.context_article_source_id }),
        sharedArticleId: Boolean(feed.context_article_source_id && feed.context_article_source_id !== feed.id),
        enabled: Boolean(enabled && (job === "conflict" && feed.id === "reliefweb-reports"
            ? CONFLICT_FEED_INCLUDE_RELIEFWEB : job === "status" ? feed.enabled === true : feed.enabled !== false)),
    })));
}
function diagnosticSourceEndpoint(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password ? url.origin + url.pathname : null;
    } catch { return null; }
}
function diagnosticPublisherKey(feed) {
    if (["telegram", "reddit", "x-search"].includes(feed.parser || feed.type)) return null;
    try {
        const host = new URL(feed.base_url || feed.url).hostname.replace(/^(?:www|feeds?)\./, "");
        if (host.endsWith(".nasa.gov")) return "nasa.gov";
        return host || null;
    } catch {
        return null;
    }
}
function isLocalSourceDiagnostics(req, method = "GET") {
        const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
        const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || "");
        return req.method === method && process.env.STRATOPS_LOCAL_HEALTH_DIAGNOSTICS === "true" && local && localHost &&
            !Object.keys(req.headers).some((name) => name === "forwarded" || name === "via" || name.startsWith("x-forwarded-"));
}
async function testConfiguredConflictSource(req, res, id) {
    const reply = (status, data) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(data));
    };
    if (!isLocalSourceDiagnostics(req)) return reply(404, {});
    const session = req.headers["x-stratops-admin-session"];
    if (typeof session !== "string" || !/^[a-f0-9]{64}$/.test(session)) return reply(403, {});
    try {
        const authorization = await supabase.rpc("stratops_audience_admin", {
            p_session: session, p_action: "authorize", p_data: {},
        }).abortSignal(AbortSignal.timeout(3500));
        if (authorization.error || authorization.data?.authorized !== true) return reply(403, {});
        const source = getAllConflictSources({ includeDisabled: true }).find(entry => entry.id === id);
        if (!source || !conflictSourceControls(source).testable) return reply(409, { error: "source_not_testable" });
        const now = Date.now();
        const previous = recentSourceProbes.get(id);
        if (previous && now - previous.checkedAt < 15 * 60_000) return reply(200, { ...previous, cached: true });
        if (sourceProbeInFlight || now - lastSourceProbeAt < 60_000) return reply(429, { error: "busy" });
        sourceProbeInFlight = true;
        lastSourceProbeAt = now;
        try {
            const result = { ...await probeConfiguredConflictSource(source, now), checkedAt: now };
            if (source.requires_context_probe && conflictSourceControls(source).manageable &&
                result.ok && result.recent72h > 0 && result.eligible > 0) {
                const receipt = await supabase.rpc("stratops_conflict_source_admin", {
                    p_session: session, p_id: id, p_operation: "probe", p_requires_probe: true,
                }).abortSignal(AbortSignal.timeout(3500));
                if (receipt.error || receipt.data?.ok !== true) return reply(503, { error: "source_control_unavailable" });
                conflictSourceOverrides.set(`conflict-probe:${id}`, { last_message_id: 1, updated_at: new Date(now).toISOString() });
                result.probeReady = true;
            }
            recentSourceProbes.set(id, result);
            reply(200, result);
        } finally { sourceProbeInFlight = false; }
    } catch { reply(503, { error: "source_control_unavailable" }); }
}
async function testManagedSourcePreview(req, res) {
    const reply = (status, data) => {
        res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(data));
    };
    if (!isLocalSourceDiagnostics(req, "POST") || req.headers["content-type"] !== "application/json") return reply(404, {});
    const session = req.headers["x-stratops-admin-session"];
    if (typeof session !== "string" || !/^[a-f0-9]{64}$/.test(session)) return reply(403, {});
    try {
        const authorization = await supabase.rpc("stratops_audience_admin", {
            p_session: session, p_action: "authorize", p_data: {},
        }).abortSignal(AbortSignal.timeout(3500));
        if (authorization.error || authorization.data?.authorized !== true) return reply(403, {});
        const now = Date.now();
        if (sourceProbeInFlight || now - lastSourceProbeAt < 60_000) return reply(429, { error: "busy" });
        sourceProbeInFlight = true;
        lastSourceProbeAt = now;
        try {
            const chunks = [];
            let size = 0;
            req.setTimeout(5000, () => req.destroy());
            for await (const chunk of req) {
                size += chunk.length;
                if (size > 4096) return reply(413, {});
                chunks.push(chunk);
            }
            const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            const source = managedRssDefinition(input);
            if (!source) return reply(400, { error: "source_not_testable" });
            const result = await probeConflictRssSource(source, now, { fetchImpl: publicSourceFetch, previews: input.showPreviews === true });
            reply(200, { ...result, checkedAt: now });
        } finally { sourceProbeInFlight = false; }
    } catch { reply(503, { error: "source_control_unavailable" }); }
}
http.createServer((req, res) => {
    const probe = /^\/diagnostics\/source-test\/([a-z0-9][a-z0-9._-]{0,99})$/.exec(req.url || "");
    if (probe) { void testConfiguredConflictSource(req, res, probe[1]); return; }
    if (req.url === "/diagnostics/source-preview") { void testManagedSourcePreview(req, res); return; }
    if (req.url === "/diagnostics/health") {
        if (!isLocalSourceDiagnostics(req)) {
            res.writeHead(404); res.end(); return;
        }
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({
            worker: { uptimeSeconds: Math.floor(process.uptime()), backgroundJobs: activeWorkerJobs.size },
            jobs: { conflictFeed: isConflictFeedRunning, statusFeed: isStatusFeedRunning, copernicus: isCopernicusRunning, reporting: isReportingRunning },
            statusFeed: { enabled: STATUS_FEED_ENABLED, ...getStatusFeedHealth() },
            service: workerHealth.snapshot(),
            trackers: readTrackerDiagnostics(),
            sourceInventory: sourceDiagnosticsInventory(),
            sourceRegistry: sourceRegistryCache.metrics,
            sourceRegistrySync: {
                revision: managedRegistry.current().revision, status: managedRegistry.current().status,
                checkedAt: managedRegistry.current().checkedAt,
            },
        }));
        return;
    }
    if (req.url === "/diagnostics/ais") {
        if (!canReadNavalDiagnostics(process.env, req.socket.remoteAddress)) {
            res.writeHead(404); res.end(); return;
        }
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(readNavalDiagnostics())); return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("warzone worker running");
}).listen(PORT);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const sourcesPath = path.join(__dirname, "sources.json");
const rawSources = fs.readFileSync(sourcesPath, "utf-8");
const privateGeneralEndpointNames = new Set((JSON.parse(rawSources).feeds || [])
    .filter(feed => typeof feed.url === "string" && feed.url.includes("${"))
    .map(feed => feed.name));
function interpolateEnvPlaceholders(str) {
    return String(str || "").replace(/\$\{([A-Z0-9_]+)\}/g, (_, key) => process.env[key] || (key === "FIRMS_BBOX" ? "24,29,48,38" : ""));
}
const sources = JSON.parse(interpolateEnvPlaceholders(rawSources));
const radarSource = getOptionalStatusSources().find(source => source.id === "cloudflare-radar");
sources.feeds = (Array.isArray(sources.feeds) ? sources.feeds : []).map(feed => {
    if (feed.parser === "network-cloudflare" && feed.enabled !== false) {
        feed = { ...feed, enabled: radarSource.enabled, activation: radarSource.activation, disabled_reason: radarSource.disabled_reason };
    }
    if (feed.parser === "firms" && feed.enabled !== false) {
        const configured = Boolean(process.env.NASA_FIRMS_MAP_KEY?.trim());
        feed = { ...feed, enabled: configured, activation: { requested: true, configured },
            disabled_reason: configured ? null : "FIRMS API credential is missing." };
    }
    if (feed.parser === "events-array" && process.env.NODE_ENV === "production" && !isProductionSeedEndpoint(feed.url)) {
        feed = { ...feed, enabled: false, disabled_reason: "Production seed feed requires a non-loopback HTTPS endpoint." };
    }
    return normalizeSourceDefinition({ ...feed, healthScope: "general" });
});
let isConflictFeedRunning = false;
let isStatusFeedRunning = false;
let isCopernicusRunning = false;
let isReportingRunning = false;
const activeWorkerJobs = new Set();
const activeWorkerFeeds = new Map();
const workerLogCooldowns = new ExpiringCache({capacity:2048, ttlMs:86400000});
const WORKER_LOG_COOLDOWN_MS = 15 * 60 * 1000;
const WORKER_FEED_TIMEOUT_MS = 60 * 1000;
const GDELT_HEALTH_SOURCE = Object.freeze({
    id: "gdelt-doc-api-shared",
    name: "GDELT Doc API",
    url: "https://api.gdeltproject.org/api/v2/doc/doc",
    rateLimitBackoffMs: [120_000, 300_000, 900_000, 1_800_000],
});
let nextGdeltFeed = 0;
const DEFAULT_CONFLICT_FEED_INTERVAL_MS = 15 * 60 * 1000;
const MIN_CONFLICT_FEED_INTERVAL_MS = 60 * 1000;
const DEFAULT_STATUS_FEED_INTERVAL_MS = 15 * 60 * 1000;
const MIN_STATUS_FEED_INTERVAL_MS = 60 * 1000;
function readBooleanEnv(value, defaultValue = false) {
    if (value === undefined || value === null || value === "") return defaultValue;
    return /^(1|true|yes|on)$/i.test(String(value).trim());
}
function readPositiveIntegerEnv(value, fallback) {
    return pollingDelay(value, fallback);
}
const TELEGRAM_OPERATION_TIMEOUT_MS = readPositiveIntegerEnv(
    process.env.TELEGRAM_OPERATION_TIMEOUT_MS,
    20_000
);

function workerFeedKey(feed = {}) {
    return String(feed.id || feed.name || feed.url || feed.parser || "unknown-feed")
        .trim()
        .toLowerCase();
}

function logWorkerOnce(key, message, { level = "warn", intervalMs = WORKER_LOG_COOLDOWN_MS } = {}) {
    const now = Date.now();
    const previous = workerLogCooldowns.get(key) || 0;
    if (now - previous < intervalMs) return false;
    workerLogCooldowns.set(key, now);
    const logger = typeof console[level] === "function" ? console[level] : console.warn;
    logger(message);
    return true;
}

function withWorkerTimeout(promise, timeoutMs, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
            const error = new Error(`${label} timed out after ${timeoutMs}ms`);
            error.code = "ETIMEDOUT";
            reject(error);
        }, timeoutMs);
        if (typeof timer.unref === "function") timer.unref();
    });
    return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

async function runLockedWorkerJob(name, task) {
    if (activeWorkerJobs.has(name)) {
        logWorkerOnce(`job-overlap:${name}`, `[worker:${name}] previous run still active; skipping this tick`);
        return { skipped: true };
    }
    activeWorkerJobs.add(name);
    try {
        return await task();
    } finally {
        activeWorkerJobs.delete(name);
    }
}

function feedHealthSource(feed = {}) {
    return feed.parser === "gdelt" ? GDELT_HEALTH_SOURCE : feed;
}

async function processFeedSafely(feed, timeoutMs = WORKER_FEED_TIMEOUT_MS) {
    const key = workerFeedKey(feed);
    const healthSource = feedHealthSource(feed);
    if (!feed.url && !["telegram", "x-search", "notam-api"].includes(feed.parser)) {
        logWorkerOnce(
            `feed-config:${key}`,
            `[source:${feed.name || key}] skipped: configured endpoint is empty`,
            { intervalMs: 24 * 60 * 60 * 1000 }
        );
        return { ok: false, error: Object.assign(new Error("Source endpoint is not configured"), { code: "SOURCE_NOT_CONFIGURED" }) };
    }
    if (!shouldAttemptSource(healthSource)) {
        const health = getSourceHealth(healthSource);
        return { skipped: true, cooldown: true, health: healthSource === feed ? health :
            { ...health, last_success: getSourceHealth(feed).last_success } };
    }
    if (healthSource !== feed && !shouldAttemptSource(feed)) {
        return { skipped: true, cooldown: true, health: getSourceHealth(feed) };
    }
    if (activeWorkerFeeds.has(key)) {
        logWorkerOnce(`feed-overlap:${key}`, `[source:${feed.name || key}] previous request still active; skipping`);
        return { skipped: true };
    }

    const progress = {};
    const task = Promise.resolve().then(() => processFeed(feed, progress));
    activeWorkerFeeds.set(key, task);
    task.then(
        () => {
            if (activeWorkerFeeds.get(key) === task) activeWorkerFeeds.delete(key);
        },
        () => {
            if (activeWorkerFeeds.get(key) === task) activeWorkerFeeds.delete(key);
        }
    );

    try {
        const result = await withWorkerTimeout(task, timeoutMs, feed.name || key);
        if (result?.ok === false || result?.skipped) return { ...result, progress: { ...progress } };
        if (!Number.isSafeInteger(result?.fetchedCount)) return { ...result, ok: true, unmeasured: true, progress: { ...progress } };
        progress.stage = "diagnostics";
        const providerHealth = recordSourceSuccess(healthSource, result.fetchedCount);
        const health = healthSource === feed ? providerHealth : recordSourceSuccess(feed, result.fetchedCount);
        return { ...result, ok: true, empty: result.fetchedCount === 0, health, progress: { ...progress } };
    } catch (error) {
        const status = Number(error?.status || error?.statusCode || error?.response?.status || 0);
        // Share explicit provider-wide failures only. One query's parser or database
        // failure must leave the remaining GDELT queries eligible to run.
        const providerWide = [401, 403, 429].includes(status) || status >= 500 || error?.code === "QUOTA_HELD";
        const failedSource = providerWide ? healthSource : feed;
        const health = recordSourceFailure(failedSource, error);
        if (shouldLogSourceFailure(failedSource, health)) {
            const diagnostic = describeCollectionOperation(feed, "failed", { health, error, progress });
            const reason = [diagnostic.failureStage, diagnostic.failure, diagnostic.failureMessage].filter(Boolean).join(": ");
            console.warn(formatSourceFailure(failedSource, { ...health, last_status_code: diagnostic.httpStatus, reason }));
        }
        return { ok: false, timedOut: error?.code === "ETIMEDOUT",
            health: failedSource === feed ? health : { ...health, last_success: getSourceHealth(feed).last_success },
            error, progress: { ...progress } };
    }
}

async function runFeedGroup(name, feeds, { concurrency = 1, timeoutMs = WORKER_FEED_TIMEOUT_MS } = {}) {
    return runLockedWorkerJob(`feeds:${name}`, async () => {
        let nextIndex = 0;
        let successfulOperations = 0;
        let failedOperations = 0;
        let emptyOperations = 0;
        let cooldownOperations = 0;
        const operations = [];
        const workers = Array.from(
            { length: Math.min(Math.max(1, concurrency), Math.max(1, feeds.length)) },
            async () => {
                while (nextIndex < feeds.length) {
                    const feed = feeds[nextIndex++];
                    const result = await processFeedSafely(feed, timeoutMs).catch((error) => ({ ok: false, error }));
                    const outcome = result?.cooldown ? "cooldown" : result?.skipped ? "skipped"
                        : result?.empty ? "empty" : result?.ok === false ? "failed"
                            : result?.unmeasured ? "completed" : "fetched";
                    operations.push(describeCollectionOperation(feed, outcome, {
                        health: result?.health, error: result?.error, progress: result?.progress,
                        observedAt: result?.health?.last_failure && outcome === "failed" ?
                            result.health.last_failure : new Date().toISOString(),
                        fetched: result?.fetchedCount, evaluated: result?.evaluatedCount,
                        parsed: result?.parsedCount, rejected: result?.rejectedCount, duplicates: result?.duplicateCount,
                        mapEligible: result?.mapEligibleCount, reused: result?.reused,
                        accepted: result?.acceptedCount, stored: result?.storedCount, withoutIncidentTime: result?.withoutIncidentTime,
                        expired: result?.expiredCount, deferred: result?.deferredCount,
                    }));
                    if (result?.windows) operations.at(-1).windows = result.windows;
                    if (result?.rejections) operations.at(-1).rejections = result.rejections;
                    if (["fetched", "empty", "completed"].includes(outcome)) successfulOperations += 1;
                    if (outcome === "failed") failedOperations += 1;
                    if (outcome === "empty") emptyOperations += 1;
                    if (outcome === "cooldown") cooldownOperations += 1;
                    if (name === "telegram" && result?.timedOut) {
                        // The general Telegram group shares one client and runs serially.
                        while (nextIndex < feeds.length) {
                            operations.push(describeCollectionOperation(feeds[nextIndex++], "skipped", { operation: "shared-client-timeout" }));
                        }
                    }
                }
            }
        );
        const completions = await Promise.allSettled(workers);
        for (const completion of completions) {
            if (completion.status !== "rejected") continue;
            failedOperations += 1;
            operations.push(describeCollectionOperation({ id: name }, "failed", { error: completion.reason, operation: "group" }));
        }
        return { successfulOperations, failedOperations, emptyOperations, cooldownOperations, operations };
    });
}
const CONFLICT_FEED_ENABLED = readBooleanEnv(process.env.CONFLICT_FEED_ENABLED, true);
const sharedConflictRssUrls = new Set(CONFLICT_FEED_ENABLED
    ? getAllConflictSources().filter(source => source.type === "rss" && !source.context_only && !source.disabled_reason)
        .map(source => source.url)
    : []);
registerSharedRssUrls(sources.feeds.filter(feed => feed.enabled !== false && feed.parser === "rss" &&
    sharedConflictRssUrls.has(feed.url)).map(feed => feed.url));
const CONFLICT_FEED_INTERVAL_MS = Math.max(
    readPositiveIntegerEnv(process.env.CONFLICT_FEED_INTERVAL_MS, DEFAULT_CONFLICT_FEED_INTERVAL_MS),
    MIN_CONFLICT_FEED_INTERVAL_MS
);
const CONFLICT_FEED_INCLUDE_RELIEFWEB = readBooleanEnv(process.env.CONFLICT_FEED_INCLUDE_RELIEFWEB, false) &&
    Boolean(process.env.RELIEFWEB_APPROVED_APPNAME?.trim());
const CONFLICT_FEED_PROMOTE_EVENTS = readBooleanEnv(process.env.CONFLICT_FEED_PROMOTE_EVENTS, true);
const STATUS_FEED_ENABLED = readBooleanEnv(process.env.STATUS_FEED_ENABLED, true);
const STATUS_FEED_INTERVAL_MS = Math.max(
    readPositiveIntegerEnv(process.env.STATUS_FEED_INTERVAL_MS, DEFAULT_STATUS_FEED_INTERVAL_MS),
    MIN_STATUS_FEED_INTERVAL_MS
);
const AIRCRAFT_LIVE_POLL_CONFIG = readAircraftLivePollConfig();
const NAVAL_LIVE_POLL_CONFIG = readNavalLivePollConfig();
const COPERNICUS_CONFIG = readCopernicusConfig();
const COPERNICUS_INTERVAL_MS = COPERNICUS_CONFIG.workerIntervalMs;
const REPORTING_CONFIG = readReportingConfig();
/* ----------------------------------------
 * Telegram config
 * -------------------------------------- */
const TELEGRAM_API_ID = Number(process.env.TELEGRAM_API_ID || 0);
const TELEGRAM_API_HASH = process.env.TELEGRAM_API_HASH || "";
const TELEGRAM_SESSION = process.env.TELEGRAM_SESSION || "";
const X_BEARER_TOKEN = process.env.X_BEARER_TOKEN || process.env.TWITTER_BEARER_TOKEN || "";
const TELEGRAM_DEFAULT_CHANNELS = String(process.env.TELEGRAM_CHANNELS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
let telegramClient = null;
let telegramReady = false;
let telegramInitPromise = null;
let telegramDisabledReason = "";
let telegramDisabledLogged = false;
/* ----------------------------------------
 * Shared caches / constants
 * -------------------------------------- */
const geocodeCache = new ExpiringCache({capacity:4096, ttlMs:3600000});
let lastGeocodeAt = 0;
const DEFAULT_FIRMS_BBOX = process.env.FIRMS_BBOX || "24,29,48,38";
const REGION_BBOX = parseBBox(process.env.REGION_BBOX || DEFAULT_FIRMS_BBOX);
const TRACKED_AIRSPACE_COUNTRIES = String(
    process.env.AIRSPACE_COUNTRIES || "Iran,Israel,Lebanon,Syria,Iraq"
)
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
const MILITARY_CALLSIGN_HINTS = String(
    process.env.MILITARY_CALLSIGN_HINTS ||
    "RCH,RRR,QID,HOMER,FORTE,LAGR,ASCOT,DUKE,NATO,BAF,SVF,MC,HKY,ROGUE,REACH,TANKER,SHELL,TEXACO,GOLD,BLUE,NACHO,DRAGO,OMAHA"
)
    .split(",")
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
const TELEGRAM_RELEVANT_KEYWORDS = [
    "missile",
    "ballistic",
    "cruise missile",
    "rocket",
    "drone",
    "uav",
    "shahed",
    "loitering munition",
    "airstrike",
    "air strike",
    "bombardment",
    "artillery",
    "shelling",
    "barrage",
    "naval strike",
    "warship",
    "frigate",
    "destroyer",
    "submarine",
    "carrier",
    "fleet",
    "fighter jet",
    "f-18",
    "f-35",
    "b-1",
    "b-2",
    "b-52",
    "siren",
    "sirens",
    "alert",
    "red alert",
    "air raid",
    "air raid alert",
    "warning",
    "interception",
    "intercepted",
    "air defense",
    "air-defence",
    "interceptor",
    "explosion",
    "blast",
    "notam",
    "airspace"
];
const GENERIC_RELEVANT_KEYWORDS = [
    "missile",
    "ballistic missile",
    "cruise missile",
    "hypersonic missile",
    "rocket attack",
    "rocket barrage",
    "drone strike",
    "drone attack",
    "uav strike",
    "shahed",
    "kamikaze drone",
    "loitering munition",
    "air strike",
    "airstrike",
    "air raid",
    "bombardment",
    "artillery strike",
    "artillery barrage",
    "shelling",
    "barrage",
    "warship",
    "naval strike",
    "fleet deployment",
    "fighter jet",
    "combat aircraft",
    "sortie",
    "scramble",
    "intercept",
    "interception",
    "air defense",
    "air-defence",
    "siren",
    "sirens",
    "red alert",
    "take shelter",
    "military base attack",
    "airbase attack",
    "airbase strike",
    "notam",
    "airspace closed",
    "airspace restricted",
    "airspace violation",
    "troop movement",
    "military convoy",
    "submarine spotted",
    "carrier group",
    "destroyer",
    "frigate",
    "military operation",
    "special operation",
    "ground offensive",
    "cyber attack",
    "cyberattack"
];
const HARD_MILITARY_TERMS = [
    "missile",
    "ballistic missile",
    "cruise missile",
    "drone",
    "uav",
    "shahed",
    "airstrike",
    "air strike",
    "fighter jet",
    "bomber",
    "artillery",
    "rocket attack",
    "warship",
    "frigate",
    "destroyer",
    "carrier",
    "fleet",
    "naval attack",
    "military base",
    "airbase",
    "air defense",
    "troop movement",
    "sortie",
    "interceptor",
    "submarine"
];
const STOP_LOCATION_WORDS = new Set([
    "breaking",
    "urgent",
    "update",
    "updates",
    "reports",
    "report",
    "confirmed",
    "unconfirmed",
    "alert",
    "sirens",
    "missile",
    "missiles",
    "rocket",
    "rockets",
    "drone",
    "drones",
    "uav",
    "airstrike",
    "strike",
    "airstrikes",
    "explosion",
    "explosions",
    "military",
    "naval",
    "fleet",
    "warship",
    "fighter",
    "fighters",
    "jet",
    "jets",
    "airspace",
    "defense",
    "defence",
    "warning",
    "ongoing",
    "multiple",
    "heavy",
    "massive",
    "possible",
    "incoming",
    "launch",
    "launched",
    "launches",
    "impact",
    "impacts",
    "intercepted",
    "interception",
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
    "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"
]);
const HARD_MILITARY_AIRCRAFT_CODES = new Set([
    // US / NATO fighters
    "F14", "F15", "F16", "F18", "F22", "F35", "A10", "AV8", "EA18", "F5", "F4",
    // European fighters / strike
    "EUFI", "TORN", "RAFA", "M2K", "M346", "JAS3", "GRIP", "ALPH",
    // Russian / Soviet fighters / strike / bomber
    "SU24", "SU25", "SU27", "SU30", "SU30MKI", "SU30MKK", "SU30SM", "SU33", "SU34", "SU35", "SU57",
    "MIG21", "MIG23", "MIG25", "MIG27", "MIG29", "MIG31",
    "TU22", "TU95", "TU160",
    // Chinese fighters / strike / bomber
    "J7", "J8", "J10", "J11", "J15", "J16", "J20", "JH7", "H6",
    // Pakistan / India / regional
    "JF17", "TEJA", "LCA", "M2000", "MIR2", "MIR3",
    // AWACS / AEW / ISR
    "E3", "E3TF", "E3CF", "E7", "E8", "A50", "A100", "KJ200", "KJ500", "ZDK03", "SAAB340", "SAAB2000",
    "RC135", "R135", "EP3", "P8", "P3", "IL20", "TU214R",
    // UAV / remotely piloted aircraft
    "MQ1", "MQ9", "MQ9A", "MQ9B", "RQ1", "RQ4", "MQ4C", "RQ7", "RQ170",
    // Tankers / refuelers
    "KC10", "KC30", "KC46", "KC135", "IL78", "K35R", "K30T", "A330MRTT", "A310MRTT",
    // Transport / lift
    "C17", "C130", "C27J", "C295", "C5", "A400", "A124", "AN12", "AN22", "AN26", "AN72", "IL76", "Y20",
    // Helicopters / tiltrotor / gunships
    "AH1", "AH64", "H47", "CH47", "CH53", "MH53", "UH1", "UH60", "V22", "MI8", "MI17", "MI24", "MI25", "MI28", "MI28N", "MI28NM", "MI35", "KA50", "KA52",
    "KA27", "Z10", "Z19", "Z20", "SA330", "AS532", "EC725",
    // Maritime / naval aviation
    "P8A", "P3C", "S3B", "SH60", "MH60", "KA31"
]);
const HARD_MILITARY_OPERATORS = [
    "AIR FORCE",
    "US AIR FORCE",
    "USAF",
    "ROYAL AIR FORCE",
    "RAF",
    "LUFTWAFFE",
    "NATO",
    "US NAVY",
    "NAVY",
    "ARMY",
    "MARINES",
    "QATAR EMIRI AIR FORCE",
    "ISRAEL AIR FORCE",
    "RUSSIAN AIR FORCE",
    "RUSSIAN AEROSPACE FORCES",
    "PAKISTAN AIR FORCE",
    "INDIAN AIR FORCE",
    "PEOPLE'S LIBERATION ARMY AIR FORCE",
    "PLAAF",
    "PEOPLE'S LIBERATION ARMY NAVY",
    "PLANAF",
    "TURKISH AIR FORCE",
    "SAUDI AIR FORCE",
    "ROYAL SAUDI AIR FORCE",
    "UAE AIR FORCE",
    "EMIRATES AIR FORCE",
    "EGYPTIAN AIR FORCE",
    "IRANIAN AIR FORCE",
    "IRGC AEROSPACE",
    "FRENCH AIR AND SPACE FORCE",
    "ARMEE DE L'AIR",
    "ITALIAN AIR FORCE",
    "AERONAUTICA MILITARE",
    "SPANISH AIR FORCE",
    "HELLENIC AIR FORCE",
    "ALGERIAN AIR FORCE",
    "IRAQI AIR FORCE",
    "SYRIAN AIR FORCE",
    "JORDANIAN AIR FORCE",
    "OMAN AIR FORCE",
    "KUWAIT AIR FORCE",
    "BAHRAIN AIR FORCE"
];

function looksLikeMilitaryAircraftCode(code) {
    const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!clean) return false;
    if (HARD_MILITARY_AIRCRAFT_CODES.has(clean)) return true;
    return (
        clean.startsWith("F1") ||
        clean.startsWith("F2") ||
        clean.startsWith("F3") ||
        clean.startsWith("SU") ||
        clean.startsWith("MIG") ||
        clean.startsWith("TU") ||
        clean.startsWith("J1") ||
        clean.startsWith("J2") ||
        clean.startsWith("H6") ||
        clean.startsWith("KC") ||
        clean.startsWith("IL") ||
        clean.startsWith("RC") ||
        clean.startsWith("E3") ||
        clean.startsWith("E7") ||
        clean.startsWith("A5") ||
        clean.startsWith("KJ") ||
        clean.startsWith("C1") ||
        clean.startsWith("C2") ||
        clean.startsWith("AN") ||
        clean.startsWith("AH") ||
        clean.startsWith("UH") ||
        clean.startsWith("MI") ||
        clean.startsWith("KA") ||
        clean.startsWith("Z1") ||
        clean.startsWith("Z2")
    );
}
/* ----------------------------------------
 * Generic helpers
 * -------------------------------------- */
function deriveAircraftRole(row) {
    const code = String(
        row?.aircraft?.icaoCode ||
        row?.aircraft?.model ||
        row?.aircraft_type ||
        row?.type ||
        ""
    ).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const callsign = String(
        row?.callsign ||
        row?.flight?.icaoNumber ||
        row?.flight?.number ||
        ""
    ).toUpperCase();
    if (/(KC10|KC30|KC46|KC135|IL78|K35R|K30T|A330MRTT|A310MRTT)/.test(code) || /(SHELL|TEXACO|TANKER)/.test(callsign)) return "tanker";
    if (/(E3|E7|E8|A50|A100|KJ200|KJ500|ZDK03|SAAB340|SAAB2000)/.test(code)) return "awacs";
    if (/(MQ1|MQ9A?|MQ9B|RQ1|RQ4|MQ4C|RQ7|RQ170)/.test(code)) return "uav";
    if (/(RC135|R135|EP3|P8|P3|IL20|TU214R|FORTE)/.test(code) || /(FORTE)/.test(callsign)) return "isr";
    if (/(B52|B1|B2|TU22|TU95|TU160|H6)/.test(code)) return "bomber";
    if (/(F14|F15|F16|F18|F22|F35|A10|AV8|EA18|F5|F4|EUFI|TORN|RAFA|M2K|M346|JAS3|GRIP|SU24|SU25|SU27|SU30|SU30MKI|SU30MKK|SU30SM|SU33|SU34|SU35|SU57|MIG21|MIG23|MIG25|MIG27|MIG29|MIG31|J7|J8|J10|J11|J15|J16|J20|JH7|JF17|TEJA|LCA|M2000|MIR2|MIR3)/.test(code)) return "fighter";
    if (/(C17|C130|C27J|C295|C5|A400|A124|AN12|AN22|AN26|AN72|IL76|Y20)/.test(code) || /(RCH|REACH|ASCOT)/.test(callsign)) return "transport";
    if (/(AH1|AH64|H47|CH47|CH53|MH53|UH1|UH60|V22|MI8|MI17|MI24|MI25|MI28(?:NM|N)?|MI35|KA50|KA52|KA27|Z10|Z19|Z20|SA330|AS532|EC725)/.test(code)) return "helicopter";
    if (/(P8A|P3C|S3B|SH60|MH60|KA31)/.test(code)) return "maritime_patrol";
    return "military_aircraft";
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function normalizeText(value) {
    return String(value || "")
        .replace(/\s+/g, " ")
        .trim();
}
const RAW_FEED_TIMESTAMP_RE =
    /^\s*(?:\d{8}T\d{4,6}Z|\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:?\d{2}(?::?\d{2})?(?:\.\d+)?Z?)?)\s*$/i;
const FRAGMENTARY_FEED_SIGNAL_RE =
    /^\s*[:;|,\-]*\s*(?:drones?|uavs?|missiles?|rockets?|strikes?|attacks?|explosions?|blasts?|shelling|artillery|airstrikes?|air strikes?)(?:\s*[-:]\s*\d+)?\s*$/i;
function isRawFeedTimestamp(value = "") {
    return RAW_FEED_TIMESTAMP_RE.test(String(value || "").trim());
}
function isFragmentaryFeedSignal(value = "") {
    const clean = normalizeText(value);
    if (!clean) return false;
    if (FRAGMENTARY_FEED_SIGNAL_RE.test(clean)) return true;
    const withoutPrefix = clean.replace(/^[\s:;|,\-]+/, "").trim();
    return withoutPrefix !== clean && withoutPrefix.split(/\s+/).length <= 5;
}
function toArray(value) {
    return Array.isArray(value) ? value : [];
}
function safeNumber(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}
function toTelegramChannelKey(value) {
    return String(value || "")
        .trim()
        .replace(/^https?:\/\/t\.me\//i, "")
        .replace(/^@/, "")
        .replace(/\/+$/, "");
}
function makeTelegramStateKey(channelKey) {
    return `telegram:${channelKey}`;
}
function buildTelegramMessageUrl(channelKey, messageId) {
    if (!channelKey || String(channelKey).startsWith("-100")) return "";
    return `https://t.me/${channelKey}/${messageId}`;
}
function sanitizeTag(value) {
    return String(value || "")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "");
}
function uniqueTags(values) {
    return [...new Set(values.map(sanitizeTag).filter(Boolean))];
}
function parseBBox(value) {
    const parts = String(value || "")
        .split(",")
        .map((x) => Number(x.trim()));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
        return null;
    }
    const [minLon, minLat, maxLon, maxLat] = parts;
    return { minLon, minLat, maxLon, maxLat };
}
function isWithinBBox(lat, lon, bbox = REGION_BBOX) {
    if (!bbox) return true;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    return (
        lon >= bbox.minLon &&
        lon <= bbox.maxLon &&
        lat >= bbox.minLat &&
        lat <= bbox.maxLat
    );
}
function buildSourceUrl(baseUrl, params = {}) {
    const url = new URL(baseUrl);
    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === "") continue;
        url.searchParams.set(key, String(value));
    }
    return url.toString();
}
function splitCsvLine(line) {
    const result = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
        const char = line[i];
        const next = line[i + 1];
        if (char === `"` && inQuotes && next === `"`) {
            current += `"`;
            i += 1;
            continue;
        }
        if (char === `"`) {
            inQuotes = !inQuotes;
            continue;
        }
        if (char === "," && !inQuotes) {
            result.push(current);
            current = "";
            continue;
        }
        current += char;
    }
    result.push(current);
    return result;
}
function parseCsv(text) {
    const lines = String(text || "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (!lines.length) return [];
    const headers = splitCsvLine(lines[0]).map((h) => h.trim());
    return lines.slice(1).map((line) => {
        const values = splitCsvLine(line);
        const obj = {};
        headers.forEach((header, index) => {
            obj[header] = values[index] ?? "";
        });
        return obj;
    });
}
function normalizeOccurredAt(value) {
    if (!value) return new Date().toISOString();
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return new Date().toISOString();
    return date.toISOString();
}
function containsRelevantKeyword(text, extraKeywords = []) {
    const lower = normalizeText(text).toLowerCase();
    const all = [...new Set([...GENERIC_RELEVANT_KEYWORDS, ...extraKeywords.map((x) => String(x).toLowerCase())])];
    return all.some((keyword) => lower.includes(keyword));
}
function cleanLocationCandidate(value) {
    return String(value || "")
        .replace(/^[\s,:;.\-  ]+/, "")
        .replace(/[\s,:;.\-  ]+$/, "")
        .replace(/\s+/g, " ")
        .trim();
}
function isGoodLocationCandidate(value) {
    const cleaned = cleanLocationCandidate(value);
    if (!cleaned) return false;
    if (cleaned.length < 3 || cleaned.length > 80) return false;
    const lower = cleaned.toLowerCase();
    if (STOP_LOCATION_WORDS.has(lower)) return false;
    if (/^\d+$/.test(cleaned)) return false;
    if (/^(today|tonight|yesterday|tomorrow|morning|evening|afternoon)$/i.test(cleaned)) return false;
    if (/^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{1,2}(?:st|nd|rd|th)?|\s+\d{4})?$/i.test(cleaned)) return false;
    if (/^(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)(?:\s+\d{1,2})?$/i.test(cleaned)) return false;
    if (/^\d{4}$/.test(cleaned)) return false;
    return true;
}
function extractLocationCandidates(text) {
    const candidates = [];
    const normalized = String(text || "").replace(/\n/g, " ");
    const patterns = [
        /\b(?:in|near|over|around|at)\s+([A-Z][A-Za-z.' -]+(?:[\s-][A-Z][A-Za-z.' -]+){0,3}(?:,\s*[A-Z][A-Za-z.' -]+(?:[\s-][A-Z][A-Za-z.' -]+){0,2})?)/g,
        /\b(?:north of|south of|east of|west of)\s+([A-Z][A-Za-z.' -]+(?:[\s-][A-Z][A-Za-z.' -]+){0,3}(?:,\s*[A-Z][A-Za-z.' -]+(?:[\s-][A-Z][A-Za-z.' -]+){0,2})?)/g,
        /\b([A-Z][A-Za-z.' -]+(?:[\s-][A-Z][A-Za-z.' -]+){0,2},\s*[A-Z][A-Za-z.' -]+(?:[\s-][A-Z][A-Za-z.' -]+){0,2})\b/g
    ];
    for (const pattern of patterns) {
        let match;
        while ((match = pattern.exec(normalized)) !== null) {
            const raw = match[1];
            const cleaned = cleanLocationCandidate(raw);
            if (!isGoodLocationCandidate(cleaned)) continue;
            if (cleaned.length > 40) continue;
            if (/\b(road|street|avenue|county|council|partnership|brigade|command|division|battalion|launcher|facility|damage)\b/i.test(cleaned)) continue;
            candidates.push(cleaned);
        }
    }
    return [...new Set(candidates)].slice(0, 4);
}
function extractCoordinatesFromText(text) {
    const match = String(text || "").match(/(-?\d{1,2}\.\d{2,8})\s*[, ]\s*(-?\d{1,3}\.\d{2,8})/);
    if (!match) return null;
    const lat = safeNumber(match[1]);
    const lon = safeNumber(match[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return { lat, lon };
}
async function geocodeLocation(query) {
    const key = cleanLocationCandidate(query).toLowerCase();
    if (!key) return null;
    if (geocodeCache.has(key)) {
        return geocodeCache.get(key);
    }
    const now = Date.now();
    const elapsed = now - lastGeocodeAt;
    if (elapsed < 1100) {
        await sleep(1100 - elapsed);
    }
    try {
        const response = await axios.get("https://nominatim.openstreetmap.org/search", {
            params: {
                q: query,
                format: "jsonv2",
                limit: 1,
                addressdetails: 1,
            },
            headers: {
                "User-Agent": "warzone-worker/1.0",
                Accept: "application/json"
            },
            timeout: 15000
        });
        lastGeocodeAt = Date.now();
        const item = Array.isArray(response.data) ? response.data[0] : null;
        if (!item) {
            geocodeCache.set(key, null);
            return null;
        }
        const lat = Number(item.lat);
        const lon = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            geocodeCache.set(key, null);
            return null;
        }
        // Build short clean label: "City, Country" — not full Nominatim display_name
        const addr = item.address || {};
        const city =
            addr.city ||
            addr.town ||
            addr.village ||
            addr.municipality ||
            addr.county ||
            addr.state_district ||
            addr.state ||
            item.name ||
            "";
        const country = addr.country || "";
        const countryCode = String(addr.country_code || "").trim().toLowerCase();
        const label = [city, country].filter(Boolean).join(", ") || query;
        const locationType = String(item.addresstype || item.type || "").toLowerCase();
        const locationClass = String(item.class || "").toLowerCase();
        const isRegional = /^(country|state|province|region|administrative)$/.test(locationType);
        const isFacility = /^(aeroway|railway|amenity|man_made|military|harbour)$/.test(locationClass)
            || /^(airport|aerodrome|port|military|industrial|power)$/.test(locationType);
        const result = {
            lat,
            lon,
            label,
            country: country || null,
            country_code: countryCode || null,
            precision: isRegional ? "REGIONAL" : isFacility ? "EXACT" : "LOCAL",
            confidence: isRegional ? 50 : isFacility ? 88 : 70,
            method: isFacility ? "nominatim_facility" : isRegional ? "nominatim_region" : "nominatim_locality",
            mapEligible: !isRegional
        };
        geocodeCache.set(key, result);
        return result;
    } catch (error) {
        console.error("Geocode error:", query, error.response?.status || error.message);
        geocodeCache.set(key, null);
        return null;
    }
}
async function resolveLocationFromText(text, options = {}) {
    const catalogLocation = resolveEventLocation({ title: text }, options);
    if (catalogLocation.precision !== "UNKNOWN") {
        return catalogLocation;
    }
    if (options.conflictIntelligence === true) return catalogLocation;
    const coordinateMatch = extractCoordinatesFromText(text);
    if (coordinateMatch) {
        return {
            lat: coordinateMatch.lat,
            lon: coordinateMatch.lon,
            label: `${coordinateMatch.lat}, ${coordinateMatch.lon}`,
            precision: "EXACT",
            confidence: 100,
            method: "text_coordinates",
            mapEligible: true
        };
    }
    const candidates = extractLocationCandidates(text);
    for (const candidate of candidates) {
        const geocoded = await geocodeLocation(candidate);
        if (!geocoded) continue;
        if (!Number.isFinite(geocoded.lat) || !Number.isFinite(geocoded.lon)) continue;
        const candidateParts = String(candidate || "").split(",").map((part) => part.trim()).filter(Boolean);
        const candidateCountry = candidateParts.length > 1 ? candidateParts[candidateParts.length - 1] : "";
        if (candidateCountry && geocoded.country) {
            const expected = candidateCountry.toLowerCase().replace(/[^a-z]/g, "");
            const actual = String(geocoded.country).toLowerCase().replace(/[^a-z]/g, "");
            if (expected && actual && expected !== actual && !actual.includes(expected) && !expected.includes(actual)) continue;
        }
        if (geocoded.mapEligible === false) return geocoded;
        if (options.requireBBox !== false && !isWithinBBox(geocoded.lat, geocoded.lon)) {
            continue;
        }
        return geocoded;
    }
    return null;
}
function buildWorkerLocationMetadata(location = {}, source = {}) {
    const hasEventPoint = Number.isFinite(Number(location.lat)) && Number.isFinite(Number(location.lon))
        && location.lat !== null && location.lon !== null;
    const hasRegionalAnchor = Number.isFinite(Number(location.anchor_lat)) && Number.isFinite(Number(location.anchor_lon))
        && location.anchor_lat !== null && location.anchor_lon !== null;
    return {
        normalization: {
            map_eligible: location.mapEligible === true,
            location_precision: location.precision || "UNKNOWN",
            location_confidence: Number(location.confidence || 0),
            location_method: location.method || "not_found",
            event_country: location.country || null,
            event_region: location.region || null,
            event_city: location.city || null,
            event_place: location.place || null,
            source_country: source.country || null,
            source_region: source.region || null
        },
        event_location: {
            country: location.country || null,
            region: location.region || null,
            city: location.city || null,
            place: location.place || null,
            latitude: hasEventPoint ? Number(location.lat) : null,
            longitude: hasEventPoint ? Number(location.lon) : null,
            regional_anchor_latitude: hasRegionalAnchor ? Number(location.anchor_lat) : null,
            regional_anchor_longitude: hasRegionalAnchor ? Number(location.anchor_lon) : null,
            precision: location.precision || "UNKNOWN",
            confidence: Number(location.confidence || 0),
            method: location.method || "not_found"
        }
    };
}
function attachLocationToRawPayload(payload, location = {}, source = {}) {
    const rawPayload = payload && typeof payload === "object" && !Array.isArray(payload)
        ? payload
        : { value: payload ?? null };
    return {
        ...rawPayload,
        stratops_location: location?.event_location || location?.normalization
            ? location
            : buildWorkerLocationMetadata(location, source)
    };
}
function makeDedupeKey(item, feed) {
    const title = (item.title || "").toLowerCase().slice(0, 120);
    const location = (item.location_label || "").toLowerCase();
    const category = (item.category || "").toLowerCase();
    const time = item.occurred_at
        ? new Date(item.occurred_at).toISOString().slice(0, 16) // minute-level
        : "";
    return [
        feed.name || "feed",
        category,
        title,
        location,
        time
    ].join("|");
}
function derivePriorityScore(event) {
    if (!event) return 0;
    const category = String(event.category || "").toLowerCase();
    const severity = String(event.severity || "").toLowerCase();
    const weapon = String(event.weapon_type || "").toLowerCase();
    const target = String(event.target_type || "").toLowerCase();
    let score = 40;
    if (category === "strike") score += 35;
    else if (category === "alert") score += 25;
    else if (category === "cyber") score += 20;
    else if (category === "recon") score += 15;
    else if (category === "military") score += 18;
    else if (category === "naval") score += 18;
    else if (category === "conflict") score += 20;
    else if (category === "network") score += 18;
    if (severity === "critical") score += 20;
    else if (severity === "high") score += 12;
    else if (severity === "medium") score += 6;
    if ([
        "ballistic missile",
        "cruise missile",
        "missile",
        "drone",
        "air strike",
        "fighter aircraft",
        "artillery",
        "submarine",
        "frigate",
        "destroyer",
        "cyber"
    ].includes(weapon)) {
        score += 10;
    }
    if ([
        "airbase",
        "military facility",
        "naval asset",
        "radar site",
        "airport",
        "port",
        "energy infrastructure",
        "digital infrastructure",
        "communications infrastructure"
    ].includes(target)) {
        score += 8;
    }
    return Math.min(100, score);
}
function deriveConfidence(event) {
    if (!event) return 40;
    let score = 40;
    const source = (event.source_name || "").toLowerCase();
    const summary = (event.summary || "").toLowerCase();
    const category = (event.category || "").toLowerCase();
    if (source.includes("official") || source.includes("alert")) score += 30;
    else if (source.includes("adsb") || source.includes("ais")) score += 25;
    else if (source.includes("telegram")) score += 10;
    else if (source.includes("reddit")) score -= 10;
    if (/missile|ballistic|airstrike|explosion/.test(summary)) score += 20;
    if (/confirmed|intercepted|official/.test(summary)) score += 15;
    if (category === "strike") score += 15;
    if (category === "alert") score += 10;
    return Math.max(10, Math.min(95, score));
}
// ── Source / location helpers ─────────────────────────────────────────────────
function cleanSourceName(raw) {
    const normalized = normalizeSourceName(raw);
    if (!normalized) return "";
    let s = String(raw).trim();
    s = s.replace(/^https?:\/\/(www\.)?/i, "");
    s = s.replace(/\.(com|org|net|io|gov|mil)(\/.*)?$/i, "");
    s = s.replace(/^Telegram\s*\/\s*/i, "TG / ");
    s = s.replace(/^Reddit\s+/i, "r/");
    return s.slice(0, 40).trim() || normalized;
}
async function resolveRedditLocation(post) {
    const titleLocation = await resolveLocationFromText(post.title || "", { requireBBox: false, conflictIntelligence: true });
    if (titleLocation) return titleLocation;
    return resolveLocationFromText((post.selftext || "").slice(0, 500), { requireBBox: false, conflictIntelligence: true });
}
function extractGdeltCoords(item) {
    const lat = Number(item.actiongeo_lat || item.locationlat || 0);
    const lon = Number(item.actiongeo_long || item.locationlon || 0);
    const label = item.actiongeo_fullname || item.locationname || "";
    return { lat, lon, label };
}
function deriveNetworkSeverity(kind, scope = "unknown") {
    if (kind === "internet_outage" && scope === "country") return "critical";
    if (kind === "connectivity_loss" && scope === "asn") return "high";
    if (kind === "service_blocking") return "medium";
    return "low";
}
// Civilian noise — if any of these appear, reject immediately
const CIVILIAN_NOISE_TERMS = [
    // Crime
    "murder", "homicide", "manslaughter", "stabbing", "stab victim",
    "robbery", "armed robbery", "carjacking", "kidnapping", "abduction",
    "domestic violence", "domestic abuse", "sexual assault", "rape",
    "gang shooting", "drive-by", "mass shooting", "school shooting",
    "nightclub shooting", "bar fight", "brawl",
    // Law enforcement civilian
    "police chase", "police arrest", "drug bust", "drug raid",
    "narcotics", "trafficking bust", "fbi raid", "swat team",
    "sheriff", "deputy", "police officer killed", "cop shot",
    "law enforcement", "criminal investigation", "crime scene",
    "death toll", "civilians killed by police",
    // Accidents
    "car accident", "traffic accident", "road accident", "vehicle crash",
    "train derailment", "plane crash", "bus crash",
    "construction accident", "workplace accident", "industrial accident",
    "gas leak", "gas explosion", "boiler explosion", "pipeline leak",
    "house fire", "building fire", "apartment fire", "forest fire",
    "wildfire update", "chemical spill",
    // Civilian emergency
    "earthquake", "flood", "hurricane", "typhoon", "tsunami warning",
    "tornado", "landslide", "avalanche",
    "hospital attack", "school attack", "church attack", "mosque attack",
    // Politics / diplomacy / noise
    "election", "vote", "ballot", "parliament", "congress", "senate",
    "sanctions", "ceasefire talks", "peace talks", "diplomacy",
    "trade war", "tariff", "stock market", "economy", "inflation",
    "protest", "demonstration", "rally", "strike workers",
    "refugee", "migrant", "immigration",
    // Media noise
    "opinion", "editorial", "analysis only", "podcast", "interview",
    "subscribe", "follow us", "click here", "more details soon",
    "developing story", "video in link", "see thread", "live now",
    "breaking news alert", "just in", "weather alert", "storm warning"
];
function isGarbageEvent(event) {
    if (!event) return true;
    const category = String(event.category || "").toLowerCase();
    const reportType = String(event.report_type || "").toLowerCase();
    const title = normalizeText(event.title || "");
    const summary = normalizeText(event.summary || "");
    const combined = `${title} ${summary}`.toLowerCase();
    // Basic content checks
    if (!title || !summary) return true;
    if (title.length < 10) return true;
    if (summary.length < 15) return true;
    // Reject pure noise titles
    if (/^(breaking|update|urgent|alert|reports?|video|watch|developing)$/i.test(title)) return true;
    // Reject URL-only summaries
    if (/^https?:\/\//i.test(summary)) return true;
    if (event.metadata?.cyber_relevance?.verdict === 'relevant') return false;
    // Reject civilian noise — strict block
    if (CIVILIAN_NOISE_TERMS.some((term) => combined.includes(term))) return true;
    // Trusted infrastructure-status signals are allowed even when they don't
    // use kinetic military wording.
    if (
        ["airspace", "cyber", "network"].includes(category) ||
        ["notam", "airspace_status", "cyber", "network", "internet_outage", "network_blocking"].includes(reportType)
    ) {
        return false;
    }
    // Must contain at least one hard military signal
    const hasRelevant =
        containsRelevantKeyword(combined, TELEGRAM_RELEVANT_KEYWORDS) ||
        HARD_MILITARY_TERMS.some((term) => combined.includes(term));
    if (!hasRelevant) return true;
    return false;
}
function isMilitaryRelevantEvent(event) {
    if (!event) return false;
    if (event.metadata?.cyber_relevance?.verdict === 'relevant') return true;
    const category = String(event.category || "").toLowerCase();
    const weapon = String(event.weapon_type || "").toLowerCase();
    const reportType = String(event.report_type || "").toLowerCase();
    const title = String(event.title || "").toLowerCase();
    const summary = String(event.summary || "").toLowerCase();
    const combined = `${title} ${summary} ${weapon}`;
    // Hard reject civilian noise first — takes priority over everything
    if (CIVILIAN_NOISE_TERMS.some((term) => combined.includes(term))) return false;
    // Trusted military report types always pass
    if ([
        "flight_tracking", "siren_alert", "notam",
        "thermal_anomaly", "seismic", "cyber", "network",
        "osint", "conflict"
    ].includes(reportType)) return true;
    // Trusted military categories always pass
    if ([
        "strike", "military", "alert", "airspace",
        "cyber", "recon", "thermal", "signal", "network"
    ].includes(category)) return true;
    // Must contain hard military terms
    if (HARD_MILITARY_TERMS.some((term) => combined.includes(term))) return true;
    // Pass seismic only if near conflict zone
    // (USGS already filters by bbox so this is fine)
    if (category === "seismic") return true;
    return false;
}
function deriveEventStatus(event) {
    const confidence = Number(event?.confidence || 0);
    const state = readEventQuality(event).corroboration_state;
    if (state === CORROBORATION_STATES.DISPUTED || state === CORROBORATION_STATES.UNVERIFIED) {
        return "signal";
    }
    if (state === CORROBORATION_STATES.CONFIRMED || confidence >= 90) {
        return "verified";
    }
    if (state === CORROBORATION_STATES.CORROBORATED || state === CORROBORATION_STATES.REPORTED || confidence >= 60) {
        return "developing";
    }
    return "signal";
}
function applyEscalation(existing, incoming) {
    const eventFingerprint = readEventQuality(incoming).event_fingerprint || makeEventFingerprint(incoming);
    const quality = mergeEventQuality(existing, incoming, { event_fingerprint: eventFingerprint });
    const metadata = existing?.metadata && typeof existing.metadata === "object" ? existing.metadata : {};
    const confidence = quality.corroboration_state === CORROBORATION_STATES.DISPUTED
        ? quality.confidence
        : Math.min(96, Math.max(Number(existing?.confidence || 0), Number(incoming?.confidence || 0), quality.confidence));
    const update = {
        confidence,
        status: deriveEventStatus({ confidence, metadata: { ...metadata, event_quality: quality } }),
        source_count: quality.raw_report_count,
        metadata: {
            ...metadata, event_quality: quality,
            ...(isConflictIntelligenceEvent(incoming) ? { intelligence_pipeline: "conflict" } : {}),
        },
    };
    if (isConflictIntelligenceEvent(existing) || isConflictIntelligenceEvent(incoming)) {
        update.occurred_at = earliestConflictDate(existing.occurred_at, incoming.occurred_at);
    } else {
        update.updated_at = new Date().toISOString();
    }
    return update;
}
/* ----------------------------------------
 * Supabase helpers
 * -------------------------------------- */
async function insertEvent(event, rawEvidence) {
    try {
        const payload = normalizeEventRowForStorage(event);
        if (!payload) return false;
        const rawItem = rawEvidence || await saveRawItem({
            source_name: payload.source_name || "Worker",
            source_type: "worker",
            parser: "main",
            external_id: payload.dedupe_key || null,
            url: payload.source_url || null,
            title: payload.title || "",
            text: payload.summary || "",
            payload,
            published_at: payload.occurred_at || new Date().toISOString(),
            location_hint: payload.location_label || null
        });
        // FIX: ensure confidence is numeric
        if (typeof payload.confidence === "string") {
            const map = { low: 30, medium: 50, high: 80, verified: 95 };
            payload.confidence = map[payload.confidence.toLowerCase()] || 50;
        }
        if (!Number.isFinite(payload.confidence)) payload.confidence = Math.round(readEventQuality(payload).confidence || 50);
        if (payload.lat == null || payload.lon == null) payload.metadata.normalization.retained_in_feed = true;
        let { data, error } = await supabase
            .from("events")
            .insert([payload])
            .select("id, lat, lon");
        if (error && /priority_score/i.test(error.message || "")) {
            delete payload.priority_score;
            const retry = await supabase
                .from("events")
                .insert([payload])
                .select("id, lat, lon");
            data = retry.data || null;
            error = retry.error || null;
        }
        if (error) {
            console.error("Insert error:", error.message);
            return false;
        }
        const insertedEvent = Array.isArray(data) ? data[0] : data;
        if (insertedEvent?.id) {
            if (Number.isFinite(insertedEvent.lat) && Number.isFinite(insertedEvent.lon)) {
                await findOrCreateCluster(insertedEvent);
            }
            if (rawItem?.id) {
                try {
                    await linkEventSources(supabase, [
                        {
                            event_id: insertedEvent.id,
                            raw_item_id: rawItem.id,
                            source_name: payload.source_name || null,
                            source_url: payload.source_url || null,
                            created_at: new Date().toISOString(),
                        }
                    ]);
                } catch (sourceError) { console.error("Event source link error:", sourceError.message); }
            }
        }
        console.log("Event inserted:", payload.title);
        return true;
    } catch (err) {
        console.error("InsertEvent FAIL:", err);
        return false;
    }
}
async function upsertActiveAlert(alert) {
    if (!cyberIsPublishable(alert)) return false;
    const payload = {
        alert_key: alert.alert_key,
        category: alert.category || "alert",
        region: alert.region,
        title: alert.title,
        summary: alert.summary || "",
        status: alert.status || "active",
        source_name: alert.source_name || "",
        source_url: alert.source_url || "",
        updated_at: new Date().toISOString(),
        started_at: alert.started_at || new Date().toISOString(),
        expires_at: alert.expires_at || null
    };
    if (alert.meta) payload.meta = alert.meta;
    if (payload.status === "cleared" && alert.meta?.intelligence_pipeline === "conflict") payload.cleared_at = new Date().toISOString();
    const { data, error } = await supabase
        .from("active_alerts")
        .upsert(payload, { onConflict: "alert_key" })
        .select("id")
        .maybeSingle();
    if (error) {
        console.error("Active alert upsert error:", error.message);
        return;
    }
}
function shouldPersistStatusEventHistory(event, maxAgeDays = 7) {
    const occurredAtMs = Date.parse(event?.occurred_at || "");
    if (!Number.isFinite(occurredAtMs)) return true;
    const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
    if (Date.now() - occurredAtMs <= maxAgeMs) return true;
    return Boolean(event?.expires_at);
}
function getNetworkAlertExpiry(event) {
    if (event?.expires_at) return event.expires_at;
    const startedAt = Date.parse(event?.occurred_at || "");
    return Number.isFinite(startedAt) ? new Date(startedAt + 6 * 60 * 60 * 1000).toISOString() : null;
}
async function upsertNetworkStatusAlert(event) {
    if (!event) return;
    const expiresAt = getNetworkAlertExpiry(event);
    if (!expiresAt || Date.parse(expiresAt) <= Date.now()) return;
    const region = cleanDisplayText(event.location_label, 120) || "Network region";
    const scopeKey = event.country_code || sanitizeTag(region) || "unknown";
    const reportType = String(event.report_type || "network").toLowerCase();
    await upsertActiveAlert({
        alert_key: `network:${reportType}:${scopeKey}`,
        category: "network",
        region,
        title: event.title,
        summary: event.summary,
        status: "active",
        source_name: event.source_name,
        source_url: event.source_url,
        started_at: event.occurred_at,
        expires_at: expiresAt
    });
}
async function clearExpiredAlerts() {
    const { error } = await supabase
        .from("active_alerts")
        .update({
            status: "cleared",
            cleared_at: new Date().toISOString()
        })
        .eq("status", "active")
        .lt("expires_at", new Date().toISOString());
    if (error) {
        console.error("Active alert cleanup error:", error.message);
    }
    return !error;
}
async function upsertAirspaceStatus(status) {
    const payload = {
        region: cleanDisplayText(status.region, 120) || "Airspace region",
        country_code: status.country_code || "",
        status: status.status || "normal",
        title: cleanDisplayText(status.title, 240) || "Airspace status",
        summary: cleanDisplayText(status.summary, 1200) || "",
        source_name: normalizeSourceName(status.source_name) || "",
        source_url: status.source_url || "",
        fir_code: status.fir_code || "",
        updated_at: new Date().toISOString(),
        expires_at: status.expires_at || null,
        lat: Number.isFinite(status.lat) ? status.lat : null,
        lon: Number.isFinite(status.lon) ? status.lon : null
    };
    const { error } = await supabase
        .from("airspace_status")
        .upsert(payload, { onConflict: "region" });
    if (error) {
        console.error("Airspace status upsert error:", error.message);
    }
}
async function eventExists(dedupeKey) {
    const { data, error } = await supabase
        .from("events")
        .select("id")
        .eq("dedupe_key", dedupeKey)
        .limit(1);
    if (error) {
        console.error("Lookup error:", error.message);
        return false;
    }
    return Array.isArray(data) && data.length > 0;
}
async function getWorkerState(stateKey) {
    const { data, error } = await supabase
        .from("worker_state")
        .select("state_key,last_message_id")
        .eq("state_key", stateKey)
        .maybeSingle();
    if (error) {
        console.error("Worker state read error:", error.message);
        return null;
    }
    return data || null;
}
async function setWorkerState(stateKey, lastMessageId) {
    const { error } = await supabase
        .from("worker_state")
        .upsert(
            {
                state_key: stateKey,
                last_message_id: Number(lastMessageId) || 0,
                updated_at: new Date().toISOString()
            },
            { onConflict: "state_key" }
        );
    if (error) {
        console.error("Worker state write error:", error.message);
    }
}
async function similarEventExists(event) {
    if (!Number.isFinite(event.lat) || !Number.isFinite(event.lon)) return false;
    const eventTime = new Date(event.occurred_at).getTime();
    if (!Number.isFinite(eventTime)) return false;
    const fromTime = new Date(eventTime - 60 * 60 * 1000).toISOString(); // 1 hr
    const toTime = new Date(eventTime + 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase
        .from("events")
        .select("id, title, lat, lon")
        .gte("occurred_at", fromTime)
        .lte("occurred_at", toTime)
        .limit(50);
    if (error) {
        console.error("Similarity lookup error:", error.message);
        return false;
    }
    for (const row of data || []) {
        const latDiff = Math.abs(Number(row.lat) - Number(event.lat));
        const lonDiff = Math.abs(Number(row.lon) - Number(event.lon));
        const sameArea = latDiff < 0.3 && lonDiff < 0.3;
        const titleA = (row.title || "").toLowerCase();
        const titleB = (event.title || "").toLowerCase();
        const sameTitle =
            titleA.includes(titleB.slice(0, 20)) ||
            titleB.includes(titleA.slice(0, 20));
        if (sameArea && sameTitle) {
            return true;
        }
    }
    return false;
}
async function findSimilarEvent(event) {
    if (!Number.isFinite(event.lat) || !Number.isFinite(event.lon)) return null;
    const eventTime = new Date(event.occurred_at).getTime();
    if (!Number.isFinite(eventTime)) return null;
    const fromTime = new Date(eventTime - 6 * 60 * 60 * 1000).toISOString();
    const toTime = new Date(eventTime + 6 * 60 * 60 * 1000).toISOString();
    let similarityQuery = supabase
        .from("events")
        .select("*")
        .gte("occurred_at", fromTime)
        .lte("occurred_at", toTime);
    const conflict = isConflictIntelligenceEvent(event);
    if (conflict) similarityQuery = similarityQuery.or(CONFLICT_EVENT_LOOKUP_FILTER);
    const { data, error } = await similarityQuery.limit(20);
    if (error) {
        console.error("Find similar error:", error.message);
        return null;
    }
    const incomingFingerprint = readEventQuality(event).event_fingerprint || makeEventFingerprint(event);
    for (const row of data || []) {
        const existingFingerprint = readEventQuality(row).event_fingerprint || makeEventFingerprint(row);
        if (incomingFingerprint && existingFingerprint === incomingFingerprint &&
            (!conflict || haveMatchingConflictEvidence(row, event))) return row;
    }
    return null;
}
async function findOrCreateCluster(event) {
    const lat = Number(event?.lat);
    const lon = Number(event?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const { data, error } = await supabase
        .from("event_clusters")
        .select("id, lat, lon, event_count")
        .limit(50);
    if (error) {
        console.error("Cluster fetch error:", error.message);
        return null;
    }
    for (const cluster of data || []) {
        const latDiff = Math.abs(Number(cluster.lat) - lat);
        const lonDiff = Math.abs(Number(cluster.lon) - lon);
        if (latDiff < 0.5 && lonDiff < 0.5) {
            const nextCount = Math.max(1, Number(cluster.event_count || 1)) + 1;
            const { data: updatedCluster, error: updateError } = await supabase
                .from("event_clusters")
                .update({
                    event_count: nextCount,
                    updated_at: new Date().toISOString(),
                })
                .eq("id", cluster.id)
                .select()
                .single();
            if (updateError) {
                console.error("Cluster update error:", updateError.message);
                return cluster;
            }
            return updatedCluster;
        }
    }
    const { data: newCluster, error: createError } = await supabase
        .from("event_clusters")
        .insert([
            {
                lat,
                lon,
                event_count: 1,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            }
        ])
        .select()
        .single();
    if (createError) {
        console.error("Cluster create error:", createError.message);
        return null;
    }
    return newCluster;
}
async function insertEventIfValid(event, result) {
    const conflictReport = ["news", "osint", "conflict", "reddit", "strike"].includes(event?.report_type) &&
        (!event.metadata?.intelligence_pipeline || event.metadata.intelligence_pipeline === "conflict") &&
        shouldPromoteToOperationalEvent(event) && isMilitaryRelevantEvent(event);
    if (conflictReport) {
        if (!isActiveConflictItem(event)) return false;
        event = {
            ...event,
            metadata: {
                ...event.metadata,
                intelligence_pipeline: "conflict",
                timeline: event.metadata?.timeline || {
                    occurred_at: event.occurred_at,
                    published_at: event.report_type === "conflict" ? null : event.occurred_at,
                    ingested_at: new Date().toISOString(),
                    timestamp_basis: event.report_type === "conflict" ? "source_occurrence" : "source_publication",
                },
            },
        };
    }
    if (isConflictIntelligenceEvent(event) && !isActiveConflictItem(event)) return false;
    event = normalizeEventRowForStorage(event);
    if (!event) return false;
    if (!shouldPromoteToOperationalEvent(event)) return false;
    const sourceConfig = await getSourceConfig(event.feed_name || event.source_name);
    if (sourceConfig) {
        if (sourceConfig.enabled === false) return false;
        if (sourceConfig.promotion_mode === "restricted") return false;
    }
    if ((event.title || "").length < 10) return false;
    if (!event.summary || event.summary.length < 15) return false;
    if (isGarbageEvent(event)) return false;
    if (!isMilitaryRelevantEvent(event)) return false;
    const isConflict = isConflictIntelligenceEvent(event);
    const exists = !isConflict && await eventExists(event.dedupe_key);
    if (exists) {
        if (result) result.duplicate = true;
        return false;
    }
    event.priority_score = derivePriorityScore(event);
    if (!Number.isFinite(event.confidence)) {
        event.confidence = deriveConfidence(event);
    }
    if (
        sourceConfig &&
        Number.isFinite(Number(sourceConfig.default_confidence)) &&
        !Array.isArray(readEventQuality(event).source_provenance)
    ) {
        event.confidence = Number(sourceConfig.default_confidence);
    }
    if (typeof deriveEventStatus === "function") {
        event.status = deriveEventStatus(event);
    }
    const existing = isConflict ? await findConflictEvent(event, supabase) : await findSimilarEvent(event);
    if (existing) {
        const update = isConflict ? promotionUpdate(existing, event) : applyEscalation(existing, event);
        if (!update) {
            if (result) result.duplicate = true;
            return false;
        }
        const { data: saved, error } = await supabase
            .from("events")
            .update(update)
            .eq("id", existing.id)
            .select("id")
            .maybeSingle();
        if (error || !saved) throw new Error("Database event merge failed");
        // 🔥 ESCALATION ALERT
        if (update.status === "verified" || update.confidence >= 85) {
            await upsertActiveAlert({
                alert_key: existing.id,
                category: "escalation",
                region: cleanDisplayText(event.location_label, 120) || "Event area",
                title: existing.title || event.title,
                summary: event.summary,
                source_name: event.source_name,
                source_url: event.source_url,
                started_at: existing.occurred_at,
                ...(conflictEscalationLifetime({ ...existing, ...update }) || {})
            });
        }
        console.log("Merged+Escalated:", existing.title);
        return true;
    }
    return insertEvent(event, result?.rawEvidence);
}
async function pruneStaleData() {
    const now = new Date();
    // Keep the same seven-day working history used by the general map event pipeline.
    const maintenance = await supabase.rpc("stratops_prune_working_history");
    if (maintenance.error) console.warn("[prune] Protected event/raw cleanup unavailable; install the reviewed maintenance SQL. Unsafe deletes skipped.");
    else console.log("[prune] Protected working history:", JSON.stringify(maintenance.data));
    // Aircraft tracks older than 72 hours
    const aircraftCutoff = new Date(now.getTime() - 72 * 60 * 60 * 1000).toISOString();
    const { error: aircraftError } = await supabase
        .from("aircraft_tracks_log")
        .delete()
        .lt("last_seen_at", aircraftCutoff);
    if (aircraftError) console.error("Aircraft prune error:", aircraftError.message);
    else console.log("[prune] Aircraft tracks older than 72 hours removed");
    // Preserve source material for the full map working window.
    // Raw rows with surviving attribution/report dependencies are handled by the RPC above.
    // Event clusters older than 7 days
    const clusterCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { error: clusterError } = await supabase
        .from("event_clusters")
        .delete()
        .lt("updated_at", clusterCutoff);
    if (clusterError) console.error("Cluster prune error:", clusterError.message);
    else console.log("[prune] Old event clusters removed");
    return !maintenance.error && !aircraftError && !clusterError;
}
/* ----------------------------------------
 * ACLED
 * -------------------------------------- */
async function getAcledToken() {
    const response = await axios.post(
        "https://acleddata.com/oauth/token",
        new URLSearchParams({
            username: process.env.ACLED_EMAIL || "",
            password: process.env.ACLED_PASSWORD || "",
            grant_type: "password",
            client_id: "acled"
        }).toString(),
        {
            headers: {
                "Content-Type": "application/x-www-form-urlencoded"
            },
            timeout: 20000
        }
    );
    if (!response.data?.access_token) {
        throw new Error("ACLED token not received");
    }
    return response.data.access_token;
}
async function fetchAcledEvents() {
    const token = await getAcledToken();
    const response = await axios.get("https://api.acleddata.com/acled/read", {
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json"
        },
        params: { limit: 50 },
        timeout: 20000
    });
    return response.data;
}
function normalizeAcledEvent(item, feed) {
    const hasCoordinates = isValidCoordinate(item.latitude, item.longitude);
    return {
        category: feed.category || "conflict",
        title: item.event_type || "ACLED event",
        summary: item.sub_event_type || item.notes || "ACLED conflict event",
        source_name: "ACLED",
        source_url: "https://acleddata.com",
        occurred_at: earliestConflictDate(item.event_date),
        lat: hasCoordinates ? Number(item.latitude) : null,
        lon: hasCoordinates ? Number(item.longitude) : null,
        location_label: [item.location, item.admin1, item.country].filter(Boolean).join(", ") || null,
        metadata: { reported_incident: { role: 'affected_site', country: item.country,
            place: [item.location, item.admin1, item.country].filter(Boolean).join(", ") || null } },
        confidence: 75,
        actor_side: "unknown",
        target_side: "unknown",
        weapon_type: "unknown",
        target_type: "unknown",
        impact_type: "unknown",
        report_type: "conflict",
        severity: "medium",
        country_code: lookupLocalCountry(item.country)?.alpha2 || item.iso || "",
        tags: ["acled"],
        airspace_status: "unknown",
        cyber_status: "unknown",
        fir_code: "",
        dedupe_key: [
            "ACLED",
            item.event_id_cnty || "",
            item.event_date || "",
            item.latitude || "",
            item.longitude || ""
        ].join("|")
    };
}
/* ----------------------------------------
 * UCDP
 * -------------------------------------- */
function normalizeUcdpEvent(item, feed) {
    const hasCoordinates = isValidCoordinate(item.latitude, item.longitude);
    const lat = hasCoordinates ? Number(item.latitude) : null;
    const lon = hasCoordinates ? Number(item.longitude) : null;
    const country = String(item.country || "");
    const region = String(item.region || "");
    const dyad = String(item.dyad_name || "");
    const conflict = String(item.conflict_name || "");
    const deaths = Number(item.best || 0);
    let severity = "low";
    if (deaths >= 25) severity = "critical";
    else if (deaths >= 10) severity = "high";
    else if (deaths >= 1) severity = "medium";
    let category = "strike";
    const text = `${dyad} ${conflict}`.toLowerCase();
    if (text.includes("air") || text.includes("drone") || text.includes("missile")) category = "strike";
    else if (text.includes("naval") || text.includes("sea")) category = "military";
    else if (text.includes("cyber")) category = "cyber";
    // Extract sides
    const sides = dyad.split(" - ");
    const actorSide = sides[0] || "unknown";
    const targetSide = sides[1] || "unknown";
    return {
        category,
        title: `${conflict || "Armed conflict"} — ${country}`,
        summary: normalizeText(
            `${dyad}. Conflict: ${conflict}. ` +
            `Region: ${region}. ` +
            `${deaths > 0 ? `Estimated casualties: ${deaths}.` : ""}`
        ).slice(0, 1500),
        source_name: "UCDP",
        source_url: "https://ucdp.uu.se/",
        occurred_at: earliestConflictDate(item.date_start || item.date_end),
        lat,
        lon,
        location_label: [item.where_prec === 1 ? item.where_description : "", country]
            .filter(Boolean).join(", ") || null,
        metadata: { reported_incident: { role: 'affected_site', country,
            place: Number(item.where_prec) === 1 ? item.where_description : null } },
        confidence: 78,
        actor_side: actorSide,
        target_side: targetSide,
        weapon_type: text.includes("air") ? "air strike" :
            text.includes("drone") ? "drone" :
                text.includes("artillery") ? "artillery" :
                    text.includes("missile") ? "missile" : "unknown",
        target_type: "unknown",
        impact_type: deaths > 0 ? "lethal" : "unknown",
        report_type: "conflict",
        severity,
        country_code: lookupLocalCountry(country)?.alpha2 || item.country_id || "",
        tags: uniqueTags(["ucdp", "conflict", country.toLowerCase()]),
        airspace_status: "unknown",
        cyber_status: "unknown",
        fir_code: "",
        dedupe_key: [
            "UCDP",
            item.id || "",
            item.date_start || "",
            lat,
            lon
        ].join("|")
    };
}
async function processUcdpFeed(feed) {
    try {
        // Token is required since April 2025 — stored in .env.production as UCDP_ACCESS_TOKEN
        // Header name per UCDP docs: x-ucdp-access-token
        const token = process.env.UCDP_ACCESS_TOKEN?.trim();
        if (!token) {
            return { ok: false, error: Object.assign(new Error("UCDP access token is not configured"), {
                code: "SOURCE_NOT_CONFIGURED",
            }) };
        }
        // Build URL from feed config — sources.json already points to v25.1
        // Add pagesize=100 if not already in URL, and support pagination
        const baseUrl = feed.url.includes("pagesize") ? feed.url : `${feed.url}&pagesize=100`;
        let allItems = [];
        let page = 1;
        const MAX_PAGES = 3; // max 300 events per cycle — stay well inside 5k/day quota
        while (page <= MAX_PAGES) {
            const url = `${baseUrl}&page=${page}`;
            const response = await axios.get(url, {
                timeout: 20000,
                headers: {
                    "x-ucdp-access-token": token,
                    "User-Agent": "warzone-worker/1.0",
                    "Accept": "application/json"
                }
            });
            if (!Array.isArray(response.data?.Result)) throw new Error("Invalid UCDP JSON event list");
            const items = response.data.Result;
            if (!items.length) break; // no more pages
            allItems = allItems.concat(items);
            console.log(`[UCDP] Page ${page}: ${items.length} events (total so far: ${allItems.length})`);
            // If fewer than pagesize returned, we've hit the last page
            if (items.length < 100) break;
            page++;
        }
        console.log(`[UCDP] Total fetched: ${allItems.length} events`);
        for (const item of allItems) {
            const event = normalizeUcdpEvent(item, feed);
            if (!event) continue;
            await insertEventIfValid(event);
        }
        return { fetchedCount: allItems.length };
    } catch (error) {
        const status = error.response?.status;
        if (status === 401 || status === 403) {
            console.error("[UCDP] Auth failed — check UCDP_ACCESS_TOKEN in .env.production. Status:", status);
        } else {
            console.error("[UCDP] Feed error:", status || error.message);
        }
        throw error;
    }
}
/* ----------------------------------------
 * RSS Military Feed Parser
 * No new npm dependency — uses axios (already imported) +
 * lightweight regex XML extraction. Parses standard RSS 2.0
 * and Atom feeds. Every item is filtered through HARD_MILITARY_TERMS
 * before being saved — zero civilian noise gets through.
 * -------------------------------------- */
// Extract text content between an XML tag
function rssTag(xml, tag) {
    const m = xml.match(new RegExp(`<${tag}(?=[\\s>])[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, "i"));
    return (m?.[1] || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
}
function rssAttr(xml, tag, attr) {
    const re = new RegExp(`<${tag}\\b([^>]*)>`, "i");
    const tagMatch = String(xml || "").match(re);
    if (!tagMatch) return "";
    const attrMatch = tagMatch[1].match(new RegExp(`\\s${attr}\\s*=\\s*(["'])(.*?)\\1`, "i"));
    return attrMatch ? attrMatch[2].trim() : "";
}

function rssArticleUrl(item) {
    const articleUrl = (value) => {
        try {
            const url = new URL(String(value || "").replace(/&amp;/g, "&"));
            return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
        } catch { return ""; }
    };
    for (const [tag] of item.matchAll(/<link\b[^>]*>/gi)) {
        const rel = rssAttr(tag, "link", "rel");
        if (rel && rel !== "alternate") continue;
        const href = articleUrl(rssAttr(tag, "link", "href"));
        if (href) return href;
    }
    return articleUrl(rssTag(item, "link")) || articleUrl(rssTag(item, "id"));
}
// Extract all <item> or <entry> blocks from RSS/Atom XML
function rssItems(xml) {
    const tag = /<entry[\s>]/.test(xml) ? "entry" : "item";
    const re = new RegExp(`<${tag}[\\s>]([\\s\\S]*?)<\\/${tag}>`, "gi");
    const items = [];
    let m;
    while ((m = re.exec(xml)) !== null) items.push(m[1]);
    return items;
}
// Check if text passes the military filter
function passesMilitaryFilter(text) {
    const lower = String(text || "").toLowerCase();
    return HARD_MILITARY_TERMS.some(term => lower.includes(term));
}
const INTEL_WIRE_ONLY_NEWS_RE = /\b(contract|contract award|procurement|acquisition|arms deal|arms sale|arms sales|foreign military sale|foreign military sales|fms|budget|funding|lawmakers|approved sale|purchase|order|program|prototype|production|manufacturing|shipbuilding|industry|startup)\b/i;
const OPERATIONAL_EVENT_SIGNAL_RE = /\b(airstrike|air strike|missile strike|drone strike|strike|strikes|struck|attack|attacks|attacked|shelling|artillery|bombardment|explosion|explosions|exploded|explodes|blast|blasts|detonation|detonated|launched|launches|fired|fires|intercepted|interception|shot down|shoots down|downed|crash|crashed|hit|hits|impact|killed|wounded|casualties|clash|clashes|fighting|combat|offensive|incursion|raid|raids|troop movement|deployed|deployment|convoy|patrol|sortie|scramble|air raid|siren|red alert|take shelter|notam|airspace closed|airspace restricted|closure|restriction|blockade|seized|spotted|detected|cyberattack|cyber attack|outage|disrupted|disruption|ransomware|malware|power grid attack|infrastructure attack)\b/i;
const LIVE_HAPPENING_SIGNAL_RE = /\b(airstrike|air strike|missile strike|drone strike|strikes|struck|attacks|attacked|shelling|bombardment|explosion|explosions|exploded|explodes|blast|blasts|detonation|detonated|launched|launches|fired|fires|intercepted|interception|shot down|shoots down|downed|crash|crashed|hit|hits|impact|killed|wounded|casualties|clash|clashes|fighting|combat|offensive|incursion|raid|raids|air raid|siren|red alert|take shelter|notam|airspace closed|airspace restricted|closure|restriction|blockade|seized|cyberattack|cyber attack|outage|disrupted|disruption|ransomware|malware|power grid attack|infrastructure attack)\b/i;
const OPERATIONAL_REPORT_TYPES = new Set([
    "flight_tracking",
    "siren_alert",
    "notam",
    "airspace_status",
    "thermal_anomaly",
    "seismic",
    "cyber",
    "network",
    "internet_outage",
    "network_blocking",
    "conflict"
]);
function getEventOperationalText(event = {}) {
    return [
        event.title,
        event.summary,
        event.description,
        event.weapon_type,
        event.target_type,
        event.impact_type,
        event.report_type,
        Array.isArray(event.tags) ? event.tags.join(" ") : event.tags,
        event.source_name
    ].filter(Boolean).join(" ");
}
function hasOperationalEventSignal(text = "") {
    return OPERATIONAL_EVENT_SIGNAL_RE.test(String(text || ""));
}
function isIntelWireOnlyNewsText(text = "") {
    const value = String(text || "");
    return INTEL_WIRE_ONLY_NEWS_RE.test(value) && !LIVE_HAPPENING_SIGNAL_RE.test(value);
}
function isNewsLikeEvent(event = {}) {
    const reportType = String(event.report_type || "").toLowerCase();
    const sourceName = String(event.source_name || "").toLowerCase();
    const tags = Array.isArray(event.tags)
        ? event.tags.map((tag) => String(tag || "").toLowerCase())
        : String(event.tags || "").toLowerCase().split(/[,\s]+/).filter(Boolean);
    return (
        ["news", "signal", "osint", "reddit"].includes(reportType) ||
        sourceName.includes("gdelt") ||
        tags.includes("rss") ||
        tags.includes("gdelt")
    );
}
function shouldPromoteToOperationalEvent(event = {}) {
    if (event.metadata?.cyber_relevance?.verdict === 'relevant') return true;
    const reportType = String(event.report_type || "").toLowerCase();
    if (OPERATIONAL_REPORT_TYPES.has(reportType)) return true;
    if (isNewsLikeEvent(event)) return classifyConflictReport(event, getEventNarrativeText(event)).eventEligible;
    const text = getEventOperationalText(event);
    if (isIntelWireOnlyNewsText(text)) return false;
    return true;
}
function deriveAirspaceStatusFromText(text = "") {
    const t = String(text || "").toLowerCase();
    if (/(prohibited|airspace closed|airport closed|airport shutdown|flight ban|no-fly zone|closure)/i.test(t)) {
        return "closed";
    }
    if (/(airspace|notam|restricted|restriction|danger area|temporary flight restriction|tfr|flights diverted|flight diversion|aviation warning)/i.test(t)) {
        return "restricted";
    }
    return "unknown";
}
function deriveCyberStatusFromText(text = "") {
    const t = String(text || "").toLowerCase();
    if (/(communications blackout|country-wide|countrywide|nationwide|critical infrastructure|major outage)/i.test(t)) {
        return "critical";
    }
    if (/(internet outage|network outage|telecom outage|blocking|blocked|shutdown|censorship|disruption|ransomware|malware|ddos|cyberattack|cyber attack)/i.test(t)) {
        return "elevated";
    }
    return "unknown";
}
// Map RSS category/feed name to event category
function rssCategory(feedCategory, text) {
    const t = String(text || "").toLowerCase();
    if (feedCategory) return feedCategory;
    if (t.includes("cyber") || t.includes("hack")) return "cyber";
    if (deriveAirspaceStatusFromText(t) !== "unknown") return "airspace";
    if (t.includes("naval") || t.includes("ship") || t.includes("fleet")) return "military";
    return "strike";
}
// Map severity from text signals
function rssSeverity(text) {
    const t = String(text || "").toLowerCase();
    if (/ballistic|hypersonic|nuclear|icbm|carrier strike/.test(t)) return "critical";
    if (/missile strike|airstrike|air strike|killed|casualties|destroyed/.test(t)) return "high";
    if (/drone|uav|artillery|shelling|rocket/.test(t)) return "medium";
    return "low";
}
// Normalize an RSS item into an event object
async function normalizeRssItem(item, feed) {
    const title = rssTag(item, "title") || rssTag(item, "summary") || "";
    const summary = rssTag(item, "description") || rssTag(item, "content") || rssTag(item, "content:encoded") || rssTag(item, "summary") || "";
    const link = rssArticleUrl(item);
    const publishedAt = ["pubDate", "published", "dc:date"]
        .map(tag => parseAbsolutePublicationDate(rssTag(item, tag))).find(Boolean) || null;
    const fullText = `${title} ${summary}`;
    const cyber = classifyCyberRelevance({ title, summary, category: feed.category });
    if (cyber.cyber ? cyber.verdict !== 'relevant' :
        !passesMilitaryFilter(fullText) || !hasOperationalEventSignal(fullText) || isIntelWireOnlyNewsText(fullText)) return null;
    const cleanTitle = normalizeText(title).slice(0, 240);
    const cleanSummary = normalizeText(summary).slice(0, 1500);
    if (!cleanTitle) return null;
    const category = cyber.cyber ? 'cyber' : rssCategory(feed.category, fullText);
    const severity = rssSeverity(fullText);
    const airspaceStatus = category === "airspace"
        ? deriveAirspaceStatusFromText(fullText)
        : "unknown";
    const cyberStatus = category === "cyber"
        ? deriveCyberStatusFromText(fullText)
        : "unknown";
    const resolvedLocation = feed.geocode === true
        ? await resolveLocationFromText(`${cleanTitle} ${cleanSummary.slice(0, 500)}`, { requireBBox: false, conflictIntelligence: true })
        : resolveEventLocation({ title: cleanTitle, summary: cleanSummary }, { conflictIntelligence: true });
    const mapEligible = resolvedLocation?.mapEligible === true;
    const imageUrl =
        rssAttr(item, "media:thumbnail", "url") ||
        rssAttr(item, "media:content", "url") ||
        rssAttr(item, "enclosure", "url") ||
        "";
    // Generate a stable dedupe key from source + title hash
    const dedupeKey = [
        "RSS",
        feed.source_name || feed.name || "rss",
        cleanTitle.slice(0, 80).toLowerCase().replace(/\s+/g, "_")
    ].join("|");
    return {
        category,
        severity,
        title: cleanTitle,
        summary: cleanSummary,
        source_name: feed.source_name || feed.name || "RSS",
        source_url: link || feed.url || "",
        occurred_at: publishedAt,
        lat: mapEligible ? Number(resolvedLocation.lat) : null,
        lon: mapEligible ? Number(resolvedLocation.lon) : null,
        location_label: resolvedLocation?.label || null,
        confidence: 55,
        weapon_type: "",
        target_type: "unknown",
        impact_type: "unknown",
        report_type: "news",
        country_code: lookupLocalCountry(resolvedLocation?.country)?.alpha2 || "",
        airspace_status: airspaceStatus,
        cyber_status: cyberStatus,
        fir_code: "",
        tags: uniqueTags(["rss", ...(feed.tags || [])]),
        metadata: {
            ...buildWorkerLocationMetadata(resolvedLocation || {}, {
                country: feed.source_country || feed.publisher_country || feed.country_code || null,
                region: feed.source_region || feed.region || null
            }),
            image_url: /\.(jpe?g|png|gif|webp|avif)(?:\?|#|$)/i.test(imageUrl) ? imageUrl : "",
            media_url: imageUrl
        },
        dedupe_key: dedupeKey,
    };
}
async function downloadGeneralRss(feed, progress) {
    const response = await axios.get(feed.url, {
        timeout: 18000,
        headers: {
            "User-Agent": "Mozilla/5.0 (compatible; StratOpsWorker/1.0; +https://app.stratops.space)",
            "Accept": "application/rss+xml, application/xml, application/atom+xml, text/xml, */*",
            "Cache-Control": "no-cache"
        },
        responseType: "text"
    });
    progress.downloadedAt = new Date().toISOString();
    progress.download = "fetched";
    progress.stage = "parse";
    const contentType = String(response.headers?.["content-type"] || "").toLowerCase();
    if (contentType.includes("text/html")) throw new Error("RSS endpoint returned HTML instead of XML");
    const xml = typeof response.data === "string" ? response.data : String(response.data);
    if (!/<(?:rss|feed|rdf:RDF)(?=[\s>])/i.test(xml)) throw new Error("RSS feed not recognized");
    return xml;
}
async function processRssFeed(feed, progress) {
    progress.stage = "download";
    const { xml, reused } = await readSharedRss(feed.url, () => downloadGeneralRss(feed, progress));
    if (reused) progress.download = "shared";
    progress.stage = "parse";
    const items = rssItems(xml);
    console.log(`[RSS] ${feed.name}: ${items.length} items fetched`);
    let saved = 0;
    let accepted = 0;
    let duplicates = 0;
    for (const item of items.slice(0, 30)) {
        progress.stage = "normalize";
        const event = await normalizeRssItem(item, feed);
        if (!event) continue;
        accepted++;
        progress.stage = "storage";
        if (!event.occurred_at) {
            const raw = await saveRawItem({
                source_name: event.source_name,
                source_type: "rss",
                parser: "rss",
                external_id: event.dedupe_key,
                url: event.source_url,
                title: event.title,
                text: event.summary,
                payload: attachLocationToRawPayload(item, event.metadata || {}, {
                    country: feed.source_country || feed.publisher_country || null,
                    region: feed.source_region || feed.region || null
                }),
                published_at: event.occurred_at,
                location_hint: event.location_label,
                requireStorage: true
            });
            if (raw?.deduplicated) duplicates++;
            else if (raw?.id) saved++;
            continue;
        }
        const disposition = {};
        if (await insertEventIfValid(event, disposition)) saved++;
        else if (disposition.duplicate) duplicates++;
    }
    console.log(`[RSS] ${feed.name}: ${saved} military items saved`);
    return { reused, fetchedCount: items.length, parsedCount: items.length, evaluatedCount: Math.min(30, items.length),
        acceptedCount: accepted, storedCount: saved, duplicateCount: duplicates, rejectedCount: Math.min(30, items.length) - accepted };
}
async function processNotamFeed(feed) {
    // Fetches active NOTAMs relevant to military/conflict zones.
    // Preferred path: SkyLink NOTAM API when a RapidAPI key is available.
    // Fallback path: FAA Digital NOTAM Service when FAA client credentials exist.
    const MILITARY_NOTAM_KEYWORDS = [
        "restricted", "prohibited", "danger area",
        "military", "air defense", "weapons",
        "missile", "rocket", "drone", "uav",
        "temporary flight restriction", "tfr",
        "combat", "warzone", "conflict",
        "interception", "scramble"
    ];
    const SKYLINK_DEFAULT_AIRPORTS = {
        Iran: { icao: "OIIE", label: "Tehran Imam Khomeini", lat: 35.4161, lon: 51.1522 },
        Israel: { icao: "LLBG", label: "Tel Aviv Ben Gurion", lat: 32.0114, lon: 34.8867 },
        Lebanon: { icao: "OLBA", label: "Beirut Rafic Hariri", lat: 33.8209, lon: 35.4884 },
        Syria: { icao: "OSDI", label: "Damascus International", lat: 33.4115, lon: 36.5156 },
        Iraq: { icao: "ORBI", label: "Baghdad International", lat: 33.2625, lon: 44.2346 },
        Yemen: { icao: "OYAA", label: "Aden International", lat: 12.8295, lon: 45.0288 },
        Jordan: { icao: "OJAI", label: "Amman Queen Alia", lat: 31.7226, lon: 35.9932 },
        Egypt: { icao: "HECA", label: "Cairo International", lat: 30.1219, lon: 31.4056 },
        SaudiArabia: { icao: "OERK", label: "Riyadh King Khalid", lat: 24.9576, lon: 46.6988 },
        Qatar: { icao: "OTHH", label: "Doha Hamad", lat: 25.2731, lon: 51.6081 },
        Bahrain: { icao: "OBBI", label: "Bahrain International", lat: 26.2708, lon: 50.6336 },
        UAE: { icao: "OMDB", label: "Dubai International", lat: 25.2532, lon: 55.3657 },
    };
    function buildSkyLinkAirportTargets() {
        const explicit = String(process.env.SKYLINK_NOTAM_AIRPORTS || "")
            .split(",")
            .map((value) => value.trim().toUpperCase())
            .filter(Boolean);
        if (explicit.length) {
            return explicit.map((icao) => ({ icao, label: icao, lat: null, lon: null }));
        }
        return TRACKED_AIRSPACE_COUNTRIES
            .map((country) => SKYLINK_DEFAULT_AIRPORTS[String(country || "").replace(/\s+/g, "")] || SKYLINK_DEFAULT_AIRPORTS[country])
            .filter(Boolean);
    }
    async function processSkyLinkNotams() {
        const apiKey = process.env.SKYLINK_RAPIDAPI_KEY || "";
        if (!apiKey) return false;
        const airports = buildSkyLinkAirportTargets();
        if (!airports.length) return false;
        for (const airport of airports) {
            try {
                const response = await axios.get(`https://skylink-api.p.rapidapi.com/v3/notams/${airport.icao}`, {
                    timeout: 20000,
                    headers: {
                        "x-rapidapi-key": apiKey,
                        "x-rapidapi-host": "skylink-api.p.rapidapi.com",
                        "User-Agent": "warzone-worker/1.0",
                        "Accept": "application/json",
                    }
                });
                const items = Array.isArray(response.data?.notams) ? response.data.notams : [];
                for (const item of items) {
                    const bodyText = normalizeText(item?.body || "");
                    const text = bodyText.toLowerCase();
                    if (!MILITARY_NOTAM_KEYWORDS.some((kw) => text.includes(kw))) continue;
                    let status = "restricted";
                    if (text.includes("prohibited") || text.includes("closed") || text.includes("closure")) status = "closed";
                    const title = `NOTAM ${item?.notam_id || item?.id || airport.icao} — ${(item?.location || airport.label || airport.icao)} ${status.toUpperCase()}`;
                    const lat = Number.isFinite(airport.lat) ? airport.lat : null;
                    const lon = Number.isFinite(airport.lon) ? airport.lon : null;
                    const event = {
                        category: "airspace",
                        title: title.slice(0, 160),
                        summary: bodyText.slice(0, 1500) || "NOTAM update",
                        source_name: "SkyLink NOTAM API",
                        source_url: `https://skylink-api.p.rapidapi.com/v3/notams/${airport.icao}`,
                        occurred_at: normalizeOccurredAt(item?.effective || new Date().toISOString()),
                        lat,
                        lon,
                        location_label: item?.location || airport.label || airport.icao,
                        confidence: 84,
                        actor_side: "unknown",
                        target_side: "unknown",
                        weapon_type: "unknown",
                        target_type: "airspace",
                        impact_type: "infrastructure",
                        report_type: "notam",
                        severity: status === "closed" ? "critical" : "high",
                        country_code: "",
                        tags: uniqueTags(["notam", "airspace", status, airport.icao]),
                        airspace_status: status,
                        cyber_status: "unknown",
                        fir_code: airport.icao,
                        dedupe_key: [
                            "SKYLINK_NOTAM",
                            airport.icao,
                            item?.notam_id || item?.id || "",
                            item?.effective || "",
                        ].join("|")
                    };
                    if (!Number.isFinite(event.lat) || !Number.isFinite(event.lon)) {
                        const geocoded = await geocodeLocation(airport.icao);
                        if (geocoded) {
                            event.lat = geocoded.lat;
                            event.lon = geocoded.lon;
                        }
                    }
                    await insertEventIfValid(event);
                    await upsertAirspaceStatus({
                        region: event.location_label,
                        country_code: "",
                        status,
                        title: event.title,
                        summary: event.summary,
                        source_name: event.source_name,
                        source_url: event.source_url,
                        fir_code: airport.icao,
                        expires_at: normalizeOccurredAt(item?.expiration || item?.expires || null),
                        lat: event.lat,
                        lon: event.lon,
                    });
                }
            } catch (error) {
                console.warn("[NOTAM] SkyLink fetch failed:", airport.icao, error.response?.status || error.message);
            }
        }
        return true;
    }
    if (await processSkyLinkNotams()) {
        return;
    }
    const hasFaaCredentials = Boolean(process.env.FAA_CLIENT_ID && process.env.FAA_CLIENT_SECRET);
    if (!hasFaaCredentials) {
        logWorkerOnce(
            "notam-credentials-missing",
            "[NOTAM] Optional feed disabled: no SkyLink key and FAA client credentials are configured",
            { level: "log", intervalMs: 24 * 60 * 60 * 1000 }
        );
        return;
    }
    // Use FAA Digital NOTAM Service — credentialed REST API
    const NOTAM_API_URL = "https://external-api.faa.gov/notamapi/v1/notams";
    try {
        const response = await axios.get(NOTAM_API_URL, {
            timeout: 20000,
            params: {
                pageSize: 50,
                pageNum: 1,
                notamType: "NOTAM",
            },
            headers: {
                "Accept": "application/json",
                "User-Agent": "warzone-worker/1.0",
                "client_id": process.env.FAA_CLIENT_ID || "",
                "client_secret": process.env.FAA_CLIENT_SECRET || "",
            }
        });
        const items = Array.isArray(response.data?.items)
            ? response.data.items
            : [];
        console.log(`[NOTAM] Fetched ${items.length} NOTAMs`);
        for (const item of items) {
            try {
                const text = String(
                    item?.properties?.coreNOTAMData?.notam?.text ||
                    item?.properties?.coreNOTAMData?.notam?.purpose ||
                    ""
                ).toLowerCase();
                // Only process NOTAMs with military-relevant content
                const isMilitaryNotam = MILITARY_NOTAM_KEYWORDS.some(
                    (kw) => text.includes(kw)
                );
                if (!isMilitaryNotam) continue;
                const location = item?.properties?.coreNOTAMData?.notam?.location || "";
                const notamId = item?.properties?.coreNOTAMData?.notam?.id || "";
                const startDate = item?.properties?.coreNOTAMData?.notam?.effectiveStart;
                const endDate = item?.properties?.coreNOTAMData?.notam?.effectiveEnd;
                // Only the published geometry supplies a point here.
                const coords = item?.geometry?.coordinates;
                let lat = null;
                let lon = null;
                if (Array.isArray(coords) && isValidCoordinate(coords[1], coords[0])) {
                    lon = Number(coords[0]);
                    lat = Number(coords[1]);
                }
                let status = "restricted";
                if (text.includes("prohibited")) status = "closed";
                else if (text.includes("danger")) status = "restricted";
                else if (text.includes("temporary flight restriction") || text.includes("tfr")) status = "restricted";
                const title = `NOTAM ${notamId} — ${location} ${status.toUpperCase()}`;
                const summary = normalizeText(
                    item?.properties?.coreNOTAMData?.notam?.text || "Military NOTAM active"
                ).slice(0, 1500);
                const event = {
                    category: "airspace",
                    title: title.slice(0, 160),
                    summary,
                    source_name: "FAA NOTAM",
                    source_url: "https://notams.aim.faa.gov/",
                    occurred_at: normalizeOccurredAt(startDate),
                    lat,
                    lon,
                    location_label: location || "Unknown",
                    confidence: 85,
                    actor_side: "unknown",
                    target_side: "unknown",
                    weapon_type: "unknown",
                    target_type: "airspace",
                    impact_type: "infrastructure",
                    report_type: "notam",
                    severity: status === "closed" ? "critical" : "high",
                    country_code: "",
                    tags: uniqueTags(["notam", "airspace", status, location]),
                    airspace_status: status,
                    cyber_status: "unknown",
                    fir_code: location,
                    dedupe_key: [
                        "NOTAM",
                        notamId,
                        startDate || "",
                        lat,
                        lon
                    ].join("|")
                };
                await insertEventIfValid(event);
                await upsertAirspaceStatus({
                    region: location || "Unknown",
                    country_code: "",
                    status,
                    title: event.title,
                    summary: event.summary,
                    source_name: "FAA NOTAM",
                    source_url: "https://notams.aim.faa.gov/",
                    fir_code: location,
                    expires_at: normalizeOccurredAt(endDate),
                    lat,
                    lon
                });
            } catch (err) {
                console.error("[NOTAM] Item parse error:", err.message);
            }
        }
    } catch (error) {
        console.warn("[NOTAM] Fetch failed:", error.response?.status || error.message);
    }
}
/* ----------------------------------------
 * GDELT
 * -------------------------------------- */
const paceGdeltRequests = createProviderPacer(5_500);
function parseGdeltTimestamp(value) {
    const text = String(value || "");
    if (!/^\d{8}T\d{6}Z$|^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(text)) return null;
    const stamp = text.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, "$1-$2-$3T$4:$5:$6Z");
    const parsed = Date.parse(stamp);
    if (!Number.isFinite(parsed) || parsed > Date.now()) return null;
    const iso = new Date(parsed).toISOString();
    return iso.slice(0, 19) === stamp.slice(0, 19) ? iso : null;
}
function normalizeGdeltEvent(item, occurredAt) {
    const indexedAt = parseGdeltTimestamp(item.seendate);
    const { lat, lon, label: gdeltLabel } = extractGdeltCoords(item);
    const rawTitle = normalizeText(item.title || "");
    const rawSummary = normalizeText(item.summary || item.description || item.seendate || "");
    if (isFragmentaryFeedSignal(rawTitle) && (!rawSummary || isRawFeedTimestamp(rawSummary))) {
        return null;
    }
    const title = rawTitle || "GDELT event";
    const summary = rawSummary && !isRawFeedTimestamp(rawSummary)
        ? rawSummary
        : title;
    const sourceUrl = item.url || "https://gdeltproject.org";
    const text = `${title} ${summary}`.toLowerCase();
    const hasHardMilitaryTerm = HARD_MILITARY_TERMS.some((term) => text.includes(term));
    const hasFeedKeyword =
        text.includes("military") ||
        text.includes("missile") ||
        text.includes("drone") ||
        text.includes("airspace") ||
        text.includes("naval") ||
        text.includes("fighter") ||
        text.includes("artillery") ||
        text.includes("cyber");

    if (!hasHardMilitaryTerm && !hasFeedKeyword) return null;
    if (!hasOperationalEventSignal(text) || isIntelWireOnlyNewsText(text)) return null;
    let actorSide = "unknown";
    if (text.includes("military") || text.includes("army") || text.includes("air force") || text.includes("navy")) {
        actorSide = "state_actor";
    }
    if (text.includes("militia") || text.includes("rebel") || text.includes("insurgent") || text.includes("proxy")) {
        actorSide = "non_state_actor";
    }
    let weaponType = "unknown";
    if (text.includes("ballistic missile")) weaponType = "ballistic missile";
    else if (text.includes("cruise missile")) weaponType = "cruise missile";
    else if (text.includes("missile")) weaponType = "missile";
    else if (text.includes("drone")) weaponType = "drone";
    else if (text.includes("airstrike") || text.includes("air strike")) weaponType = "air strike";
    else if (text.includes("fighter jet") || text.includes("fighter")) weaponType = "fighter aircraft";
    else if (text.includes("submarine")) weaponType = "submarine";
    else if (text.includes("frigate")) weaponType = "frigate";
    else if (text.includes("destroyer")) weaponType = "destroyer";
    else if (text.includes("naval")) weaponType = "naval platform";
    else if (text.includes("artillery")) weaponType = "artillery";
    else if (text.includes("cyber")) weaponType = "cyber";
    let targetType = "unknown";
    if (text.includes("airport")) targetType = "airport";
    else if (text.includes("airbase") || text.includes("air base")) targetType = "airbase";
    else if (text.includes("base")) targetType = "military facility";
    else if (text.includes("warship") || text.includes("ship") || text.includes("vessel")) targetType = "naval asset";
    else if (text.includes("port")) targetType = "port";
    else if (text.includes("radar")) targetType = "radar site";
    else if (text.includes("city") || text.includes("urban")) targetType = "urban area";
    else if (text.includes("oil") || text.includes("energy")) targetType = "energy infrastructure";
    else if (text.includes("network") || text.includes("system") || text.includes("server")) targetType = "digital infrastructure";
    let severity = "low";
    if (text.includes("multiple explosions") || text.includes("wave of strikes") || text.includes("barrage")) severity = "critical";
    else if (text.includes("massive") || text.includes("major") || text.includes("heavy")) severity = "high";
    else if (
        text.includes("missile") ||
        text.includes("drone") ||
        text.includes("airstrike") ||
        text.includes("air strike") ||
        text.includes("naval") ||
        text.includes("artillery") ||
        text.includes("cyber")
    ) {
        severity = "medium";
    }
    let category = "military";
    const airspaceStatus = deriveAirspaceStatusFromText(text);
    if (
        text.includes("missile") ||
        text.includes("drone") ||
        text.includes("airstrike") ||
        text.includes("air strike") ||
        text.includes("artillery")
    ) {
        category = "strike";
    } else if (airspaceStatus !== "unknown") {
        category = "airspace";
    } else if (text.includes("naval") || text.includes("warship") || text.includes("fleet") || text.includes("frigate") || text.includes("destroyer") || text.includes("submarine")) {
        category = "military";
    } else if (text.includes("fighter jet") || text.includes("sortie") || text.includes("patrol") || text.includes("bomber")) {
        category = "recon";
    } else if (text.includes("cyber") || text.includes("ransomware") || text.includes("vulnerability")) {
        category = "cyber";
    }
    if (category === "airspace") {
        severity = airspaceStatus === "closed" ? "critical" : "high";
    }
    return {
        category,
        title,
        summary,
        source_name: "GDELT",
        source_url: sourceUrl,
        occurred_at: occurredAt,
        metadata: { timeline: { occurred_at: occurredAt, indexed_at: indexedAt, timestamp_basis: "source_occurrence" } },
        lat,
        lon,
        location_label: gdeltLabel || null,
        confidence: 40,
        actor_side: actorSide,
        target_side: "unknown",
        weapon_type: weaponType,
        target_type: category === "airspace" ? "airspace" : targetType,
        impact_type: targetType === "urban area" ? "civilian" : "military",
        report_type: category === "airspace" ? "airspace_status" : "signal",
        severity,
        country_code: "",
        tags: ["gdelt"],
        airspace_status: category === "airspace" ? airspaceStatus : "unknown",
        cyber_status: category === "cyber" ? deriveCyberStatusFromText(text) : "unknown",
        fir_code: "",
        dedupe_key: [
            "GDELT",
            sourceUrl,
            lat || "",
            lon || ""
        ].join("|")
    };
}
/* ----------------------------------------
 * Static seed / events-array
 * -------------------------------------- */
function buildSeedEvent(item, feed) {
    return {
        category: item.category || feed.category || "strike",
        title: item.title || "Activity update",
        summary: item.summary || "",
        source_name: item.source_name || feed.name || null,
        source_url: item.source_url || feed.url,
        occurred_at: normalizeOccurredAt(item.occurred_at),
        lat: Number(item.lat),
        lon: Number(item.lon),
        location_label: item.location_label || null,
        confidence: Number(item.confidence ?? 50),
        actor_side: item.actor_side || "unknown",
        target_side: item.target_side || "unknown",
        weapon_type: item.weapon_type || "unknown",
        target_type: item.target_type || "unknown",
        impact_type: item.impact_type || "unknown",
        report_type: item.report_type || "strike",
        severity: item.severity || "medium",
        country_code: item.country_code || "",
        tags: Array.isArray(item.tags) ? item.tags : [],
        airspace_status: item.airspace_status || "unknown",
        cyber_status: item.cyber_status || "unknown",
        fir_code: item.fir_code || "",
        dedupe_key: makeDedupeKey(item, feed)
    };
}
/* ----------------------------------------
 * Telegram helpers
 * -------------------------------------- */
async function ensureTelegramClient() {
    if (telegramDisabledReason) {
        throw new Error(telegramDisabledReason);
    }
    if (telegramReady && telegramClient) return telegramClient;
    if (telegramInitPromise) return telegramInitPromise;
    if (!TELEGRAM_API_ID || !TELEGRAM_API_HASH || !TELEGRAM_SESSION) {
        throw new Error("Telegram env vars missing: TELEGRAM_API_ID / TELEGRAM_API_HASH / TELEGRAM_SESSION");
    }
    telegramInitPromise = (async () => {
        telegramClient = new TelegramClient(
            new StringSession(TELEGRAM_SESSION),
            TELEGRAM_API_ID,
            TELEGRAM_API_HASH,
            { connectionRetries: 5 }
        );
        try {
            await withWorkerTimeout(
                telegramClient.connect(),
                TELEGRAM_OPERATION_TIMEOUT_MS,
                "Telegram connect"
            );
        } catch (err) {
            if (isTelegramDuplicateAuthError(err)) throw err;
            logWorkerOnce(
                `telegram-connect:${getTelegramErrorMessage(err)}`,
                `[Telegram] connection failed; retrying after backoff: ${getTelegramErrorMessage(err)}`
            );
            try {
                await withWorkerTimeout(telegramClient.disconnect(), 5_000, "Telegram disconnect");
            } catch { }
            await new Promise((r) => setTimeout(r, 3000));
            await withWorkerTimeout(
                telegramClient.connect(),
                TELEGRAM_OPERATION_TIMEOUT_MS,
                "Telegram reconnect"
            );
        }
        const authorized = await withWorkerTimeout(
            telegramClient.isUserAuthorized(),
            TELEGRAM_OPERATION_TIMEOUT_MS,
            "Telegram authorization check"
        );
        if (!authorized) {
            throw new Error("Telegram client is not authorized. Recreate TELEGRAM_SESSION.");
        }
        telegramReady = true;
        console.log("Telegram connected");
        return telegramClient;
    })().catch(async (err) => {
        await disableTelegramClientIfNeeded(err);
        throw err;
    }).finally(() => {
        telegramInitPromise = null;
    });
    return telegramInitPromise;
}
function getTelegramErrorMessage(err) {
    return String(err?.message || err || "").trim();
}
function isTelegramDuplicateAuthError(err) {
    return /AUTH_KEY_DUPLICATED/i.test(getTelegramErrorMessage(err));
}
async function resetTelegramClient() {
    telegramReady = false;
    if (telegramClient) {
        try {
            await telegramClient.disconnect();
        } catch { }
    }
    telegramClient = null;
}
async function disableTelegramClientIfNeeded(err) {
    if (!isTelegramDuplicateAuthError(err)) return false;
    telegramDisabledReason =
        "Telegram session rejected: AUTH_KEY_DUPLICATED. This worker session is already active somewhere else. Regenerate a unique TELEGRAM_SESSION for this worker.";
    if (!telegramDisabledLogged) {
        telegramDisabledLogged = true;
        console.error(telegramDisabledReason);
    }
    await resetTelegramClient();
    return true;
}
function isRelevantTelegramText(text, feed) {
    const lower = normalizeText(text).toLowerCase();
    if (!lower) return false;
    const customKeywords = toArray(feed?.keywords).map((x) => String(x).toLowerCase());
    const allKeywords = [...new Set([...TELEGRAM_RELEVANT_KEYWORDS, ...customKeywords])];
    const hasRelevantKeyword = allKeywords.some((keyword) => lower.includes(keyword));
    if (!hasRelevantKeyword) return false;
    const strongTacticalSignals = [
        "missile",
        "ballistic missile",
        "cruise missile",
        "rocket",
        "drone",
        "uav",
        "shahed",
        "airstrike",
        "air strike",
        "bombardment",
        "shelling",
        "artillery",
        "sirens",
        "siren",
        "air raid",
        "red alert",
        "intercepted",
        "interception",
        "air defense",
        "warship",
        "frigate",
        "destroyer",
        "submarine",
        "fighter jet",
        "f-18",
        "f-35",
        "b-1",
        "b-2",
        "b-52",
        "notam",
        "airspace"
    ];
    const isTactical = strongTacticalSignals.some((keyword) => lower.includes(keyword));
    if (!isTactical) return false;
    const noisePatterns = [
        "opinion",
        "analysis",
        "thread",
        "podcast",
        "interview",
        "editorial",
        "market",
        "geopolitics weekly",
        "subscribe",
        "follow us",
        "breaking news:",
        "live now"
    ];
    if (noisePatterns.some((pattern) => lower.includes(pattern))) {
        return false;
    }
    return true;
}
function getTelegramChannels(feed) {
    const feedChannels = toArray(feed.channels)
        .map(toTelegramChannelKey)
        .filter(Boolean);
    const channels = feedChannels.length ? feedChannels : TELEGRAM_DEFAULT_CHANNELS;
    return [...new Set(channels)];
}
function toXUsernameKey(value = "") {
    return String(value || "")
        .trim()
        .replace(/^@/, "")
        .replace(/^https?:\/\/(?:www\.)?x\.com\//i, "")
        .replace(/^https?:\/\/(?:www\.)?twitter\.com\//i, "")
        .replace(/\/+$/, "")
        .split("/")[0]
        .trim();
}
function getXUsernames(feed = {}) {
    return [...new Set(
        toArray(feed.usernames)
            .map(toXUsernameKey)
            .filter(Boolean)
    )];
}
function makeXStateKey(feed = {}) {
    return `x-search:${sanitizeTag(feed.name || "default")}`;
}
function buildXSearchQuery(feed = {}) {
    if (String(feed.query || "").trim()) {
        return String(feed.query || "").trim();
    }
    const usernames = getXUsernames(feed);
    const keywords = toArray(feed.keywords)
        .map((value) => String(value || "").trim())
        .filter(Boolean);
    const accountClause = usernames.length
        ? (usernames.length === 1
            ? `from:${usernames[0]}`
            : `(${usernames.map((username) => `from:${username}`).join(" OR ")})`)
        : "";
    const keywordClause = keywords.length
        ? `(${keywords.map((keyword) => /\s/.test(keyword) ? `"${keyword}"` : keyword).join(" OR ")})`
        : "";
    return [accountClause, keywordClause, "-is:retweet"]
        .filter(Boolean)
        .join(" ")
        .trim();
}
function extractTelegramText(msg) {
    return String(msg?.message || msg?.rawText || msg?.text || "").trim();
}
function stripTelegramPromotionNoise(value = "") {
    let text = String(value || "");
    const promotionIndex = text.search(/\b(?:rainbet(?:\.com)?|non[-\s]?kyc\s+crypto\s+casino|crypto\s+casino\s*(?:&|and)\s*sportsbook|casino\s*(?:&|and)\s*sportsbook|sportsbook\s+rainbet(?:\.com)?|betting\s+bonus|bonus\s+code|promo\s+code|join\s+our\s+(?:telegram\s+)?channel|subscribe\s+to\s+our\s+(?:telegram\s+)?channel)\b/i);
    if (promotionIndex >= 0) text = text.slice(0, promotionIndex);
    return text.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
function stripTelegramChannelEcho(value = "", channelKey = "") {
    const token = String(channelKey || "").replace(/^@+/, "").trim();
    if (!token) return String(value || "").trim();
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return String(value || "").replace(new RegExp(`(^|[^A-Za-z0-9_])@?${escaped}(?=$|[^A-Za-z0-9_])`, "gi"), "$1").replace(/\s+/g, " ").trim();
}
function trimTelegramAtWordBoundary(value = "", maxLength = 220) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (text.length <= maxLength) return text;
    const clipped = text.slice(0, maxLength + 1);
    const boundary = clipped.lastIndexOf(" ");
    return (boundary >= Math.floor(maxLength * 0.7) ? clipped.slice(0, boundary) : text.slice(0, maxLength)).trim();
}
function detectTelegramCategory(text) {
    const t = text.toLowerCase();
    if (/(missile|ballistic|cruise missile|rocket barrage|rocket launch)/i.test(t)) return "strike";
    if (/(drone|uav|shahed|loitering munition)/i.test(t)) return "strike";
    if (/(air raid|sirens|red alert|warning)/i.test(t)) return "alert";
    if (/(airstrike|air strike|bombardment|raid)/i.test(t)) return "strike";
    if (/(naval|warship|frigate|destroyer|submarine|carrier|fleet)/i.test(t)) return "military";
    if (/(fighter jet|sortie|patrol|recon)/i.test(t)) return "recon";
    if (/(notam|airspace)/i.test(t)) return "airspace";
    if (/(cyber|ransomware|vulnerability|malware)/i.test(t)) return "cyber";
    return "military";
}
function detectTelegramSeverity(text) {
    const t = text.toLowerCase();
    if (/(massive|huge|major|heavy|multiple impacts|barrage|wave of strikes|confirmed hit|critical)/i.test(t)) return "critical";
    if (/(missile|drone|airstrike|air strike|explosion|naval|shelling|artillery)/i.test(t)) return "high";
    if (/(siren|warning|alert|interception|intercepted|notam|airspace|cyber)/i.test(t)) return "medium";
    return "low";
}
function detectTelegramWeaponType(text) {
    const t = text.toLowerCase();
    if (t.includes("ballistic missile")) return "ballistic missile";
    if (t.includes("cruise missile")) return "cruise missile";
    if (t.includes("missile")) return "missile";
    if (t.includes("drone") || t.includes("uav") || t.includes("shahed")) return "drone";
    if (t.includes("airstrike") || t.includes("air strike")) return "air strike";
    if (t.includes("fighter jet") || t.includes("fighter")) return "fighter aircraft";
    if (t.includes("submarine")) return "submarine";
    if (t.includes("frigate")) return "frigate";
    if (t.includes("destroyer")) return "destroyer";
    if (t.includes("artillery")) return "artillery";
    if (t.includes("rocket")) return "rocket";
    if (t.includes("cyber")) return "cyber";
    return "unknown";
}
function detectTelegramTargetType(text) {
    const t = text.toLowerCase();
    if (t.includes("airport")) return "airport";
    if (t.includes("airbase") || t.includes("air base")) return "airbase";
    if (t.includes("base")) return "military facility";
    if (t.includes("warship") || t.includes("ship") || t.includes("vessel")) return "naval asset";
    if (t.includes("port")) return "port";
    if (t.includes("radar")) return "radar site";
    if (t.includes("city") || t.includes("urban") || t.includes("residential")) return "urban area";
    if (t.includes("oil") || t.includes("energy") || t.includes("refinery")) return "energy infrastructure";
    if (t.includes("civilian")) return "civilian area";
    if (t.includes("network") || t.includes("server") || t.includes("system")) return "digital infrastructure";
    return "unknown";
}
function detectTelegramImpactType(targetType) {
    if (targetType === "urban area" || targetType === "civilian area") return "civilian";
    if (
        targetType === "airport" ||
        targetType === "airbase" ||
        targetType === "military facility" ||
        targetType === "naval asset" ||
        targetType === "radar site"
    ) {
        return "military";
    }
    if (targetType === "energy infrastructure" || targetType === "port") return "infrastructure";
    if (targetType === "digital infrastructure") return "digital";
    return "unknown";
}
function detectTelegramActorSide(text) {
    const t = text.toLowerCase();
    if (/(army|military|air force|navy|state media|ministry of defense|defence ministry)/i.test(t)) {
        return "state_actor";
    }
    if (/(militia|proxy|insurgent|rebels|houthis|hezbollah|hamas)/i.test(t)) {
        return "non_state_actor";
    }
    return "unknown";
}
function detectTelegramConfidence(text) {
    const t = text.toLowerCase();
    if (/(confirmed|visual confirmation|footage|video|geolocated)/i.test(t)) return 82;
    if (/(reportedly|reports|unconfirmed|claims)/i.test(t)) return 58;
    return 68;
}
function extractTelegramTags(text, channelKey, extraTags = []) {
    const lower = text.toLowerCase();
    const tags = [...extraTags];
    const keywordTags = [
        "missile",
        "ballistic",
        "cruise-missile",
        "rocket",
        "drone",
        "uav",
        "shahed",
        "airstrike",
        "siren",
        "air-raid",
        "interception",
        "air-defense",
        "naval",
        "frigate",
        "destroyer",
        "submarine",
        "carrier",
        "fleet",
        "fighter-jet",
        "artillery",
        "shelling",
        "explosion",
        "airspace",
        "notam",
        "cyber"
    ];
    for (const tag of keywordTags) {
        const testValue = tag.replace(/-/g, " ");
        if (lower.includes(testValue)) {
            tags.push(tag);
        }
    }
    if (channelKey) {
        tags.push(`telegram-${sanitizeTag(channelKey)}`);
    }
    return uniqueTags(tags);
}
async function normalizeTelegramEvent(msg, feed, channelKey) {
    const rawText = extractTelegramText(msg);
    if (!rawText) return null;
    const cleanedText = stripTelegramChannelEcho(stripTelegramPromotionNoise(rawText), channelKey);
    if (!cleanedText) return null;
    if (!isRelevantTelegramText(cleanedText, feed)) return null;
    const location = await resolveLocationFromText(cleanedText, { requireBBox: false, conflictIntelligence: true }) || {
        lat: null,
        lon: null,
        label: null,
        precision: "UNKNOWN",
        confidence: 0,
        method: "not_found",
        mapEligible: false
    };
    const mapEligible = location.mapEligible === true;
    const normalizedText = normalizeText(cleanedText);
    const category = detectTelegramCategory(cleanedText);
    const severity = detectTelegramSeverity(cleanedText);
    const weaponType = detectTelegramWeaponType(cleanedText);
    const targetType = detectTelegramTargetType(cleanedText);
    const impactType = detectTelegramImpactType(targetType);
    const actorSide = detectTelegramActorSide(cleanedText);
    const confidence = detectTelegramConfidence(cleanedText);
    const firstLine = cleanedText.split("\n").map((line) => line.trim()).find(Boolean) || normalizedText;
    const title = trimTelegramAtWordBoundary(firstLine, 220) || "Telegram OSINT event";
    const summary = trimTelegramAtWordBoundary(normalizedText, 1500);
    return {
        category,
        title,
        summary,
        source_name: cleanSourceName(`Telegram / ${channelKey}`),
        source_url: buildTelegramMessageUrl(channelKey, msg.id),
        occurred_at: earliestConflictDate(msg.date?.toISOString?.()),
        lat: mapEligible ? Number(location.lat) : null,
        lon: mapEligible ? Number(location.lon) : null,
        location_label: location.label || null,
        confidence,
        actor_side: actorSide,
        target_side: "unknown",
        weapon_type: weaponType,
        target_type: targetType,
        impact_type: impactType,
        report_type: "osint",
        severity,
        country_code: "",
        tags: extractTelegramTags(cleanedText, channelKey, toArray(feed.tags)),
        airspace_status: category === "airspace" ? "restricted" : "unknown",
        cyber_status: category === "cyber" ? "elevated" : "unknown",
        fir_code: "",
        metadata: buildWorkerLocationMetadata(location, {
            country: feed.source_country || feed.publisher_country || null,
            region: feed.source_region || feed.region || null
        }),
        dedupe_key: [
            "TELEGRAM",
            channelKey,
            msg.id || "",
            msg.date?.toISOString?.() || ""
        ].join("|")
    };
}
async function processTelegramFeed(feed) {
    let client;
    try {
        client = await ensureTelegramClient();
    } catch (error) {
        if (telegramDisabledReason) {
            return;
        }
        throw error;
    }
    const channels = getTelegramChannels(feed);
    const limit = Number(feed.limit || 25);
    if (!channels.length) {
        console.log("Telegram parser skipped, no channels configured");
        return;
    }
    let successfulChannels = 0;
    let lastChannelError = null;
    for (const rawChannel of channels) {
        const channelKey = toTelegramChannelKey(rawChannel);
        const stateKey = makeTelegramStateKey(channelKey);
        console.log("Fetching Telegram channel:", channelKey);
        let entity;
        try {
            entity = await withWorkerTimeout(
                client.getEntity(rawChannel.startsWith("@") ? rawChannel : channelKey),
                TELEGRAM_OPERATION_TIMEOUT_MS,
                `Telegram entity ${channelKey}`
            );
        } catch (error) {
            if (await disableTelegramClientIfNeeded(error)) return;
            lastChannelError = error;
            logWorkerOnce(
                `telegram-entity:${channelKey}:${getTelegramErrorMessage(error)}`,
                `[Telegram] entity resolve failed source=${channelKey}: ${getTelegramErrorMessage(error)}`
            );
            continue;
        }
        const state = await getWorkerState(stateKey);
        const lastSeenId = Number(state?.last_message_id || 0);
        let newestSeenId = lastSeenId;
        try {
            const messages = await withWorkerTimeout(
                client.getMessages(entity, { limit }),
                TELEGRAM_OPERATION_TIMEOUT_MS,
                `Telegram messages ${channelKey}`
            );
            for (const msg of messages) {
                if (!msg?.id) continue;
                if (msg.id <= lastSeenId) break;
                if (msg.id > newestSeenId) {
                    newestSeenId = msg.id;
                }
                try {
                    const event = await normalizeTelegramEvent(msg, feed, channelKey);
                    if (!event) continue;
                    // ── IsraelWarRoom + tzevaadom: route through siren poller ──
                    const isWarRoom = /IsraelWarRoom/i.test(channelKey);
                    const isTzeva = /tzevaadom/i.test(channelKey);
                    if (isWarRoom || isTzeva) {
                        const rawText = msg.message || msg.text || "";
                        if (await handleIsraelWarRoomMessage(rawText, event)) continue;
                    }
                    let rawEvidence;
                    if (event.lat == null || event.lon == null) {
                        rawEvidence = await saveRawItem({
                            source_name: event.source_name,
                            source_type: "telegram",
                            parser: "telegram",
                            external_id: event.dedupe_key,
                            url: event.source_url,
                            title: event.title,
                            text: event.summary,
                            payload: attachLocationToRawPayload(
                                { channel: channelKey, message_id: msg.id },
                                event.metadata || {},
                                { country: feed.source_country || feed.publisher_country || null, region: feed.source_region || feed.region || null }
                            ),
                            published_at: event.occurred_at,
                            location_hint: event.location_label
                        });
                    }
                    const inserted = await insertEventIfValid(event, { rawEvidence });
                    if (inserted && event.category === "alert") {
                        const alertRegion = cleanDisplayText(event.location_label, 120) || "Alert area";
                        await upsertActiveAlert({
                            alert_key: `siren:${sanitizeTag(alertRegion)}`,
                            category: "alert",
                            region: alertRegion,
                            title: event.title,
                            summary: event.summary,
                            source_name: event.source_name,
                            source_url: event.source_url,
                            started_at: event.occurred_at,
                            expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString()
                        });
                    }
                    if (inserted && event.category === "airspace") {
                        const airspaceRegion = cleanDisplayText(event.location_label, 120) || "Airspace region";
                        await upsertAirspaceStatus({
                            region: airspaceRegion,
                            country_code: event.country_code || "",
                            status: "restricted",
                            title: event.title,
                            summary: event.summary,
                            source_name: event.source_name,
                            source_url: event.source_url,
                            lat: event.lat,
                            lon: event.lon
                        });
                    }
                } catch (error) {
                    logWorkerOnce(
                        `telegram-parse:${channelKey}:${getTelegramErrorMessage(error)}`,
                        `[Telegram] message parse failed source=${channelKey}: ${getTelegramErrorMessage(error)}`
                    );
                }
            }
            if (newestSeenId > lastSeenId) {
                await setWorkerState(stateKey, newestSeenId);
            }
            successfulChannels++;
        } catch (error) {
            if (await disableTelegramClientIfNeeded(error)) return;
            lastChannelError = error;
            logWorkerOnce(
                `telegram-read:${channelKey}:${getTelegramErrorMessage(error)}`,
                `[Telegram] channel read failed source=${channelKey}: ${getTelegramErrorMessage(error)}`
            );
        }
    }
    if (!successfulChannels && lastChannelError) throw lastChannelError;
}
/* ----------------------------------------
 * X / Twitter
 * -------------------------------------- */
function extractXText(post = {}) {
    return String(
        post?.note_tweet?.text ||
        post?.note_tweet?.note_tweet_results?.result?.text ||
        post?.text ||
        ""
    ).trim();
}
function buildXAuthorMap(includes = {}) {
    const users = toArray(includes?.users);
    const map = new Map();
    users.forEach((user) => {
        const id = String(user?.id || "").trim();
        if (id) map.set(id, user);
    });
    return map;
}
function buildXPlaceMap(includes = {}) {
    const places = toArray(includes?.places);
    const map = new Map();
    places.forEach((place) => {
        const id = String(place?.id || "").trim();
        if (id) map.set(id, place);
    });
    return map;
}
function getXPlaceLocation(place = null) {
    if (!place || typeof place !== "object") return null;
    const bbox = toArray(place?.geo?.bbox).map(Number);
    if (bbox.length === 4 && bbox.every(Number.isFinite)) {
        const [west, south, east, north] = bbox;
        return {
            lat: (south + north) / 2,
            lon: (west + east) / 2,
            label: place.full_name || place.name || place.country || null
        };
    }
    const label = [place.full_name, place.name, place.country].filter(Boolean).join(", ");
    return label ? { lat: NaN, lon: NaN, label } : null;
}
async function resolveXLocation(post = {}, placeMap = new Map()) {
    // A post's geotag describes where the publisher posted, not necessarily where the incident occurred.
    // Incident placement is derived from the report text only.
    return resolveLocationFromText(extractXText(post), { requireBBox: false, conflictIntelligence: true });
}
async function normalizeXPost(post, feed, authorMap = new Map(), placeMap = new Map()) {
    const rawText = extractXText(post);
    if (!rawText) return null;
    if (!isRelevantTelegramText(rawText, feed)) return null;
    const location = await resolveXLocation(post, placeMap) || {
        lat: null,
        lon: null,
        label: null,
        precision: "UNKNOWN",
        confidence: 0,
        method: "not_found",
        mapEligible: false
    };
    const mapEligible = location.mapEligible === true;
    const author = authorMap.get(String(post?.author_id || "").trim()) || {};
    const normalizedText = normalizeText(rawText);
    const category = detectTelegramCategory(rawText);
    const severity = detectTelegramSeverity(rawText);
    const weaponType = detectTelegramWeaponType(rawText);
    const targetType = detectTelegramTargetType(rawText);
    const impactType = detectTelegramImpactType(targetType);
    const actorSide = detectTelegramActorSide(rawText);
    const confidence = detectTelegramConfidence(rawText);
    const username = String(author?.username || "").trim();
    const title = normalizedText.slice(0, 160) || "X OSINT event";
    return {
        category,
        title,
        summary: normalizedText.slice(0, 1500),
        source_name: cleanSourceName(`X / ${username || feed.name || "feed"}`),
        source_url: username
            ? `https://x.com/${username}/status/${post.id}`
            : `https://x.com/i/web/status/${post.id}`,
        occurred_at: earliestConflictDate(post?.created_at),
        lat: mapEligible ? Number(location.lat) : null,
        lon: mapEligible ? Number(location.lon) : null,
        location_label: location.label || null,
        confidence,
        actor_side: actorSide,
        target_side: "unknown",
        weapon_type: weaponType,
        target_type: targetType,
        impact_type: impactType,
        report_type: "osint",
        severity,
        country_code: "",
        tags: uniqueTags([
            "x",
            "twitter",
            ...(feed.tags || []),
            username ? `x-${sanitizeTag(username)}` : ""
        ]),
        airspace_status: category === "airspace" ? "restricted" : "unknown",
        cyber_status: category === "cyber" ? "elevated" : "unknown",
        fir_code: "",
        metadata: buildWorkerLocationMetadata(location, {
            country: feed.source_country || feed.publisher_country || null,
            region: feed.source_region || feed.region || null
        }),
        dedupe_key: [
            "X",
            post?.id || "",
            post?.created_at || ""
        ].join("|")
    };
}
async function processXFeed(feed) {
    if (!X_BEARER_TOKEN) {
        console.log(`X feed skipped (${feed.name}): X_BEARER_TOKEN missing`);
        return;
    }
    const query = buildXSearchQuery(feed);
    if (!query) {
        console.log(`X feed skipped (${feed.name}): no query/usernames configured`);
        return;
    }
    const stateKey = makeXStateKey(feed);
    const state = await getWorkerState(stateKey);
    const lastSeenAtMs = Number(state?.last_message_id || 0);
    const initialLookbackMinutes = Math.max(5, Number(feed.initial_lookback_minutes || 180));
    const overlapMs = 2 * 60 * 1000;
    const startTime = new Date(
        lastSeenAtMs > 0
            ? Math.max(0, lastSeenAtMs - overlapMs)
            : Date.now() - (initialLookbackMinutes * 60 * 1000)
    ).toISOString();
    const response = await axios.get("https://api.x.com/2/tweets/search/recent", {
        params: {
            query,
            start_time: startTime,
            max_results: Math.min(100, Math.max(10, Number(feed.max_results || 15))),
            sort_order: "recency",
            "tweet.fields": "author_id,created_at,geo,lang,public_metrics,text",
            expansions: "author_id,geo.place_id",
            "user.fields": "id,name,username,verified",
            "place.fields": "id,full_name,name,country,geo"
        },
        timeout: 25000,
        headers: {
            Authorization: `Bearer ${X_BEARER_TOKEN}`,
            Accept: "application/json",
            "User-Agent": "warzone-worker/1.0"
        }
    });
    const posts = toArray(response.data?.data);
    const authorMap = buildXAuthorMap(response.data?.includes || {});
    const placeMap = buildXPlaceMap(response.data?.includes || {});
    let newestSeenAtMs = lastSeenAtMs;
    for (const post of posts) {
        try {
            const event = await normalizeXPost(post, feed, authorMap, placeMap);
            if (!event) continue;
            let rawEvidence;
            if (event.lat == null || event.lon == null) {
                rawEvidence = await saveRawItem({
                    source_name: event.source_name,
                    source_type: "x",
                    parser: "x-search",
                    external_id: event.dedupe_key,
                    url: event.source_url,
                    title: event.title,
                    text: event.summary,
                    payload: attachLocationToRawPayload(post, event.metadata || {}, {
                        country: feed.source_country || feed.publisher_country || null,
                        region: feed.source_region || feed.region || null
                    }),
                    published_at: event.occurred_at,
                    location_hint: event.location_label
                });
            }
            await insertEventIfValid(event, { rawEvidence });
            const createdAtMs = new Date(post?.created_at || 0).getTime();
            if (Number.isFinite(createdAtMs) && createdAtMs > newestSeenAtMs) {
                newestSeenAtMs = createdAtMs;
            }
        } catch (error) {
            console.error("X parse error:", feed.name, post?.id, error.message);
        }
    }
    if (newestSeenAtMs > lastSeenAtMs) {
        await setWorkerState(stateKey, newestSeenAtMs);
    }
}
/* ----------------------------------------
 * Reddit
 * -------------------------------------- */
function isRelevantRedditPost(post) {
    const text = `${post?.title || ""} ${post?.selftext || ""}`.toLowerCase();
    const strongSignals = [
        "missile",
        "ballistic missile",
        "cruise missile",
        "drone",
        "uav",
        "shahed",
        "airstrike",
        "air strike",
        "rocket",
        "artillery",
        "shelling",
        "fighter jet",
        "warship",
        "frigate",
        "destroyer",
        "tank",
        "apc",
        "ifv",
        "helicopter",
        "sortie",
        "interception",
        "combat footage",
        "strike",
        "launch"
    ];
    const rejectSignals = [
        "opinion",
        "analysis only",
        "discussion",
        "megathread",
        "politics",
        "sanctions",
        "ceasefire talks",
        "diplomacy",
        "editorial",
        "podcast",
        "interview"
    ];
    const hasStrongSignal = strongSignals.some((term) => text.includes(term));
    const hasRejectSignal = rejectSignals.some((term) => text.includes(term));
    return hasStrongSignal && !hasRejectSignal;
}
async function normalizeRedditPost(post, feed) {
    if (!post || !isRelevantRedditPost(post)) return null;
    const text = `${post.title || ""} ${post.selftext || ""}`;
    const location = await resolveRedditLocation(post) || {
        lat: null,
        lon: null,
        label: null,
        precision: "UNKNOWN",
        confidence: 0,
        method: "not_found",
        mapEligible: false
    };
    const mapEligible = location.mapEligible === true;
    const lower = text.toLowerCase();
    let weaponType = "unknown";
    if (lower.includes("ballistic missile")) weaponType = "ballistic missile";
    else if (lower.includes("cruise missile")) weaponType = "cruise missile";
    else if (lower.includes("hypersonic missile")) weaponType = "hypersonic missile";
    else if (lower.includes("glide bomb")) weaponType = "glide bomb";
    else if (lower.includes("kamikaze") || lower.includes("loitering munition")) weaponType = "kamikaze drone";
    else if (lower.includes("fpv drone") || lower.includes("fpv")) weaponType = "fpv drone";
    else if (lower.includes("ucav")) weaponType = "ucav";
    else if (lower.includes("uav") || lower.includes("drone")) weaponType = "drone";
    else if (lower.includes("rocket")) weaponType = "rocket";
    else if (lower.includes("artillery") || lower.includes("howitzer")) weaponType = "artillery";
    else if (lower.includes("airstrike") || lower.includes("air strike") || lower.includes("air raid")) weaponType = "air strike";
    else if (lower.includes("missile")) weaponType = "missile";
    let severity = "medium";
    if (/(massive|huge|major|heavy|multiple|barrage|wave)/i.test(text)) severity = "high";
    if (/(critical|catastrophic)/i.test(text)) severity = "critical";
    return {
        category: feed.category || "strike",
        title: normalizeText(post.title || "Reddit report").slice(0, 160),
        summary: normalizeText(post.selftext || post.title || "Reddit conflict report").slice(0, 1500),
        source_name: cleanSourceName(feed.name),
        source_url: post.permalink ? `https://www.reddit.com${post.permalink}` : feed.url,
        occurred_at: post.created_utc
            ? new Date(post.created_utc * 1000).toISOString()
            : null,
        lat: mapEligible ? Number(location.lat) : null,
        lon: mapEligible ? Number(location.lon) : null,
        location_label: location.label || null,
        confidence: 35,
        actor_side: "unknown",
        target_side: "unknown",
        weapon_type: weaponType,
        target_type: "unknown",
        impact_type: "unknown",
        report_type: "reddit",
        severity,
        country_code: "",
        tags: uniqueTags([
            "reddit",
            post.subreddit || "unknown",
            weaponType
        ]),
        airspace_status: "unknown",
        cyber_status: "unknown",
        fir_code: "",
        metadata: buildWorkerLocationMetadata(location, {
            country: feed.source_country || feed.publisher_country || null,
            region: feed.source_region || feed.region || null
        }),
        dedupe_key: [
            "REDDIT",
            post.id || "",
            post.created_utc || "",
            location.lat || "",
            location.lon || ""
        ].join("|")
    };
}
async function processRedditFeed(feed) {
    const bearerToken = String(process.env.REDDIT_BEARER_TOKEN || "").trim();
    if (!bearerToken) {
        logWorkerOnce(
            "reddit-auth-missing",
            "[Reddit] Optional feeds disabled: REDDIT_BEARER_TOKEN is not configured",
            { level: "log", intervalMs: 24 * 60 * 60 * 1000 }
        );
        return;
    }
    const requestUrl = new URL(feed.url);
    requestUrl.hostname = "oauth.reddit.com";
    const response = await axios.get(requestUrl.toString(), {
        headers: {
            "Authorization": `Bearer ${bearerToken}`,
            "User-Agent": process.env.REDDIT_USER_AGENT || "web:warzone-osint-bot:1.0 (by /u/warzonebot)",
            "Accept": "application/json"
        },
        timeout: 15000
    });
    const posts = response.data?.data?.children
        ?.map((item) => item?.data)
        .filter(Boolean) || [];
    for (const post of posts) {
        try {
            const event = await normalizeRedditPost(post, feed);
            if (!event) continue;
            let rawEvidence;
            if (event.lat == null || event.lon == null) {
                rawEvidence = await saveRawItem({
                    source_name: event.source_name,
                    source_type: "reddit",
                    parser: "reddit",
                    external_id: event.dedupe_key,
                    url: event.source_url,
                    title: event.title,
                    text: event.summary,
                    payload: attachLocationToRawPayload(post, event.metadata || {}, {
                        country: feed.source_country || feed.publisher_country || null,
                        region: feed.source_region || feed.region || null
                    }),
                    published_at: event.occurred_at,
                    location_hint: event.location_label
                });
            }
            await insertEventIfValid(event, { rawEvidence });
        } catch (error) {
            console.error("Reddit parse error:", feed.name, post?.id, error.message);
        }
    }
}
const storedCivilianObservationKeys = new ExpiringCache({ capacity: 6000 });
async function processCivilianFeed(feed, progress) {
    progress.stage = "configuration";
    const config = await getSourceConfig(feed.name);
    if (config?.enabled === false || config?.promotion_mode === "restricted") {
        return { skipped: true };
    }
    if (feed.parser === "firms" && !process.env.NASA_FIRMS_MAP_KEY) {
        const error = new Error("FIRMS API access is not configured");
        error.code = "SOURCE_NOT_CONFIGURED";
        throw error;
    }
    progress.stage = "download";
    const response = await axios.get(feed.url, {
        timeout: 15000,
        headers: { "User-Agent": "warzone-worker/1.0" }
    });
    progress.downloadedAt = new Date().toISOString();
    progress.download = "fetched";
    progress.stage = "parse";
    const payload = feed.parser === "firms" ? parseCsv(response.data) : response.data;
    if (feed.parser === "firms") {
        const headers = String(response.data || "").trimStart().split(/\r?\n/, 1)[0];
        const columns = splitCsvLine(headers).map(value => value.trim());
        if (!["latitude", "longitude", "acq_date", "acq_time"].every(column => columns.includes(column))) {
            throw new Error("Invalid FIRMS CSV header");
        }
    }
    const { fetched, rows, expiredCount, windows, rejections } = await parseCivilianObservations(feed.parser, payload);
    progress.stage = "storage";
    const result = await storeCivilianObservations(supabase, rows, fetched, storedCivilianObservationKeys);
    return { ...result, parsedCount: fetched, rejectedCount: fetched - rows.length,
        mapEligibleCount: result.acceptedCount, expiredCount, windows, rejections };
}
/* ----------------------------------------
 * Manual alerts
 * -------------------------------------- */
async function processManualAlertsFeed(feed) {
    if (!feed.url) {
        console.log("Manual alerts skipped: url missing");
        return;
    }
    const response = await axios.get(feed.url, {
        timeout: 15000,
        headers: {
            "Cache-Control": "no-cache",
            "User-Agent": "warzone-worker/1.0"
        }
    });
    const payload = typeof response.data === "string" ? JSON.parse(response.data) : response.data;
    const alerts = Array.isArray(payload?.alerts) ? payload.alerts : [];
    for (const item of alerts) {
        if (String(item.status || "").toLowerCase() !== "active") continue;
        const region = cleanDisplayText(item.region || item.location_label, 120) || "Alert area";
        const alertKey = item.alert_key || `manual-alert:${sanitizeTag(region)}`;
        await upsertActiveAlert({
            alert_key: alertKey,
            category: item.category || "alert",
            region,
            title: item.title || `SIRENS REPORTED IN ${String(region).toUpperCase()}`,
            summary: item.summary || "",
            status: "active",
            source_name: item.source_name || feed.name,
            source_url: item.source_url || feed.url,
            started_at: item.started_at || new Date().toISOString(),
            expires_at: item.expires_at || new Date(Date.now() + 15 * 60 * 1000).toISOString()
        });
        const lat = Number(item.lat);
        const lon = Number(item.lon);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
            const event = {
                category: "alert",
                title: item.title || `SIRENS REPORTED IN ${String(region).toUpperCase()}`,
                summary: item.summary || "Manual siren alert",
                source_name: item.source_name || feed.name,
                source_url: item.source_url || feed.url,
                occurred_at: normalizeOccurredAt(item.started_at),
                lat,
                lon,
                location_label: item.location_label || region,
                confidence: Number(item.confidence ?? 90),
                actor_side: "unknown",
                target_side: "unknown",
                weapon_type: "unknown",
                target_type: "urban area",
                impact_type: "civilian",
                report_type: "siren_alert",
                severity: item.severity || "high",
                country_code: item.country_code || "",
                tags: uniqueTags(["siren", "alert", region]),
                airspace_status: "unknown",
                cyber_status: "unknown",
                fir_code: item.fir_code || "",
                dedupe_key: [
                    "MANUAL_ALERT",
                    alertKey,
                    item.started_at || "",
                    lat,
                    lon
                ].join("|")
            };
            await insertEventIfValid(event);
        }
    }
}
/* ----------------------------------------
 * Manual airspace
 * -------------------------------------- */
async function processManualAirspaceFeed(feed) {
    if (!feed.url) {
        console.log("Manual airspace skipped: url missing");
        return;
    }
    const response = await axios.get(feed.url, {
        timeout: 15000,
        headers: {
            "Cache-Control": "no-cache",
            "User-Agent": "warzone-worker/1.0"
        }
    });
    const payload = typeof response.data === "string" ? JSON.parse(response.data) : response.data;
    const statuses = Array.isArray(payload?.statuses) ? payload.statuses : [];
    for (const item of statuses) {
        const lat = Number(item.lat);
        const lon = Number(item.lon);
        await upsertAirspaceStatus({
            region: item.region || "Unknown",
            country_code: item.country_code || "",
            status: item.status || "normal",
            title: item.title || "Airspace status",
            summary: item.summary || "",
            source_name: item.source_name || feed.name,
            source_url: item.source_url || feed.url,
            fir_code: item.fir_code || "",
            expires_at: item.expires_at || null,
            lat: Number.isFinite(lat) ? lat : null,
            lon: Number.isFinite(lon) ? lon : null
        });
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const event = {
            category: "airspace",
            title: item.title || `${item.region || "Region"} airspace ${item.status || "status"}`,
            summary: item.summary || "Manual airspace status update",
            source_name: item.source_name || feed.name,
            source_url: item.source_url || feed.url,
            occurred_at: new Date().toISOString(),
            lat,
            lon,
            location_label: item.region || "Unknown",
            confidence: Number(item.confidence ?? 85),
            actor_side: "unknown",
            target_side: "unknown",
            weapon_type: "unknown",
            target_type: "airspace",
            impact_type: "infrastructure",
            report_type: "airspace_status",
            severity: item.status === "closed" ? "critical" : item.status === "restricted" ? "high" : "low",
            country_code: item.country_code || "",
            tags: uniqueTags(["airspace", item.status || "normal", item.region || "unknown"]),
            airspace_status: item.status || "normal",
            cyber_status: "unknown",
            fir_code: item.fir_code || "",
            dedupe_key: [
                "MANUAL_AIRSPACE",
                item.region || "",
                item.status || "",
                item.expires_at || ""
            ].join("|")
        };
        await insertEventIfValid(event);
    }
}
/* ----------------------------------------
 * Airspace API
 * -------------------------------------- */
async function processAviationEdgeFeed(feed) {
    if (!feed?.url) {
        console.log("AviationEdge skipped: feed url missing");
        return;
    }
    if (!process.env.AVIATION_EDGE_API_KEY) {
        console.log("AviationEdge skipped: AVIATION_EDGE_API_KEY missing");
        return;
    }
    for (const country of TRACKED_AIRSPACE_COUNTRIES) {
        try {
            const url = buildSourceUrl(feed.url, {
                key: process.env.AVIATION_EDGE_API_KEY,
                country
            });
            const response = await axios.get(url, {
                timeout: 20000,
                headers: {
                    "User-Agent": "warzone-worker/1.0",
                    Accept: "application/json"
                }
            });
            const rows = Array.isArray(response.data) ? response.data : [];
            for (const row of rows) {
                const title = row?.title || row?.notam || `${country} NOTAM`;
                const summary = row?.message || row?.text || row?.notam || "NOTAM update";
                const text = `${title} ${summary}`.toLowerCase();
                let status = "normal";
                if (/(closed|closure|suspended)/i.test(text)) status = "closed";
                else if (/(restricted|restriction|danger|warning|military activity)/i.test(text)) status = "restricted";
                const lat = safeNumber(row?.latitude);
                const lon = safeNumber(row?.longitude);
                await upsertAirspaceStatus({
                    region: country,
                    country_code: row?.countryCode || "",
                    status,
                    title,
                    summary,
                    source_name: feed.name,
                    source_url: row?.link || feed.url,
                    fir_code: row?.fir || "",
                    expires_at: normalizeOccurredAt(row?.endDate || row?.validTo),
                    lat,
                    lon
                });
                if (Number.isFinite(lat) && Number.isFinite(lon)) {
                    const event = {
                        category: "airspace",
                        title,
                        summary,
                        source_name: feed.name,
                        source_url: row?.link || feed.url,
                        occurred_at: normalizeOccurredAt(row?.startDate || row?.issued || new Date().toISOString()),
                        lat,
                        lon,
                        location_label: country,
                        confidence: 78,
                        actor_side: "unknown",
                        target_side: "unknown",
                        weapon_type: "unknown",
                        target_type: "airspace",
                        impact_type: "infrastructure",
                        report_type: "notam",
                        severity: status === "closed" ? "critical" : status === "restricted" ? "high" : "low",
                        country_code: row?.countryCode || "",
                        tags: uniqueTags(["airspace", "notam", status, country]),
                        airspace_status: status,
                        cyber_status: "unknown",
                        fir_code: row?.fir || "",
                        dedupe_key: [
                            "AVIATIONEDGE",
                            country,
                            title,
                            row?.issued || "",
                            row?.fir || ""
                        ].join("|")
                    };
                    await insertEventIfValid(event);
                }
            }
        } catch (error) {
            console.error("AviationEdge country fetch failed:", country, error.response?.status || error.message);
        }
    }
}
/* ----------------------------------------
 * Cyber feed
 * -------------------------------------- */
function normalizeCyberKevItem(item, feed) {
    const vendor = normalizeText(item?.vendorProject || "");
    const product = normalizeText(item?.product || "");
    const cve = normalizeText(item?.cveID || "");
    const titleBits = [cve, vendor, product].filter(Boolean);
    const title = titleBits.length ? `CISA KEV ${titleBits.join(" - ")}` : "CISA KEV alert";
    const summary = normalizeText(
        item?.shortDescription ||
        item?.vulnerabilityName ||
        "Known exploited vulnerability listed by CISA."
    );
    const dateAdded = normalizeOccurredAt(item?.dateAdded || item?.dueDate || new Date().toISOString());
    const notesText = `${summary} ${item?.knownRansomwareCampaignUse || ""}`.toLowerCase();
    let severity = "medium";
    if (notesText.includes("ransomware")) severity = "high";
    return {
        category: feed.category || "cyber",
        title: title.slice(0, 160),
        summary: summary.slice(0, 1500),
        source_name: "CISA KEV",
        source_url: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
        occurred_at: dateAdded,
        lat: null,
        lon: null,
        location_label: null,
        confidence: 88,
        actor_side: "unknown",
        target_side: "unknown",
        weapon_type: "cyber",
        target_type: "digital infrastructure",
        impact_type: "digital",
        report_type: "cyber",
        severity,
        country_code: null,
        tags: uniqueTags([
            "cyber",
            "kev",
            cve,
            vendor,
            product,
            item?.knownRansomwareCampaignUse ? "ransomware" : ""
        ]),
        airspace_status: "unknown",
        cyber_status: "elevated",
        fir_code: "",
        dedupe_key: [
            "CISA_KEV",
            cve,
            item?.dateAdded || "",
            vendor,
            product
        ].join("|")
    };
}
async function processCyberFeed(feed) {
    const response = await axios.get(feed.url, {
        timeout: 20000,
        headers: {
            "User-Agent": "warzone-worker/1.0",
            Accept: "application/json"
        }
    });
    const vulns =
        toArray(response.data?.vulnerabilities).length
            ? response.data.vulnerabilities
            : toArray(response.data);
    for (const item of vulns.slice(0, 100)) {
        const event = normalizeCyberKevItem(item, feed);
        await insertEventIfValid(event);
    }
}
/* ----------------------------------------
 * ADS-B / military flights
 * -------------------------------------- */
function looksMilitaryFlight(row) {
    const flightCode = String(
        row?.callsign ||
        row?.flight?.icaoNumber ||
        row?.flight?.iataNumber ||
        row?.flight?.number ||
        ""
    ).toUpperCase().trim();
    const aircraftCode = String(
        row?.aircraft?.icaoCode ||
        row?.aircraft?.model ||
        row?.aircraft_type ||
        row?.type ||
        ""
    ).toUpperCase().trim();
    const operatorName = String(
        row?.airline?.name ||
        row?.operator ||
        row?.owner ||
        row?.origin_country ||
        ""
    ).toUpperCase().trim();
    if (looksLikeMilitaryAircraftCode(aircraftCode)) return true;
    if (MILITARY_CALLSIGN_HINTS.some((hint) => flightCode.includes(hint))) return true;
    if (HARD_MILITARY_OPERATORS.some((name) => operatorName.includes(name))) return true;
    if (/^(RCH|RRR|QID|FORTE|ASCOT|DUKE|SHELL|TEXACO|REACH|SVF|MC|HKY|BLUE|GOLD|NACHO|DRAGO|OMAHA|ROGUE|HOMER|LAGR)/.test(flightCode)) {
        return true;
    }
    return false;
}
function isExcludedTrainerMilitaryFlight(row = {}) {
    return isExcludedTrainerAircraftText([
        row?.aircraft?.icaoCode,
        row?.aircraft?.model,
        row?.aircraft_type,
        row?.type,
        row?.callsign,
        row?.flight?.icaoNumber,
        row?.flight?.iataNumber,
        row?.flight?.number,
        row?.airline?.name,
        row?.operator,
        row?.owner,
        row?.origin_country,
    ].filter(Boolean).join(" "));
}
function normalizeMilitaryFlight(row, feed) {
    const lat = safeNumber(row?.geography?.latitude);
    const lon = safeNumber(row?.geography?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (!isWithinBBox(lat, lon, REGION_BBOX)) return null;
    if (!looksMilitaryFlight(row)) return null;
    if (isExcludedTrainerMilitaryFlight(row)) return null;
    const airlineName = row?.airline?.name || row?.operator || "";
    const flightCode =
        row?.flight?.icaoNumber ||
        row?.flight?.iataNumber ||
        row?.flight?.number ||
        row?.callsign ||
        row?.aircraft?.icao24 ||
        "Unknown";
    const aircraftCode = row?.aircraft?.icaoCode || row?.aircraft?.model || row?.aircraft?.icao24 || "unknown";
    const aircraftRole = deriveAircraftRole(row);
    const status = row?.status || "active";
    const altitude = row?.geography?.altitude;
    const heading = row?.geography?.direction;
    const speed = row?.geography?.speed;
    const dep = row?.departure?.icaoCode || row?.departure?.iataCode || "";
    const arr = row?.arrival?.icaoCode || row?.arrival?.iataCode || "";
    if (!["fighter", "bomber", "awacs", "tanker", "transport", "isr", "helicopter", "maritime_patrol", "military_aircraft"].includes(aircraftRole)) {
        return null;
    }
    return {
        category: "military",
        title: `${aircraftRole.replace(/_/g, " ")} activity: ${flightCode || aircraftCode || "Unknown"}`,
        summary: normalizeText(
            `${airlineName} ${flightCode} ${aircraftCode}. Role: ${aircraftRole}. Status: ${status}. ` +
            `${dep ? `Departure: ${dep}. ` : ""}` +
            `${arr ? `Arrival: ${arr}. ` : ""}` +
            `${altitude ? `Altitude: ${altitude}. ` : ""}` +
            `${speed ? `Speed: ${speed}. ` : ""}` +
            `${heading ? `Heading: ${heading}.` : ""}`
        ).slice(0, 1500),
        source_name: feed.name,
        source_url: "https://aviation-edge.com/",
        occurred_at: normalizeOccurredAt(row?.system?.updated || new Date().toISOString()),
        lat,
        lon,
        location_label: `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
        confidence: 72,
        actor_side: "state_actor",
        target_side: "unknown",
        weapon_type: aircraftRole,
        target_type: "airspace",
        impact_type: "military",
        report_type: "flight_tracking",
        severity: ["fighter", "bomber", "awacs", "tanker"].includes(aircraftRole) ? "high" : "medium",
        country_code: "",
        tags: uniqueTags([
            "adsb",
            "military-flight",
            aircraftRole,
            aircraftCode,
            flightCode
        ]),
        airspace_status: "unknown",
        cyber_status: "unknown",
        fir_code: "",
        dedupe_key: [
            "MIL_FLIGHT",
            aircraftRole,
            flightCode,
            row?.system?.updated || "",
            lat,
            lon
        ].join("|")
    };
}
async function processMilitaryFlightsFeed(feed) {
    if (!process.env.AVIATION_EDGE_API_KEY) {
        console.log("Military flights skipped: AVIATION_EDGE_API_KEY missing");
        return;
    }
    try {
        const response = await axios.get(feed.url, {
            params: {
                key: process.env.AVIATION_EDGE_API_KEY
            },
            timeout: 20000,
            headers: {
                "User-Agent": "warzone-worker/1.0",
                Accept: "application/json"
            }
        });
        const rows = Array.isArray(response.data) ? response.data : [];
        for (const row of rows) {
            const event = normalizeMilitaryFlight(row, feed);
            if (!event) continue;
            await insertEventIfValid(event);
        }
        return { fetchedCount: rows.length };
    } catch (error) {
        console.error("Military flights fetch failed:", error.response?.status || error.message);
        return { ok: false };
    }
}
/* ----------------------------------------
 * Network disruption feeds
 * -------------------------------------- */
function mapCloudflareOutage(item) {
    if (!item || typeof item !== "object") return null;
    if (item.eventType && String(item.eventType).toUpperCase() !== "OUTAGE") return null;
    const primaryLocation = Array.isArray(item.locationsDetails) && item.locationsDetails.length
        ? item.locationsDetails[0]
        : null;
    const locationLabel =
        primaryLocation?.name ||
        (item.locations?.length === 1 ? lookupLocalCountry(item.locations[0])?.name : "") ||
        item.location ||
        item.locationName ||
        item.name ||
        item.country ||
        item.countryName ||
        item.asn_name ||
        item.as_name ||
        item.entity ||
        item.title ||
        "";
    const startedAt = parseAbsolutePublicationDate(
        item.startDate ||
        item.startTime ||
        item.started_at ||
        item.start_date ||
        item.datetime ||
        item.time ||
        item.since
    );
    const endValue =
        item.endDate ||
        item.endTime ||
        item.ended_at ||
        item.end_date ||
        null;
    const endedAt = parseAbsolutePublicationDate(endValue);
    if (!startedAt || (endValue && (!endedAt || endedAt < startedAt))) return null;
    const scopeText = normalizeText(
        [
            item.description,
            item.outage?.outageCause,
            item.outage?.outageType,
            item.outageType,
            item.cause,
            item.eventType,
            item.severity,
            item.status
        ].filter(Boolean).join(" ")
    ).toLowerCase();
    const scope = /(asn|autonomous system|network)/i.test(locationLabel) ? "asn" : "country";
    const kind = /(asn|autonomous system|network)/i.test(scopeText) ? "connectivity_loss" : "internet_outage";
    const severity = deriveNetworkSeverity(kind, scope);
    return {
        title: `Internet outage detected${locationLabel ? ` in ${locationLabel}` : ""}`,
        summary: normalizeText(
            [
                item.description,
                item.outage?.outageCause,
                item.outage?.outageType,
                item.cause,
                item.outageType,
                item.status
            ].filter(Boolean).join(". ")
        ) || "Cloudflare Radar outage signal.",
        occurred_at: startedAt,
        expires_at: endedAt,
        location_label: locationLabel || null,
        severity,
        tags: uniqueTags(["cloudflare-radar", "internet-outage", scopeText]),
        dedupe_key: [
            "CF_RADAR",
            locationLabel || "",
            startedAt || "",
            endedAt || ""
        ].join("|")
    };
}
function mapIodaOutage(item) {
    if (!item || typeof item !== "object") return null;
    const locationLabel =
        item.country ||
        item.entity ||
        item.name ||
        item.location ||
        item.country_name ||
        item.label ||
        "";
    const startedAt =
        item.start ||
        item.started_at ||
        item.start_time ||
        item.timestamp ||
        item.time;
    const occurredAt = typeof startedAt === "number" && Number.isSafeInteger(startedAt) &&
        startedAt > 0 && startedAt < 10_000_000_000
        ? new Date(startedAt * 1000).toISOString() : parseAbsolutePublicationDate(startedAt);
    if (!occurredAt) return null;
    const valueText = normalizeText(
        [
            item.level,
            item.status,
            item.cause
        ].filter(Boolean).join(" ")
    ).toLowerCase();
    const severity = deriveNetworkSeverity("connectivity_loss", "asn");
    return {
        title: `Connectivity disruption detected${locationLabel ? ` in ${locationLabel}` : ""}`,
        summary: normalizeText(
            [
                item.summary,
                item.status,
                item.cause
            ].filter(Boolean).join(". ")
        ) || "IODA outage signal.",
        occurred_at: occurredAt,
        location_label: locationLabel || null,
        severity,
        tags: uniqueTags(["ioda", "internet-outage", valueText]),
        dedupe_key: [
            "IODA",
            locationLabel || "",
            startedAt || ""
        ].join("|")
    };
}
function mapOoniObservation(item) {
    if (!item || typeof item !== "object") return null;
    if (item.confirmed !== true && item.anomaly !== true) return null;
    const occurredAt = parseAbsolutePublicationDate(item.measurement_start_time);
    if (!occurredAt) return null;
    const locationLabel =
        item.probe_cc_name ||
        item.probe_country ||
        item.location ||
        item.country_name ||
        item.country ||
        item.probe_cc ||
        "";
    const networkName =
        item.asn_name ||
        item.network_name ||
        item.probe_asn ||
        "";
    const testName =
        item.test_name ||
        item.measurement_uid ||
        "blocking observation";
    const failureText = normalizeText(
        [
            item.anomaly,
            item.blocking,
            item.failure,
            item.confirmed
        ].filter(Boolean).join(" ")
    ).toLowerCase();
    const severity = deriveNetworkSeverity("service_blocking");
    return {
        title: `Network blocking signal${locationLabel ? ` in ${locationLabel}` : ""}`,
        summary: normalizeText(
            [
                `Test: ${testName}`,
                networkName ? `Network: ${networkName}` : "",
                item.anomaly ? `Anomaly: ${item.anomaly}` : "",
                item.failure ? `Failure: ${item.failure}` : "",
                item.confirmed ? `Confirmed: ${item.confirmed}` : ""
            ].filter(Boolean).join(". ")
        ),
        occurred_at: occurredAt,
        location_label: locationLabel || null,
        severity,
        tags: uniqueTags(["ooni", "blocking", "censorship", item.test_name || ""]),
        dedupe_key: [
            "OONI",
            locationLabel || "",
            item.measurement_uid || item.id || "",
            item.measurement_start_time || item.created_at || ""
        ].join("|")
    };
}
async function finalizeNetworkEvent(baseEvent, feed, extra = {}) {
    if (!baseEvent) return null;
    const startedAt = Date.parse(baseEvent.occurred_at || "");
    if (!Number.isFinite(startedAt) || startedAt > Date.now()) return null;
    const country = lookupLocalCountry(extra.country_code) || lookupLocalCountry(baseEvent.location_label);
    const severity = baseEvent.severity || "medium";
    const cyberStatus =
        severity === "critical" ? "critical" :
            severity === "high" ? "high" :
                severity === "low" ? "normal" :
                    "elevated";
    return {
        category: feed.category || "network",
        title: baseEvent.title || `${feed.name} signal`,
        summary: baseEvent.summary || `${feed.name} detected a network disruption.`,
        source_name: feed.name,
        source_url: extra.source_url || feed.url || "",
        occurred_at: baseEvent.occurred_at,
        expires_at: baseEvent.expires_at || null,
        lat: null,
        lon: null,
        location_label: baseEvent.location_label || country?.name || null,
        confidence: Number(extra.confidence ?? 72),
        actor_side: "unknown",
        target_side: "unknown",
        weapon_type: "network disruption",
        target_type: "communications infrastructure",
        impact_type: "digital",
        report_type: extra.report_type || "network",
        severity,
        country_code: country?.alpha2 || "",
        ...(country && { metadata: { normalization: { event_country: country.name } } }),
        tags: uniqueTags([...(baseEvent.tags || []), "network"]),
        airspace_status: "unknown",
        cyber_status: cyberStatus,
        fir_code: "",
        dedupe_key: baseEvent.dedupe_key
    };
}
async function processCloudflareRadarFeed(feed) {
    const token = readRadarToken();
    if (!token || !getOptionalStatusSources().find(source => source.id === "cloudflare-radar")?.enabled) {
        throw Object.assign(new Error("Cloudflare Radar API access is not configured"), { code: "SOURCE_NOT_CONFIGURED" });
    }
    const response = await axios.get(feed.url, {
        timeout: 20000,
        params: {
            limit: 50,
            dateRange: "1d"
        },
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            "User-Agent": "warzone-worker/1.0"
        }
    });
    const results = response.data?.result?.annotations;
    if (response.data?.success === false || !Array.isArray(results)) throw new Error("Invalid Cloudflare Radar annotation list");
    let acceptedCount = 0;
    for (const item of results.slice(0, 25)) {
        const mapped = mapCloudflareOutage(item);
        const event = await finalizeNetworkEvent(mapped, feed, {
            report_type: "internet_outage",
            source_url: item?.linkedUrl || item?.url || feed.url,
            country_code: item?.locations?.[0] || item?.locationsDetails?.[0]?.code || item?.countryCode || item?.country_code || ""
        });
        if (!event) continue;
        acceptedCount++;
        await upsertNetworkStatusAlert(event);
        if (!shouldPersistStatusEventHistory(event)) continue;
        await insertEventIfValid(event);
    }
    return { fetchedCount: results.length, evaluatedCount: Math.min(25, results.length), acceptedCount };
}
async function processIodaFeed(feed) {
    if (new URL(feed.url).pathname.replace(/\/$/, "") === "/v2") {
        throw Object.assign(new Error("IODA requires an approved outage data endpoint"), { code: "SOURCE_NOT_CONFIGURED" });
    }
    const response = await axios.get(feed.url, {
        timeout: 20000,
        headers: {
            Accept: "application/json",
            "User-Agent": "warzone-worker/1.0"
        }
    });
    const results = response.data?.data ?? response.data?.results ?? response.data?.events ?? response.data;
    if (!Array.isArray(results)) throw new Error("Invalid IODA outage list");
    for (const item of results.slice(0, 25)) {
        const mapped = mapIodaOutage(item);
        const event = await finalizeNetworkEvent(mapped, feed, {
            report_type: "internet_outage",
            source_url: item?.url || feed.url,
            country_code: item?.countryCode || item?.country_code || ""
        });
        if (!event) continue;
        await upsertNetworkStatusAlert(event);
        await insertEventIfValid(event);
    }
    return { fetchedCount: results.length, evaluatedCount: Math.min(25, results.length) };
}
async function processOoniFeed(feed) {
    const response = await axios.get(feed.url, {
        timeout: 20000,
        params: {
            limit: 20,
            test_name: "web_connectivity",
            anomaly: true,
            since: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        },
        headers: {
            Accept: "application/json",
            "User-Agent": "warzone-worker/1.0"
        }
    });
    const results = response.data?.results;
    if (!Array.isArray(results)) throw new Error("Invalid OONI observation list");
    let acceptedCount = 0;
    for (const item of results.slice(0, 25)) {
        const mapped = mapOoniObservation(item);
        const event = await finalizeNetworkEvent(mapped, feed, {
            report_type: "network_blocking",
            source_url: /^[a-zA-Z0-9_-]{8,120}$/.test(item?.measurement_uid || "")
                ? `https://explorer.ooni.org/m/${item.measurement_uid}` : feed.url,
            country_code: item?.probe_cc || item?.country_code || ""
        });
        if (!event) continue;
        acceptedCount++;
        await upsertNetworkStatusAlert(event);
        await insertEventIfValid(event);
    }
    return { fetchedCount: results.length, evaluatedCount: Math.min(25, results.length), acceptedCount };
}
/* ----------------------------------------
 * Main feed processor
 * -------------------------------------- */
async function processFeed(feed, progress) {
    console.log("Fetching:", feed.name);
    if (feed.parser === "telegram") {
        await processTelegramFeed(feed);
        return;
    }
    if (feed.parser === "x-search") {
        await processXFeed(feed);
        return;
    }
    if (feed.parser === "reddit") {
        await processRedditFeed(feed);
        return;
    }
    if (["usgs", "firms", "eonet", "gdacs"].includes(feed.parser)) {
        return processCivilianFeed(feed, progress);
    }
    if (feed.parser === "alerts-array") {
        await processManualAlertsFeed(feed);
        return;
    }
    if (feed.parser === "airspace-manual") {
        await processManualAirspaceFeed(feed);
        return;
    }
    if (feed.parser === "airspace-api") {
        await processAviationEdgeFeed(feed);
        return;
    }
    if (feed.parser === "cyber") {
        await processCyberFeed(feed);
        return;
    }
    if (feed.parser === "network-cloudflare") {
        return processCloudflareRadarFeed(feed);
    }
    if (feed.parser === "network-ioda") {
        return processIodaFeed(feed);
    }
    if (feed.parser === "network-ooni") {
        return processOoniFeed(feed);
    }
    if (feed.parser === "adsb-military") {
        return processMilitaryFlightsFeed(feed);
    }
    if (feed.parser === "acled") {
        const payload = await fetchAcledEvents();
        const items = Array.isArray(payload?.data) ? payload.data : [];
        for (const item of items) {
            const event = normalizeAcledEvent(item, feed);
            await insertEventIfValid(event);
        }
        return { fetchedCount: items.length };
    }
    if (feed.parser === "ucdp") {
        return processUcdpFeed(feed);
    }
    if (feed.parser === "gdelt") {
        await paceGdeltRequests();
        const response = await axios.get(feed.url, {
            params: {
                query: feed.query,
                mode: feed.mode || "ArtList",
                format: feed.format || "json",
                maxrecords: Number(feed.maxrecords || 50),
                sort: feed.sort || "DateDesc",
                timespan: feed.timespan || "12h"
            },
            timeout: 20000,
            headers: {
                Accept: "application/json"
            }
        });

        const items = readGdeltArticles(response);

        console.log(`[GDELT] fetched ${items.length} article candidates`);

        let acceptedCount = 0;
        let storedCount = 0;
        let withoutIncidentTime = 0;
        for (const item of items) {
            // DOC ArticleList's seendate is index metadata. Do not promote an indexed headline as a timed incident.
            const occurredAt = parseGdeltTimestamp(item?.occurred_at);
            if (!occurredAt) {
                withoutIncidentTime++;
                continue;
            }
            if (!isActiveConflictItem({ occurred_at: occurredAt })) continue;
            const event = normalizeGdeltEvent(item, occurredAt);
            if (!event) continue;
            acceptedCount++;
            if (await insertEventIfValid(event)) storedCount++;
        }

        return { fetchedCount: items.length, evaluatedCount: items.length, acceptedCount, storedCount, withoutIncidentTime };
    }
    if (feed.parser === "events-array") {
        let seedEndpoint;
        try {
            seedEndpoint = new URL(feed.url);
            if (!/^https?:$/.test(seedEndpoint.protocol)) throw new Error("unsupported protocol");
        } catch {
            throw new Error("Seed endpoint is not an absolute HTTP(S) JSON/API URL");
        }
        const response = await axios.get(seedEndpoint.toString(), {
            timeout: 15000,
            headers: {
                "Accept": "application/json",
                "Cache-Control": "no-cache"
            },
            responseType: "text",
            transformResponse: [(data) => data],
            validateStatus: () => true
        });
        const contentType = String(response.headers?.["content-type"] || "").toLowerCase();
        if (response.status < 200 || response.status >= 300) {
            const error = new Error(`Seed endpoint returned HTTP ${response.status} (${contentType || "unknown content-type"})`);
            error.status = response.status;
            error.headers = response.headers;
            throw error;
        }
        const rawPayload = typeof response.data === "string" ? response.data.trim() : "";
        if (contentType.includes("text/html") || (!contentType.includes("json") && !/^[\[{]/.test(rawPayload))) {
            const error = new Error(`Seed endpoint returned ${contentType || "unknown content-type"}, expected JSON`);
            error.status = response.status;
            throw error;
        }
        let payload;
        try {
            payload = JSON.parse(rawPayload);
        } catch (cause) {
            const error = new Error(`Seed endpoint returned invalid JSON (${contentType || "unknown content-type"})`);
            error.cause = cause;
            throw error;
        }
        if (!Array.isArray(payload?.events)) throw new Error("Invalid seed JSON event list");
        const items = payload.events;
        for (const item of items) {
            const event = buildSeedEvent(item, feed);
            await insertEventIfValid(event);
        }
        return { fetchedCount: items.length };
    }
    if (feed.parser === "notam-api") {
        await processNotamFeed(feed);
        return;
    }
    if (feed.parser === "rss") {
        return processRssFeed(feed, progress);
    }
    console.log("Skipped unsupported parser:", feed.parser);
    return { skipped: true };
}
/* ----------------------------------------
 * Worker loop
 * -------------------------------------- */
async function runWorker() {
    return runLockedWorkerJob("general-cycle", async () => {
        const startedAt = Date.now();
        try {
            const result = await runWorkerCycle();
            workerHealth.complete("general", { ...result, durationMs: Date.now() - startedAt });
            return result;
        } catch (error) {
            workerHealth.complete("general", { ok: false, durationMs: Date.now() - startedAt });
            throw error;
        }
    });
}
async function runWorkerCycle() {
    await managedRegistry.refresh();
    const adsbFeed = sources.feeds.find(f => f.type === "adsb-opensky");
    const aisFeed = sources.feeds.find(f => f.type === "ais-stream");
    const activeFeeds = toArray(sources.feeds).filter((feed) =>
        feed &&
        typeof feed === "object" &&
        feed.enabled !== false &&
        (feed.parser || feed.type) &&
        feed.type !== "adsb-opensky" &&
        feed.type !== "ais-stream"
    );
    const statusFeedPriority = new Map([
        ["notam-api", 1],
        ["airspace-manual", 2],
        ["airspace-api", 3],
        ["network-cloudflare", 4],
        ["network-ioda", 5],
        ["network-ooni", 6],
        ["cyber", 7],
    ]);
    const prioritizedFeeds = activeFeeds
        .map((feed, index) => ({ feed, index }))
        .sort((a, b) => {
            const aPriority = statusFeedPriority.get(String(a.feed.parser || "").toLowerCase()) || 999;
            const bPriority = statusFeedPriority.get(String(b.feed.parser || "").toLowerCase()) || 999;
            if (aPriority !== bPriority) return aPriority - bPriority;
            return a.index - b.index;
        })
        .map((entry) => entry.feed);
    const statusFeeds = prioritizedFeeds.filter((feed) => statusFeedPriority.has(String(feed.parser || "").toLowerCase()));
    const gdeltFeeds = prioritizedFeeds.filter((feed) => feed.parser === "gdelt");
    if (gdeltFeeds.length > 1 && shouldAttemptSource(GDELT_HEALTH_SOURCE)) {
        // The queries share provider backoff, so rotate the starting query.
        const offset = nextGdeltFeed % gdeltFeeds.length;
        gdeltFeeds.push(...gdeltFeeds.splice(0, offset));
        nextGdeltFeed = (offset + 1) % gdeltFeeds.length;
    }
    const telegramFeeds = prioritizedFeeds.filter((feed) => feed.parser === "telegram");
    const redditFeeds = prioritizedFeeds.filter((feed) => feed.parser === "reddit");
    const rssFeeds = prioritizedFeeds.filter((feed) => feed.parser === "rss");
    const groupedFeeds = new Set([...statusFeeds, ...gdeltFeeds, ...telegramFeeds, ...redditFeeds, ...rssFeeds]);
    const otherFeeds = prioritizedFeeds.filter((feed) => !groupedFeeds.has(feed));

    const cycleResults = await Promise.allSettled([
        shouldRunAircraftInGeneralCycle({
            livePollEnabled: AIRCRAFT_LIVE_POLL_CONFIG.enabled,
            feedEnabled: adsbFeed?.enabled !== false,
        })
            ? runLockedWorkerJob("aircraft-fallback", runDiagnosedAircraftCycle)
            : Promise.resolve(),
        shouldRunNavalInGeneralCycle({
            livePollEnabled: NAVAL_LIVE_POLL_CONFIG.enabled,
            feedEnabled: aisFeed?.enabled !== false,
        })
            ? runLockedWorkerJob("naval-fallback", runDiagnosedNavalCycle)
            : Promise.resolve(),
        runFeedGroup("status", statusFeeds, { concurrency: 2 }),
        runFeedGroup("gdelt", gdeltFeeds, { concurrency: 1, timeoutMs: 30_000 }),
        runFeedGroup("telegram", telegramFeeds, { concurrency: 1 }),
        runFeedGroup("reddit", redditFeeds, { concurrency: 2 }),
        runFeedGroup("rss", rssFeeds, { concurrency: 3 }),
        runFeedGroup("other", otherFeeds, { concurrency: 2 }),
    ]);
    let successfulOperations = 0;
    let failedOperations = 0;
    let emptyOperations = 0;
    let cooldownOperations = 0;
    const operations = [];
    const groupNames = ["aircraft-fallback", "naval-fallback", "status", "gdelt", "telegram", "reddit", "rss", "other"];
    cycleResults.forEach((result, index) => {
        if (result.status === "rejected") {
            failedOperations += 1;
            const operation = describeCollectionOperation({ id: groupNames[index] }, "failed", { error: result.reason, operation: "group" });
            operations.push(operation);
            const reason = [operation.failure, operation.failureMessage].filter(Boolean).join(": ");
            logWorkerOnce(`worker-group:${index}:${reason}`, `[worker] ingestion group ${groupNames[index]} failed: ${reason}`);
        } else {
            successfulOperations += result.value?.successfulOperations || 0;
            failedOperations += result.value?.failedOperations || 0;
            emptyOperations += result.value?.emptyOperations || 0;
            cooldownOperations += result.value?.cooldownOperations || 0;
            operations.push(...(result.value?.operations || []));
        }
    });

    await runLockedWorkerJob("maintenance", async () => {
        try {
            if (await clearExpiredAlerts() === false) {
                failedOperations += 1;
                operations.push(describeCollectionOperation({ id: "expired-alert-maintenance" }, "failed", { operation: "storage" }));
            }
        } catch (err) {
            failedOperations += 1;
            operations.push(describeCollectionOperation({ id: "expired-alert-maintenance" }, "failed", { operation: "storage", error: err }));
            console.error("Alert cleanup error:", err.message);
        }
        try {
            if (await pruneStaleData() === false) {
                failedOperations += 1;
                operations.push(describeCollectionOperation({ id: "prune-stale-data" }, "failed", { operation: "storage" }));
            }
        } catch (err) {
            failedOperations += 1;
            operations.push(describeCollectionOperation({ id: "prune-stale-data" }, "failed", { operation: "storage", error: err }));
            console.error("Data pruning error:", err.message);
        }
        if (COPERNICUS_CONFIG.enabled) {
            try {
                await cleanupExpiredSatelliteObservations({ supabase, config: COPERNICUS_CONFIG });
            } catch (err) {
                failedOperations += 1;
                operations.push(describeCollectionOperation({ id: "copernicus-retention" }, "failed", { operation: "storage", error: err }));
                console.error("[copernicus] Satellite cleanup error:", err?.message || err);
            }
        }
    });
    return {
        successfulOperations, failedOperations, emptyOperations, cooldownOperations, operations,
        ok: failedOperations === 0 || successfulOperations > 0,
        partial: failedOperations > 0 && successfulOperations > 0,
        skipped: successfulOperations === 0 && failedOperations === 0,
    };
}
async function runConflictFeedCycle() {
    console.log("[db-health] source registry counters:", JSON.stringify(sourceRegistryCache.metrics));
    if (!CONFLICT_FEED_ENABLED) return;
    if (isConflictFeedRunning) {
        console.log("[conflict] Previous conflict feed sync still running, skipping this tick");
        return;
    }
    isConflictFeedRunning = true;
    const startedAt = Date.now();
    try {
        try {
            conflictSourceOverrides = await readConflictSourceControls(supabase);
            conflictControlsReady = true;
        } catch (error) {
            if (!conflictControlsReady) throw error;
            console.warn("[conflict] Source controls unavailable; retaining the last verified controls.");
        }
        const registry = await managedRegistry.refresh();
        const activeSources = activeConflictSourceDefinitions(registry)
            .filter(source => source.enabled !== false);
        const sourceIds = new Set(activeSources.map(source => source.id));
        const result = await runConflictFeedSync({
            includeReliefWeb: CONFLICT_FEED_INCLUDE_RELIEFWEB,
            promoteEvents: CONFLICT_FEED_PROMOTE_EVENTS,
            rssSources: activeSources.filter(source => source.type === "rss"),
            liveSources: getLiveHtmlSources().filter(source => sourceIds.has(source.id)),
            telegramSources: activeSources.filter(source => source.type === "telegram"),
        });
        if (!STATUS_FEED_ENABLED) await reviewCyberIntelligence(supabase);
        const reconciliation = await reconcileIntelligenceGeography(supabase, {
            async authorizeLegacy(sourceName) {
                const config = await getSourceConfig(sourceName);
                return config && config.enabled !== false && config.promotion_mode !== "restricted";
            },
        });
        const checkpoint = workerHealth.complete("conflict", {
            ok: result.ok && result.collection !== "unavailable" && CONFLICT_FEED_PROMOTE_EVENTS,
            partial: result.failed_source_count > 0 || result.cooldown_source_count > 0,
            successfulOperations: result.successful_source_count,
            failedOperations: result.failed_source_count,
            emptyOperations: result.empty_source_count,
            cooldownOperations: result.cooldown_source_count,
            pendingOperations: result.promotion?.deferred_count,
            failedStages: result.failedStages,
            operations: result.fetch?.source_health?.entries,
            coverage: {
                fetched: result.fetched_item_count,
                acceptedAfterDeduplication: result.filtered_item_count,
                duplicateReports: result.fetch?.duplicate_report_count,
                rejectionBreakdown: result.fetch?.rejection_breakdown,
                inserted: result.inserted_count,
                updated: result.write?.updated_count,
                repaired: result.repair?.updated_count,
                unchanged: result.write?.unchanged_count,
                freshnessOnly: result.write?.freshness_count,
                promoted: result.promoted_event_count,
                retainedWithoutPoint: result.promotion?.retained_without_point_count,
                reconciliation,
                promotionEligible: result.promotion?.eligible_event_count,
                eligibleByRegion: result.promotion?.eligible_report_regions,
                promotionRejections: result.promotion?.rejection_reasons,
                storedByScope: result.storedByScope,
                retention: {
                    available: result.retention?.ok === true,
                    eventMaintenanceEnabled: result.retention?.events?.enabled ?? null,
                    expiredReportsRemoved: result.retention?.expired_reports ?? null,
                },
            },
            durationMs: Date.now() - startedAt,
        });
        await persistConflictHealth(checkpoint);
    } catch (err) {
        const checkpoint = workerHealth.complete("conflict", { ok: false });
        await persistConflictHealth(checkpoint);
        console.error("[conflict] Conflict feed cycle failed:", err?.message || err);
    } finally {
        isConflictFeedRunning = false;
    }
}

async function persistConflictHealth(checkpoint) {
    try {
        const { error } = await supabase.rpc("record_stratops_conflict_health", {
            p_completed_at: checkpoint.completedAt,
            p_stale_at: new Date(Date.parse(checkpoint.completedAt) + CONFLICT_FEED_INTERVAL_MS * 3).toISOString(),
            p_state: checkpoint.state,
            p_diagnostics: checkpoint,
        }).abortSignal(AbortSignal.timeout(10000));
        if (error) console.warn("[conflict] Health checkpoint unavailable:", error.code || "database_error");
    } catch {
        console.warn("[conflict] Health checkpoint could not be written");
    }
}
async function runStatusFeedCycle() {
    if (!STATUS_FEED_ENABLED) return;
    if (isStatusFeedRunning) return;
    isStatusFeedRunning = true;
    try {
        await managedRegistry.refresh();
        const result = await runStatusFeedSync();
        await reviewCyberIntelligence(supabase);
        workerHealth.complete("status", {
            ok: result.ok,
            partial: result.failed_source_count > 0 || result.write?.identity_conflict_count > 0,
            database: result.write?.database,
            operations: result.fetch?.fetch?.results?.map((entry) => {
                const outcome = entry.skipped ? "skipped" : entry.note === "cache_ttl" ? "cached"
                    : entry.note === "source_backoff" ? "cooldown" : !entry.ok || entry.cached ? "failed"
                    : entry.fetched_count > 0 ? "fetched" : "empty";
                return describeCollectionOperation(entry.source, outcome, {
                    health: entry.health, error: typeof entry.error === "string"
                        ? { message: entry.error, status: entry.health?.last_status_code }
                        : entry.error || (outcome === "failed" ? { status: entry.health?.last_status_code } : null),
                    fetched: entry.fetched_count,
                });
            }),
        });
    } catch {
        workerHealth.complete("status", { ok: false });
        console.error("[status] Status feed cycle failed");
    } finally {
        isStatusFeedRunning = false;
    }
}
async function runCopernicusCycle() {
    if (!COPERNICUS_CONFIG.enabled) return;
    if (isCopernicusRunning) {
        console.log("[copernicus] Previous satellite sync still running, skipping this tick");
        return;
    }
    isCopernicusRunning = true;
    try {
        const result = await runCopernicusSatelliteSync({
            supabase,
            config: COPERNICUS_CONFIG
        });
        workerHealth.complete("copernicus", result);
    } catch (err) {
        workerHealth.complete("copernicus", { ok: false });
        console.error("[copernicus] Satellite sync failed:", err?.message || err);
    } finally {
        isCopernicusRunning = false;
    }
}
async function runReportingCycle(reportTypes = null) {
    if (!REPORTING_CONFIG.scheduleEnabled) return;
    if (isReportingRunning) {
        console.log("[reports] Previous reporting cycle still running, skipping this tick");
        return;
    }
    isReportingRunning = true;
    try {
        const result = await generateScheduledReports({
            supabase,
            config: REPORTING_CONFIG,
            logger: console,
            reportTypes
        });
        console.log("[reports] scheduled result", JSON.stringify(result, null, 2));
    } catch (err) {
        console.error("[reports] Scheduled report generation failed:", err?.message || err);
    } finally {
        isReportingRunning = false;
    }
}
async function runDailyReportingPipelineCycle() {
    if (!REPORTING_CONFIG.scheduleEnabled || !REPORTING_CONFIG.snapshotEnabled) return;
    if (isReportingRunning) {
        console.log("[reports] Previous reporting pipeline still running, skipping this tick");
        return;
    }
    isReportingRunning = true;
    try {
        const result = await generateScheduledDailyPipelines({
            supabase,
            config: REPORTING_CONFIG,
            logger: console
        });
        workerHealth.complete("reporting", {
            ok: result.ok,
            partial: result.results?.some((item) => item.ok === false),
            skipped: result.skipped,
        });
        console.log("[reports] scheduled daily pipeline result", JSON.stringify(result, null, 2));
    } catch (err) {
        workerHealth.complete("reporting", { ok: false });
        console.error("[reports] Scheduled daily pipeline failed:", err?.message || err);
    } finally {
        isReportingRunning = false;
    }
}
function startConflictFeedLoop() {
    if (!CONFLICT_FEED_ENABLED) {
        console.log("[conflict] feed disabled; set CONFLICT_FEED_ENABLED=true to enable");
        return;
    }
    console.log(`[conflict] feed enabled, interval ${CONFLICT_FEED_INTERVAL_MS}ms`);
    runConflictFeedCycle();
    const timer = setInterval(() => {
        runConflictFeedCycle();
    }, CONFLICT_FEED_INTERVAL_MS);
    if (typeof timer.unref === "function") timer.unref();
}
function startStatusFeedLoop() {
    if (!STATUS_FEED_ENABLED) {
        console.log("[status] feed disabled; set STATUS_FEED_ENABLED=true to enable");
        return;
    }
    console.log(`[status] feed enabled, interval ${STATUS_FEED_INTERVAL_MS}ms`);
    runStatusFeedCycle();
    const timer = setInterval(() => {
        runStatusFeedCycle();
    }, STATUS_FEED_INTERVAL_MS);
    if (typeof timer.unref === "function") timer.unref();
}
function startCopernicusLoop() {
    if (!COPERNICUS_CONFIG.enabled) {
        console.log("[copernicus] disabled; set COPERNICUS_ENABLED=true to enable");
        return;
    }
    console.log(`[copernicus] enabled, interval ${COPERNICUS_INTERVAL_MS}ms`);
    runCopernicusCycle();
    const timer = setInterval(() => {
        runCopernicusCycle();
    }, COPERNICUS_INTERVAL_MS);
    if (typeof timer.unref === "function") timer.unref();
}
function startReportingLoop() {
    if (!REPORTING_CONFIG.scheduleEnabled) {
        console.log("[reports] scheduled report generation disabled");
        return;
    }
    console.log(`[reports] orchestrated daily schedule=${REPORTING_CONFIG.dailyEnabled !== false && REPORTING_CONFIG.snapshotEnabled === true}, weekly schedule=${REPORTING_CONFIG.weeklyEnabled === true}`);
    if (REPORTING_CONFIG.snapshotEnabled === true && REPORTING_CONFIG.dailyEnabled !== false) {
        console.log(`[reports] daily pipeline cron "${REPORTING_CONFIG.snapshotCron}"`);
        cron.schedule(REPORTING_CONFIG.snapshotCron, () => {
            runDailyReportingPipelineCycle();
        }, { timezone: "UTC" });
        // Recover yesterday's missed briefing after a worker restart; publication is idempotent.
        void runDailyReportingPipelineCycle();
    }

}
cron.schedule("*/5 * * * *", () => {
    runWorker();
});
const aircraftFeedEnabled = sources.feeds.find((feed) => feed.type === "adsb-opensky")?.enabled !== false;
let lastAircraftCycle = null;
async function runDiagnosedAircraftCycle() {
    try {
        const result = await runAdsbWorker();
        lastAircraftCycle = { completed_at: new Date().toISOString(), raw: result.raw,
            accepted: result.canonical, upserted_tracks: result.upserted, failed: false };
        return result;
    } catch (error) {
        lastAircraftCycle = { completed_at: new Date().toISOString(), failed: true };
        throw error;
    }
}
const aircraftLivePoller = createAircraftLivePoller({
    enabled: AIRCRAFT_LIVE_POLL_CONFIG.enabled && aircraftFeedEnabled,
    intervalMs: AIRCRAFT_LIVE_POLL_CONFIG.intervalMs,
    runCycle: runDiagnosedAircraftCycle,
});
const navalFeedEnabled = sources.feeds.find((feed) => feed.type === "ais-stream")?.enabled !== false;
const navalProviders = createNavalProviders();
let lastNavalCycle = null;
function readTrackerDiagnostics() {
    return {
        aircraft: { enabled: aircraftFeedEnabled, providers: getAircraftProviderStates(), last_cycle: lastAircraftCycle },
        naval: { enabled: navalFeedEnabled, providers: providerPipelineSnapshot("ais", navalProviders), last_cycle: lastNavalCycle },
    };
}
readNavalDiagnostics = () => ({ captured_at: new Date().toISOString(), providers: navalProviderDiagnostics(navalProviders), last_cycle: lastNavalCycle });
async function runDiagnosedNavalCycle() {
    try {
        const result = await runAisWorker({ providers: navalProviders });
        lastNavalCycle = { completed_at: new Date().toISOString(), raw: result.raw,
            valid_position: result.valid_position, accepted: result.military,
            qualification: result.qualification, upserted_tracks: result.upserted, failed: false };
        return result;
    } catch (error) {
        lastNavalCycle = { failed: true, completed_at: new Date().toISOString() };
        throw error;
    }
}
const navalLivePoller = createNavalLivePoller({
    enabled: NAVAL_LIVE_POLL_CONFIG.enabled && navalFeedEnabled,
    tickMs: NAVAL_LIVE_POLL_CONFIG.tickMs,
    runCycle: runDiagnosedNavalCycle,
});
// ── Pikud HaOref real-time siren poller (1.5s interval) ──────────────────────
// Runs independently of the 5-min cron — sidetracks into warzone-siren-poller.js
workerHealth.start();
startOrefPoller();
aircraftLivePoller.start();
navalLivePoller.start();
const navalIntelRunner=createNavalIntelRunner({db:supabase});
const navalIntelSchedule=cron.schedule('*/5 * * * *',()=>navalIntelRunner.run());
void navalIntelRunner.run();
let navalShutdownStarted = false;
function shutdownNavalSources(signal) {
    if (navalShutdownStarted) return;
    navalShutdownStarted = true;
    navalLivePoller.stop();
    navalIntelSchedule.stop();
    for (const provider of navalProviders) provider.shutdown?.();
    console.log(`[ais-live] stopped (${signal})`);
    setTimeout(() => process.exit(0), 50);
}
process.once("SIGINT", () => shutdownNavalSources("SIGINT"));
process.once("SIGTERM", () => shutdownNavalSources("SIGTERM"));
syncSourceRegistryFromConfig().catch((err) => {
    workerHealth.setDatabaseState("unconfirmed");
    console.error("[sources] Source registry sync failed:", err?.message || err);
});
startConflictFeedLoop();
startStatusFeedLoop();
startCopernicusLoop();
startReportingLoop();
runWorker();
