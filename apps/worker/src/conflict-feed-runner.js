// apps/worker/src/conflict-feed-runner.js

import { fetchAllRssConflictItems } from "./conflict-rss-fetcher.js";
import { getRssSources } from "./conflict-sources.js";
import { fetchAllLiveHtmlConflictItems } from "./conflict-live-fetcher.js";
import { fetchAllTelegramConflictItems } from "./conflict-telegram-fetcher.js";
import { fetchReliefWebConflictItems } from "./conflict-reliefweb-fetcher.js";
import { canonicalizeConflictReportUrl, hasOperationalEventSignal, normalizeConflictFeedItemForStorage } from "./intelligence-normalizer.js";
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

function safeTimestamp(value) {
  const parsed = new Date(value || "").getTime();
  return Number.isFinite(parsed) ? parsed : 0;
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

function areNearDuplicateItems(a = {}, b = {}) {
  const canonical = canonicalizeConflictReportUrl(a.url || a.guid || '');
  return Boolean(canonical && canonical === canonicalizeConflictReportUrl(b.url || b.guid || ''));
}

function mergeDuplicateGroup(items = []) {
  const ordered = [...items].sort(comparePrimaryItem);
  // A second feed for the same public headline is neither independent
  // corroboration nor permission to inherit another feed's media or narrative.
  const context = ordered.find(item => item.raw?._context_only === true);
  if (context) return context;
  const quality = aggregateEventQuality(ordered);
  const primaryUrl = canonicalizeConflictReportUrl(ordered[0].url || ordered[0].guid || "");
  const editions = primaryUrl ? ordered.filter(item => canonicalizeConflictReportUrl(item.url || item.guid || '') === primaryUrl) : ordered.slice(0, 1);
  const primary = {
    ...ordered[0],
    published_at: earliestConflictDate(...editions.map(item => item.published_at)),
  };
  const additionalText = [...new Set(editions.slice(1).flatMap(item => [item.summary, item.raw?.full_content, item.raw?.['content:encoded']]))]
    .filter(text => typeof text === 'string' && text !== primary.summary && text !== primary.raw?.full_content &&
      text !== primary.raw?.['content:encoded']).join(' ').slice(0, 8000);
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
    ...(additionalText && { _latest_article_update: additionalText }),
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

function dedupeConflictItems(items = []) {
  const groups = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const key = canonicalizeConflictReportUrl(item.url || item.guid || '') || Symbol();
    const group = groups.get(key) || [];
    group.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].map(group => mergeDuplicateGroup(group));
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
    latestPublication: result.latestPublication,
    duplicatesPassedToMerge: result.duplicatesPassedToMerge,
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

  const rssResult = await collectConflictGroup("conflict-rss", () =>
    (options.fetchRss || fetchAllRssConflictItems)({ sources: options.rssSources }));
  const liveHtmlResult = await collectConflictGroup("conflict-live", () =>
    (options.fetchLiveHtml || fetchAllLiveHtmlConflictItems)({ sources: options.liveSources }));
  const telegramResult = await collectConflictGroup("conflict-telegram", () =>
    (options.fetchTelegram || fetchAllTelegramConflictItems)({ sources: options.telegramSources }));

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
  const rejectionReasons = {};
  let feedDuplicates = 0;
  let duplicatesPassedToMerge = 0;
  for (const entry of sourceHealth.entries) {
    feedDuplicates += entry.duplicates || 0;
    duplicatesPassedToMerge += entry.duplicatesPassedToMerge || 0;
    for (const [reason, amount] of Object.entries(entry.rejections || {})) {
      rejectionReasons[reason] = (rejectionReasons[reason] || 0) + amount;
    }
  }
  const fetched = (rssResult.fetched_item_count || 0) + (liveHtmlResult.fetched_item_count || 0)
    + (telegramResult.fetched_item_count || 0) + (reliefWebResult.fetched_count || 0);
  const duplicateReports = candidates.length - items.length;
  const crossFeedDuplicates = Math.max(0, duplicateReports - duplicatesPassedToMerge);
  const identifiedRejections = Object.values(rejectionReasons).reduce((sum, count) => sum + count, 0);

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
    fetched_item_count: fetched,
    filtered_item_count: items.length,
    duplicate_report_count: duplicateReports,
    rejection_breakdown: {
      reasons: rejectionReasons, feedDuplicates, crossFeedDuplicates,
      unclassified: Math.max(0, fetched - items.length - feedDuplicates - crossFeedDuplicates - identifiedRejections),
      failedSources: failedSourceCount,
      parseFailedSources: sourceHealth.entries.filter(entry => entry.failure === "parse").length,
    },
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
