// One-off, read-only catalogue review. Writes JSON to stdout and never enables feeds.
import { readFile } from "node:fs/promises";
import { lookup } from "node:dns";
import { get } from "node:https";
import { BlockList } from "node:net";
import { pathToFileURL } from "node:url";
import Parser from "rss-parser";
import { getAllConflictSources } from "./conflict-sources.js";
import { parseAbsolutePublicationDate } from "./conflict-article-publication.js";

const HOUR = 3600000;
const BATCH = 60;
const CONCURRENCY = 4;
const MAX_BYTES = 2 * 1024 * 1024;
const blocked = new BlockList();
for (const [address, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
    ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16],
    ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]]) blocked.addSubnet(address, prefix);

function requestPublicHttps(url, { signal, headers }) {
    return new Promise((resolve, reject) => {
        const request = get(url, { signal, headers, family: 4, autoSelectFamily: false, rejectUnauthorized: true,
            lookup(host, _options, done) {
                lookup(host, { family: 4, all: true }, (error, addresses) => {
                    if (error) return done(error);
                    if (!addresses.length || addresses.some(({ address }) => blocked.check(address))) {
                        return done(Object.assign(new Error("Non-public destination"), { code: "NON_PUBLIC_DESTINATION" }));
                    }
                    done(null, addresses[0].address, 4);
                });
            },
        }, response => resolve({ status: response.statusCode,
            ok: response.statusCode >= 200 && response.statusCode < 300,
            headers: { get: name => response.headers[name] },
            body: Object.assign(response, { cancel: () => response.destroy() }) }));
        request.on("error", reject);
    });
}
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
    for (const tag of body.matchAll(/<link\b[^>]*>|<a\b[^>]*>(?:[^<]|<(?!\/a\b)[^>]*>){0,400}<\/a>/gi)) {
        const href = tag[0].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
        if (!href) continue;
        const url = httpsUrl(href.replaceAll("&amp;", "&"), page);
        if (!url || url.origin !== page.origin) continue;
        if (/type\s*=\s*["']application\/(?:rss|atom)\+xml/i.test(tag[0]) ||
            /(?:\.rss|\.atom|\.feed|\/rss\.xml|\/feed(?:\/|$)|\/rss(?:\/|$)|\/rss[^/]*\.(?:aspx|ashx|jsp|php)$)/i.test(url.pathname) ||
            /(?:title|aria-label|alt)\s*=\s*["'][^"']*\b(?:rss|atom)\b|>\s*(?:rss|atom)(?:\s+feed)?\s*</i.test(tag[0])) urls.add(url.href);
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

export async function reviewCatalogue(rows, registry, { inventoryOnly = false, fetchImpl = fetch, now = Date.now(), previousReport } = {}) {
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
    const withheldEndpoints = new Set(previousReport?.candidates.filter(row =>
        ["restricted", "prior_blocker"].includes(row.state) || /TLS|CERT/i.test(row.code || ""))
        .map(row => endpointKey(row.endpoint)));
    let requests = 0;
    const inspect = url => {
        if (downloads.has(url)) return downloads.get(url);
        const origin = new URL(url).origin;
        const previous = originQueues.get(origin) || Promise.resolve();
        const request = previous.then(async () => {
            if (restrictedOrigins.has(origin)) return { state: "origin_rate_limited" };
            const options = { redirect: "manual", signal: AbortSignal.timeout(12000),
                headers: { Accept: "application/rss+xml, application/atom+xml, application/json, text/xml, text/html" } };
            let endpoint = new URL(url), response;
            const redirects = [];
            const publisher = endpoint.hostname.replace(/^www\./, "");
            while (true) {
                if (withheldEndpoints.has(endpointKey(endpoint.href))) return { state: "previously_withheld_destination", redirects };
                requests++;
                response = await fetchImpl(endpoint.href, options);
                if (!previousReport || ![301, 302, 303, 307, 308].includes(response.status)) break;
                await response.body?.cancel();
                const destination = httpsUrl(response.headers.get("location"), endpoint);
                if (!destination) return { state: "redirect_destination_invalid", redirects };
                if (destination.hostname.replace(/^www\./, "") !== publisher) {
                    return { state: "redirect_publisher_review", redirects, proposedEndpoint: destination.href };
                }
                if (redirects.length >= 3 || destination.href === url || redirects.includes(destination.href)) {
                    return { state: "redirect_loop_or_limit", redirects };
                }
                redirects.push(destination.href);
                endpoint = destination;
                const matches = known.get(endpointKey(endpoint.href));
                if (matches) return { state: "redirect_to_existing", redirects, existing: matches.map(source => source.id || source.name) };
            }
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
                const discovered = feedLinks(body, endpoint).map(endpoint => ({ endpoint,
                    existing: (known.get(endpointKey(endpoint)) || []).map(source => source.id || source.name) }));
                return { http: response.status, finalEndpoint: endpoint.href, redirects, discovered,
                    state: discovered.length ? "directory_links_need_review" : "official_feed_not_discovered" };
            }
            try { return { http: response.status, finalEndpoint: endpoint.href, redirects, ...await inspectFeed(body, endpoint.href, now) }; }
            catch { return { http: response.status, state: "invalid_or_unsupported_feed" }; }
        }).catch(error => ({ state: /timeout|abort/i.test(error.name) ? "timeout" : "network_failure",
            code: error.cause?.code || error.code || null }));
        downloads.set(url, request);
        originQueues.set(origin, request);
        return request;
    };
    const results = [];
    const priorResults = new Map(previousReport?.candidates.map(row => [row.id, row]));
    const seenCandidates = new Map();
    for (const row of rows) {
        const key = endpointKey(row["Candidate URL"]);
        const existing = known.get(key) || [];
        const isLead = /lead|directory/i.test(row["URL type"]);
        const duplicateCandidate = !isLead && key ? seenCandidates.get(key) : null;
        if (!isLead && key && !duplicateCandidate) seenCandidates.set(key, row["Candidate ID"]);
        const prior = /prior blocker/i.test(row["Validation status"]);
        const priorResult = priorResults.get(row["Candidate ID"]);
        if (previousReport && (!priorResult || priorResult.endpoint !== row["Candidate URL"])) {
            throw new Error(`EC2 report does not match candidate ${row["Candidate ID"]}`);
        }
        results.push({
            id: row["Candidate ID"], region: row.Region, publisher: row["Publisher / feed"], endpoint: row["Candidate URL"],
            httpsUpgradeCandidate: /^http:/i.test(row["Candidate URL"]) ? key : null,
            urlType: row["URL type"], discoveryEvidence: row["Discovery evidence"], reuseReference: row["Reuse reference (if known)"],
            previousBlocker: prior ? row["Implementation note"] : null,
            publisherMatches: publishers.get(publisherKey(row["Publisher / feed"])) || [],
            existing: existing.map(source => ({ id: source.id || source.name, enabled: source.enabled !== false })),
            duplicateCandidate,
            ...(priorResult && { previousState: priorResult.state, previousCode: priorResult.code,
                previousEntries: priorResult.entries, previousDated: priorResult.dated }),
            state: existing.some(source => source.enabled !== false) ? "existing_enabled" :
                existing.length ? "existing_disabled" : prior ? "prior_blocker" : duplicateCandidate ? "duplicate_candidate" :
                !key ? "invalid_https_endpoint" : inventoryOnly ? "pending_network" : null,
        });
    }
    if (previousReport) {
        const retryable = new Set(["redirect_requires_review", "official_feed_not_discovered", "directory_links_need_review", "network_failure", "timeout"]);
        for (const row of results) {
            const prior = priorResults.get(row.id);
            if (row.state) continue;
            if (!retryable.has(prior.state) || /TLS|CERT/i.test(prior.code || "")) row.state = "prior_result_retained";
            if (prior.discoveredValidation?.state === "editorial_rights_and_adapter_review") row.state = "prior_editorial_review_retained";
        }
    }
    for (let start = 0; start < results.length; start += BATCH) {
        const batch = results.slice(start, start + BATCH).filter(row => !row.state);
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, async () => {
            while (next < batch.length) {
                const row = batch[next++];
                const prior = priorResults.get(row.id);
                const url = httpsUrl(row.httpsUpgradeCandidate || row.endpoint);
                if (prior?.discovered?.length) {
                    row.reviewedLinks = [];
                    for (const link of prior.discovered) {
                        const endpoint = httpsUrl(link.endpoint);
                        if (!endpoint || endpoint.origin !== url.origin || /\/comments\//i.test(endpoint.pathname) ||
                            known.has(endpointKey(endpoint.href)) || (prior.discovered.length === 1 && prior.discoveredValidation?.http === 200)) continue;
                        row.reviewedLinks.push({ endpoint: endpoint.href, ...await inspect(endpoint.href) });
                    }
                    row.state = row.reviewedLinks.length ? "directory_followup_completed" : "prior_result_retained";
                    continue;
                }
                Object.assign(row, await inspect(url.href));
                if (row.discovered?.length === 1 && !row.discovered[0].existing.length &&
                    row.discovered[0].endpoint !== (row.finalEndpoint || url.href)) {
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
    const [csv, option, previousPath] = process.argv.slice(2);
    if (!csv || (option && option !== "--inventory-only" && !(option === "--resume" && previousPath))) {
        throw new Error("Usage: node validate-source-catalogue.mjs <CSV> [--inventory-only | --resume <EC2 JSON>]");
    }
    const general = JSON.parse(await readFile(new URL("./sources.json", import.meta.url), "utf8")).feeds;
    const registry = [...general, ...getAllConflictSources({ includeDisabled: true })];
    const previousReport = previousPath ? JSON.parse((await readFile(previousPath, "utf8")).replace(/^\uFEFF/, "")) : undefined;
    const report = await reviewCatalogue(readCatalogue(await readFile(csv, "utf8")), registry, {
        inventoryOnly: option === "--inventory-only", previousReport, ...(previousReport && { fetchImpl: requestPublicHttps }),
    });
    console.log(JSON.stringify(report, null, 2));
}
