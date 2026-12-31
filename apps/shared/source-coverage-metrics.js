export const SOURCE_REJECTION_LABELS = Object.freeze({
    invalid_item: "Missing title or article URL",
    missing_publication: "Missing verified publication time",
    future_publication: "Future publication time",
    expired: "Outside the 72-hour window",
    below_relevance: "Below relevance threshold",
    non_operational: "Routine, ceremonial or corporate noise",
    tactical: "Tactical information excluded",
    article_url: "Unverified publisher article URL",
    missing_attribution: "Required byline missing",
    forwarded: "Forwarded Telegram copy",
    invalid_observation: "Observation did not meet provider or geography requirements",
});

export function recordPublicationWindow(windows, timestamp, now) {
    if (!Number.isFinite(timestamp) || timestamp > now) return;
    const age = now - timestamp;
    for (const hours of [24, 48, 72]) if (age < hours * 3_600_000) windows[hours]++;
}
