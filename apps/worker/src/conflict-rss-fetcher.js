// apps/worker/src/conflict-rss-fetcher.js
import { CONFLICT_RETENTION_MS } from "../../shared/conflict-retention.js";
import { classifyCyberRelevance } from '../../shared/cyber-relevance.js';
import { isStrategicIntelligence, summarizeIntelligenceTopic } from "../../shared/regional-intelligence.js";
import { recordPublicationWindow } from "../../shared/source-coverage-metrics.js";
import { canonicalizeConflictReportUrl, classifyConflictReport, resolveEventLocation } from "./intelligence-normalizer.js";
import { parseAbsolutePublicationDate } from "./conflict-article-publication.js";
import { createQuotaFetch } from "../../shared/provider-quota.js";
import { ExpiringCache } from "./runtime-bounds.js";
import { readSharedRss } from "./shared-rss-download.js";
import { contextArticleUrl, readContextArticlePolicy } from "./context-article-policy.js";
import { publicSourceFetch } from "./public-source-fetch.js";

import Parser from "rss-parser";
import { getRssSources } from "./conflict-sources.js";
import { conflictRejectionReason, enrichConflictItem } from "./conflict-filter.js";
import { enrichConflictItemsWithArticleMetadata } from "./conflict-media-enricher.js";
import {
  formatSourceFailure,
  getSourceHealth,
  recordSourceFailure,
  recordSourceSuccess,
  shouldLogSourceFailure,
  shouldAttemptSource,
} from "./source-health.js";

const parser = new Parser({
  headers: {
    "User-Agent": "StratOps Conflict Feed Worker/1.0"
  },
  xml2js: {
    // rss-parser calls toISOString on Atom dates before item validation.
    // Ignore malformed dates so other date fields and entries still get evaluated.
    valueProcessors: [(value, tag) =>
      (tag === "published" || tag === "updated") && !parseAbsolutePublicationDate(value) ? "" : value],
  },
  customFields: {
    item: [
      ["pubDate", "sourceRssPublication"],
      ["published", "sourceAtomPublication"],
      ["updated", "sourceAtomUpdated"],
      ["dc:date", "sourceDcPublication"],
      ["link", "sourceLinks", { keepArray: true }],
      ["content:encoded", "content:encoded"],
      ["dc:creator", "dc:creator"],
      ["media:content", "media:content", { keepArray: true }],
      ["media:thumbnail", "media:thumbnail", { keepArray: true }],
      ["media:group", "media:group", { keepArray: true }],
      ["enclosure", "enclosure", { keepArray: true }],
    ]
  }
});

const RSS_USER_AGENT = "StratOps Conflict Feed Worker/1.0";
const DEFAULT_RSS_FETCH_TIMEOUT_MS = 15000;
const DEFAULT_RSS_FETCH_CONCURRENCY = 6;
const contextFetchWindows = new ExpiringCache({ capacity: 128, ttlMs: 60 * 60_000 });
const contextValidators = new ExpiringCache({ capacity: 32, ttlMs: 4 * 60 * 60_000 });
const MAX_CONTEXT_XML = 1_048_576;
const HUMANITARIAN_CONTEXT = /\b(?:humanitarian|displaced|displacement|refugees?|civilian protection|food insecurity|food aid|malnutrition|famine|relief aid)\b/i;
const STRATEGIC_CONTEXT = /\b(?:elections?|governance|diplomac(?:y|tic)|sanctions?|peace talks|peace process|human rights|press freedom|civil society|public health|disaster recovery|earthquakes?|cyclones?|floods?|flooding|climate adaptation|emergency management|migration|regional cooperation)\b/i;
const TACTICAL_CONTEXT = /\b(?:military|troops?|soldiers?|forces?|fighters?|combatants?|brigades?|battalions?|militias?|patrols?|convoys?|drones?|missiles?|weapons?|airstrikes?|shelling|artillery|deployed|deployments?|maneuvers?|movements?|positions?|coordinates?|checkpoints?|front[- ]?lines?|targets?|bases?|vessels?|aircraft|ships?|routes?)\b|[-+]?\d{1,3}\.\d{2,}\s*[,;/ ]\s*[-+]?\d{1,3}\.\d{2,}|\d+\s*[°º′″]/i;

function readPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(String(value || ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const RSS_FETCH_TIMEOUT_MS = readPositiveInteger(
  process.env.CONFLICT_RSS_FETCH_TIMEOUT_MS,
  DEFAULT_RSS_FETCH_TIMEOUT_MS
);

const RSS_FETCH_CONCURRENCY = Math.max(
  1,
  readPositiveInteger(process.env.CONFLICT_RSS_FETCH_CONCURRENCY, DEFAULT_RSS_FETCH_CONCURRENCY)
);

async function fetchRssXml(url, contextOnly, fetchImpl, diagnostics) {
  const cached = contextOnly ? contextValidators.get(url) : null;
  const response = await createQuotaFetch({ fetchImpl })(url, {
    ...(contextOnly ? { redirect: "error" } : {}),
    signal: AbortSignal.timeout(RSS_FETCH_TIMEOUT_MS),
    headers: {
      "User-Agent": RSS_USER_AGENT,
      ...(cached?.etag && { "If-None-Match": cached.etag }),
      ...(cached?.modified && { "If-Modified-Since": cached.modified }),
    }
  });
  if (diagnostics) diagnostics.httpStatus = response.status;
  if (response.status === 304 && cached) return cached.xml;

  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    error.headers = response.headers;
    throw error;
  }

  let xml;
  if (contextOnly && response.body) {
    let size = 0;
    const parts = [];
    for await (const part of response.body) {
      size += part.length;
      if (size > MAX_CONTEXT_XML) throw new Error("RSS response exceeds the context feed size limit");
      parts.push(part);
    }
    xml = Buffer.concat(parts).toString("utf8");
  } else xml = await response.text();
  if (response.headers.get("content-type")?.includes("text/html") ||
      !/<(?:rss|feed|rdf:RDF)(?=[\s>])/i.test(xml)) throw new Error("RSS feed not recognized");
  if (contextOnly && (Buffer.byteLength(xml) > MAX_CONTEXT_XML || /<!DOCTYPE|<!ENTITY/i.test(xml))) {
    throw new Error("Unsupported context feed document");
  }
  if (contextOnly) contextValidators.set(url, {
    xml, etag: response.headers.get("etag"), modified: response.headers.get("last-modified"),
  });
  return xml;
}

export async function probeConflictRssSource(source, now = Date.now(), { fetchImpl, previews = false } = {}) {
  const diagnostics = {};
  try {
    const xml = await fetchRssXml(source.url, true, fetchImpl, diagnostics);
    const result = await parseConflictRss(xml, source, now);
    return {
      ok: true, httpStatus: diagnostics.httpStatus, adapterCompatible: true,
      entries: result.parsedCount, recent72h: result.windows[72], latestPublication: result.latestPublication,
      eligible: source.requires_context_probe ? result.items.length : null,
      ...(source.requires_context_probe && { rejections: result.rejections }),
      ...(previews && source.context_only && { previews: result.items.slice(0, 3).map(item => ({
        title: item.title.slice(0, 250), url: item.url, publishedAt: item.published_at,
      })) }),
    };
  } catch (error) {
    return { ok: false, httpStatus: Number.isInteger(error.status) ? error.status : diagnostics.httpStatus ?? null, adapterCompatible: false };
  }
}

function sleep(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

async function runWithConcurrency(items = [], concurrency = RSS_FETCH_CONCURRENCY, worker) {
  const sourceItems = Array.isArray(items) ? items : [];
  const limit = Math.max(1, Math.min(Number(concurrency || 1), sourceItems.length || 1));
  const results = new Array(sourceItems.length);
  let nextIndex = 0;

  await Promise.all(Array.from({ length: limit }, async () => {
    while (nextIndex < sourceItems.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(sourceItems[currentIndex], currentIndex);
    }
  }));

  return results;
}

function cleanHtml(value = "") {
  return String(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTextValue(value) {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map(extractTextValue).filter(Boolean).join(" ").trim();
  }
  if (typeof value === "object") {
    const direct = extractTextValue(value._ || value["#text"] || value.title || value.value || "");
    if (direct) return direct;
    return Object.values(value).map(extractTextValue).filter(Boolean).join(" ").trim();
  }
  return "";
}

function toNonEmptyArray(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  return value ? [value] : [];
}

function extractItemCategories(item = {}) {
  const values = [
    ...toNonEmptyArray(item.categories),
    ...toNonEmptyArray(item.category),
    ...toNonEmptyArray(item["dc:subject"])
  ];
  const seen = new Set();
  return values
    .map((entry) => cleanHtml(extractTextValue(entry)))
    .filter(Boolean)
    .filter((entry) => {
      const key = entry.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function extractPrimaryMedia(item = {}) {
  const mediaContent = toNonEmptyArray(item["media:content"]);
  const mediaThumbnail = toNonEmptyArray(item["media:thumbnail"]);
  const enclosure = toNonEmptyArray(item.enclosure);
  const mediaGroup = toNonEmptyArray(item["media:group"]);

  const firstContent =
    mediaContent.find((entry) => entry?.url) ||
    mediaGroup.flatMap((group) => toNonEmptyArray(group?.["media:content"] || group?.content)).find((entry) => entry?.url) ||
    enclosure.find((entry) => entry?.url) ||
    null;
  const firstThumb =
    mediaThumbnail.find((entry) => entry?.url) ||
    mediaGroup.flatMap((group) => toNonEmptyArray(group?.["media:thumbnail"] || group?.thumbnail)).find((entry) => entry?.url) ||
    null;

  return {
    image_url: firstThumb?.url || firstContent?.url || null,
    thumbnail_url: firstThumb?.url || firstContent?.url || null,
    media: {
      enclosure,
      media_content: mediaContent,
      media_thumbnail: mediaThumbnail,
      media_group: mediaGroup,
    }
  };
}

function normalizeRssItem(item = {}, source = {}) {
  const summary =
    extractTextValue(item.contentSnippet) ||
    extractTextValue(item.summary) ||
    extractTextValue(item.content) ||
    extractTextValue(item.description) ||
    "";

  const categories = extractItemCategories(item);
  const media = extractPrimaryMedia(item);
  const author = cleanHtml(extractTextValue(item.creator || item.author || item["dc:creator"] || "")) || null;

  return {
    source_id: source.id,
    source_name: source.name,
    source_type: source.type,
    source_category: source.category,
    source_base_url: source.base_url || null,
    allowPublicUrl: true,

    title: cleanHtml(extractTextValue(item.title) || "Untitled"),
    summary: cleanHtml(summary),
    url: item.link || item.guid || null,
    guid: item.guid || item.link || null,
    canonical_url: item.link || item.guid || null,
    author,
    categories,
    image_url: media.image_url,
    thumbnail_url: media.thumbnail_url,

    // rss-parser can synthesize pubDate from Atom's updated field or assume a zone.
    published_at: rssPublication(item, source),
    fetched_at: new Date().toISOString(),

    raw: {
      ...item,
      author,
      categories,
      image_url: media.image_url,
      thumbnail_url: media.thumbnail_url,
      source_id: source.id,
      source_name: source.name,
      source_type: source.type,
      source_category: source.category,
      source_base_url: source.base_url || null,
      allowPublicUrl: true,
      ...media.media
    }
  };
}

function rssPublication(item, source, publisher) {
  // The Geneva RSS publisher emits explicit Central European zone labels.
  const rssDate = source?.id === "un-geneva-press-items"
    ? String(item.sourceRssPublication || "").replace(/\b(CET|CEST)$/, zone => zone === "CET" ? "+0100" : "+0200")
    : item.sourceRssPublication;
  return parseAbsolutePublicationDate(item.sourceAtomPublication) ||
    parseAbsolutePublicationDate(rssDate) || parseAbsolutePublicationDate(item.sourceDcPublication) ||
    (publisher?.atomUpdatedIsPublication === true ? parseAbsolutePublicationDate(item.sourceAtomUpdated) : null);
}

function publicArticleUrl(link, guid, base) {
  for (const [value, origin] of [[link, base], [guid, undefined]]) {
    if (typeof value !== "string" || !value.trim()) continue;
    try {
      const url = new URL(value, origin);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href;
    } catch {}
  }
  return null;
}

function contextArticleLink(links, publisher) {
  for (const link of toNonEmptyArray(links)) {
    const attributes = link?.$;
    if (attributes?.rel && attributes.rel !== "alternate") continue;
    const url = contextArticleUrl(typeof link === "string" ? link : attributes?.href || link?._, publisher);
    if (url) return url;
  }
  return null;
}

export async function parseConflictRss(xml, source, now = Date.now()) {
  const feed = await parser.parseString(xml).catch(() => {
    throw new Error("Invalid RSS or Atom document");
  });
  const parsed = feed.items || [];
  const windows = { 24: 0, 48: 0, 72: 0 };
  const rejections = {};
  const reject = reason => { rejections[reason] = (rejections[reason] || 0) + 1; };
  const accepted = [];
  const seen = new Set();
  let duplicates = 0;
  let latest = -Infinity;
  const observePublication = time => {
    recordPublicationWindow(windows, time, now);
    if (Number.isFinite(time) && time <= now) latest = Math.max(latest, time);
  };
  if (source?.context_only) {
    const publisher = readContextArticlePolicy(source);
    if (!publisher) throw new Error("Context article policy is not configured or invalid");
    for (const item of parsed) {
      const title = cleanHtml(extractTextValue(item.title));
      const narrative = title + " " + cleanHtml([
        item.contentSnippet, item.summary, item.content, item.description, item["content:encoded"]
      ].map(extractTextValue).join(" "));
      const humanitarian = HUMANITARIAN_CONTEXT.test(narrative);
      const publishedAt = rssPublication(item, source, publisher);
      const time = Date.parse(publishedAt);
      observePublication(time);
      if (!title) { reject("invalid_item"); continue; }
      if (!Number.isFinite(time)) { reject("missing_publication"); continue; }
      if (time > now) { reject("future_publication"); continue; }
      if (time <= now - CONFLICT_RETENTION_MS) { reject("expired"); continue; }
      if (TACTICAL_CONTEXT.test(narrative)) { reject("tactical"); continue; }
      const institutionalPolicy = source.context_news_profile === "ec-public-policy" &&
        /\b(?:free trade agreements?|export controls?|restrictive measures|joint statement by (?:hr\/vp|the high representative).{0,110}\bexecutions?)\b/i.test(title);
      if (!(humanitarian || (source.context_news && (STRATEGIC_CONTEXT.test(title) || institutionalPolicy)))) { reject("below_relevance"); continue; }
      const articleUrl = contextArticleLink(item.sourceLinks, publisher);
      if (!articleUrl) { reject("article_url"); continue; }
      if (seen.has(articleUrl)) { duplicates++; continue; }
      const byline = cleanHtml(extractTextValue(item["dc:creator"] || item.creator || item.author));
      const author = byline && byline.length <= 120 && !/[@<>{}\x00-\x1f]/.test(byline) && !TACTICAL_CONTEXT.test(byline) ? byline : "";
      if (publisher.requireByline && !author) { reject("missing_attribution"); continue; }
      seen.add(articleUrl);
      accepted.push({
        source_id: source.context_article_source_id || source.id,
        source_name: source.context_article_source_name || source.name,
        source_type: source.type, source_category: source.category,
        title, category: humanitarian ? "humanitarian" : "strategic", url: articleUrl, guid: articleUrl, allowPublicUrl: true,
        published_at: publishedAt, fetched_at: new Date(now).toISOString(), is_conflict_relevant: true,
        raw: { _context_only: true, allowPublicUrl: true, ...(author ? { author } : {}) },
      });
    }
  } else {
    for (const item of parsed) {
      // These fields are only used by reviewed context feed policies.
      delete item.sourceLinks;
      delete item.sourceAtomUpdated;
      const normalized = normalizeRssItem(item, source);
      const time = Date.parse(normalized.published_at || "");
      observePublication(time);
      const url = publicArticleUrl(item.link, item.guid, source.base_url || source.url);
      if (!url || !normalized.title || normalized.title === "Untitled") { reject("invalid_item"); continue; }
      if (time > now) { reject("future_publication"); continue; }
      if (time <= now - CONFLICT_RETENTION_MS) { reject("expired"); continue; }
      // An undated feed entry can still obtain its original date from the existing publisher metadata adapter.
      accepted.push({ ...normalized, url, canonical_url: url });
    }
  }
  return { parsedCount: parsed.length, items: accepted, windows, rejections, duplicates,
    latestPublication: Number.isFinite(latest) ? new Date(latest).toISOString() : null };
}

async function fetchSingleRssSource(source) {
  if (!shouldAttemptSource(source)) {
    return { source, ok: false, skipped: true, fetched_count: 0, count: 0, items: [], health: getSourceHealth(source) };
  }
  if (source.context_only && !readContextArticlePolicy(source)) {
    const error = Object.assign(new Error("Context article policy is not configured or invalid"), { code: "SOURCE_NOT_CONFIGURED" });
    return { source, ok: false, fetched_count: 0, count: 0, items: [], error, health: recordSourceFailure(source, error) };
  }
  const retryAttempts = Math.max(0, Number(source?.retry_attempts) || 0);
  const retryBackoffMs = Math.max(0, Number(source?.retry_backoff_ms) || 0);
  const minimumScore = Number.isFinite(Number(source?.minimumScore))
    ? Number(source.minimumScore)
    : 30;

  let lastError = null;

  for (let attempt = 0; attempt <= retryAttempts; attempt += 1) {
    try {
      if (attempt === 0) {
        console.log(`Fetching RSS: ${source.name}`);
      } else {
        console.log(`Retrying RSS: ${source.name} (${attempt}/${retryAttempts})`);
      }

      const { xml, reused } = source.context_only
        ? { xml: await fetchRssXml(source.url, true, source.managedSource ? publicSourceFetch : undefined), reused: false }
        : await readSharedRss(source.url, () => fetchRssXml(source.url, false));
      const now = Date.now();
      const { parsedCount, items: normalizedItems, windows, rejections, duplicates, latestPublication } = await parseConflictRss(xml, source, now);

      if (source.context_only) {
        return {
          source, ok: true, reused, fetched_count: parsedCount, parsed_count: parsedCount,
          count: normalizedItems.length, items: normalizedItems,
          windows, rejections, duplicates, latestPublication, health: recordSourceSuccess(source, parsedCount),
        };
      }
      const assessed = normalizedItems.map(item => enrichConflictItem(item, { minimumScore }));
      const potential = [...assessed.filter(item => item.is_conflict_relevant), ...assessed.filter(item => !item.is_conflict_relevant &&
        item.confidence_score >= 0 && /\b(?:military|army|navy|naval|defen[cs]e|air force|border|raid|conflict|suspected attack)\b/i
          .test(`${item.title} ${item.source_category || ''}`)).slice(0, 12)];
      const enriched = await enrichConflictItemsWithArticleMetadata(potential);
      const items = enriched.map(item => {
        const reassessed = enrichConflictItem(item, { minimumScore });
        return !reassessed.is_conflict_relevant && item.raw?.full_content && classifyConflictReport(item).eventEligible &&
            !classifyCyberRelevance(item).cyber && reassessed.confidence_score >= 0
          ? { ...reassessed, is_conflict_relevant: true } : reassessed;
      }).filter(item => item.is_conflict_relevant);
      // A number of publishers provide a terse teaser and longer context in the same feed entry.
      // Re-evaluate only plausible security headlines, using the RSS payload already received.
      const accepted = new Set(items.map((item) => item.url));
      let duplicateEntries = 0;
      for (const item of assessed) {
        if (item.is_conflict_relevant) continue;
        if (accepted.has(item.url)) { duplicateEntries++; continue; }
        const recovered = classifyRssBody(item, minimumScore, now);
        if (recovered) {
          items.push(recovered);
          accepted.add(item.url);
        } else {
          const reason = conflictRejectionReason(item);
          rejections[reason] = (rejections[reason] || 0) + 1;
        }
      }
      const datedItems = items.filter(item => {
        const time = Date.parse(item.published_at || "");
        const reason = !Number.isFinite(time) ? "missing_publication" : time > now ? "future_publication" :
          time <= now - CONFLICT_RETENTION_MS ? "expired" : null;
        if (reason) rejections[reason] = (rejections[reason] || 0) + 1;
        return !reason;
      });
      const uniqueArticleCount = new Set(datedItems.map(item => canonicalizeConflictReportUrl(item.url) || item.url)).size;

      const health = recordSourceSuccess(source, parsedCount);
      return {
        source,
        ok: true,
        reused,
        fetched_count: parsedCount,
        parsed_count: parsedCount,
        invalid_item_count: rejections.invalid_item || 0,
        relevance_rejected_count: (rejections.below_relevance || 0) + (rejections.non_operational || 0),
        windows, rejections, latestPublication, duplicates: duplicateEntries + datedItems.length - uniqueArticleCount,
        duplicatesPassedToMerge: datedItems.length - uniqueArticleCount,
        count: uniqueArticleCount,
        items: datedItems,
        health
      };
    } catch (error) {
      lastError = error;
      const status = Number(error?.status || 0);
      const permanentlyBlocked = [401, 403, 404, 406, 410, 422, 429].includes(status)
        || /certificate|unable to verify/i.test(String(error?.message || ""));
      if (attempt < retryAttempts && !permanentlyBlocked) {
        await sleep(retryBackoffMs * (attempt + 1));
        continue;
      }
      break;
    }
  }

  try {
    const health = recordSourceFailure(source, lastError);
    if (shouldLogSourceFailure(source, health)) {
      console.warn(formatSourceFailure(source, health));
    }
    return {
      source,
      ok: false,
      fetched_count: 0,
      count: 0,
      items: [],
      error: lastError?.message || "Unknown RSS error",
      health
    };
  } catch {
    return {
      source,
      ok: false,
      fetched_count: 0,
      count: 0,
      items: [],
      error: "Unknown RSS error",
      health: recordSourceFailure(source, lastError || new Error("Unknown RSS error"))
    };
  }
}

function classifyRssBody(item, minimumScore, now = Date.now()) {
  const publishedAt = Date.parse(parseAbsolutePublicationDate(item.published_at) || "");
  if (!Number.isFinite(publishedAt) || publishedAt > now || publishedAt <= now - CONFLICT_RETENTION_MS) return null;
  const topic = summarizeIntelligenceTopic(item.title);
  const strategicHeadline = isStrategicIntelligence(topic) && topic !== "exercises";
  if (strategicHeadline && /\b(?:deploy(?:ed|ment)?|position(?:ed|s)?|patrols?|convoys?|movements?|coordinates?)\b|[-+]?\d{1,3}\.\d{2,}\s*[,;/ ]\s*[-+]?\d{1,3}\.\d{2,}/i.test(item.title)) return null;
  if (!strategicHeadline && !/\b(?:ambush|army|air force|navy|military|airspace|border|insurgent|insurgency|militants?|coast guard|attack)\b/i.test(item.title)) return null;
  const body = cleanHtml(extractTextValue(item.raw?.["content:encoded"] || item.raw?.content)).slice(0, 900);
  if (!body || body === item.summary) return null;
  const classified = enrichConflictItem({ ...item, summary: body }, { minimumScore });
  if (!classified.is_conflict_relevant) return null;
  if (strategicHeadline) return { ...classified, summary: "", country: null, region: null, lat: null, lon: null,
    raw: { _context_only: true, allowPublicUrl: item.allowPublicUrl === true } };
  const { country, region } = resolveEventLocation(classified, { conflictIntelligence: true });
  // Keep the teaser for display and the bounded publisher text for downstream evidence checks.
  return { ...classified, country, region, summary: item.summary,
    raw: { source_id: item.source_id, source_name: item.source_name, allowPublicUrl: item.allowPublicUrl,
      event_country: country, event_region: region, content: body } };
}

async function fetchAllRssConflictItems(options = {}) {
  const sources = (options.sources || getRssSources()).filter(source => {
    if (!source.context_only) return true;
    if (contextFetchWindows.has(source.id)) return false;
    contextFetchWindows.set(source.id, true);
    return true;
  });

  const results = await runWithConcurrency(
    interleaveConflictRegions(sources),
    options.concurrency || RSS_FETCH_CONCURRENCY,
    (source) => fetchSingleRssSource(source)
  );

  const items = results.flatMap(result => result.items);

  return {
    fetched_at: new Date().toISOString(),
    source_count: sources.length,
    success_count: results.filter(result => result.ok).length,
    failed_count: results.filter(result => !result.ok && !result.skipped).length,
    fetched_item_count: results.reduce((total, result) => total + (result.fetched_count || 0), 0),
    filtered_item_count: items.length,
    item_count: items.length,
    results,
    items
  };
}

export function interleaveConflictRegions(sources) {
  const groups = new Map();
  for (const source of sources) {
    const scope = source.region_scope || source.collection_scope || "global";
    const group = groups.get(scope) || [];
    group.push(source);
    groups.set(scope, group);
  }
  const pending = [...groups.values()];
  return Array.from({ length: Math.max(0, ...pending.map(group => group.length)) },
    (_, index) => pending.flatMap(group => index < group.length ? [group[index]] : [])).flat();
}

export {
  classifyRssBody,
  fetchSingleRssSource,
  fetchAllRssConflictItems
};
