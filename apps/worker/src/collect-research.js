import {
    RESEARCH_COUNTRIES, RESEARCH_REFRESH_MS, RESEARCH_RETRY_MS, RESEARCH_SERIES,
    RESEARCH_SOURCES, RESEARCH_TABLE, RESEARCH_YEARS, readResearchObservation,
} from "../../shared/stratops-research.js";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PAGES = 4;

async function readResponse(url, fetchImpl, mediaType) {
    const response = await fetchImpl(url, {
        redirect: "error", signal: AbortSignal.timeout(15_000), headers: { Accept: mediaType },
    });
    if (!response.ok) throw new Error(response.status === 429 ? "rate_limited" : "provider_http_error");
    if (!response.body) throw new Error("invalid_response");
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > MAX_BYTES) throw new Error("response_limit");
        chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString("utf8");
}

async function readPage(url, fetchImpl) {
    const text = await readResponse(url, fetchImpl, "application/json");
    try { return JSON.parse(text); }
    catch { throw new Error("invalid_response"); }
}

async function collectRows(source, url, fetchImpl, decode) {
    const observations = new Map();
    const stats = { fetched: 0, retained: 0, missing: 0, rejected: 0, duplicates: 0 };
    let expectedPages;
    for (let page = 1; page <= (expectedPages ?? 1); page++) {
        url.searchParams.set("page", String(page));
        const { pages, items, observation } = decode(await readPage(url, fetchImpl));
        if (page === 1 && pages === 0 && Array.isArray(items) && !items.length) break;
        if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PAGES ||
            (expectedPages != null && pages !== expectedPages) || !Array.isArray(items)) throw new Error("invalid_pagination");
        expectedPages = pages;
        stats.fetched += items.length;
        for (const item of items) {
            const candidate = observation(item);
            if (candidate[3] == null || candidate[3] === "") {
                stats.missing++;
                continue;
            }
            const record = readResearchObservation(source, candidate);
            if (!record) {
                stats.rejected++;
                continue;
            }
            const key = record.slice(0, 3).join("|");
            if (observations.has(key)) {
                if (observations.get(key)[3] !== record[3]) throw new Error("conflicting_observations");
                stats.duplicates++;
                continue;
            }
            observations.set(key, record);
        }
    }
    stats.retained = observations.size;
    return { observations: [...observations.values()], stats };
}

function parseSeaIce(text) {
    const [header, ...lines] = text.trim().split(/\r?\n/);
    const columns = header.split(",").map(field => field.trim().toLowerCase());
    const yearIndex = columns.indexOf("year");
    const monthIndex = columns.findIndex(column => column === "mo" || column === "month");
    const extentIndex = columns.indexOf("extent");
    if ([yearIndex, monthIndex, extentIndex].includes(-1)) throw new Error("invalid_response");
    const observations = new Map();
    const stats = { fetched: lines.length, retained: 0, missing: 0, rejected: 0, duplicates: 0, outsideWindow: 0 };
    for (const line of lines) {
        const fields = line.split(",").map(field => field.trim());
        const year = Number(fields[yearIndex]);
        if (year < RESEARCH_YEARS.first || year > RESEARCH_YEARS.last) {
            stats.outsideWindow++;
            continue;
        }
        const extent = Number(fields[extentIndex]);
        if (fields[monthIndex] !== "9" && fields[monthIndex] !== "09" ||
            !fields[extentIndex] || extent <= 0 || extent > 25 ||
            !readResearchObservation("nsidc", ["september_ice", "Arctic", year, extent])) {
            stats.rejected++;
            continue;
        }
        if (observations.has(year)) {
            if (observations.get(year)[3] !== extent) throw new Error("conflicting_observations");
            stats.duplicates++;
            continue;
        }
        observations.set(year, ["september_ice", "Arctic", year, extent]);
    }
    stats.retained = observations.size;
    return { observations: [...observations.values()], stats };
}

