import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { listLocalCountries, lookupLocalCountry } from "../../shared/country-reference.js";
import { geographyNameKey as nameKey } from "./geography-name-key.js";

const dataFile = new URL("../data/intelligence-geography.json.gz", import.meta.url);
const aliasFile = new URL("../data/intelligence-city-aliases.bin.gz", import.meta.url);
const RETRY_MS = 15 * 60_000;
const MAX_NAME_WORDS = 8;
const INCIDENT_PREFIX = /\b(?:explosions?|blasts?|strikes?|airstrikes?|shelling|attacks?|clash(?:es|ed)?|ambush(?:ed|es)?|shooting|bombardment|detonation|crashes?|outage|disruption|(?:airspace|border) closure|occurred|happened|struck|attacked|exploded|shelled|damaged|hit|reported|fighting|boarded|intercepted|seized|launched|fired)\b/i;
const LOCATION_CUE = /\b(in|near|outside|inside|around|within|across|against|over|at|on|off the coast of|struck|strikes|targeted|targets|attacked|attacks|bombed|hit|hits)\s+(?:(?:the (?:city|town|province|region|district|outskirts) of|the outskirts of)\s+)?/gi;
const LEGACY_CUE = /\b(?:in|near|outside|inside|around|within|across|against|over|at|on)\s+(?:(?:the (?:city|town|province|region|district|outskirts) of|the outskirts of)\s+)?/gi;
const DIRECT_TARGET = /^(?:struck|strikes|targeted|targets|attacked|attacks|bombed|hit|hits)$/i;
const REPORTING_CONTEXT = /\b(?:headquarters?|headquartered|based|published|dateline|reporting from|reported by|reporters?|bureau|statement|according to|officials? said|announced)\b/i;
const NON_OCCURRENCE = /\b(?:could|might|threaten(?:s|ed)? to|plans? to|prepar(?:es|ing) to|discuss(?:es|ed|ing)|speculat\w*|simulat\w*|fictional)\b/i;
const AFFECTED_SUBJECT = /^([\p{Lu}][^.!?;]{1,70}?)\s+(?:(?:was|were|is)\s+)?(?:hit by|struck by|attacked by|under attack|suffered (?:an? )?(?:attack|strike|outage))\b/u;
const STOP_WORDS = new Set(["a", "an", "the", "undisclosed", "unknown", "unidentified", "unconfirmed", "anonymized",
    "and", "also", "after", "before", "because", "but", "when", "while", "with", "said", "says", "on", "at", "in", "near"]);
const NAME_END = new Set([...STOP_WORDS, "or", "has", "have", "was", "were", "during", "this", "last", "today", "as", "where", "following", "amid",
    "yesterday", "overnight", "early", "late", "according", "leaving", "killing", "injuring"]);
const ADMIN_SUFFIX = /^(?:district|province|region|county|governorate|municipality|state|prefecture|department)$/;
let index;
let retryAt = 0;

function addName(index, name, value) {
    const key = nameKey(name);
    if (key.length < 2 || key.length > 100 || /^\d+$/.test(key)) return;
    const old = index.get(key);
    if (old === undefined) index.set(key, value);
    else if (Array.isArray(old)) {
        if (!old.includes(value)) old.push(value);
    } else if (old !== value) index.set(key, [old, value]);
}

function candidates(map, value) {
    const matches = map.get(value);
    return matches === undefined ? [] : Array.isArray(matches) ? matches : [matches];
}

function readCityCandidates(data, key) {
    const { aliases, keyCount, rowBase, textBase, cities } = data;
    const target = Buffer.from(key);
    let low = 0, high = keyCount - 2;
    while (low <= high) {
        const index = (low + high) >>> 1;
        const offset = index * 4;
        const start = aliases.readUInt32LE(24 + offset) + textBase;
        const end = aliases.readUInt32LE(28 + offset) + textBase;
        const compare = target.compare(aliases, start, end);
        if (compare < 0) high = index - 1;
        else if (compare > 0) low = index + 1;
        else {
            const from = aliases.readUInt32LE(24 + keyCount * 4 + offset) + rowBase;
            const to = aliases.readUInt32LE(28 + keyCount * 4 + offset) + rowBase;
            const found = [];
            for (let position = from; position < to; position += 4) {
                const [id, code, admin, lat, lon, name, type] = cities[aliases.readUInt32LE(position)];
                found.push({ id, code, admin: `${code}.${admin}`, lat, lon, name, type });
            }
            return found;
        }
    }
    return [];
}

