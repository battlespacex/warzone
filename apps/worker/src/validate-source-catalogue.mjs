// One-off, read-only catalogue review. Writes JSON to stdout and never enables feeds.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import Parser from "rss-parser";
import { getAllConflictSources } from "./conflict-sources.js";
import { parseAbsolutePublicationDate } from "./conflict-article-publication.js";

const HOUR = 3600000;
const BATCH = 60;
const CONCURRENCY = 4;
const MAX_BYTES = 2 * 1024 * 1024;
const parser = new Parser({ customFields: { item: [
    ["pubDate", "originalRssDate"], ["published", "originalAtomDate"], ["dc:date", "originalDcDate"],
] } });

export function readCatalogue(csv) {
    const table = [];
    let row = [], value = "", quoted = false;
    const endField = () => { row.push(value); value = ""; };
    const endRow = () => { endField(); if (row.some(Boolean)) table.push(row); row = []; };
    const input = csv.replace(/^\uFEFF/, "");
    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (ch === '"' && quoted && input[i + 1] === '"') { value += '"'; i++; }
        else if (ch === '"') quoted = !quoted;
        else if (quoted) value += ch;
        else if (ch === ",") endField();
        else if (ch === "\n" || ch === "\r") { endRow(); if (ch === "\r" && input[i + 1] === "\n") i++; }
        else value += ch;
    }
    if (quoted) throw new Error("Unterminated CSV field");
    endRow();
    const header = table.shift() || [];
    for (const field of ["Candidate ID", "Region", "Publisher / feed", "URL type", "Candidate URL", "Validation status"]) {
        if (!header.includes(field)) throw new Error(`Missing CSV column: ${field}`);
    }
    const rows = table.map(fields => {
        if (fields.length !== header.length) throw new Error("Unexpected CSV field count");
        return Object.fromEntries(header.map((key, i) => [key, fields[i]]));
    });
    const ids = new Set(rows.map(row => row["Candidate ID"]));
    if (ids.size !== rows.length || ids.has("")) throw new Error("Empty or repeated candidate ID");
    return rows;
}

function httpsUrl(input, base) {
    if (typeof input !== "string" || !input.trim()) return null;
    try {
        const url = new URL(input, base);
        if (url.protocol === "https:" && !url.username && !url.password && !url.port &&
            /\.[a-z]{2,}$/i.test(url.hostname) && !/\.(?:local|localhost|internal|test|invalid)$/i.test(url.hostname)) {
            url.hash = "";
            return url;
        }
    } catch {}
    return null;
}

function endpointKey(input) {
    const url = httpsUrl(typeof input === "string" ? input.replace(/^http:/i, "https:") : input);
    if (!url) return null;
    url.searchParams.sort();
    return url.href;
}

