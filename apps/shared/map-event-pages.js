import { isReportedConflictMapEvent, retainReportedConflictMapEvent } from "./map-event-policy.js";

export function mergeMapSnapshot(retained, incoming, now = Date.now()) {
  const byId = new Map();
  for (const event of retained) {
    if (event?.id && isReportedConflictMapEvent(event) && retainReportedConflictMapEvent(event, now)) {
      byId.set(String(event.id), event);
    }
  }
  for (const event of incoming) {
    if (!event?.id) continue;
    const key = String(event.id);
    if (retainReportedConflictMapEvent(event, now)) byId.set(key, event);
    else byId.delete(key);
  }
  return [...byId.values()];
}

// Page size is a transport bound, never a bound on retained map intelligence.
export async function collectMapEventPages(firstPage, fetchPage) {
  const byId = new Map();
  let page = firstPage;
  let previousOffset = -1;
  for (;;) {
    if (!Array.isArray(page?.events)) throw new Error("Invalid map event response");
    for (const row of page.events) byId.set(row.id, row);
    if (!page.meta?.has_more) return [...byId.values()];
    const offset = Number(page.meta.next_offset);
    if (!Number.isInteger(offset) || offset <= previousOffset) throw new Error("Invalid map event pagination");
    previousOffset = offset;
    page = await fetchPage(offset);
  }
}