function loadIndex() {
    if (index || retryAt > Date.now()) return index;
    try {
        const data = JSON.parse(gunzipSync(readFileSync(dataFile)));
        const aliases = gunzipSync(readFileSync(aliasFile));
        if (aliases.toString("ascii", 0, 16) !== data.version) throw Error("Offline geography assets have different versions");
        const keyCount = aliases.readUInt32LE(16);
        const rowBase = 24 + keyCount * 8;
        const textBase = rowBase + aliases.readUInt32LE(20);
        const divisionNames = new Map();
        const countryNames = new Map();
        const divisions = new Map();
        const languages = ["en", "fr", "es", "pt", "ar", "ru", "uk", "tr", "zh", "ja"];
        const countryLabels = languages.map(locale => new Intl.DisplayNames(locale, { type: "region" }));
        for (const country of listLocalCountries()) {
            for (const label of [country.name, ...countryLabels.map(names => names.of(country.alpha2))]) {
                addName(countryNames, label, country.alpha2);
            }
        }
        for (const [key, id, names, bounds, boundaryId] of data.divisions) {
            const division = { key, id, name: names[0], code: key.split(".")[0], bounds, boundaryId };
            divisions.set(key, division);
            for (const name of names) addName(divisionNames, name, division);
        }
        index = { version: data.version, cities: data.cities, aliases, keyCount, rowBase, textBase,
            divisionNames, countryNames, divisions };
        return index;
    } catch {
        retryAt = Date.now() + RETRY_MS;
        console.warn("[intelligence] Offline geography unavailable; records will be retained without a point");
        return null;
    }
}

function readCandidate(value, data, countryHint, administrativeHint) {
    const words = nameKey(value.split(/[.;!?\n]/, 1)[0]).split(" ");
    if (!words[0] || STOP_WORDS.has(words[0])) return null;
    for (let count = Math.min(words.length, MAX_NAME_WORDS); count > 0; count--) {
        const key = words.slice(0, count).join(" ");
        const administrativeWording = ADMIN_SUFFIX.test(words[count] || "");
        if (count < words.length && !administrativeWording && !NAME_END.has(words[count]) && !/^\d/.test(words[count])) continue;
        const countryCodes = candidates(data.countryNames, key);
        const divisions = candidates(data.divisionNames, key).filter(row => !countryHint || row.code === countryHint);
        const cities = (administrativeWording ? [] : readCityCandidates(data, key)).filter(row => (!countryHint || row.code === countryHint) &&
            (!administrativeHint || row.admin === administrativeHint));
        const codes = new Set([...countryCodes, ...divisions.map(row => row.code), ...cities.map(row => row.code)]);
        if (codes.size > 1 || (countryHint && codes.size && !codes.has(countryHint))) return { ambiguous: true };
        // "Georgia" without a qualifier must also account for the country and subdivision.
        if (countryCodes.length && !countryHint && (divisions.length || cities.length)) return { ambiguous: true };
        if (countryCodes.length === 1) return { code: countryCodes[0] };
        const capitals = cities.filter(city => city.type === "PPLC");
        if (capitals.length === 1) {
            const [city] = capitals;
            return { code: city.code, city, division: data.divisions.get(city.admin) };
        }
        if (divisions.length > 0) {
            if (cities.length === 1 && divisions.every(row => row.key === cities[0].admin) && !administrativeWording) {
                return { code: cities[0].code, city: cities[0], division: divisions[0] };
            }
            const resolved = divisions.find(row => row.boundaryId) || divisions[0];
            if (divisions.every(row => row.key === resolved.key || row.id && row.id === resolved.id)) {
                return { code: resolved.code, division: resolved };
            }
        }
        if (cities.length === 1 && (!divisions.length || administrativeHint)) {
            return { code: cities[0].code, city: cities[0], division: data.divisions.get(cities[0].admin) };
        }
        if (codes.size === 1) return { code: [...codes][0] };
    }
    return null;
}

function describe(match, version) {
    if (!match?.code) return null;
    const { city, division } = match;
    const country = lookupLocalCountry(match.code)?.name || match.code;
    return {
        lat: city?.lat ?? null, lon: city?.lon ?? null,
        country, region: division?.name || null, city: city?.name || null, place: null,
        label: [city?.name || division?.name, country].filter(Boolean).join(", "),
        precision: city ? "LOCAL" : "REGIONAL",
        level: city ? "city" : division ? "administrative" : "country",
        detail: city ? "gazetteer_city" : division ? "administrative_area" : "country_context",
        method: city ? "text_city" : division ? "text_administrative" : "text_country_context",
        confidence: city ? 72 : division ? 56 : 44,
        quality: city ? "local" : "regional",
        mapEligible: Boolean(city),
        bounds: !city ? division?.bounds || null : null,
        reference: city || division?.id ? `https://www.geonames.org/${city?.id || division.id}/`
            : division ? "https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/" : null,
        version,
    };
}

export function getIntelligenceGeographyVersion() {
    return loadIndex()?.version || null;
}

