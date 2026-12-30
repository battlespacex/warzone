// apps/worker/src/conflict-feed-runner.js

import { fetchAllRssConflictItems } from "./conflict-rss-fetcher.js";
import { getRssSources } from "./conflict-sources.js";
import { fetchAllLiveHtmlConflictItems } from "./conflict-live-fetcher.js";
import { fetchAllTelegramConflictItems } from "./conflict-telegram-fetcher.js";
import { fetchReliefWebConflictItems } from "./conflict-reliefweb-fetcher.js";
import { canonicalizeConflictReportUrl, hasOperationalEventSignal, resolveEventLocation, normalizeConflictFeedItemForStorage } from "./intelligence-normalizer.js";
import { aggregateEventQuality } from "./event-quality.js";
import { resolveSourceProfile } from "../../shared/source-quality-policy.js";
import { earliestConflictDate, CONFLICT_RETENTION_MS } from "../../shared/conflict-retention.js";
import { readConflictBackfill, maintainConflictRetention } from "./conflict-retention.js";
import { createConflictBacklogCache } from "./conflict-backlog-cache.js";
import { describeCollectionOperation } from "./collection-diagnostics.js";
import { getReportScopes, isStrategicIntelligence, summarizeIntelligenceTopic } from "../../shared/regional-intelligence.js";
import { getIntelligenceGeographyVersion } from "./offline-intelligence-geography.js";

const backlogCaches = new WeakMap();
const publisherArticleIds = new Set(getRssSources({ includeDisabled: true }).flatMap(source =>
  source.context_article_source_id ? [source.id, source.context_article_source_id] : []));

const DEDUPE_STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "after", "into", "over",
  "under", "amid", "amidst", "near", "new", "says", "say", "report", "reports",
  "reported", "update", "updates", "news", "live", "latest", "analysis", "defense",
  "defence", "military", "official", "global", "occurred"
]);

const resolvedLocationCache = new WeakMap();

