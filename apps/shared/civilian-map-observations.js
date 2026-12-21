const CIVILIAN_OBSERVATIONS = new Map([
    ["USGS", { source: "USGS", type: "seismic", category: "seismic", layer: "seismic" }],
    ["FIRMS", { source: "NASA FIRMS", type: "thermal_anomaly", category: "thermal", layer: "thermal" }],
    ["EONET", { source: "NASA EONET", type: "hazard", category: "thermal", layer: "thermal" }],
    ["GDACS", { source: "Global Disaster Alert and Coordination System, GDACS", type: "hazard", category: "hazard", layer: "alerts" }],
]);

export const CIVILIAN_OBSERVATION_WINDOW_MS = 72 * 60 * 60 * 1000;

export function civilianObservationLayer(event = {}) {
    const identity = CIVILIAN_OBSERVATIONS.get(String(event.dedupe_key || "").split("|", 1)[0]);
    return identity && identity.source === event.source_name && identity.type === event.report_type &&
        identity.category === event.category ? identity.layer : null;
}

export function isCurrentCivilianObservation(event, now = Date.now()) {
    const timestamp = Date.parse(event.occurred_at || "");
    return Number.isFinite(timestamp) && timestamp <= now && timestamp > now - CIVILIAN_OBSERVATION_WINDOW_MS;
}