const publisherKey = name => String(name || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function feedLinks(body, page) {
    const urls = new Set();
    for (const tag of body.matchAll(/<(?:link|a)\b[^>]*>/gi)) {
        const href = tag[0].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
        if (!href) continue;
        const url = httpsUrl(href.replaceAll("&amp;", "&"), page);
        if (!url || url.origin !== page.origin) continue;
        if (/type\s*=\s*["']application\/(?:rss|atom)\+xml/i.test(tag[0]) ||
            /(?:\.rss|\.atom|\.feed|\/rss\.xml|\/feed(?:\/|$)|\/rss(?:\/|$))/i.test(url.pathname)) urls.add(url.href);
        if (urls.size >= 4) break;
    }
    return [...urls];
}

async function inspectFeed(body, url, now) {
    let items;
    let format;
    if (/^\s*[\[{]/.test(body)) {
        const payload = JSON.parse(body);
        items = Array.isArray(payload) ? payload : payload.items || payload.results || payload.data;
        if (!Array.isArray(items)) return { format: "json", state: "json_schema_review" };
        format = "json";
    } else {
        const parsed = await parser.parseString(body);
        items = parsed.items || [];
        format = "rss_atom";
    }
    const recent = { 24: 0, 48: 0, 72: 0 };
    const seen = new Set(), samples = [];
    let dated = 0, linked = 0, sameOriginLinked = 0, duplicates = 0;
    for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const published = parseAbsolutePublicationDate(item.originalAtomDate || item.originalRssDate ||
            item.originalDcDate || (format === "json" ? item.date_published || item.published_at || item.published : ""));
        const article = httpsUrl(item.link || item.url || item.external_url, url);
        if (published) dated++;
        if (article) {
            linked++;
            if (article.origin === new URL(url).origin) sameOriginLinked++;
        }
        if (!published || !article || Date.parse(published) > now) continue;
        if (seen.has(article.href)) { duplicates++; continue; }
        seen.add(article.href);
        for (const hours of [24, 48, 72]) if (now - Date.parse(published) < hours * HOUR) recent[hours]++;
        if (samples.length < 3 && now - Date.parse(published) < 72 * HOUR) {
            samples.push({ title: String(item.title || "").slice(0, 220), url: article.href, published });
        }
    }
    return { format, entries: items.length, dated, linked, sameOriginLinked, duplicates, recent, samples,
        state: recent[72] ? "editorial_rights_and_adapter_review" : "no_valid_recent_articles" };
}

export async function reviewCatalogue(rows, registry, { inventoryOnly = false, fetchImpl = fetch, now = Date.now() } = {}) {
    const known = new Map();
    const publishers = new Map();
    for (const source of registry) {
        const key = endpointKey(source.url);
        if (key) known.set(key, [...(known.get(key) || []), source]);
        const name = publisherKey(source.name);
        if (name) publishers.set(name, [...(publishers.get(name) || []), source.id || source.name]);
    }
    const downloads = new Map();
    const originQueues = new Map(), restrictedOrigins = new Set();
    let requests = 0;
    const inspect = url => {
        if (downloads.has(url)) return downloads.get(url);
        const origin = new URL(url).origin;
        const previous = originQueues.get(origin) || Promise.resolve();
        const request = previous.then(async () => {
            if (restrictedOrigins.has(origin)) return { state: "origin_rate_limited" };
            requests++;
            const response = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(12000),
                headers: { Accept: "application/rss+xml, application/atom+xml, application/json, text/xml, text/html" } });
            if (!response.ok || !response.body) {
                await response.body?.cancel();
                if (response.status === 429) restrictedOrigins.add(origin);
                return { http: response.status, state: [401, 403, 451].includes(response.status) ? "restricted"
                    : response.status === 429 ? "rate_limited" : response.status >= 300 && response.status < 400
                        ? "redirect_requires_review" : "http_failure" };
            }
            const decoder = new TextDecoder();
            let length = 0, body = "";
            for await (const chunk of response.body) {
                length += chunk.byteLength;
                if (length > MAX_BYTES) return { http: response.status, state: "response_too_large" };
                body += decoder.decode(chunk, { stream: true });
            }
            body += decoder.decode();
            if (/<(?:!doctype\s+html|html)(?=[\s>])/i.test(body.slice(0, 4096))) {
                const discovered = feedLinks(body, new URL(url)).map(endpoint => ({ endpoint,
                    existing: (known.get(endpointKey(endpoint)) || []).map(source => source.id || source.name) }));
                return { http: response.status, discovered,
                    state: discovered.length ? "directory_links_need_review" : "official_feed_not_discovered" };
            }
            try { return { http: response.status, ...await inspectFeed(body, url, now) }; }
            catch { return { http: response.status, state: "invalid_or_unsupported_feed" }; }
        }).catch(error => ({ state: /timeout|abort/i.test(error.name) ? "timeout" : "network_failure",
            code: error.cause?.code || error.code || null }));
        downloads.set(url, request);
        originQueues.set(origin, request);
        return request;
    };
    const results = [];
    const seenCandidates = new Map();
    for (const row of rows) {
        const key = endpointKey(row["Candidate URL"]);
        const existing = known.get(key) || [];
        const isLead = /lead|directory/i.test(row["URL type"]);
        const duplicateCandidate = !isLead && key ? seenCandidates.get(key) : null;
        if (!isLead && key && !duplicateCandidate) seenCandidates.set(key, row["Candidate ID"]);
        const prior = /prior blocker/i.test(row["Validation status"]);
        results.push({
            id: row["Candidate ID"], region: row.Region, publisher: row["Publisher / feed"], endpoint: row["Candidate URL"],
            httpsUpgradeCandidate: /^http:/i.test(row["Candidate URL"]) ? key : null,
            urlType: row["URL type"], discoveryEvidence: row["Discovery evidence"], reuseReference: row["Reuse reference (if known)"],
            previousBlocker: prior ? row["Implementation note"] : null,
            publisherMatches: publishers.get(publisherKey(row["Publisher / feed"])) || [],
            existing: existing.map(source => ({ id: source.id || source.name, enabled: source.enabled !== false })),
            duplicateCandidate,
            state: existing.some(source => source.enabled !== false) ? "existing_enabled" :
                existing.length ? "existing_disabled" : prior ? "prior_blocker" : duplicateCandidate ? "duplicate_candidate" :
                !key ? "invalid_https_endpoint" : inventoryOnly ? "pending_network" : null,
        });
    }
    for (let start = 0; start < results.length; start += BATCH) {
        const batch = results.slice(start, start + BATCH).filter(row => !row.state);
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, async () => {
            while (next < batch.length) {
                const row = batch[next++];
                const url = httpsUrl(row.httpsUpgradeCandidate || row.endpoint);
                Object.assign(row, await inspect(url.href));
                if (row.discovered?.length === 1 && !row.discovered[0].existing.length && row.discovered[0].endpoint !== url.href) {
                    row.discoveredValidation = await inspect(row.discovered[0].endpoint);
                }
            }
        }));
    }
    return { processed: rows.length, requests, inventoryOnly, batchSize: BATCH, concurrency: CONCURRENCY,
        totals: Object.fromEntries([...new Set(results.map(row => row.state))].map(state =>
            [state, results.filter(row => row.state === state).length])), candidates: results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [csv, option] = process.argv.slice(2);
    if (!csv || (option && option !== "--inventory-only")) throw new Error("Usage: node validate-source-catalogue.mjs <CSV> [--inventory-only]");
    const general = JSON.parse(await readFile(new URL("./sources.json", import.meta.url), "utf8")).feeds;
    const registry = [...general, ...getAllConflictSources({ includeDisabled: true })];
    const report = await reviewCatalogue(readCatalogue(await readFile(csv, "utf8")), registry, { inventoryOnly: option === "--inventory-only" });
    console.log(JSON.stringify(report, null, 2));
}
