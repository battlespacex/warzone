// apps/worker/src/status-supabase-writer.js

import {
  cleanDisplayText,
  cleanTitle,
  normalizeSourceName,
  safeDate
} from "./intelligence-normalizer.js";
import { classifyCyberRelevance, readCyberIncidentGeography } from "../../shared/cyber-relevance.js";

function normalizeStatusSeverity(value = "") {
  const severity = String(value || "").trim().toLowerCase();
  return ["critical", "high", "medium", "low", "normal", "elevated"].includes(severity)
    ? severity
    : "unknown";
}
export function prepareStatusItemForDb(item = {}) {
  const title = cleanTitle(item.title);
  const summary = cleanDisplayText(item.summary, 1200);
  const cyber = classifyCyberRelevance(item);
  const incident = cyber.cyber ? readCyberIncidentGeography(item, cyber) : null;

  return {
    source_id: item.source_id || null,
    source_name: normalizeSourceName(item.source_name) || null,
    source_type: item.source_type || null,
    source_category: item.source_category || null,
    title,
    summary: summary || null,
    url: String(item.url || "").trim() || null,
    guid: String(item.guid || "").trim() || null,
    published_at: safeDate(item.published_at),
    fetched_at: safeDate(item.fetched_at) || new Date().toISOString(),
    region: cyber.cyber ? null : cleanDisplayText(item.region, 80) || null,
    country: cyber.cyber ? incident?.country || null : cleanDisplayText(item.country, 80) || null,
    lat: cyber.cyber ? null : item.lat ?? null,
    lon: cyber.cyber ? null : item.lon ?? null,
    severity: normalizeStatusSeverity(item.severity),
    category: cleanDisplayText(item.category, 80) || "general",
    confidence_score: Number(item.confidence_score || 0) || 0,
    is_status_relevant: item.is_status_relevant === true && (!cyber.cyber || cyber.verdict === 'relevant'),
    raw: item.raw || item
  };
}

const STATUS_WRITE_BATCH_SIZE = 250;
const KNOWN_OUTCOMES = new Set(["inserted", "updated", "marked_irrelevant", "identity_conflict", "invalid", "older", "unchanged"]);

function safeStatusWriteCode(code) {
  return /^(?:[A-Z0-9]{5}|PGRST[0-9]{3}|TIMEOUT|TRANSPORT|BAD_REPLY)$/.test(String(code || "")) ? code : "UNKNOWN";
}

export async function upsertStatusFeedItems(items = [], { rejectedItems = [], db } = {}) {
  const outcomes = {};
  const errors = {};
  const guids = new Set();
  const urls = new Set();
  const batchRows = [];
  let skipped = 0;
  let failed = 0;
  let unconfirmed = 0;
  let database = "unchecked";

  function addError(code, count) {
    const safeCode = safeStatusWriteCode(code);
    errors[safeCode] = (errors[safeCode] || 0) + count;
  }

  for (const item of items) {
    const row = prepareStatusItemForDb(item);
    if (!row.title || !row.source_name || (!row.guid && !row.url)) {
      skipped++;
      continue;
    }
    if (row.guid) guids.add(row.guid);
    if (row.url) urls.add(row.url);
    batchRows.push(row);
  }
  for (const item of rejectedItems) {
    const row = prepareStatusItemForDb(item);
    // Accepted observations win over rejected aliases in the same refresh.
    // Rejections with no source fetch time also cannot retire a stored row.
    if ((!row.guid && !row.url) || guids.has(row.guid) || urls.has(row.url) || !safeDate(item.fetched_at)) {
      skipped++;
      continue;
    }
    batchRows.push({ ...row, is_status_relevant: false });
  }

  if (batchRows.length && !db) ({ supabase: db } = await import("./supabase.js"));
  for (let offset = 0; offset < batchRows.length; offset += STATUS_WRITE_BATCH_SIZE) {
    const batch = batchRows.slice(offset, offset + STATUS_WRITE_BATCH_SIZE);
    const signal = AbortSignal.timeout(20000);
    let response;
    try {
      response = await db.rpc("stratops_write_status_feed", { p_items: batch }).abortSignal(signal);
    } catch {
      unconfirmed += batch.length;
      addError(signal.aborted ? "TIMEOUT" : "TRANSPORT", batch.length);
      if (database === "unchecked") database = "unconfirmed";
      continue;
    }
    if (response?.error) {
      // A PostgREST transport failure may arrive as a result instead of a throw.
      if (signal.aborted || !response.error.code) {
        unconfirmed += batch.length;
        addError(signal.aborted ? "TIMEOUT" : "TRANSPORT", batch.length);
        if (database === "unchecked") database = "unconfirmed";
      } else {
        failed += batch.length;
        addError(response.error.code, batch.length);
        if (/^[A-Z0-9]{5}$/.test(response.error.code)) database = "reachable";
        else if (database !== "reachable") database = "unconfirmed";
      }
      continue;
    }
    const counts = Object.entries(response?.data || {});
    if (counts.some(([name, count]) => !Number.isInteger(count) || count <= 0 ||
        (!KNOWN_OUTCOMES.has(name) && !/^failed:[A-Z0-9]{5}$/.test(name))) ||
        counts.reduce((sum, [, count]) => sum + count, 0) !== batch.length) {
      unconfirmed += batch.length;
      addError("BAD_REPLY", batch.length);
      if (database === "unchecked") database = "unconfirmed";
      continue;
    }
    database = "reachable";
    for (const [name, count] of counts) {
      if (name.startsWith("failed:")) {
        failed += count;
        addError(name.slice(7), count);
      } else {
        outcomes[name] = (outcomes[name] || 0) + count;
      }
    }
  }

  const inserted = outcomes.inserted || 0;
  const updated = outcomes.updated || 0;
  const marked = outcomes.marked_irrelevant || 0;
  return {
    ok: failed === 0 && unconfirmed === 0,
    inserted_count: inserted,
    updated_count: updated,
    marked_irrelevant_count: marked,
    skipped_count: skipped + (outcomes.identity_conflict || 0) + (outcomes.older || 0) + (outcomes.invalid || 0) + (outcomes.unchanged || 0),
    identity_conflict_count: outcomes.identity_conflict || 0,
    failed_count: failed,
    unconfirmed_count: unconfirmed,
    database,
    errors,
  };
}
