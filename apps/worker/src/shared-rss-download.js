import { ExpiringCache } from "./runtime-bounds.js";

const completed = new ExpiringCache({ capacity: 64, ttlMs: 90_000 });
const pending = new Map();
const sharedUrls = new Set();

export function registerSharedRssUrls(urls) {
    for (const url of urls) sharedUrls.add(url);
}

// Share only uncredentialed publication downloads explicitly matched by the caller.
// The two adapters retain their own normalization, classification and storage.
export async function readSharedRss(url, download) {
    if (!sharedUrls.has(url)) return { xml: await download(), reused: false };
    const cached = completed.get(url);
    if (cached !== undefined) return { xml: cached, reused: true };
    const existing = pending.get(url);
    if (existing) return { xml: await existing, reused: true };
    const request = Promise.resolve().then(download).then(xml => {
        if (typeof xml === "string" && xml.length <= 2 * 1024 * 1024) completed.set(url, xml);
        return xml;
    }).finally(() => pending.delete(url));
    pending.set(url, request);
    return { xml: await request, reused: false };
}
