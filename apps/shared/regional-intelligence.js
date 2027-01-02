import { listLocalCountries, lookupLocalCountry } from "./country-reference.js";
import { hasTrustedMapCoordinates, isReviewedIncidentGeography } from "./event-location-policy.js";
import { classifyCyberRelevance } from "./cyber-relevance.js";

// These scopes describe countries covered by the existing Theatre selector.
// A subject match is used only for regional summaries and never for coordinates.
const scopes = {
    south_asia: "AF BD BT IN LK MV NP PK",
    east_asia: "BN CN HK ID JP KH KP KR LA MM MN MO MY PH SG TH TL TW VN",
    east_asia_core: "CN HK JP KP KR MN MO TW",
    southeast_asia: "BN ID KH LA MM MY PH SG TH TL VN",
    central_asia: "KZ KG TJ TM UZ",
    middle_east: "AE BH EG IL IQ IR JO KW LB OM PS QA SA SY TR YE",
    levant: "CY IL JO LB PS SY",
    ukraine: "BY MD PL RO RU UA",
    europe: "AD AL AT BA BE BG BY CH CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SK SM UA VA",
    africa: "AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RW SC SD SL SN SO SS ST SZ TD TG TN TZ UG ZA ZM ZW",
    north_america: "CA GL MX US",
    latin_america: "AG AI AW BB BL BQ BS BZ CR CU CW DM DO GD GP GT HN HT JM KN KY LC MF MQ MS MX NI PA PR SV SX TC TT VC VG VI",
    south_america: "AR BO BR CL CO EC GY PE PY SR UY VE",
    oceania: "AS AU CK FJ FM GU KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV VU WF WS",
};
const regionNames = {
    south_asia: /\b(?:south asia|south asian|indian subcontinent)\b/i,
    east_asia: /\b(?:east asia|southeast asia|south-east asia|south china sea|taiwan strait)\b/i,
    east_asia_core: /^(?:east asia(?: & pacific)?|taiwan strait)$/i,
    southeast_asia: /\b(?:southeast asia|south-east asia|south china sea)\b/i,
    central_asia: /\bcentral asia\b/i,
    middle_east: /\b(?:middle east|persian gulf|arabian gulf)\b/i,
    levant: /\b(?:levant|eastern mediterranean)\b/i,
    europe: /\beurope\b/i,
    africa: /\b(?:africa|sahel|horn of africa)\b/i,
    oceania: /\boceania\b/i,
    north_america: /\bnorth america\b/i,
    latin_america: /\b(?:central america|latin america|caribbean)\b/i,
    south_america: /\bsouth america\b/i,
};
const subjectAliases = {
    IN: ["Indian Navy", "Indian Army", "Indian Air Force", "India's", "DRDO"],
    PK: ["Pakistani", "Pakistan Army"], AF: ["Afghan"], BD: ["Bangladeshi"],
    LK: ["Sri Lankan"], NP: ["Nepali"], BT: ["Bhutanese"], MV: ["Maldivian"],
    TW: ["Taiwanese"], CN: ["Chinese"], JP: ["Japanese"], KR: ["South Korean"], KP: ["North Korean"],
    MM: ["Myanmar", "Burma", "Burmese"], PH: ["Philippine"], VN: ["Vietnamese"], TH: ["Thai"], ID: ["Indonesian"],
    UA: ["Ukrainian"], RU: ["Russian"], TR: ["Turkish", "Turkey"], PS: ["Palestine", "Palestinian"],
    CD: ["DR Congo", "Democratic Republic of the Congo"], IR: ["Iranian"], IL: ["Israeli"],
};
const escapePattern = (value) => value.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
const scopeByCountry = new Map();
const byAlias = new Map();
for (const [scope, values] of Object.entries(scopes)) {
    for (const code of values.split(" ")) {
        if (!scopeByCountry.has(code)) scopeByCountry.set(code, []);
        scopeByCountry.get(code).push(scope);
    }
}
for (const country of listLocalCountries()) {
    if (!scopeByCountry.has(country.alpha2)) continue;
    for (const alias of [country.name, ...(subjectAliases[country.alpha2] || [])]) {
        byAlias.set(alias.toLowerCase(), country.alpha2);
    }
}
const subjectPattern = new RegExp("\\b(?:" + [...byAlias.keys()].sort((a, b) => b.length - a.length)
    .map(escapePattern).join("|") + ")\\b", "gi");

export function getReportRegionCountries(scope) {
    return new Set(Object.hasOwn(scopes, scope) ? scopes[scope].split(" ") : []);
}

