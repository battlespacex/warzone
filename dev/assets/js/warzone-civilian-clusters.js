import { civilianObservationLayer } from "../../../apps/shared/civilian-map-observations.js";
import { hasTrustedMapCoordinates } from "../../../apps/shared/event-location-policy.js";

export const CIVILIAN_ACTIVITY_HOURS = [24, 48, 72];
const EARTH_RADIUS_KM = 6371.0088;
const HOUR_MS = 3_600_000;
const RECENT_MS = HOUR_MS;
const MAX_PULSING_MARKERS = 32;

function unitPoint(lat, lon) {
    const latitude = lat * Math.PI / 180;
    const longitude = lon * Math.PI / 180;
    const cosLat = Math.cos(latitude);
    return [cosLat * Math.cos(longitude), cosLat * Math.sin(longitude), Math.sin(latitude)];
}

export function buildCivilianObservationMarkers(events, { radiusKm = 10, windowHours = 72, now = Date.now() } = {}) {
    const radius = Math.min(15, Number.isFinite(radiusKm) && radiusKm > 0 ? radiusKm : 10);
    const hours = CIVILIAN_ACTIVITY_HOURS.includes(windowHours) ? windowHours : 72;
    const minimumTime = now - hours * HOUR_MS;
    const chord = 2 * Math.sin(radius / (2 * EARTH_RADIUS_KM));
    const chordSquared = chord * chord;
    const seen = new Set();
    const observations = [];
    for (const event of events) {
        const layer = event && civilianObservationLayer(event);
        if (!layer || !event.id || event.map_eligible === false || event.mapEligible === false ||
            event.metadata?.normalization?.map_eligible === false || !hasTrustedMapCoordinates(event)) continue;
        const timestamp = Date.parse(event.occurred_at || "");
        if (!(timestamp > minimumTime && timestamp <= now)) continue;
        observations.push({ event, layer, timestamp, key: String(event.dedupe_key) });
    }
    observations.sort((a, b) => b.timestamp - a.timestamp || a.key.localeCompare(b.key) ||
        String(a.event.id).localeCompare(String(b.event.id)));
    const buckets = new Map();
    const groups = [];
    for (const { event, layer, timestamp, key } of observations) {
        if (seen.has(key)) continue;
        seen.add(key);
        const point = unitPoint(Number(event.lat), Number(event.lon));
        const [ix, iy, iz] = point.map(value => Math.floor(value / chord));
        let nearest;
        let bestDistance = chordSquared;
        for (let x = ix - 1; x <= ix + 1; x++) {
            for (let y = iy - 1; y <= iy + 1; y++) {
                for (let z = iz - 1; z <= iz + 1; z++) {
                    for (const group of buckets.get(`${layer}/${x}/${y}/${z}`) || []) {
                        const distance = (point[0] - group.point[0]) ** 2 + (point[1] - group.point[1]) ** 2 +
                            (point[2] - group.point[2]) ** 2;
                        if (distance <= bestDistance) {
                            bestDistance = distance;
                            nearest = group;
                        }
                    }
                }
            }
        }
        if (nearest) {
            nearest.items.push(event);
            continue;
        }
        // Anchor each circle at an actual observation, never a derived place.
        // Fixed anchors prevent chained observations from growing the radius.
        const group = { layer, point, timestamp, items: [event] };
        const bucket = `${layer}/${ix}/${iy}/${iz}`;
        if (!buckets.has(bucket)) buckets.set(bucket, []);
        buckets.get(bucket).push(group);
        groups.push(group);
    }
    return groups.map(({ layer, timestamp, items }, index) => {
        const [anchor] = items;
        const count = items.length;
        const clustered = count > 1;
        const providerPoint = anchor.location_method === "provider_observation" ||
            anchor.metadata?.event_location?.method === "provider_observation";
        const pulseUntil = providerPoint && index < MAX_PULSING_MARKERS && timestamp + RECENT_MS > now
            ? timestamp + RECENT_MS : 0;
        return {
            ...anchor,
            id: clustered ? `civilian-cluster:${layer}:${anchor.id}` : anchor.id,
            title: clustered ? `${count} civilian observations` : anchor.title,
            display_title: clustered ? `${count} civilian observations` : anchor.display_title || anchor.title,
            summary: clustered ? "" : anchor.summary,
            display_summary: clustered ? "" : anchor.display_summary || anchor.summary,
            ...(clustered && { source_url: "", source_name: "", display_source_name: "",
                satellite_context: null, satellite_available: false, primary_image: null, additional_images: [], media: null }),
            lat: Number(anchor.lat),
            lon: Number(anchor.lon),
            cluster_count: count,
            actual_event_count: count,
            event_ids: items.map(item => item.id),
            _clusterEvents: clustered ? items : [],
            _layerId: layer,
            _civilianObservation: true,
            _civilianPulseUntil: pulseUntil,
            pulse_eligible: pulseUntil > 0,
            pulse_mode: pulseUntil > 0 ? "subtle" : "none",
        };
    });
}
