// apps/worker/src/status-feed-runner.js

import { fetchAllStatusItems } from "./status-fetcher.js";
import { enrichStatusItem } from "./status-filter.js";
import { upsertStatusFeedItems } from "./status-supabase-writer.js";

const DEFAULT_STATUS_MINIMUM_SCORE = 24;
const DEFAULT_STATUS_MAX_AGE_DAYS = 7;
const statusFeedHealth = { state: "waiting", lastSuccessAt: null, lastFailureAt: null };

export function getStatusFeedHealth() {
  return structuredClone(statusFeedHealth);
}

function safeTimestamp(value) {
  const parsed = new Date(value || "");
  const time = parsed.getTime();
  return Number.isFinite(time) ? time : 0;
}

function filterRecentItems(items = [], maxAgeDays = 60, vulnerabilityMaxAgeDays = maxAgeDays) {
  const now = Date.now();
  return (Array.isArray(items) ? items : []).filter((item) => {
    const signal=item.raw?.status_signal;
    if(item.source_id==='easa-czib'&&signal?.kind==='aviation_advisory'&&signal.authoritative===true&&signal.verified===true){
      return safeTimestamp(item.published_at)<=now+300000&&safeTimestamp(signal.effective_until)>now;
    }
    const days = item.source_id === 'cisa-kev' && item.raw?.status_signal?.kind === 'vulnerability'
      ? vulnerabilityMaxAgeDays : maxAgeDays;
    const threshold = now - Math.max(1, Number(days || 60)) * 86400000;
    const publishedAt = safeTimestamp(item.published_at);
    return publishedAt >= threshold && publishedAt <= now + 300000;
  });
}

function dedupeStatusItems(items = []) {
  const seen = new Set();

  return (Array.isArray(items) ? items : []).filter((item) => {
    const guid = String(item.guid || "").trim();
    const url = String(item.url || "").trim();
    // Keep aliases and conflicting identity pairs for the database to resolve.
    const key = JSON.stringify(guid || url ? [guid, url] : [item.source_name, item.title]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function normalizeStatusFeedItems(input=[],options={}) {
  const minimumScore = Number.isFinite(Number(options.minimumScore))
    ? Number(options.minimumScore)
    : Number.parseInt(String(process.env.STATUS_FEED_MINIMUM_SCORE || DEFAULT_STATUS_MINIMUM_SCORE), 10) || DEFAULT_STATUS_MINIMUM_SCORE;
  const maxAgeDays = Number.isFinite(Number(options.maxAgeDays))
    ? Number(options.maxAgeDays)
    : Number.parseInt(String(process.env.STATUS_FEED_MAX_AGE_DAYS || DEFAULT_STATUS_MAX_AGE_DAYS), 10) || DEFAULT_STATUS_MAX_AGE_DAYS;

  // Preserve the public advisory contract without overriding an operator's
  // explicitly configured retention window for this worker.
  const explicitAge = Number.isFinite(Number(options.maxAgeDays)) || Number(process.env.STATUS_FEED_MAX_AGE_DAYS) > 0;
  const recentItems = filterRecentItems(input, maxAgeDays, explicitAge ? maxAgeDays : 30);
  const enrichedItems = recentItems.map((item) => enrichStatusItem(item, { minimumScore }));
  const filteredItems = enrichedItems.filter((item) => item.is_status_relevant);
  const rejectedItems = enrichedItems.filter((item) => !item.is_status_relevant);
  const items = dedupeStatusItems(filteredItems);
  return {items,rejected_items:dedupeStatusItems(rejectedItems),recent_item_count:recentItems.length};
}

async function runStatusFeedFetch(options = {}) {
  const fetchResult = await fetchAllStatusItems(options);
  const normalized=normalizeStatusFeedItems(fetchResult.items,options);
  const items=normalized.items;

  return {
    fetched_at: new Date().toISOString(),
    source_count: fetchResult.source_count,
    failed_source_count: fetchResult.failed_count,
    skipped_source_count: fetchResult.skipped_count,
    cached_source_count: fetchResult.cached_source_count,
    fetched_item_count: fetchResult.fetched_item_count,
    recent_item_count: normalized.recent_item_count,
    filtered_item_count: items.length,
    total_items: items.length,
    fetch: fetchResult,
    rejected_items: normalized.rejected_items,
    items
  };
}

// Local API/preview consumers reuse the worker fetcher and normalization policy.
// A single background refresh serves all clients; no Supabase write is performed.
export function createStatusFeedCache({env=process.env,fetchStatus=runStatusFeedFetch,now=Date.now}={}) {
  let pending=null,until=0,rows=[],state='loading',disposed=false;
  const bySource=new Map();
  function refresh(){
    if(disposed||pending||now()<until)return;
    state=rows.length?'stale':'loading';
    const onSourceResult = (result) => {
      if(disposed)return;
      if(result.ok)bySource.set(result.source.id,result.items || []);
      else if(bySource.has(result.source.id))bySource.set(result.source.id,bySource.get(result.source.id).map(item=>({...item,raw:{...item.raw,cached:true,cache_reason:'last_known_valid'}})));
      rows=normalizeStatusFeedItems([...bySource.values()].flat()).items;
    };
    let request;
    try {
      request = fetchStatus({ env, onSourceResult });
    } catch (error) {
      request = Promise.reject(error);
    }
    pending=Promise.resolve(request).then(result=>{
      if(disposed)return;rows=bySource.size?normalizeStatusFeedItems([...bySource.values()].flat()).items:result.items;
      const unavailable = result.source_count <= result.failed_source_count + (result.skipped_source_count || 0);
      state=unavailable?(rows.length?'stale':'unavailable'):result.failed_source_count?'partial':rows.length?'ready':'empty';until=now()+900000;
    }).catch(()=>{if(!disposed){state=rows.length?'stale':'unavailable';until=now()+60000;}}).finally(()=>pending=null);
  }
  return {async list(){refresh();
    if(pending&&!rows.length){let timer;await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(resolve,250);})]);clearTimeout(timer);}
    return {items:rows,state,refreshAfterMs:pending?2000:Math.max(1000,until-now())};
  },dispose(){disposed=true;rows=[];bySource.clear();}};
}

