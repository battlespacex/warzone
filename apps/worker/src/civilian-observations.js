import Parser from "rss-parser";
import { hasFiniteCoordinates } from "../../shared/event-location-policy.js";
import { isCurrentCivilianObservation } from "../../shared/civilian-map-observations.js";
import { recordPublicationWindow } from "../../shared/source-coverage-metrics.js";
import { parseAbsolutePublicationDate } from "./conflict-article-publication.js";

const gdacsParser = new Parser({ customFields: { item: ["georss:point", "gdacs:eventtype", "gdacs:eventid", "gdacs:episodeid"] } });
const GDACS_TYPES = { FL: "Flood", TC: "Tropical cyclone", VO: "Volcanic activity", DR: "Drought" };
const SOURCE_LINKS = {
    USGS: "https://earthquake.usgs.gov/",
    "NASA EONET": "https://eonet.gsfc.nasa.gov/",
    "NASA FIRMS": "https://firms.modaps.eosdis.nasa.gov/",
    "Global Disaster Alert and Coordination System, GDACS": "https://www.gdacs.org/",
};

function text(value, size) {
    return typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, size) : "";
}

function observation({ key, source, link, date, coordinates, category, type, title, label, basis = "source_observation" }) {
    const [lon, lat] = Array.isArray(coordinates) ? coordinates : [];
    const time = Date.parse(date);
    if (!title || !key || !hasFiniteCoordinates(lat, lon) || !Number.isFinite(time)) return null;
    return {
        dedupe_key: key, source_name: source, source_url: /^https:\/\//i.test(link || "") ? link : SOURCE_LINKS[source],
        occurred_at: new Date(time).toISOString(),
        lat: Number(lat), lon: Number(lon), category, report_type: type, title,
        summary: basis === "source_publication" ? "Provider disaster bulletin. Consult official local warnings." :
            "Public environmental observation. This record does not establish a conflict incident.",
        location_label: label || null, confidence: 0, severity: "low",
        metadata: { civilian_observation: true, event_location: { precision: "EXACT", method: "provider_observation" },
            timeline: { timestamp_basis: basis } },
    };
}

