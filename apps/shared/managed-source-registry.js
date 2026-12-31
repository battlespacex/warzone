import { createHash } from "node:crypto";

export const SOURCE_SCHEMA = 1;
export const SOURCE_LIMIT = 2500;
export const SOURCE_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/;
export const PERMISSIONS = ["unconfirmed", "restricted", "approved"];
const secretParameter = /(?:key|token|secret|auth|pass|sig|session|credential)/i;
const privateName = /(?:^|\.)(?:localhost|local|internal|intranet|test|onion|invalid|example|lan|home|corp)$/i;

export function publicSourceUrl(value, { httpsOnly = false } = {}) {
    if (typeof value !== "string" || value.length > 2048 || /[\s\\]/.test(value.trim())) return null;
    try {
        const url = new URL(value.trim());
        if (!(httpsOnly ? ["https:"] : ["https:", "http:"]).includes(url.protocol) || url.port ||
            url.username || url.password || /%/.test(url.hostname) || privateName.test(url.hostname) ||
            !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(url.hostname) ||
            [...url.searchParams.keys()].some(name => secretParameter.test(name)) ||
            /\/(?:token|secret|api[_-]?key|password|credentials?)(?:\/|=)/i.test(url.pathname) ||
            [...url.pathname.split("/"), ...url.searchParams.values()].some(part => /^[\w-]{40,}$/.test(part) && !part.includes("-"))) return null;
        url.hash = "";
        return url.href;
    } catch { return null; }
}

export function sourceUrlKey(value) {
    const safe = publicSourceUrl(value);
    if (!safe) return null;
    const url = new URL(safe);
    const host = url.host.replace(/^www\./i, "");
    let path = url.pathname.replace(/\/+$/, "");
    if (["t.me", "telegram.me", "telegram.dog"].includes(host)) {
        const channel = path.match(/^\/(?:s\/)?([a-z][a-z0-9_]{3,31})(?:\/\d+)?$/i);
        if (channel) return `telegram:${channel[1].toLowerCase()}`;
    }
    for (const name of [...url.searchParams.keys()]) {
        if (/^utm_|^(?:gclid|fbclid|msclkid|mc_cid|mc_eid)$/i.test(name) ||
            (name.toLowerCase() === "format" && /^(?:rss2?|atom)$/i.test(url.searchParams.get(name)))) url.searchParams.delete(name);
    }
    path = path.replace(/\/(?:rss|atom|feed\.xml|index\.(?:rss|atom))(?:\.xml)?$/i, "/feed")
        .replace(/\/feed\/(?:rss2?|atom)$/i, "/feed");
    const format = url.searchParams.get("feed");
    if (/^(?:rss2?|atom)$/i.test(format || "")) {
        url.searchParams.delete("feed");
        path = path.endsWith("/feed") ? path : path + "/feed";
    }
    url.searchParams.sort();
    return host + path + url.search;
}

const publisherIdentity = value => String(value || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function sourceDuplicateIndex(inventory) {
    const endpoints = new Map();
    const publishers = new Map();
    const families = new Map();
    const append = (index, key, row) => {
        if (key) index.set(key, [...(index.get(key) || []), row]);
    };
    for (const row of inventory) {
        append(endpoints, sourceUrlKey(row.endpoint), row);
        append(publishers, publisherIdentity(row.publisher), row);
        append(families, publisherIdentity(row.family), row);
    }
    return {
        add(row) {
            append(endpoints, sourceUrlKey(row.endpoint), row);
            append(publishers, publisherIdentity(row.publisher), row);
            append(families, publisherIdentity(row.family), row);
        },
        matches(candidate, self, { enabling = false } = {}) {
            const endpoint = sourceUrlKey(candidate.endpoint);
            const other = row => row !== self && (!self || sourceKey(row) !== sourceKey(self));
            const present = row => ({ id: row.id, publisher: row.publisher, url: row.endpoint, region: row.region,
                category: row.category, pipeline: row.job, enabled: row.enabled === true, rowNumber: row.rowNumber ?? null });
            const exact = (endpoints.get(endpoint) || []).filter(other)
                .filter(row => !enabling || row.enabled === true)
                .map(row => ({ ...present(row), reason: endpoint.startsWith("telegram:") ? "Same Telegram channel" :
                    candidate.endpoint === row.endpoint ? "Identical source URL" : "Equivalent feed URL or format" }));
            const overlaps = [...new Set([...(publishers.get(publisherIdentity(candidate.publisher)) || []),
                ...(families.get(publisherIdentity(candidate.family)) || [])])].filter(other)
                .filter(row => sourceUrlKey(row.endpoint) !== endpoint)
                .slice(0, 8).map(row => ({ ...present(row), reason: publisherIdentity(row.publisher) === publisherIdentity(candidate.publisher) ?
                    "Same publisher, different feed" : "Same source family, different feed" }));
            return { exact, overlaps };
        },
    };
}

export const sourceKey = (row) => `${row.job}/${row.id}`;
export const managedSourceId = (url) => "source-" + createHash("sha256").update(sourceUrlKey(url)).digest("hex").slice(0, 20);
export const sourceFingerprint = (row) => createHash("sha256").update(JSON.stringify([
    row.endpoint, row.type, row.articlePath || "", row.reuseDocumentation || "", row.attributionRequirements || "",
])).digest("hex");

export function collectionHold(row, { now = Date.now(), fresh = false } = {}) {
    if (row.job !== "conflict" || !["rss", "atom"].includes(row.type)) return "Unsupported collection adapter";
    if (!publicSourceUrl(row.endpoint, { httpsOnly: true })) return "A public HTTPS feed is required";
    if (row.permission === "restricted") return "Permission restricted";
    if (row.permission !== "approved" || !row.reuseDocumentation || !row.attributionRequirements) return "Permission unconfirmed";
    if (!row.articlePath) return "A reviewed article path is required";
    const validatedAt = Date.parse(row.validation?.at);
    if (!row.validation?.ok || row.validation.fingerprint !== sourceFingerprint(row) || !Number.isFinite(validatedAt) ||
        validatedAt > now || (fresh && validatedAt <= now - 24 * 60 * 60 * 1000)) return "Awaiting validation";
    return null;
}

export async function readManagedSourceRegistry(db) {
    const { data, error } = await db.rpc("stratops_source_registry_snapshot").abortSignal(AbortSignal.timeout(4000));
    if (error || !Number.isSafeInteger(data?.revision) || !Array.isArray(data?.rows) || data.rows.length > SOURCE_LIMIT) {
        throw new Error("Source registry unavailable");
    }
    return data;
}
