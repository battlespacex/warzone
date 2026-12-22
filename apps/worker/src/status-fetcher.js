// apps/worker/src/status-fetcher.js

import Parser from "rss-parser";
import { createQuotaFetch } from "../../shared/provider-quota.js";
import { lookupLocalCountry } from "../../shared/country-reference.js";
import { getEnabledStatusSources } from "./status-sources.js";
import { parseFaaStatus, parseKevStatus, parseEasaBulletins, fetchOptionalStatusSource, lookupStatusCountry } from "./official-status-adapters.js";
import { getSourceHealth, recordSourceFailure, recordSourceSuccess, shouldAttemptSource } from "./source-health.js";

const lastValidBySource = new Map();
let countryLookupCursor = 0;

const STATUS_USER_AGENT = "StratOps Status Worker/1.0";
const DEFAULT_STATUS_FETCH_TIMEOUT_MS = 15000;
const DEFAULT_STATUS_FETCH_CONCURRENCY = 4;

function readPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(String(value || ""), 10);
  return /^\d+$/.test(String(value || "").trim()) && parsed > 0 && parsed <= 2147483647 ? parsed : fallback;
}

const STATUS_FETCH_TIMEOUT_MS = readPositiveInteger(
  process.env.STATUS_FETCH_TIMEOUT_MS,
  DEFAULT_STATUS_FETCH_TIMEOUT_MS
);

const STATUS_FETCH_CONCURRENCY = Math.max(
  1,
  readPositiveInteger(process.env.STATUS_FETCH_CONCURRENCY, DEFAULT_STATUS_FETCH_CONCURRENCY)
);

const parser = new Parser({
  headers: {
    "User-Agent": STATUS_USER_AGENT
  }
});