const collectors = {
    wdi(fetchImpl) {
        const countries = Object.keys(RESEARCH_COUNTRIES).join(";");
        const series = Object.keys(RESEARCH_SERIES).filter(code => RESEARCH_SERIES[code].source === "wdi").join(";");
        const url = new URL(`https://api.worldbank.org/v2/country/${countries}/indicator/${series}`);
        url.search = new URLSearchParams({ format: "json", source: "2", per_page: "1000",
            date: `${RESEARCH_YEARS.first}:${RESEARCH_YEARS.last}` });
        return collectRows("wdi", url, fetchImpl, response => ({
            pages: Number(response?.[0]?.pages), items: response?.[1],
            observation: item => [item?.indicator?.id, item?.countryiso3code, Number(item?.date),
                item?.obs_status === "F" ? Number.NaN : item?.value],
        }));
    },
    unhcr(fetchImpl) {
        // Omitting origin and asylum selectors requests worldwide totals by year.
        const url = new URL("https://api.unhcr.org/population/v1/population/");
        url.search = new URLSearchParams({ limit: "100", yearFrom: String(RESEARCH_YEARS.first),
            yearTo: String(RESEARCH_YEARS.last) });
        return collectRows("unhcr", url, fetchImpl, response => ({
            pages: Number(response?.maxPages), items: response?.items,
            observation: item => {
                const value = item?.refugees;
                return ["refugees", "World", Number(item?.year),
                    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value];
            },
        }));
    },
    async nsidc(fetchImpl) {
        const url = new URL("https://noaadata.apps.nsidc.org/NOAA/G02135/north/monthly/data/N_09_extent_v4.0.csv");
        return parseSeaIce(await readResponse(url, fetchImpl, "text/csv"));
    },
};

const failureReasons = new Set(["rate_limited", "provider_http_error", "invalid_response", "response_limit",
    "invalid_pagination", "conflicting_observations"]);

export async function collectResearch({ db, fetchImpl = fetch, clock = Date.now } = {}) {
    const { data, error } = await db.from(RESEARCH_TABLE).select("source,attempted_at,collected_at,outcome")
        .abortSignal(AbortSignal.timeout(6000));
    if (error || !Array.isArray(data)) throw new Error("Research storage unavailable");
    const results = [];
    for (const source of Object.keys(RESEARCH_SOURCES)) {
        const previous = data.find(row => row.source === source);
        const now = clock();
        if (now - Date.parse(previous?.attempted_at) < RESEARCH_RETRY_MS ||
            (previous?.outcome === "available" && now - Date.parse(previous.collected_at) < RESEARCH_REFRESH_MS)) {
            results.push({ source, outcome: "cached" });
            continue;
        }
        const attemptedAt = new Date(now).toISOString();
        const claim = await db.rpc("stratops_claim_research_collection", { p_source: source, p_attempted_at: attemptedAt })
            .abortSignal(AbortSignal.timeout(6000));
        if (claim.error || claim.data !== true) {
            results.push({ source, outcome: claim.error ? "storage_error" : "cached" });
            continue;
        }
        let record;
        try {
            const { observations, stats } = await collectors[source](fetchImpl);
            if (!observations.length && stats.rejected) throw new Error("invalid_response");
            record = { source, attempted_at: attemptedAt, outcome: observations.length ? "available" : "empty",
                reason: null, collected_at: new Date(clock()).toISOString(), observations, stats };
        } catch (failure) {
            record = { source, attempted_at: attemptedAt, outcome: "failed",
                reason: failureReasons.has(failure.message) ? failure.message : "transport_error" };
        }
        const stored = await db.from(RESEARCH_TABLE).update(record).eq("source", source)
            .eq("attempted_at", attemptedAt).abortSignal(AbortSignal.timeout(6000));
        results.push({ source, outcome: stored.error ? "storage_error" : record.outcome });
    }
    return results;
}
