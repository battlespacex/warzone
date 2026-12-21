import { readFileSync } from "node:fs";
import { lookupLocalCountry } from "./country-reference.js";
import { isPointWithinReportCountry } from "./event-location-policy.js";

const polygonsByCountry = new Map();
const data = JSON.parse(readFileSync(new URL("../../dev/assets/data/ne_110m_admin_0_countries.geojson", import.meta.url), "utf8"));
for (const { properties, geometry } of data.features) {
    if (properties.TYPE === "Indeterminate" || !geometry) continue;
    const country = lookupLocalCountry(properties.ISO_A2) || lookupLocalCountry(properties.ADM0_A3);
    if (!country) continue;
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
    const existing = polygonsByCountry.get(country.alpha2) || [];
    polygonsByCountry.set(country.alpha2, existing.concat(polygons));
}

function insideRing(lat, lon, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [x1, y1] = ring[j];
        const [x2, y2] = ring[i];
        if ((y1 > lat) !== (y2 > lat) && lon < x1 + (x2 - x1) * (lat - y1) / (y2 - y1)) inside = !inside;
    }
    return inside;
}

function nearBoundary(lat, lon, ring) {
    // The low-resolution outline is a contradiction check, not a geocoder.
    const tolerance = 0.12;
    return ring.some(([x, y], index) => {
        if (!index) return false;
        const [prevX, prevY] = ring[index - 1];
        if (lon < Math.min(x, prevX) - tolerance || lon > Math.max(x, prevX) + tolerance ||
            lat < Math.min(y, prevY) - tolerance || lat > Math.max(y, prevY) + tolerance) return false;
        const dx = x - prevX;
        const dy = y - prevY;
        const lengthSquared = dx * dx + dy * dy;
        const t = lengthSquared ? Math.min(1, Math.max(0, ((lon - prevX) * dx + (lat - prevY) * dy) / lengthSquared)) : 0;
        return Math.hypot(lon - prevX - t * dx, lat - prevY - t * dy) <= tolerance;
    });
}

export function isConsistentReportCountry(lat, lon, code) {
    if (!isPointWithinReportCountry(lat, lon, code)) return false;
    const polygons = polygonsByCountry.get(code);
    if (!polygons?.length) return true;
    return polygons.some(([outer, ...holes]) =>
        (insideRing(lat, lon, outer) && !holes.some(hole => insideRing(lat, lon, hole))) || nearBoundary(lat, lon, outer));
}