const summaryCategories = [
    ["exercises", /\b(?:(?:joint|military|naval|bilateral|multinational|air force) (?:exercise|drill)s?|live.fire exercise)\b/i],
    ["defence_cooperation", /\b(?:(?:defen[cs]e|military|security) (?:cooperation|agreement|pact|partnership|memorandum)|joint defence production)\b/i],
    ["procurement", /\b(?:(?:defen[cs]e|military|naval|arms|fighter|submarine|missile|warship|loitering munition) (?:contract|sale|procurement|programme|program|order|moderni[sz]ation)|(?:navy|air force) plans? .{0,55}(?:submarines?|frigates?|fighters?)|(?:ssn|ssgn) programme|(?:shows|unveils) .{0,72}(?:missile|munition|combat drone)|expands .{0,32}arsenal with)\b/i],
    ["strategic_analysis", /\b(?:strategic (?:posture|analysis|assessment)|missile (?:chart|capability)|what .{0,45} means for the .{0,25}(?:army|navy|air force))\b/i],
];
const securityCategory = /\b(?:counter[- ]?terrorism (?:operation|raid)|anti[- ]?militant operation|(?:insurgents?|militants?) (?:ambush(?:ed)?|stormed|raided)|(?:security|border) (?:forces|post) (?:came under fire|was attacked)|(?:border crossing|checkpoint)s? .{0,30}(?:closed|reopen(?:ed)?).{0,45}(?:security|insurgency|terrorism)|airspace violation|maritime security incident)\b/i;

export function summarizeIntelligenceTopic(title = "", summary = "") {
    const strategic = summaryCategories.find(([, pattern]) => pattern.test(String(title).slice(0, 350)));
    if (strategic) return strategic[0];
    return securityCategory.test(String(title).slice(0, 350) + " " + String(summary).slice(0, 600)) ? "security_development" : null;
}

export function isStrategicIntelligence(topic) {
    return summaryCategories.some(([category]) => category === topic);
}

export function getReportScopes({ country, region, title, summary, category } = {}) {
    const countryCode = lookupLocalCountry(country)?.alpha2;
    const directScopes = scopeByCountry.get(countryCode);
    if (countryCode) return { scopes: directScopes || [], basis: "country" };

    const regional = Object.entries(regionNames).filter(([, pattern]) => pattern.test(region || "")).map(([id]) => id);
    if (regional.length) return { scopes: regional, basis: "region" };
    // Political references elsewhere in a combat report cannot establish its region.
    if (!["humanitarian", "strategic"].includes(category) &&
        !isStrategicIntelligence(summarizeIntelligenceTopic(title, summary))) return { scopes: [], basis: "unresolved" };
    const text = String(title || "").replace(/[‘’]/g, "'").slice(0, 350);
    const matched = [...text.matchAll(subjectPattern)]
        .filter((match) => !/^[- ]made\b/i.test(text.slice(match.index + match[0].length)))
        .flatMap(([alias]) => scopeByCountry.get(byAlias.get(alias.toLowerCase())) || []);
    return { scopes: [...new Set(matched)], basis: matched.length ? "subject" : "unresolved" };
}

// The stored article's resolution is evidence about the reported place. A
// legacy coordinate pair alone is insufficient to upgrade that resolution.
export function getStoredReportCoverage(report = {}) {
    const location = report.raw?._event_location || {};
    const policy = report.incident_policy ?? report.raw?._incident_geography_policy ?? location.policy_version;
    const reviewed = isReviewedIncidentGeography(policy);
    const countrySupported = reviewed || classifyCyberRelevance(report).verdict === "relevant";
    const level = report.location_level || location.level;
    const scope = getReportScopes({
        ...report,
        country: countrySupported ? report.country : null,
        region: reviewed ? report.region : null,
    });
    if (scope.basis === "country") {
        const precision = reviewed && (level === "exact" ? "EXACT" : level === "city" ? "LOCAL" : null);
        const hasPoint = precision && hasTrustedMapCoordinates({
            ...report, report_type: "news", location_precision: precision,
            location_method: report.location_method || location.method,
        });
        const bucket = hasPoint ? (level === "exact" ? "verifiedLocation" : "approximateLocality")
            : level === "administrative" ? "regionLevel" : "countryLevel";
        return { ...scope, bucket };
    }
    return { ...scope, bucket: scope.basis === "region" ? "regionLevel" :
        scope.basis === "subject" ? "subjectContext" : "unresolved" };
}