export async function parseCivilianObservations(provider, response, now = Date.now()) {
    let inputs;
    switch (provider) {
        case "usgs":
            if (response?.type !== "FeatureCollection" || !Array.isArray(response.features)) throw new Error("Invalid USGS GeoJSON collection");
            inputs = response.features;
            break;
        case "eonet":
            if (!Array.isArray(response?.events)) throw new Error("Invalid EONET JSON event list");
            inputs = response.events;
            break;
        case "firms":
            if (!Array.isArray(response)) throw new Error("Invalid FIRMS observation list");
            inputs = response;
            break;
        case "gdacs":
            if (typeof response !== "string" || !/<rss\b/i.test(response) || !/<channel\b/i.test(response)) {
                throw new Error("Invalid GDACS RSS feed");
            }
            try {
                inputs = (await gdacsParser.parseString(response)).items;
            } catch {
                throw new Error("Invalid GDACS RSS content");
            }
            break;
        default:
            throw new Error("Unknown civilian source");
    }
    const rows = [];
    let expiredCount = 0;
    const windows = { 24: 0, 48: 0, 72: 0 };
    const rejections = { expired: 0, future_publication: 0, invalid_observation: 0 };
    for (const item of inputs) {
        if (!item) continue;
        let row;
        if (provider === "usgs" && item.id && item.geometry?.type === "Point" && item.properties?.type === "earthquake" &&
            Number.isFinite(item.properties.time) && Math.abs(item.properties.time) <= 8.64e15) {
            const date = new Date(item.properties.time).toISOString();
            row = observation({ key: ["USGS", item.id, date, item.geometry.coordinates?.[1], item.geometry.coordinates?.[0]].join("|"),
                source: "USGS", link: item.properties.url, date, coordinates: item.geometry.coordinates,
                category: "seismic", type: "seismic", title: text(item.properties.title, 220) || "USGS earthquake",
                label: text(item.properties.place, 120) });
        } else if (provider === "eonet" && item.id && Array.isArray(item.categories) &&
            item.categories.some(category => category?.id === "wildfires")) {
            const point = (Array.isArray(item.geometry) ? item.geometry : []).reduce((latest, entry) => {
                const date = parseAbsolutePublicationDate(entry?.date);
                if (entry?.type !== "Point" || !hasFiniteCoordinates(entry.coordinates?.[1], entry.coordinates?.[0]) ||
                    !date || Date.parse(date) > now || (latest && latest.date >= date)) return latest;
                return { date, coordinates: entry.coordinates };
            }, null);
            if (point) row = observation({ key: `EONET|${item.id}|${point.date}`, source: "NASA EONET",
                link: item.link || "https://eonet.gsfc.nasa.gov/", ...point, category: "thermal", type: "hazard",
                title: text(item.title, 220) });
        } else if (provider === "firms") {
            const time = String(item.acq_time ?? "").trim();
            if (!/^\d{1,4}$/.test(time) || !/^\d{4}-\d{2}-\d{2}$/.test(item.acq_date)) continue;
            const padded = time.padStart(4, "0");
            const stamp = `${item.acq_date}T${padded.slice(0, 2)}:${padded.slice(2)}:00.000Z`;
            const date = parseAbsolutePublicationDate(stamp);
            if (date !== stamp || !hasFiniteCoordinates(item.latitude, item.longitude)) continue;
            const lat = Number(item.latitude);
            const lon = Number(item.longitude);
            row = observation({ key: ["FIRMS", date, lat, lon, item.satellite || "", item.instrument || ""].join("|"),
                source: "NASA FIRMS", date, coordinates: [lon, lat], category: "thermal", type: "thermal_anomaly",
                title: "NASA FIRMS thermal anomaly", label: `${lat.toFixed(3)}, ${lon.toFixed(3)}` });
        } else if (provider === "gdacs") {
            const type = item["gdacs:eventtype"];
            const id = item["gdacs:eventid"];
            const date = parseAbsolutePublicationDate(item.pubDate);
            const point = typeof item["georss:point"] === "string" ? item["georss:point"].trim().split(/\s+/) : [];
            if (Object.hasOwn(GDACS_TYPES, type) && id && date && point.length === 2) {
                row = observation({ key: `GDACS|${type}|${id}|${item["gdacs:episodeid"] || date}`,
                    source: "Global Disaster Alert and Coordination System, GDACS",
                    link: item.link, date, coordinates: point.reverse(), category: "hazard", type: "hazard",
                    title: text(item.title, 220) || `GDACS ${GDACS_TYPES[type]} bulletin`, basis: "source_publication" });
            }
        }
        const timestamp = Date.parse(row?.occurred_at || "");
        recordPublicationWindow(windows, timestamp, now);
        if (row && isCurrentCivilianObservation(row, now)) rows.push(row);
        else if (timestamp > now) rejections.future_publication++;
        else if (row) expiredCount++;
    }
    rejections.expired = expiredCount;
    rejections.invalid_observation = inputs.length - rows.length - expiredCount - rejections.future_publication;
    return { fetched: inputs.length, rows, expiredCount, windows, rejections };
}

export async function storeCivilianObservations(db, rows, fetched, writtenKeys) {
    const unique = [...new Map(rows.map(row => [row.dedupe_key, row])).values()];
    const pending = unique.filter(row => !writtenKeys?.has(row.dedupe_key))
        .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    const bounded = pending.slice(0, 500);
    let storedCount = 0;
    for (let offset = 0; offset < bounded.length; offset += 100) {
        const batch = bounded.slice(offset, offset + 100);
        const { data, error } = await db.from("events").upsert(batch, {
            onConflict: "dedupe_key", ignoreDuplicates: true,
        }).select("id");
        if (error) throw new Error("Civilian observation database write failed");
        for (const row of batch) writtenKeys?.set(row.dedupe_key, true);
        storedCount += data?.length || 0;
    }
    return { fetchedCount: fetched, evaluatedCount: fetched, acceptedCount: unique.length,
        duplicateCount: rows.length - unique.length + unique.length - pending.length + bounded.length - storedCount,
        storedCount, deferredCount: pending.length - bounded.length };
}
