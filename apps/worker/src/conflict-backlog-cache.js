import { createHash } from "node:crypto";
import { safeDate } from "./intelligence-normalizer.js";
import { ExpiringCache } from "./runtime-bounds.js";

export function createConflictBacklogCache({ capacity = 1024, ttlMs = 60 * 60_000, now = Date.now } = {}) {
  const entries = new ExpiringCache({ capacity, ttlMs, now });
  return function beginCycle(metrics) {
    const fingerprints = new WeakMap();
    return function memoize(stage, row, compute, canStore = () => true) {
      const fetchedAt = safeDate(row.fetched_at);
      if (row.id == null || !fetchedAt || !safeDate(row.published_at)) return compute();
      let fingerprint = fingerprints.get(row);
      if (!fingerprint) {
        // Stored reports have a publication date. A freshness-only touch affects
        // the promotion timeline's ingested_at, which is restored below.
        const { fetched_at, ...content } = row;
        const serialized = JSON.stringify(content);
        if (metrics) metrics.fingerprintBytes += Buffer.byteLength(serialized);
        fingerprint = createHash("sha256").update(serialized).digest("hex");
        fingerprints.set(row, fingerprint);
      }
      const key = `${stage}:${row.id}`;
      const previous = entries.get(key);
      if (previous?.fingerprint === fingerprint) {
        if (metrics) metrics.cacheHits++;
        const value = previous.value;
        if (stage !== "promotion" || value.event.metadata.timeline.ingested_at === fetchedAt) return value;
        const event = value.event;
        return { ...value, event: { ...event, metadata: {
          ...event.metadata,
          timeline: { ...event.metadata.timeline, ingested_at: fetchedAt },
        } } };
      }
      if (metrics) metrics.cacheMisses++;
      if (previous) entries.delete(key);
      const value = compute();
      if (canStore(value) && JSON.stringify(value).length <= 8192) {
        entries.set(key, { fingerprint, value });
      }
      return value;
    };
  };
}
