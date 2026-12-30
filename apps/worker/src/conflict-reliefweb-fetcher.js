// apps/worker/src/conflict-reliefweb-fetcher.js

import { enrichConflictItem } from "./conflict-filter.js";
import { CONFLICT_RETENTION_MS } from "../../shared/conflict-retention.js";
import { getSourceHealth, recordSourceFailure, recordSourceSuccess, shouldAttemptSource } from "./source-health.js";

const RELIEFWEB_API_URL =
  "https://api.reliefweb.int/v2/reports";
const SOURCE = { id: "reliefweb-reports", name: "ReliefWeb Reports", type: "api" };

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

export function normalizeReliefWebItem(row = {}) {
  const fields = row.fields || {};

  const sourceName =
    fields.source?.[0]?.name ||
    "ReliefWeb";

  // ReliefWeb country tags describe the report's scope, not a verified incident location.
  const origin = /^https:\/\/[^\s]+$/i.test(fields.origin || "") ? fields.origin : null;
  const sourceUrl = origin || fields.url || null;

  return {
    source_id: "reliefweb-reports",
    source_name: sourceName,
    source_type: "api",
    source_category: "humanitarian-conflict",

    title: cleanHtml(fields.title || "Untitled ReliefWeb Report"),
    summary: cleanHtml(fields.body || fields["body-html"] || ""),
    url: sourceUrl,
    guid: row.id ? `reliefweb-${row.id}` : sourceUrl,
    region: null,

    published_at: fields.date?.original || null,
    fetched_at: new Date().toISOString(),

    raw: row
  };
}

async function fetchReliefWebConflictItems(options = {}) {
  const appname = process.env.RELIEFWEB_APPROVED_APPNAME?.trim();
  if (!appname) return { source: SOURCE, ok: false, skipped: true, items: [], error: "ReliefWeb application approval required" };
  if (!shouldAttemptSource(SOURCE)) {
    return { source: SOURCE, ok: false, skipped: true, items: [], health: getSourceHealth(SOURCE) };
  }
  const limit = options.limit || 50;
  const minimumScore = options.minimumScore || 10;

  const now = Date.now();
  const body = {
    limit,
    sort: ["date.original:desc", "id:desc"],
    filter: {
      field: "date.original",
      value: { from: new Date(now - CONFLICT_RETENTION_MS).toISOString(), to: new Date(now).toISOString() },
    },
    query: {
      value: [
        "conflict",
        "war",
        "military",
        "airstrike",
        "\"air strikes\"",
        "\"military strikes\"",
        "shelling",
        "missile",
        "drone",
        "troops",
        "border",
        "ceasefire",
        "clashes",
        "armed group"
      ].join(" OR ")
    },
    fields: {
      include: [
        "title",
        "url",
        "origin",
        "date.original",
        "source.name",
        "country.name",
        "body"
      ]
    }
  };

  try {
    console.log("Fetching API: ReliefWeb Reports");

    const url = new URL(RELIEFWEB_API_URL);
    url.searchParams.set("appname", appname);
    const response = await fetch(url.href, {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "StratOps Conflict Feed Worker/1.0"
      },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      throw Object.assign(new Error("ReliefWeb HTTP request failed"), { status: response.status, headers: response.headers });
    }

    const json = await response.json();
    if (!Array.isArray(json?.data)) throw new Error("Invalid ReliefWeb JSON report list");

    const normalizedItems = (json.data || [])
      .map(normalizeReliefWebItem)
      .filter(item => item.url);

    const items = normalizedItems
      .map(item => enrichConflictItem(item, { minimumScore }))
      .filter(item => item.is_conflict_relevant);

    return {
      source: SOURCE,
      ok: true,
      fetched_count: normalizedItems.length,
      count: items.length,
      items,
      health: recordSourceSuccess(SOURCE, normalizedItems.length)
    };
  } catch (error) {
    console.warn("ReliefWeb fetch failed");
    console.warn(error.message);

    return {
      source: SOURCE,
      ok: false,
      fetched_count: 0,
      count: 0,
      items: [],
      error: error.message,
      health: recordSourceFailure(SOURCE, error)
    };
  }
}

export {
  fetchReliefWebConflictItems
};