export function resolveOfflineIntelligenceLocation({ sources, countryHint, structuredPlace, strictIncident = false } = {}) {
    const data = loadIndex();
    if (!data) return null;
    const countryCode = lookupLocalCountry(countryHint)?.alpha2;
    const groups = structuredPlace ? [[structuredPlace], ...(sources || []).map(([, text]) => [text])] :
        (sources || []).map(([, text]) => [text]);
    let fallback = countryCode ? { code: countryCode } : null;
    for (let index = 0; index < groups.length; index++) {
        const [text] = groups[index];
        const value = String(text || "").slice(0, 1400).replace(/^.{2,55}\s+[—–]\s+(?=[\p{Lu}])/u, prefix =>
            strictIncident && !INCIDENT_PREFIX.test(prefix) ? '' : prefix);
        const places = structuredPlace && index === 0 ? [value] : [...value.matchAll(strictIncident ? LOCATION_CUE : LEGACY_CUE)]
            .filter(match => {
                const before = value.slice(0, match.index).split(/[;.!?]/).at(-1);
                if (!strictIncident) return INCIDENT_PREFIX.test(before);
                if (NON_OCCURRENCE.test(before)) return false;
                if (DIRECT_TARGET.test(match[1])) return true;
                if (REPORTING_CONTEXT.test(before)) return false;
                return INCIDENT_PREFIX.test(before.replace(/\b(?:reported|occurred|happened)\b/gi, ''));
            }).slice(0, 8).map(match => {
                const tail = value.slice(match.index + match[0].length);
                if (match[1]?.toLowerCase() !== 'off the coast of') return tail;
                // A coastal reference can establish country context without placing a ship on land.
                const coast = candidates(data.countryNames, nameKey(tail.split(/[.;!?]/, 1)[0]))[0];
                return coast ? lookupLocalCountry(coast).name : '';
            }).filter(Boolean);
        const subject = strictIncident && value.match(AFFECTED_SUBJECT)?.[1];
        if (subject) places.unshift(subject);
        const matches = [];
        const candidatesToCheck = strictIncident ? places.flatMap(place => {
            const clause = place.split(/[.;!?]/, 1)[0];
            if (candidates(data.countryNames, nameKey(clause)).length) return [clause];
            return clause.split(/\s+(?:and|or)\s+(?=\p{Lu})/u).slice(0, 4);
        }) : places;
        for (const place of candidatesToCheck) {
            const text = strictIncident ? place.replace(/^(?:(?:somewhere in|northern|southern|eastern|western|central)\s+)/i, '') : place;
            const directCountry = strictIncident && lookupLocalCountry(text.trim());
            if (directCountry && text.trim().length > 3 && !candidates(data.divisionNames, nameKey(text)).some(row => row.code !== directCountry.alpha2)) {
                matches.push({ code: directCountry.alpha2 });
                continue;
            }
            const parts = text.split(/[.;!?]/, 1)[0].split(",").slice(0, 3);
            let qualifier = countryCode;
            const possessive = parts[0].match(/^([\p{L}\s-]{2,45})['’]s\s+(.+)$/u);
            if (possessive && lookupLocalCountry(possessive[1])) {
                const code = lookupLocalCountry(possessive[1]).alpha2;
                if (qualifier && qualifier !== code) continue;
                qualifier = code;
                parts[0] = possessive[2].replace(/^[\p{L}-]+-held\s+/iu, '');
            }
            if (strictIncident || possessive) parts[0] = parts[0].replace(/\s+(?:refinery|port|airport)\s*$/i, '');
            const namedCountry = parts.slice(1).map(part => candidates(data.countryNames, nameKey(part))[0]).find(Boolean);
            if (namedCountry && countryCode && namedCountry !== countryCode) continue;
            qualifier ||= namedCountry;
            const administrative = parts.slice(1).flatMap(part => candidates(data.divisionNames, nameKey(part)))
                .filter(division => !qualifier || qualifier === division.code);
            const division = administrative.length === 1 ? administrative[0] : null;
            const matched = readCandidate(parts[0], data, qualifier || division?.code, division?.key);
            if (matched?.code) {
                matches.push({ ...matched, division: matched.division || division });
                if (matched.city || matched.division) {
                    for (const alternative of parts[0].split(/\s+(?:and|or)\s+(?=\p{Lu})/u).slice(1, 4)) {
                        const additional = readCandidate(alternative, data, qualifier || division?.code, division?.key);
                        if (additional?.code) matches.push(additional);
                    }
                }
            } else if (qualifier) matches.push({ code: qualifier, division });
        }
        const countries = new Set(matches.map(match => match.code));
        if (countries.size > 1) return null;
        if (strictIncident && candidatesToCheck.length > places.length && matches.length < candidatesToCheck.length) {
            return describe(countries.size === 1 ? { code: [...countries][0] } : fallback, data.version);
        }
        const cities = new Map(matches.filter(match => match.city).map(match => [match.city.id, match]));
        if (cities.size === 1) return describe([...cities.values()][0], data.version);
        const divisions = new Map(matches.filter(match => match.division).map(match => [match.division.key, match]));
        if (divisions.size === 1) fallback = [...divisions.values()][0];
        else if (!fallback && countries.size === 1) fallback = { code: [...countries][0] };
        if (cities.size > 1) return describe(fallback, data.version);
    }
    return describe(fallback, data.version);
}
