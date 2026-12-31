import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { listLocalCountries, lookupLocalCountry } from "../../shared/country-reference.js";
import { geographyNameKey as nameKey } from "./geography-name-key.js";
import { countryNamesAndDemonyms } from "./geography-country-names.js";

const dataFile = new URL("../data/intelligence-geography.json.gz", import.meta.url);
const aliasFile = new URL("../data/intelligence-city-aliases.bin.gz", import.meta.url);
const RETRY_MS = 15 * 60_000;
const MAX_NAME_WORDS = 8;
const INCIDENT_PREFIX = /\b(?:explosions?|blasts?|strikes?|airstrikes?|shelling|attacks?|clash(?:es|ed)?|ambush(?:ed|es)?|shooting|bombardment|detonation|crashes?|outage|disruption|(?:airspace|border) closure|occurred|happened|struck|attacked|exploded|shelled|damaged|hit|reported|fighting|boarded|intercepted|seized|launched|fired)\b/i;
const LOCATION_CUE = /\b(in|near|outside|inside|around|within|across|against|over|at|on|off the coast of|struck|strikes?|targeted|targets|attacked|attacks?|bombed|hit|hits|destroyed|damaged|shelled)\s+(?:(?:the (?:city|town|province|region|district|outskirts) of|the outskirts of)\s+)?/gi;
const LEGACY_CUE = /\b(?:in|near|outside|inside|around|within|across|against|over|at|on)\s+(?:(?:the (?:city|town|province|region|district|outskirts) of|the outskirts of)\s+)?/gi;
const DIRECT_TARGET = /^(?:struck|strikes?|targeted|targets|attacked|attacks?|bombed|hit|hits|destroyed|damaged|shelled)$/i;
const REPORTING_CONTEXT = /\b(?:headquarters?|headquartered|based|published|dateline|reporting from|reported by|reporters?|bureau|statement|according to|officials? said|announced)\b/i;
const CONTEXTUAL_LOCATION = /\b(?:press conference|news conference|press briefing|media briefing|speaking|briefed reporters|held talks|political reaction|public response|retaliat\w* against|future targets?|potential targets?|(?:potential |possible )?threats? to|weapons program)\b/i;
const AIR_DELIVERY = /\b(?:dropped\s+(?:[\w-]+\s+){0,5}(?:bombs?|munitions)|bombs?\s+(?:(?:were|was)\s+)?(?:dropped|landed|hit)|bombed|bombing of)\b/i;
const NON_OCCURRENCE = /\b(?:could|might|threaten(?:s|ed)? to|plans? to|prepar(?:es|ing) to|discuss(?:es|ed|ing)|speculat\w*|simulat\w*|fictional)\b/i;
const AFFECTED_SUBJECT = /^([\p{Lu}][^.!?;]{1,70}?)\s+(?:(?:was|were|is)\s+)?(?:hit by|struck by|attacked by|under attack|suffered (?:an? )?(?:attack|strike|outage))\b/u;
const STOP_WORDS = new Set(["a", "an", "the", "undisclosed", "unknown", "unidentified", "unconfirmed", "anonymized",
    "and", "also", "after", "before", "because", "but", "when", "while", "with", "said", "says", "on", "at", "in", "near"]);
const NAME_END = new Set([...STOP_WORDS, "or", "has", "have", "was", "were", "during", "this", "last", "today", "as", "where", "following", "amid", "over", "that", "which", "early", "until",
    "yesterday", "overnight", "early", "late", "according", "leaving", "killing", "injuring"]);