function safeText(value = "") {
  return String(value || "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(value = "") {
  return safeText(value)
    .split(" ")
    .map((token) => ({
      blast: "explosion",
      blasts: "explosion",
      exploded: "explosion",
      explosions: "explosion",
      attacked: "attack",
      attacks: "attack",
      strikes: "strike",
      struck: "strike",
    })[token.trim()] || token.trim())
    .filter((token) => token && token.length >= 3 && !DEDUPE_STOP_WORDS.has(token));
}

function makeTokenSet(value = "") {
  return new Set(tokenize(value));
}

function jaccardSimilarity(a, b) {
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union ? intersection / union : 0;
}

function safeTimestamp(value) {
  const parsed = new Date(value || "").getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function getLocationBucket(item = {}) {
  let location = resolvedLocationCache.get(item);
  if (!location) {
    location = resolveEventLocation(item, { conflictIntelligence: true });
    resolvedLocationCache.set(item, location);
  }
  const country = safeText(location.country || "");
  const place = safeText(location.place || location.city || location.region || "");
  if (place) return `${location.precision || "location"}:${country}:${place}`;
  if (country) return `country:${country}`;
  return "";
}

function getIncidentAction(item = {}) {
  const text = safeText([item.title, item.summary, item.category].filter(Boolean).join(" "));
  if (/\b(?:deny|denies|denied|dispute|disputed|false report)\b/.test(text)) return "denial";
  if (/\b(?:air defense|air defence|intercept|shot down)\b/.test(text)) return "air_defence";
  if (/\b(?:explosion|blast|detonation)\b/.test(text)) return "explosion";
  if (/\b(?:airstrike|air strike|strike|struck|attack|attacked|hit)\b/.test(text)) return "strike";
  if (/\b(?:missile|rocket)\b/.test(text)) return "missile";
  if (/\b(?:drone|uav|shahed)\b/.test(text)) return "drone";
  if (/\b(?:artillery|shelling|bombardment)\b/.test(text)) return "artillery";
  if (/\b(?:cyber|malware|ransomware|network outage)\b/.test(text)) return "cyber";
  return safeText(item.category || "event") || "event";
}

function getEntityTokenSet(item = {}) {
  const text = [
    item.title,
    item.summary,
    item.country,
    item.region,
    item.category,
  ].filter(Boolean).join(" ");
  return new Set(
    tokenize(text).filter((token) =>
      token.length >= 5 ||
      /^(iran|iraq|israel|lebanon|syria|ukraine|russia|taiwan|china|yemen|gaza|faa|mod|navy|airforce|aircraft|missile|drone|notam|cyber)$/.test(token)
    )
  );
}

function getSourceReliability(item = {}) {
  return resolveSourceProfile(item).source_reliability;
}

function comparePrimaryItem(a = {}, b = {}) {
  const reliabilityDiff = getSourceReliability(b) - getSourceReliability(a);
  if (reliabilityDiff !== 0) return reliabilityDiff;
  const confidenceDiff = Number(b.confidence_score || 0) - Number(a.confidence_score || 0);
  if (confidenceDiff !== 0) return confidenceDiff;
  const summaryDiff = String(b.summary || "").length - String(a.summary || "").length;
  if (summaryDiff !== 0) return summaryDiff;
  return safeTimestamp(b.published_at || b.fetched_at) - safeTimestamp(a.published_at || a.fetched_at);
}

let comparisonFeatures = null;
function comparisonFeature(item, key, build) {
  if (!comparisonFeatures) return build();
  let features = comparisonFeatures.get(item);
  if (!features) { features = {}; comparisonFeatures.set(item, features); }
  if (!Object.hasOwn(features, key)) features[key] = build();
  return features[key];
}
function areNearDuplicateItems(a = {}, b = {}) {
  const canonicalUrlA = comparisonFeature(a, 'url', () => canonicalizeConflictReportUrl(a.url || a.guid || ""));
  const canonicalUrlB = comparisonFeature(b, 'url', () => canonicalizeConflictReportUrl(b.url || b.guid || ""));
  if (canonicalUrlA && canonicalUrlA === canonicalUrlB) return true;
  if (a.raw?._context_only || b.raw?._context_only) return false;

  const titleTokensA = comparisonFeature(a, 'title', () => makeTokenSet(a.title || ""));
  const titleTokensB = comparisonFeature(b, 'title', () => makeTokenSet(b.title || ""));
  const titleSimilarity = jaccardSimilarity(titleTokensA, titleTokensB);
  if (titleSimilarity === 0) return false;

  const summaryTokensA = comparisonFeature(a, 'summary', () => makeTokenSet(a.summary || ""));
  const summaryTokensB = comparisonFeature(b, 'summary', () => makeTokenSet(b.summary || ""));
  const summarySimilarity = jaccardSimilarity(summaryTokensA, summaryTokensB);
  const entitySimilarity = jaccardSimilarity(comparisonFeature(a, 'entities', () => getEntityTokenSet(a)), comparisonFeature(b, 'entities', () => getEntityTokenSet(b)));
  const locationA = comparisonFeature(a, 'location', () => getLocationBucket(a));
  const locationB = comparisonFeature(b, 'location', () => getLocationBucket(b));
  const locationCompatible = locationA === locationB;
  const actionA = comparisonFeature(a, 'action', () => getIncidentAction(a));
  const actionB = comparisonFeature(b, 'action', () => getIncidentAction(b));
  const actionCompatible = actionA === actionB || actionA === "denial" || actionB === "denial";
  const timeDeltaMs = Math.abs(safeTimestamp(a.published_at || a.fetched_at) - safeTimestamp(b.published_at || b.fetched_at));
  const within6Hours = timeDeltaMs <= 6 * 60 * 60 * 1000;
  const within12Hours = timeDeltaMs <= 12 * 60 * 60 * 1000;
  const within18Hours = timeDeltaMs <= 18 * 60 * 60 * 1000;

  if (!actionCompatible) return false;
  if (!locationA || !locationB) {
    // Without a common incident location, only identical substantive reporting supports a merge.
    return within6Hours && summaryTokensA.size >= 6 && safeText(a.title) === safeText(b.title) &&
      safeText(a.summary) === safeText(b.summary);
  }
  if (titleSimilarity >= 0.96 && within18Hours && locationCompatible &&
      (!summaryTokensA.size || !summaryTokensB.size || summarySimilarity >= 0.56)) return true;
  if (titleSimilarity >= 0.84 && summarySimilarity >= 0.56 && within12Hours && locationCompatible) return true;
  if (titleSimilarity >= 0.72 && entitySimilarity >= 0.68 && summarySimilarity >= 0.56 && within6Hours && locationCompatible
      && locationA && locationA === locationB && !locationA.startsWith("country:")) return true;
  if (within6Hours && locationA === locationB && locationA.startsWith("EXACT:") &&
      actionA === actionB && titleSimilarity >= 0.72) {
    const facilityTokens = new Set(tokenize(locationA.split(":").at(-1)));
    facilityTokens.add(actionA);
    // A named facility can be abbreviated. Match short dispatches containing
    // only that facility and the same action without dropping other details.
    return [...summaryTokensA, ...summaryTokensB].every(token => facilityTokens.has(token));
  }
  return false;
}

function mergeDuplicateGroup(items = []) {
  const ordered = [...items].sort(comparePrimaryItem);
  // A second feed for the same public headline is neither independent
  // corroboration nor permission to inherit another feed's media or narrative.
  const context = ordered.find(item => item.raw?._context_only === true);
  if (context) return context;
  const quality = aggregateEventQuality(ordered);
  const primaryUrl = canonicalizeConflictReportUrl(ordered[0].url || ordered[0].guid || "");
  const primary = {
    ...ordered[0],
    published_at: earliestConflictDate(...ordered.filter(item => item === ordered[0] || (primaryUrl &&
      canonicalizeConflictReportUrl(item.url || item.guid || "") === primaryUrl)).map(item => item.published_at)),
  };
  const supporting = ordered.slice(1).map((item) => ({
    source_id: item.source_id || null,
    source_name: item.source_name || null,
    source_type: item.source_type || null,
    source_category: item.source_category || null,
    source_family: resolveSourceProfile(item).source_family,
    source_tier: resolveSourceProfile(item).source_tier,
    url: item.url || null,
    published_at: item.published_at || null,
  }));
  const existingRaw = primary.raw && typeof primary.raw === "object" && !Array.isArray(primary.raw)
    ? primary.raw
    : {};
  primary.raw = {
    ...existingRaw,
    ...(supporting.length > 0 && { _earliest_supporting_publication_at: earliestConflictDate(
      ...ordered.flatMap(item => [item.published_at, item.raw?._earliest_supporting_publication_at])
    ) }),
    _event_quality: quality,
    _dedupe: {
      merged: supporting.length > 0,
      supporting_source_count: supporting.length,
      supporting_sources: supporting,
      raw_report_count: quality.raw_report_count,
      independent_source_family_count: quality.independent_source_family_count,
    },
  };
  const primaryProfile = resolveSourceProfile(primary);
  primary.source_class = primaryProfile.source_class;
  primary.source_tier = primaryProfile.source_tier;
  primary.source_reliability = primaryProfile.source_reliability;
  primary.source_family = primaryProfile.source_family;
  primary.official_status = primaryProfile.official_status;
  primary.corroboration_state = quality.corroboration_state;
  primary.confidence_score = quality.confidence;
  primary.supporting_source_count = supporting.length;
  primary.source_count = quality.raw_report_count;
  primary.raw_report_count = quality.raw_report_count;
  primary.independent_source_family_count = quality.independent_source_family_count;
  return primary;
}

function dedupeConflictItems(items = [], {metrics = null} = {}) {
  const previous = comparisonFeatures; comparisonFeatures = new WeakMap();
  try {
    const ordered = [...(Array.isArray(items) ? items : [])].sort(comparePrimaryItem);
    const groups = [], byUrl = new Map(), byToken = new Map();
    for (const item of ordered) {
      const url = comparisonFeature(item, 'url', () => canonicalizeConflictReportUrl(item.url || item.guid || ''));
      const tokens = comparisonFeature(item, 'title', () => makeTokenSet(item.title || ''));
      // Index every alias, including URLs first seen on a supporting report.
      if (url && byUrl.has(url)) {
        groups[byUrl.get(url)].push(item);
        continue;
      }
      const candidates = new Set();
      for (const token of tokens) for (const index of byToken.get(token) || []) candidates.add(index);
      let match = -1;
      for (const index of [...candidates].sort((a,b)=>a-b)) {
        if (metrics) metrics.comparisons = (metrics.comparisons || 0) + 1;
        if (areNearDuplicateItems(groups[index][0], item)) { match = index; break; }
      }
      if (match >= 0) {
        groups[match].push(item);
        if (url) byUrl.set(url, match);
      }
      else {
        const index = groups.length; groups.push([item]);
        if (url) byUrl.set(url, index);
        for (const token of tokens) { if (!byToken.has(token)) byToken.set(token, []); byToken.get(token).push(index); }
      }
    }
    return groups.map(group => mergeDuplicateGroup(group));
  } finally { comparisonFeatures = previous; }
}

function summarizeSourceHealth(resultGroups = []) {
  const entries = resultGroups.flatMap((group) => group?.results || []).map((result) => ({
    source_id: result.source?.id || null,
    source_name: result.source?.name || null,
    status: result.health?.status || (result.ok ? "healthy" : "failing"),
    outcome: result.skipped ? "cooldown" : !result.ok ? "failed" : result.fetched_count ? "fetched" : "empty",
    retrieved_count: result.fetched_count || 0,
    parsed_count: result.parsed_count ?? null,
    invalid_item_count: result.invalid_item_count ?? null,
    relevance_rejected_count: result.relevance_rejected_count ?? null,
    accepted_count: result.count ?? result.items?.length ?? 0,
    last_success: result.health?.last_success || null,
    retry_after: result.health?.retry_after || null,
    ...describeCollectionOperation(result.source,
      result.skipped ? "cooldown" : !result.ok ? "failed" : result.fetched_count ? "fetched" : "empty", {
        health: result.health, error: typeof result.error === "string" ? { message: result.error } : result.error,
        fetched: result.fetched_count, parsed: result.parsed_count, accepted: result.count ?? result.items?.length,
        duplicates: result.duplicates,
        rejected: result.rejections ? Object.values(result.rejections).reduce((sum, count) => sum + count, 0) :
          Number.isSafeInteger(result.parsed_count) && result.ok ?
          result.parsed_count - (result.items?.length || 0) : null,
        reused: result.reused,
      }),
    windows: result.windows,
    rejections: result.rejections,
  }));
  const counts = entries.reduce((out, entry) => {
    out[entry.status] = (out[entry.status] || 0) + 1;
    return out;
  }, {});
  return { counts, entries };
}

async function collectConflictGroup(id, fetchGroup) {
  try { return await fetchGroup(); }
  catch (error) {
    return { source_count: 1, success_count: 0, failed_count: 1, item_count: 0, items: [],
      results: [{ source: { id, type: "group" }, ok: false, error }] };
  }
}

async function runConflictFeedFetch(options = {}) {
  const includeReliefWeb = options.includeReliefWeb ?? false;

  const rssResult = await collectConflictGroup("conflict-rss", options.fetchRss || fetchAllRssConflictItems);
  const liveHtmlResult = await collectConflictGroup("conflict-live", options.fetchLiveHtml || fetchAllLiveHtmlConflictItems);
  const telegramResult = await collectConflictGroup("conflict-telegram", options.fetchTelegram || fetchAllTelegramConflictItems);

  let reliefWebResult = {
    ok: false,
    count: 0,
    items: [],
    skipped: true,
    error: null
  };

  if (includeReliefWeb) {
    const relief = await collectConflictGroup("reliefweb-reports", async () => ({
      results: [await (options.fetchReliefWeb || fetchReliefWebConflictItems)({ limit: 50, minimumScore: 10 })],
    }));
    reliefWebResult = relief.results[0];
  }

  const candidates = [
    ...rssResult.items,
    ...liveHtmlResult.items,
    ...telegramResult.items,
    ...(reliefWebResult.items || [])
  ];
  const items = dedupeConflictItems(candidates);
  const reliefSummary = includeReliefWeb
    ? { results: [{ ...reliefWebResult, source: reliefWebResult.source || { id: "reliefweb", type: "api" } }] } : null;
  const sourceHealth = summarizeSourceHealth([rssResult, liveHtmlResult, telegramResult, reliefSummary]);

  const cooldownSourceCount = sourceHealth.entries.filter((entry) => entry.outcome === "cooldown").length;
  const failedSourceCount = sourceHealth.entries.filter((entry) => entry.outcome === "failed").length;
  const sourceCount = sourceHealth.entries.length;
  const unavailableCount = failedSourceCount + cooldownSourceCount;

  return {
    fetched_at: new Date().toISOString(),

    rss: {
      source_count: rssResult.source_count,
      success_count: rssResult.success_count,
      failed_count: rssResult.failed_count,
      fetched_item_count: rssResult.fetched_item_count || 0,
      filtered_item_count: rssResult.filtered_item_count || rssResult.item_count,
      item_count: rssResult.item_count
    },

    live_html: {
      source_count: liveHtmlResult.source_count,
      success_count: liveHtmlResult.success_count,
      failed_count: liveHtmlResult.failed_count,
      fetched_item_count: liveHtmlResult.fetched_item_count || 0,
      filtered_item_count: liveHtmlResult.filtered_item_count || liveHtmlResult.item_count,
      item_count: liveHtmlResult.item_count
    },

    telegram: {
      source_count: telegramResult.source_count,
      success_count: telegramResult.success_count,
      failed_count: telegramResult.failed_count,
      fetched_item_count: telegramResult.fetched_item_count || 0,
      filtered_item_count: telegramResult.filtered_item_count || telegramResult.item_count,
      item_count: telegramResult.item_count
    },

    reliefweb: {
      ok: reliefWebResult.ok,
      skipped: reliefWebResult.skipped || false,
      fetched_item_count: reliefWebResult.fetched_count || 0,
      item_count: reliefWebResult.count || 0,
      error: reliefWebResult.error || null
    },

    source_count: sourceCount,
    successful_source_count: sourceCount - unavailableCount,
    failed_source_count: failedSourceCount,
    cooldown_source_count: cooldownSourceCount,
    collection: unavailableCount >= sourceCount ? "unavailable" : unavailableCount === 0 ? "available" : "degraded",
    empty_source_count: sourceHealth.entries.filter((entry) => entry.outcome === "empty").length,
    fetched_item_count:
      (rssResult.fetched_item_count || 0)
      + (liveHtmlResult.fetched_item_count || 0)
      + (telegramResult.fetched_item_count || 0)
      + (reliefWebResult.fetched_count || 0),
    filtered_item_count: items.length,
    duplicate_report_count: candidates.length - items.length,
    total_items: items.length,
    source_health: sourceHealth,
    items
  };
}

async function runConflictFeedSync(options = {}) {
  const logger = options.logger || console;
  const startedAt = Date.now();
  let failureStage = "collection";
  let fetchResult;

  try {
    logger.log("[conflict] conflict feed sync started");

    fetchResult = await (options.fetchFeed || runConflictFeedFetch)(options);
    failureStage = "storage";

    logger.log(`[conflict] RSS source count: ${fetchResult.rss.source_count}`);
    logger.log(`[conflict] Live HTML source count: ${fetchResult.live_html.source_count}`);
    logger.log(`[conflict] Telegram source count: ${fetchResult.telegram.source_count}`);
    logger.log(`[conflict] fetched item count: ${fetchResult.fetched_item_count}`);
    logger.log(`[conflict] filtered item count: ${fetchResult.filtered_item_count}`);
    logger.log(`[conflict] failed source count: ${fetchResult.failed_source_count}`);
    logger.log(`[conflict] cooldown sources=${fetchResult.cooldown_source_count || 0} empty sources=${fetchResult.empty_source_count || 0}`);
    logger.log(`[conflict] source health: ${JSON.stringify(fetchResult.source_health?.counts || {})}`);

    const { upsertConflictFeedItems } = await import("./conflict-supabase-writer.js");
    const { supabase } = await import("./supabase.js");
    const db = options.db || supabase;
    const writeResult = await upsertConflictFeedItems(fetchResult.items, { db });
    const insertedCount = writeResult.inserted_count || 0;
    const reportedStorage = new Map();
    const measuredAt = Date.now();
    for (const item of writeResult.items || []) {
      const publication = Date.parse(item.published_at || "");
      if (item.is_conflict_relevant && publication > measuredAt - CONFLICT_RETENTION_MS && publication <= measuredAt) {
        reportedStorage.set(item.source_id, (reportedStorage.get(item.source_id) || 0) + 1);
      }
    }
    for (const entry of fetchResult.source_health?.entries || []) {
      if (!["fetched", "empty"].includes(entry.outcome) || publisherArticleIds.has(entry.source_id)) continue;
      entry.stored = writeResult.ok ? writeResult.writtenBySource?.[entry.source_id] || 0 : null;
      entry.intelWire = writeResult.ok ? reportedStorage.get(entry.source_id) || 0 : null;
    }

    logger.log(`[conflict] raw inserted=${insertedCount} updated=${writeResult.updated_count || 0} duplicates=${writeResult.duplicate_count || 0} unchanged=${writeResult.unchanged_count || 0} freshness=${writeResult.freshness_count || 0}`);
    logger.log(`[conflict] per-source diagnostics: ${JSON.stringify(fetchResult.source_health?.entries || [])}`);

    if (!writeResult.ok) {
      logger.error(`[conflict] Supabase write failed: ${writeResult.error || "unknown error"}`);
    }

    let repairResult = null;
    let promotionResult = {
      ok: true,
      skipped: true,
      promoted_count: 0
    };

    if (options.promoteEvents !== false) {
      failureStage = "backlog";
      const { promoteConflictFeedItemsToEvents } = await import("./conflict-event-promoter.js");
      const now = Date.now();
      let memoize;
      if (options.optimizeBacklog !== false) {
        if (!backlogCaches.has(db)) backlogCaches.set(db, createConflictBacklogCache());
        memoize = backlogCaches.get(db)(options.backlogMetrics);
      }
      const backlog = await readConflictBackfill(db, { now });
      const geographyVersion = getIntelligenceGeographyVersion();
      const locationRepairs = backlog.filter((item) => item.raw?._context_only !== true &&
        (item.lat == null || item.lon == null) && (!geographyVersion || item.raw?._geography_version !== geographyVersion))
        .slice(0, 24)
        .map((item) => {
          const repair = () => {
            const normalized = normalizeConflictFeedItemForStorage(item);
            const reviewed = geographyVersion && normalized.raw?._geography_version === geographyVersion;
            const resolvedPoint = normalized.lat != null && normalized.lon != null;
            const resolvedCountry = !item.country && item.is_conflict_relevant && normalized.country &&
              ["text_region", "text_country_context"].includes(normalized.raw?._event_location?.method) &&
              hasOperationalEventSignal(item.title) && !isStrategicIntelligence(summarizeIntelligenceTopic(item.title, item.summary));
            return reviewed || resolvedPoint || resolvedCountry ? normalized : null;
          };
          return memoize ? memoize(`geography:${geographyVersion || "catalog"}`, item, repair, (value) => value === null) : repair();
        })
        .filter(Boolean);
      if (locationRepairs.length) {
        failureStage = "repair";
        repairResult = await upsertConflictFeedItems(locationRepairs, { db, now });
        logger.log(`[conflict] stored geographic enrichments=${repairResult.updated_count || 0} ok=${repairResult.ok}`);
      }
      failureStage = "promotion";
      promotionResult = await promoteConflictFeedItemsToEvents(backlog, { logger, db, now, memoize });
      promotionResult.retained_report_count = backlog.length;
      promotionResult.collected_report_count = fetchResult.fetched_item_count || 0;

      logger.log(`[conflict] promoted event count: ${promotionResult.promoted_count || 0}`);
      logger.log(`[conflict] operational candidate count: ${promotionResult.candidate_count || 0}`);
      logger.log(`[conflict] promotion diagnostics: ${JSON.stringify(promotionResult)}`);
    }
    failureStage = "retention";
    const retention = await maintainConflictRetention(db, logger);
    const storedByScope = {};
    for (const item of writeResult.items || []) {
      const report = getReportScopes(item);
      for (const scope of ["global", ...report.scopes]) {
        const counts = storedByScope[scope] ||= { processed: 0, coordinates: 0, countryLevel: 0, unresolved: 0 };
        counts.processed++;
        if (item.lat != null && item.lon != null) counts.coordinates++;
        else if (report.basis === "country") counts.countryLevel++;
        else if (report.basis === "unresolved") counts.unresolved++;
      }
    }
    const failedStages = [
      ...(!writeResult.ok ? ["storage"] : []),
      ...(repairResult?.ok === false ? ["repair"] : []),
      ...(promotionResult.ok === false ? ["promotion"] : []),
      ...(!retention.ok ? [retention.migration_required ? "retention_migration" : "retention"] : []),
    ];

    logger.log(`[conflict] conflict feed sync finished in ${Date.now() - startedAt}ms`);

    return {
      ok: failedStages.length === 0,
      failedStages,
      fetched_at: fetchResult.fetched_at,
      fetched_item_count: fetchResult.fetched_item_count,
      filtered_item_count: fetchResult.filtered_item_count,
      successful_source_count: fetchResult.successful_source_count,
      failed_source_count: fetchResult.failed_source_count,
      cooldown_source_count: fetchResult.cooldown_source_count || 0,
      empty_source_count: fetchResult.empty_source_count || 0,
      collection: fetchResult.collection,
      inserted_count: insertedCount,
      storedByScope,
      promoted_event_count: promotionResult.promoted_count || 0,
      fetch: fetchResult,
      write: writeResult,
      repair: repairResult,
      promotion: promotionResult,
      retention
    };
  } catch (error) {
    logger.error("[conflict] Conflict feed sync failed:", error?.stack || error?.message || error);

    return {
      ok: false,
      failedStages: [failureStage],
      fetch: fetchResult,
      successful_source_count: fetchResult?.successful_source_count,
      failed_source_count: fetchResult?.failed_source_count,
      empty_source_count: fetchResult?.empty_source_count,
      cooldown_source_count: fetchResult?.cooldown_source_count,
      error: error?.message || String(error)
    };
  }
}

export {
  areNearDuplicateItems,
  dedupeConflictItems,
  mergeDuplicateGroup,
  summarizeSourceHealth,
  runConflictFeedFetch,
  runConflictFeedSync
};
