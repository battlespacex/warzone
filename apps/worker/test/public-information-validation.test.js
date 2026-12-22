import assert from "node:assert/strict";
import test from "node:test";
import { getRssSources } from "../src/conflict-sources.js";
import { publicInformationCandidates, validatePublicInformationFeed } from "../src/validate-public-information-feeds.js";

const now = Date.parse("2026-12-22T12:00:00Z");
const date = "2026-12-22T08:00:00Z";
const fixtures = [
    ["un-geneva-press-items", "Humanitarian aid reaches refugees", "/en/news-media/press-briefing/2026/12/fixture"],
    ["statcan-international-trade", "Economic effects of sanctions on Canadian trade", "/n1/daily-quotidien/261222/dq261222a-eng.htm"],
    ["uk-new-legislation", "Sanctions regulations", "/uksi/2026/123/contents"],
    ["wto-news", "Trade diplomacy consultations", "/english/news_e/news26_e/fish_22dec26_123_e.htm"],
];

test("EC2 validator uses the production filters for dated, context-only Atom entries", async () => {
    const active = new Set(getRssSources().map(source => source.url));
    for (const [id, title, path] of fixtures) {
        const source = publicInformationCandidates.find(row => row.id === id);
        assert.equal(active.has(source.url), false);
        assert.equal(source.context_only, true);
        assert.equal(source.map_eligible, false);
        const item = (headline, link, tag = "published") =>
            `<entry><title>${headline}</title><${tag}>${date}</${tag}><link href="${link}" rel="alternate"/></entry>`;
        const xml = `<feed xmlns="http://www.w3.org/2005/Atom">
            ${item(title, path)}
            ${item(title, path + "?tracking=1")}
            ${item(title, "https://other.test" + path)}
            ${item(title, path, "updated")}
            ${item("Humanitarian aid and troop positions", path)}
            ${item("A film wins a prize", path)}
        </feed>`;
        const data = await validatePublicInformationFeed(source, { now, fetchImpl: async (url, options) => {
            assert.equal(url, source.url);
            assert.equal(options.redirect, "error");
            return new Response(xml, { headers: { "content-type": "application/atom+xml" } });
        } });
        assert.equal(data.accepted, 1, id);
        assert.equal(data.duplicates, 1);
        assert.deepEqual(data.rejected, { article_url: 1, missing_publication: 1, tactical: 1, below_relevance: 1 });
        assert.equal(data.samples[0].published_at, "2026-12-22T08:00:00.000Z");
        assert.equal(data.samples[0].url, source.context_article_policy.origin + path);
    }
});

test("HTTP 200 alone does not qualify a feed", async () => {
    const source = publicInformationCandidates[0];
    await assert.rejects(validatePublicInformationFeed(source, {
        fetchImpl: async () => new Response("<html/>", { headers: { "content-type": "text/html" } }),
    }), /Expected XML feed/);
    await assert.rejects(validatePublicInformationFeed(source, {
        fetchImpl: async () => new Response("<rss><channel>"),
    }), /Invalid RSS or Atom document/);
});