const ADMIN_SUFFIX = /^(?:district|province|region|county|governorate|municipality|state|prefecture|department)$/;
const AFFECTED_ASSET = /\b(?:struck|strikes?|attacked|attacks?|targeted|targets|hit|bombed|destroyed|damaged|shelled)\s+(?:the\s+)?([\p{L}’'-]+(?:\s+[\p{L}’'-]+){0,3})\s+(?:[\p{L}-]+\s+){0,4}(?:shipyard|(?:air)?base|facilit(?:y|ies)|ports?|airport|airfield|airspace|waters|coast|territory|capital|forces|positions|infrastructure|troops|grid|refinery)\b/giu;
const MARITIME_POSITION = /\b(?:warship|naval vessel|destroyer|frigate|tanker|patrol ship|aircraft carrier)\b.{0,38}\b(?:presence|spotted|observed|deployed|sailed|sailing|boarded)\b/i;
const DEMONYM_VARIANTS = {
    AR: ['Argentinian'], MM: ['Burmese'], NZ: ['New Zealand'], PH: ['Philippine'],
    SA: ['Saudi'], TW: ['Taiwanese'], DO: ['Dominican'], AE: ['Emirati'], GB: ['UK'],
    CD: ['Congolese'], CG: ['Congolese'], EC: ['Ecuadorian'], SV: ['Salvadoran'], MG: ['Malagasy'],
};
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
        const countryAdjectives = new Map();
        const divisions = new Map();
        const languages = ["en", "fr", "es", "pt", "ar", "ru", "uk", "tr", "zh", "ja"];
        const countryLabels = languages.map(locale => new Intl.DisplayNames(locale, { type: "region" }));
        for (const country of listLocalCountries()) {
            for (const label of [country.name, ...countryLabels.map(names => names.of(country.alpha2))]) {
                addName(countryNames, label, country.alpha2);
            }
        }
        for (const [code, name, officialName, citizenNames] of countryNamesAndDemonyms) {
            if (!lookupLocalCountry(code)) continue;
            for (const label of [name, officialName.replace(/^the\s+/i, '')]) addName(countryNames, label, code);
            for (const label of citizenNames.split(/,\s*/)) {
                if (label && !/^citizen of\b/i.test(label) && !/\bcitizen$/i.test(label)) addName(countryAdjectives, label, code);
            }
        }
        for (const [code, variants] of Object.entries(DEMONYM_VARIANTS)) {
            for (const name of variants) addName(countryAdjectives, name, code);
        }
        for (const [key, id, names, bounds, boundaryId] of data.divisions) {
            const division = { key, id, name: names[0], code: key.split(".")[0], bounds, boundaryId };
            divisions.set(key, division);
            for (const name of names) addName(divisionNames, name, division);
        }
        index = { version: data.version, cities: data.cities, aliases, keyCount, rowBase, textBase,
            divisionNames, countryNames, countryAdjectives, divisions };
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
        const countryCodes = candidates(data.countryNames, key).filter(code => !countryHint || code === countryHint);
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

