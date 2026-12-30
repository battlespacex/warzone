import assert from "node:assert/strict";
import { isConflictIntelligenceEvent } from "../../../shared/conflict-retention.js";

// In-memory query engine for the conflict writer, promoter and replay benchmark.
export function conflictDatabase(initial = {}) {
  const tables = { events: [], conflict_feed_items: [], ...structuredClone(initial) };
  const calls = [];
  return { tables, calls, async rpc() { return { data: {} }; }, from(table) {
    const filters = [];
    let operation = "read", payload, slice;
    const q = {
      select() { return q; },
      abortSignal() { return q; },
      eq(key, value) {
        filters.push((row) => key.includes("->") ? row.metadata?.event_quality?.event_fingerprint === value : row[key] === value);
        return q;
      },
      in(key, values) { filters.push((row) => values.includes(row[key])); return q; },
      or() { filters.push((row) => isConflictIntelligenceEvent(row) || (!row.metadata?.intelligence_pipeline && ["news", "osint", "reddit", "strike"].includes(row.report_type))); return q; },
      gt(key, value) { filters.push((row) => row[key] > value); return q; },
      gte(key, value) { filters.push((row) => row[key] >= value); return q; },
      lte(key, value) { filters.push((row) => row[key] <= value); return q; },
      order() { return q; }, limit(n) { slice = [0, n]; return q; },
      maybeSingle() { return q.then(({ data, error }) => ({ data: data[0] || null, error })); },
      range(a, b) { calls.push(["range", table, a, b]); slice = [a, b + 1]; return q; },
      insert(rows) { operation = "insert"; payload = rows; return q; },
      upsert(rows) { operation = "upsert"; payload = rows; return q; },
      update(row) { operation = "update"; payload = row; return q; },
      then(resolve, reject) {
        let rows = tables[table].filter((row) => filters.every((filter) => filter(row)));
        if (operation === "update") {
          if (table === "events") assert.equal("updated_at" in payload, false, "events has no updated_at column");
          rows.forEach((row) => Object.assign(row, payload));
        } else if (operation === "insert" || operation === "upsert") {
          rows = payload.map((item) => {
            const old = operation === "upsert" && tables[table].find((row) => row.url === item.url);
            if (old) return Object.assign(old, item);
            const created = { id: `${table}-${tables[table].length}`, ...item };
            tables[table].push(created);
            return created;
          });
        }
        const returned = slice ? rows.slice(...slice) : rows;
        calls.push([operation, table, returned.length]);
        return Promise.resolve({ data: structuredClone(returned), error: null }).then(resolve, reject);
      },
    };
    return q;
  } };
}