async function runWithConcurrency(items = [], concurrency = STATUS_FETCH_CONCURRENCY, worker) {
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

async function fetchText(url) {
  const response = await createQuotaFetch()(url, {
    signal: AbortSignal.timeout(STATUS_FETCH_TIMEOUT_MS),
    headers: {
      "User-Agent": STATUS_USER_AGENT
    }
  });

  if (!response.ok) {
    throw Object.assign(new Error(`Status code ${response.status}`), { status: response.status, headers: response.headers });
  }

  return response.text();
}

async function fetchJson(url, options = {}) {
  const headers = {
    "User-Agent": STATUS_USER_AGENT,
    ...(options.headers || {})
  };
  const response = await createQuotaFetch()(url, {
    signal: AbortSignal.timeout(Math.min(STATUS_FETCH_TIMEOUT_MS,options.timeoutMs || STATUS_FETCH_TIMEOUT_MS)),
    redirect: options.redirect || 'follow',
    headers
  });

  if (!response.ok) {
    throw Object.assign(new Error(`Status code ${response.status}`), { status: response.status, headers: response.headers });
  }

  return response.json();
}

function normalizeRssItem(item = {}, source = {}) {
  const summary =
    item.contentSnippet ||
    item.summary ||
    item.content ||
    item.description ||
    "";

  return {
    source_id: source.id,
    source_name: source.name,
    source_type: source.type,
    source_category: source.category,
    title: cleanHtml(item.title || "Untitled"),
    summary: cleanHtml(summary),
    url: item.link || item.guid || null,
    guid: item.guid || item.link || null,
    published_at: item.isoDate || item.pubDate || null,
    fetched_at: new Date().toISOString(),
    raw: item
  };
}

function normalizeOoniIncident(item = {}, source = {}) {
  const slug = String(item.slug || "").trim();
  const url = slug ? `https://ooni.org/post/${slug}/` : source.attribution_url || source.url;
  const summary = cleanHtml(item.short_description || item.description || "");
  const country = Array.isArray(item.CCs) && item.CCs.length ? item.CCs[0] : null;

  return {
    source_id: source.id,
    source_name: source.name,
    source_type: source.type,
    source_category: source.category,
    title: cleanHtml(item.title || "Untitled"),
    summary,
    url,
    guid: item.id ? `ooni-incident:${item.id}` : url,
    published_at: item.start_time || item.create_time || item.update_time || null,
    fetched_at: new Date().toISOString(),
    country,
    raw: item
  };
}

async function fetchRssSource(source) {
  const xml = await fetchText(source.url);
  const feed = await parser.parseString(xml);
  const items = (feed.items || [])
    .map((item) => normalizeRssItem(item, source))
    .filter((item) => item.title && (item.url || item.guid));

  return {
    fetched_count: items.length,
    items
  };
}

async function fetchOoniIncidentsSource(source) {
  const payload = await fetchJson(source.url);
  // An empty valid incidents array is a successful collection; an unexpected
  // response must use the normal source-failure/backoff path instead.
  if (!Array.isArray(payload?.incidents)) throw new Error("Invalid OONI incidents response");
  const incidents = payload.incidents;
  const items = incidents
    .map((incident) => normalizeOoniIncident(incident, source))
    .filter((item) => item.title && (item.url || item.guid));

  return {
    fetched_count: incidents.length,
    items
  };
}

async function fetchStubSource(source) {
  return {
    skipped: true,
    fetched_count: 0,
    items: [],
    note: source.note || "Source kept disabled pending approved public access."
  };
}

async function fetchSingleStatusSource(source,options={}) {
  if(source.enabled===false)return {source,ok:true,skipped:true,items:[],fetched_count:0,count:0};
  const cached = lastValidBySource.get(source.id);
  const cachedResult = (reason) => ({ source, ok: true, cached: true, note: reason,
    health: getSourceHealth(source), fetched_count: 0, count: cached.items.length,
    items: cached.items.map(item => ({ ...item, raw: { ...item.raw, cached: true, cache_reason: reason } })) });
  if (cached && Date.now() - cached.at < (source.cache_ttl_ms || 900000)) return cachedResult("cache_ttl");
  if (!shouldAttemptSource(source)) {
    if (cached && Date.now() - cached.at < 86400000) return cachedResult("source_backoff");
    return { source, ok: false, items: [], fetched_count: 0, health: getSourceHealth(source), note: "source_backoff", error: "Source in backoff" };
  }
  try {
    let result = null;
    switch (String(source.adapter || source.type || "").toLowerCase()) {
      case 'cloudflare_radar':
      case 'cloudflare_radar_aggregate':
      case 'otx_pulses':
      case 'ioda_summary':
        result=await fetchOptionalStatusSource(source,fetchJson,options.env || process.env);
        break;
      case "faa_xml":
      case "easa_czib":
      case "cisa_kev": {
        let lastError;
        // Each approved endpoint is tried once; source-health cooldown bounds subsequent cycles.
        for (const url of [source.url, ...(source.fallback_urls || [])]) {
          const endpoint = { ...source, id: `${source.id}:${url}` };
          if (!shouldAttemptSource(endpoint)) continue;
          try {
            const items = source.adapter === 'easa_czib' ? parseEasaBulletins(await fetchText(url),source) : source.adapter === "faa_xml"
              ? parseFaaStatus(await fetchText(url), source)
              : parseKevStatus(await fetchJson(url), source);
            result = { fetched_count: items.length, items };
            recordSourceSuccess(endpoint, items.length);
            break;
          } catch (error) {
            recordSourceFailure(endpoint, error);
            lastError = error;
          }
        }
        if (!result) throw lastError || new Error("All status endpoints in backoff");
        break;
      }
      case "rss":
        result = await fetchRssSource(source);
        break;
      case "ooni_incidents":
        result = await fetchOoniIncidentsSource(source);
        break;
      case "cloudflare_radar_stub":
      case "ioda_stub":
      case "gpsjam_stub":
      case "aviation_stub":
        result = await fetchStubSource(source);
        break;
      default:
        throw new Error(`Unsupported source adapter: ${source.adapter || source.type}`);
    }

    if (result?.skipped) return { source, ok: true, skipped: true, items: [], fetched_count: 0, count: 0 };
    recordSourceSuccess(source, result?.items?.length || 0);
    lastValidBySource.set(source.id, { at: Date.now(), items: result?.items || [] });
    return {
      source,
      health: getSourceHealth(source),
      ok: true,
      skipped: result?.skipped || false,
      fetched_count: result?.fetched_count || 0,
      count: (result?.items || []).length,
      items: result?.items || [],
      note: result?.note || null
    };
  } catch (error) {
    recordSourceFailure(source, error);
    if (cached && Date.now() - cached.at < 86400000) return cachedResult("last_known_valid");

    return {
      source,
      health: getSourceHealth(source),
      ok: false,
      fetched_count: 0,
      count: 0,
      items: [],
      error: error.message
    };
  }
}

async function fetchAllStatusItems(options = {}) {
  const env=options.env || process.env;
  const sources = options.sources || getEnabledStatusSources(env);
  const results = await runWithConcurrency(
    sources,
    options.concurrency || STATUS_FETCH_CONCURRENCY,
    async source => {const result=await fetchSingleStatusSource(source,options);options.onSourceResult?.(result);return result;}
  );

  const items = results.flatMap((result) => result.items || []).map(item=>({...item}));
  for(const item of items){const local=lookupLocalCountry(item.country);if(local)item.country=local.name;}
  // Resolve only codes actually seen in approved observations; no bulk country
  // mirror, browser requests, or geographic inference from publisher/IP location.
  const countrySource={id:'restcountries',enabled:true};
  const resolved=new Map();
  if(env.RESTCOUNTRIES_ENABLED==='true' && env.RESTCOUNTRIES_API_KEY){
    const codes=[...new Set(items.map(item=>item.country).filter(code=>/^[A-Z]{2,3}$/.test(code || '')))];
    const batch=[...codes.slice(countryLookupCursor),...codes.slice(0,countryLookupCursor)].slice(0,8);
    countryLookupCursor=(countryLookupCursor+batch.length)%Math.max(1,codes.length);
    await runWithConcurrency(batch,2,async code=>{
      if(!shouldAttemptSource(countrySource))return;
      try{const country=await lookupStatusCountry(code,fetchJson,env);if(country)resolved.set(code,country.name);recordSourceSuccess(countrySource,country?1:0);}
      catch(error){recordSourceFailure(countrySource,error);}
    });
    for(const item of items)if(resolved.has(item.country))item.country=resolved.get(item.country);
  }

  return {
    fetched_at: new Date().toISOString(),
    source_count: sources.length,
    success_count: results.filter((result) => result.ok && !result.skipped && (!result.cached || result.note === "cache_ttl")).length,
    failed_count: results.filter((result) => !result.ok || (result.cached && result.note !== "cache_ttl")).length,
    skipped_count: results.filter((result) => result.skipped).length,
    cached_source_count: results.filter((result) => result.cached).length,
    fetched_item_count: results.reduce((total, result) => total + (result.fetched_count || 0), 0),
    item_count: items.length,
    results,
    items
  };
}

export {
  fetchSingleStatusSource,
  fetchAllStatusItems
};