function readCountryPrefix(value, data, adjective = false) {
    const words = String(value).trim().split(/\s+/).slice(0, MAX_NAME_WORDS);
    for (let length = words.length; length > 0; length--) {
        const prefix = words.slice(0, length).join(' ');
        const key = nameKey(prefix.replace(/['’]s$/i, ''));
        const acronym = /^[A-Z]{2,3}$/.test(prefix);
        if (key.length < 3 && !acronym) continue;
        const codes = candidates(adjective ? data.countryAdjectives : data.countryNames, key);
        const alias = !adjective && (key.length > 3 || acronym) ? lookupLocalCountry(prefix.replace(/['’]s$/i, ''))?.alpha2 : null;
        if (codes.length === 1 || !codes.length && alias) return { code: codes[0] || alias, length, words };
    }
    return null;
}

function incidentClaims(sources, data) {
    const groups = [];
    for (const [source, text] of sources || []) {
        const body = text.replace(/\b(?:[A-Za-z]\.){2,}/g, match => match.replaceAll('.', ''));
        for (const [index, sentence] of body.split(/(?<=[.!?;])\s+|\n+/).entries()) {
            const value = sentence.replace(/^.{2,55}\s+[—–]\s+(?=[\p{Lu}])/u, prefix => INCIDENT_PREFIX.test(prefix) ? prefix : '');
            const candidates = [];
            const hints = new Set();
            const lead = value.replace(/\bbefore and after\b/i, 'when');
            const head = /^\s*(?:bodies|victims|casualties)\s+(?:were\s+)?(?:recovered|found|identified)\s+after\b/i.test(lead)
                ? lead.split(/\s+(?:as|according to)\s+/i)[0] : lead.split(/\s+(?:as|while|after|following|before|according to)\s+/i)[0];
            const action = INCIDENT_PREFIX.test(head) || MARITIME_POSITION.test(head) || AIR_DELIVERY.test(head);
            if (!action || NON_OCCURRENCE.test(head.split(/\b(?:to|over|amid)\b/i)[0])) continue;
            for (const match of head.matchAll(AFFECTED_ASSET)) {
                if (CONTEXTUAL_LOCATION.test(head.slice(0, match.index))) continue;
                const adjective = readCountryPrefix(match[1].replace(/^(?:a|an|the)\s+/i, ''), data, true);
                if (adjective) hints.add(adjective.code);
            }
            const subject = head.match(AFFECTED_SUBJECT)?.[1];
            if (subject) candidates.push({ value: subject, direct: true });
            const assetSubject = head.match(/^([\p{L}’'-]+(?:\s+[\p{L}’'-]+){0,4})\s+(?=[\p{L}\s-]{0,30}(?:shipyard|base|airfield|port|facility)\b)/iu)?.[1];
            if (assetSubject && /\b(?:hit|struck|bombed|damaged|attacked)\b/i.test(head)) {
                const country = readCountryPrefix(assetSubject, data, true);
                if (country) hints.add(country.code);
            }
            for (const match of head.matchAll(LOCATION_CUE)) {
                const before = head.slice(0, match.index);
                if (CONTEXTUAL_LOCATION.test(before)) continue;
                const direct = DIRECT_TARGET.test(match[1]);
                const tail = head.slice(match.index + match[0].length);
                const trailingIncident = /^in$/i.test(match[1]) && Boolean(readCountryPrefix(tail, data)) &&
                    /\b(?:air\s*)?(?:strikes?|attacks?|shelling|bombardment)\b/i.test(tail);
                if (!direct && !trailingIncident && (!INCIDENT_PREFIX.test(before) && !MARITIME_POSITION.test(before) && !AIR_DELIVERY.test(before) ||
                    REPORTING_CONTEXT.test(before) && !/\b(?:strikes?|attacks?|struck|hit|boarded|spotted|launched)\b/i.test(before))) continue;
                if (/\b(?:headquartered|based|reporting from|published|exercise|fled|took off|launching from|launched from)\b/i.test(before) ||
                    /\b(?:hopes?|reaction|vows?|slams?|condemns?|against potential|concerns?|prompted (?:talks|debate|cancellations)|drew (?:criticism|protests))\b/i.test(before)) continue;
                const coast = /^off the coast of$/i.test(match[1]) || MARITIME_POSITION.test(before) && /^(?:around|near)$/i.test(match[1]);
                candidates.push({ value: tail, direct: direct || /^(?:on|against|across)$/i.test(match[1]), coarse: coast });
            }
            const bombingTarget = head.match(/\bbombing of\s+(.+?)\s+(?:drone|missile|weapons|naval|military)\b/i)?.[1];
            const bombingCountry = bombingTarget && readCountryPrefix(bombingTarget, data);
            if (bombingCountry && bombingCountry.length === bombingCountry.words.length) hints.add(bombingCountry.code);
            if (hints.size || candidates.length) groups.push({ hints, candidates, priority: source === 'title' ? 3 : index < 2 ? 2 : 1 });
        }
    }
    return groups;
}

function resolveIncidentClaims({ sources, structuredPlace, countryHint }, data) {
    const groups = incidentClaims(sources, data);
    if (structuredPlace) groups.unshift({ hints: new Set(), priority: 4, candidates: [{ value: structuredPlace, direct: true }] });
    const explicit = lookupLocalCountry(countryHint)?.alpha2;
    // Country evidence is collected from the affected subject/object before any city lookup.
    for (const group of groups) {
        group.places = group.candidates.flatMap(candidate => {
            const clean = value => value.trim().replace(/^(?:(?:somewhere in|in|the|(?:north|south)(?:ern|eastern|western)?|eastern|western|central)\s+)+/i, '');
            const value = clean(candidate.value.split(/[.;!?]/, 1)[0]);
            const pieces = readCountryPrefix(value, data)?.length === value.split(/\s+/).length ? [value] : value.split(/\s+(?:and|or)\s+(?=(?:in\s+)?(?:[\p{Lu}]|north|south|east|west|central))/u).map(clean).slice(0, 6);
            return pieces.map(text => {
                const [site, ...qualifiers] = text.split(',');
                const prefix = readCountryPrefix(site, data);
                const named = qualifiers.map(part => readCountryPrefix(part, data)).find(Boolean)?.code;
                const rest = prefix && site.split(/\s+/).slice(prefix.length).join(' ');
                const possessive = prefix && /['’]s$/i.test(prefix.words[prefix.length - 1]);
                const qualified = prefix && (candidate.coarse || possessive || !rest || /^(?:\(|strikes?\b|attacks?\b|at\b|as\b|over\b|against\b|after\b|amid\b|that\b|on\b|where\b|for\b)/i.test(rest));
                const ambiguous = prefix && !rest && candidates(data.divisionNames, nameKey(site)).some(row => row.code !== prefix.code);
                if (named || qualified && !ambiguous) group.hints.add(named || prefix.code);
                return { ...candidate, site, qualifiers: qualifiers.filter(part => !readCountryPrefix(part, data)),
                    country: named || (qualified && !ambiguous ? prefix.code : null), countryOnly: qualified && !ambiguous && !qualifiers.length && !possessive,
                    possessive, rest, multiple: pieces.length > 1 };
            });
        });
    }
    const highest = Math.max(0, ...groups.filter(group => group.hints.size).map(group => group.priority));
    const countries = new Set(groups.filter(group => group.priority === highest).flatMap(group => [...group.hints]));
    if (countries.size > 1 && !explicit) return null;
    const code = explicit || [...countries][0];
    const locations = [];
    let ambiguousMultiple = false;
    for (const group of groups) {
        if (code && group.hints.size && !group.hints.has(code)) continue;
        for (const place of group.places) {
            if (place.coarse || place.countryOnly) continue;
            const site = (place.possessive ? place.rest.replace(/^(?:capital(?: city)?|province|region|city)\s+(?:of\s+)?/i, '') : place.site)
                .replace(/^(?:military|naval)\s+(?:facility|shipyard|base)\s+(?:in|at)\s+/i, '').replace(/\s+(?:refinery|port|airport)\s*$/i, '').trim();
            if (!/^\p{Lu}/u.test(site) || /^(?:It|Its|The|A|An|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/.test(site)) continue;
            const divisions = place.qualifiers.flatMap(part => candidates(data.divisionNames, nameKey(part))).filter(row => !code || row.code === code);
            const match = readCandidate(site, data, place.country || code, divisions.length === 1 ? divisions[0].key : null);
            if (match?.code) locations.push(match);
            if (place.multiple && !match?.city && !match?.division) ambiguousMultiple = true;
        }
    }
    const inferred = new Set(locations.map(location => location.code));
    if (!code && inferred.size > 1) return null;
    const resolved = code || [...inferred][0];
    const cities = new Map(locations.filter(match => match.code === resolved && match.city).map(match => [match.city.id, match]));
    if (cities.size === 1 && !ambiguousMultiple) return describe([...cities.values()][0], data.version);
    const divisions = new Map(locations.filter(match => match.code === resolved && match.division).map(match => [match.division.key, match]));
    const division = !ambiguousMultiple && divisions.size === 1 ? [...divisions.values()][0].division : null;
    return describe({ code: resolved, division }, data.version);
}

export function resolveOfflineIntelligenceLocation({ sources, countryHint, structuredPlace, strictIncident = false } = {}) {
    const data = loadIndex();
    if (!data) return null;
    if (strictIncident) return resolveIncidentClaims({ sources, countryHint, structuredPlace }, data);
    const countryCode = lookupLocalCountry(countryHint)?.alpha2;
    const groups = structuredPlace ? [[structuredPlace], ...(sources || []).map(([, text]) => [text])] :
        (sources || []).map(([, text]) => [text]);
    let fallback = countryCode ? { code: countryCode } : null;
    for (let index = 0; index < groups.length; index++) {
        const [text] = groups[index];
        const value = String(text || "").slice(0, 1400);
        const places = structuredPlace && index === 0 ? [value] : [...value.matchAll(LEGACY_CUE)]
            .filter(match => INCIDENT_PREFIX.test(value.slice(0, match.index).split(/[;.!?]/).at(-1)))
            .slice(0, 8).map(match => value.slice(match.index + match[0].length));
        const matches = [];
        for (const place of places) {
            const parts = place.split(/[.;!?]/, 1)[0].split(",").slice(0, 3);
            let qualifier = countryCode;
            const possessive = parts[0].match(/^([\p{L}\s-]{2,45})['’]s\s+(.+)$/u);
            if (possessive && lookupLocalCountry(possessive[1])) {
                const code = lookupLocalCountry(possessive[1]).alpha2;
                if (qualifier && qualifier !== code) continue;
                qualifier = code;
                parts[0] = possessive[2].replace(/^[\p{L}-]+-held\s+/iu, '');
            }
            if (possessive) parts[0] = parts[0].replace(/\s+(?:refinery|port|airport)\s*$/i, '');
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
        const cities = new Map(matches.filter(match => match.city).map(match => [match.city.id, match]));
        if (cities.size === 1) return describe([...cities.values()][0], data.version);
        const divisions = new Map(matches.filter(match => match.division).map(match => [match.division.key, match]));
        if (divisions.size === 1) fallback = [...divisions.values()][0];
        else if (!fallback && countries.size === 1) fallback = { code: [...countries][0] };
        if (cities.size > 1) return describe(fallback, data.version);
    }
    return describe(fallback, data.version);
}