async function runStatusFeedSync(options = {}) {
  const logger = options.logger || console;
  const priorState = statusFeedHealth.state;
  try {
    const fetchResult = await (options.fetchStatus || runStatusFeedFetch)(options);
    const writeResult = await (options.writeStatus || upsertStatusFeedItems)(fetchResult.items, {
      rejectedItems: fetchResult.rejected_items,
    });
    const providers = fetchResult.source_count;
    const failedProviders = fetchResult.failed_source_count;
    const providerState = providers <= failedProviders + (fetchResult.skipped_source_count || 0)
      ? "unavailable" : failedProviders ? "partial" : "available";
    let state = providerState === "available" ? "ready" : providerState;
    if (writeResult.identity_conflict_count) state = "identity-conflict";
    if (!writeResult.ok) state = "write-failed";
    const errorSignature = Object.keys(writeResult.errors).sort().join(",");
    const previousErrors = Object.keys(statusFeedHealth.write?.errors || {}).sort().join(",");
    const changed = state !== priorState || errorSignature !== previousErrors;
    Object.assign(statusFeedHealth, {
      state,
      providerState,
      providers,
      failedProviders,
      skippedProviders: fetchResult.skipped_source_count ?? 0,
      cachedProviders: fetchResult.cached_source_count ?? 0,
      fetched: fetchResult.fetched_item_count,
      write: writeResult,
    });
    if (state === "ready") statusFeedHealth.lastSuccessAt = fetchResult.fetched_at;
    else statusFeedHealth.lastFailureAt = fetchResult.fetched_at;
    if (changed) {
      const report = state === "ready" ? "log" : "warn";
      logger[report]?.("[status] sync state", getStatusFeedHealth());
    }
    return {
      ok: writeResult.ok && providerState !== "unavailable",
      fetched_at: fetchResult.fetched_at,
      fetched_item_count: fetchResult.fetched_item_count,
      filtered_item_count: fetchResult.filtered_item_count,
      failed_source_count: fetchResult.failed_source_count,
      marked_irrelevant_count: writeResult.marked_irrelevant_count || 0,
      inserted_count: writeResult.inserted_count || 0,
      fetch: fetchResult,
      write: writeResult
    };
  } catch {
    statusFeedHealth.state = "cycle-failed";
    statusFeedHealth.lastFailureAt = new Date().toISOString();
    if (priorState !== "cycle-failed") logger.error("[status] Status feed cycle failed");
    return { ok: false, error: "STATUS_CYCLE_FAILED" };
  }
}

export {
  runStatusFeedFetch,
  runStatusFeedSync
};
