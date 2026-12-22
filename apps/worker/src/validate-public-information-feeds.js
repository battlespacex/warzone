// Read-only batch validation of approved sources and publisher candidates.
import { pathToFileURL } from "node:url";
import { parseConflictRss } from "./conflict-rss-fetcher.js";
import { getRssSources } from "./conflict-sources.js";

const MAX_FEED_BYTES = 4 * 1024 * 1024;
const registry = getRssSources({ includeDisabled: true });
const geneva = registry.find(source => source.id === "un-geneva-press-items");
const commission = registry.find(source => source.id === "ec-press-corner");

export const publicInformationCandidates = [
    { ...geneva, reuseDocumentation: "https://www.ungeneva.org/en/news-media/rss" },
    commission,
    {
        id: "council-eu-press-releases",
        name: "Council of the EU",
        url: "https://www.consilium.europa.eu/en/rss/pressreleases.ashx",
        reuseDocumentation: "https://www.consilium.europa.eu/about-site/copyright/",
        context_article_policy: {
            origin: "https://www.consilium.europa.eu",
            paths: ["/en/press/press-releases/:year/:month/:day/:slug"],
            trailingSlash: true,
        },
    },
    ...["foreign-assets-control-office", "industry-and-security-bureau", "defense-acquisition-regulations-system"].map(id => ({
        id: `federal-register-${id}`,
        name: "Federal Register",
        url: `https://www.federalregister.gov/api/v1/documents.rss?conditions%5Bagencies%5D%5B%5D=${id}`,
        reuseDocumentation: "https://www.archives.gov/federal-register/faqs",
        context_article_policy: {
            origin: "https://www.federalregister.gov",
            paths: ["/documents/:year/:month/:day/:slug/:slug"],
        },
    })),
    {
        id: "statcan-international-trade",
        name: "Statistics Canada",
        url: "https://www150.statcan.gc.ca/n1/rss/dai-quo/12-eng.atom",
        reuseDocumentation: "https://www.statcan.gc.ca/en/terms-conditions/open-licence",
        context_article_policy: {
            origin: "https://www150.statcan.gc.ca",
            paths: ["/n1/daily-quotidien/:statcan-day/:statcan-daily-release"],
        },
    },
    {
        id: "uk-new-legislation",
        name: "legislation.gov.uk",
        url: "https://www.legislation.gov.uk/new/data.feed",
        reuseDocumentation: "https://www.data.gov.uk/collections/government-and-parliament/legislation",
        context_article_policy: {
            origin: "https://www.legislation.gov.uk",
            paths: ["/ukpga/:year/:id", "/ukpga/:year/:id/contents",
                "/uksi/:year/:id", "/uksi/:year/:id/contents"],
        },
    },
    {
        id: "wto-news",
        name: "WTO news",
        url: "https://www.wto.org/library/rss/latest_news_e.xml",
        reuseDocumentation: "https://www.wto.org/english/res_e/webcas_e/rss_e.htm",
        context_article_policy: {
            origin: "https://www.wto.org",
            paths: ["/english/news_e/:wto-news-year/:wto-news-file"],
        },
    },
].map(source => ({ ...source, type: "rss", category: "public-information", context_only: true,
    context_news: true, map_eligible: false }));

export async function validatePublicInformationFeed(source, { fetchImpl = fetch, now = Date.now() } = {}) {
    const response = await fetchImpl(source.url, {
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
    });
    if (!response.ok || !response.body || /text\/html/i.test(response.headers.get("content-type") || "")) {
        throw new Error(`Expected XML feed (HTTP ${response.status})`);
    }
    const decoder = new TextDecoder();
    let xml = "";
    let bytes = 0;
    for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > MAX_FEED_BYTES) throw new Error("Feed exceeds the validation size limit");
        xml += decoder.decode(chunk, { stream: true });
    }
    xml += decoder.decode();
    const result = await parseConflictRss(xml, source, now);
    return {
        id: source.id, endpoint: source.url, reuseDocumentation: source.reuseDocumentation,
        parsed: result.parsedCount, publishedWithinHours: result.windows, rejected: result.rejections,
        duplicates: result.duplicates, accepted: result.items.length,
        samples: result.items.slice(0, 3).map(({ title, url, published_at }) => ({ title, url, published_at })),
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const ids = process.argv.slice(2);
    const candidates = publicInformationCandidates.filter(source => !ids.length || ids.includes(source.id));
    if (ids.some(id => !candidates.some(source => source.id === id))) {
        throw new Error("Unknown public-information source ID");
    }
    const activeEndpoints = new Map(getRssSources().map(source => [source.url, source.id]));
    for (const source of candidates) {
        try {
            const existing = activeEndpoints.get(source.url);
            if (existing && existing !== source.id) {
                console.log(JSON.stringify({ id: source.id, duplicateOf: existing }));
                continue;
            }
            console.log(JSON.stringify({ active: existing === source.id, ...await validatePublicInformationFeed(source) }));
        } catch (error) {
            console.log(JSON.stringify({ id: source.id, endpoint: source.url, error: error.message }));
            process.exitCode = 1;
        }
    }
}
