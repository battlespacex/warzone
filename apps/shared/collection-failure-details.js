export const COLLECTION_FAILURE_STAGES = new Set([
    "configuration", "download", "parse", "normalize", "storage", "diagnostics",
]);

// Only known internal messages may leave the worker. Provider payloads, URLs,
// error causes and stacks can contain credentials or unpublished material.
const knownMessages = new Set([
    "getSourceHealth is not defined",
    "Source endpoint is not configured",
    "FIRMS API access is not configured",
    "RSS endpoint returned HTML instead of XML",
    "RSS feed not recognized",
    "Invalid RSS or Atom document",
    "Invalid FIRMS CSV header",
    "Invalid FIRMS observation list",
    "Invalid GDACS RSS feed",
    "Invalid GDACS RSS content",
    "Invalid EONET JSON event list",
    "Invalid USGS GeoJSON collection",
    "Database raw evidence write failed",
    "Database event merge failed",
    "Civilian observation database write failed",
    "Worker reference error",
    "Worker type error",
    "Worker range error",
    "Invalid provider payload syntax",
]);

export function safeCollectionFailureMessage(message) {
    return knownMessages.has(message) ? message : null;
}
