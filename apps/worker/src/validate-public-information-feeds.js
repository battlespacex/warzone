// Read-only validation. These candidates are deliberately outside the live registry.
import { pathToFileURL } from "node:url";
import { parseConflictRss } from "./conflict-rss-fetcher.js";
import { getRssSources } from "./conflict-sources.js";

const MAX_FEED_BYTES = 4 * 1024 * 1024;
const geneva = getRssSources({ includeDisabled: true }).find(source => source.id === "un-geneva-press-items");

export const publicInformationCandidates = [
    { ...geneva, reuseDocumentation: "https://www.ungeneva.org/en/news-media/rss" },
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
    for (const source of publicInformationCandidates) {
        try {
            console.log(JSON.stringify(await validatePublicInformationFeed(source)));
        } catch (error) {
            console.log(JSON.stringify({ id: source.id, endpoint: source.url, error: error.message }));
            process.exitCode = 1;
        }
    }
}
