export const RESEARCH_YEARS = { first: 2015, last: 2024 };
export const RESEARCH_COUNTRIES = Object.freeze({
    ARG: "Argentina", AUS: "Australia", BGD: "Bangladesh", BRA: "Brazil", CAN: "Canada", CHL: "Chile",
    DEU: "Germany", EGY: "Egypt", FRA: "France", GBR: "United Kingdom", GHA: "Ghana", IDN: "Indonesia",
    IND: "India", ITA: "Italy", JPN: "Japan", KAZ: "Kazakhstan", KEN: "Kenya", MEX: "Mexico",
    NGA: "Nigeria", NZL: "New Zealand", PAK: "Pakistan", PHL: "Philippines", POL: "Poland",
    THA: "Thailand", USA: "United States", ZAF: "South Africa",
});
export const RESEARCH_SOURCES = Object.freeze({
    wdi: { name: "World Development Indicators", url: "https://data.worldbank.org/",
        terms: "https://www.worldbank.org/ext/en/legal/terms-conditions", license: "CC BY 4.0 for the listed series" },
    unhcr: { name: "UNHCR Refugee Population Statistics Database", url: "https://www.unhcr.org/refugee-statistics/",
        terms: "https://www.unhcr.org/terms-use-datasets", license: "CC BY 4.0 with UNHCR supplemental terms" },
    nsidc: { name: "NOAA/NSIDC Sea Ice Index, v4", url: "https://doi.org/10.7265/a98x-0f50",
        terms: "https://nsidc.org/data/g02135/versions/4", license: "Open data with required dataset citation" },
});

const indicators = {
    "VC.BTL.DETH": ["Battle-related deaths", "people", "Uppsala Conflict Data Program (UCDP), via World Bank",
        "Historical estimates of battle-related deaths. Missing country-years do not establish zero deaths."],
    "SN.ITK.DEFC.ZS": ["Prevalence of undernourishment", "% of population", "FAO, via World Bank",
        "Modelled estimates of chronic undernourishment."],
    "IC.ELC.OUTG.ZS": ["Firms experiencing power outages", "% of surveyed firms", "World Bank Enterprise Surveys",
        "Survey-year observations of firms. Gaps between survey years are expected."],
    "EG.ELC.ACCS.ZS": ["Access to electricity", "% of population", "World Bank SDG 7.1.1 Electrification Dataset",
        "Annual access estimates. Access measures coverage of service, while the outage series measures interruptions reported by firms."],
    "IS.AIR.DPRT": ["Registered civil carrier departures", "departures", "International Civil Aviation Organization (ICAO), via World Bank",
        "Annual civil aviation totals by carrier registration economy. The source has no aircraft-category, route or position breakdown."],
    "NY.GDP.PCAP.KD": ["Real GDP per capita", "constant 2015 US dollars", "National statistical offices, OECD and World Bank",
        "Annual economic indicator in constant dollars."],
};

export const RESEARCH_SERIES = Object.freeze({
    ...Object.fromEntries(Object.entries(indicators).map(([code, [label, unit, attribution, note]]) =>
        [code, { label, unit, attribution, note, source: "wdi", url: `https://data.worldbank.org/indicator/${code}` }])),
    refugees: { source: "unhcr", geography: "World", label: "Refugees under UNHCR's mandate", unit: "people",
        attribution: "UNHCR Refugee Population Statistics Database", url: RESEARCH_SOURCES.unhcr.url,
        note: "Worldwide end-of-year population stock. This series excludes asylum seekers, internal displacement and people under UNRWA's mandate." },
    september_ice: { source: "nsidc", geography: "Arctic", label: "September Arctic sea ice extent", unit: "million square kilometres",
        attribution: "Fetterer, Knowles, Meier, Savoie, Windnagel & Stafford (2025), Sea Ice Index, Version 4, NSIDC",
        url: RESEARCH_SOURCES.nsidc.url,
        note: "Northern Hemisphere September monthly means from passive microwave satellite observations. Historical subset, 2015–2024." },
});

export const RESEARCH_REFRESH_MS = 30 * 24 * 3600_000;
export const RESEARCH_RETRY_MS = 24 * 3600_000;
export const RESEARCH_TABLE = "stratops_research_snapshots";

export function readResearchObservation(source, observation) {
    if (!Array.isArray(observation) || observation.length !== 4) return null;
    const [series, geography, year, value] = observation;
    if (!Object.hasOwn(RESEARCH_SERIES, series) || RESEARCH_SERIES[series].source !== source ||
        (RESEARCH_SERIES[series].geography ? geography !== RESEARCH_SERIES[series].geography : !Object.hasOwn(RESEARCH_COUNTRIES, geography)) ||
        !Number.isInteger(year) || year < RESEARCH_YEARS.first || year > RESEARCH_YEARS.last ||
        !Number.isFinite(value) || value < 0) return null;
    const unit = RESEARCH_SERIES[series].unit;
    if ((unit.startsWith("%") && value > 100) ||
        (["people", "departures"].includes(unit) && !Number.isSafeInteger(value))) return null;
    return observation;
}
