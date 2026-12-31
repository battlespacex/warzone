// apps/worker/src/conflict-sources.js
// StratOps global source registry.
// Focus: global military conflict, defense technology, weapons procurement,
// arms sales, air/naval/land capability, strategic posture, and regional defense news.
//
// Important:
// - This file is intentionally global, not US-only.
// - getRssSources() returns enabled RSS sources only.
// - Some candidate feeds may change or block automated requests.
// - If a source returns 403/404/timeout, set enabled:false until fixed.
// - ReliefWeb API and GDELT are kept disabled here. Use separate approved/throttled workers for them.

import { normalizeSourceDefinition } from "../../shared/source-quality-policy.js";

// Reviewed publisher policies are defined here, never derived from feed content.
const unNewsArticlePolicy = {
  origin: "https://news.un.org", paths: ["/en/story/:year/:month/:id"], stripPrefix: "/feed/view",
};
const globalVoicesArticlePolicy = {
  origin: "https://globalvoices.org", paths: ["/:year/:month/:day/:encoded-slug"],
  trailingSlash: true, requireByline: true,
};

const RSS_SOURCES = [
  // Reviewed public-context candidates (2026-12-31). Disabled until a fresh probe and rights checks pass.
  {
    "id": "australia-foreign-minister-context",
    "name": "Australian Foreign Minister (DFAT)",
    "type": "rss",
    "category": "public-information",
    "region_scope": "oceania",
    "url": "https://www.foreignminister.gov.au/rss.xml",
    "reuseDocumentation": "https://www.dfat.gov.au/about-us/about-this-website/copyright",
    "context_article_policy": {
      "origin": "https://www.foreignminister.gov.au",
      "paths": [
        "/minister/penny-wong/media-release/:slug"
      ]
    },
    "note": "Contextual public statements only. Confirm ministerial feed coverage under CC BY 4.0 and display DFAT credit, original link and licence; exclude third-party material.",
    "enabled": false,
    "disabled_reason": "Confirm ministerial-site licence coverage and report-level DFAT credit.",
    "context_reuse_hold": true,
    "requires_context_probe": true,
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "retry_attempts": 0
  },
  {
    "id": "canada-british-columbia-context",
    "name": "Government of Canada (British Columbia)",
    "type": "rss",
    "category": "public-information",
    "region_scope": "canada",
    "url": "https://api.io.canada.ca/io-server/gc/news/en/v2?atomtitle=British+Columbia&format=atom&location=bc59&orderBy=desc&pick=100&publishedDate%3E=2021-10-25&sort=publishedDate",
    "reuseDocumentation": "https://www.canada.ca/en/transparency/terms.html",
    "context_article_policy": {
      "origin": "https://www.canada.ca",
      "feedOrigin": "https://api.io.canada.ca",
      "atomUpdatedIsPublication": true,
      "paths": [
        "/en/housing-infrastructure-communities/news/:year/:month/:html-slug",
        "/en/pacific-economic-development/news/:year/:month/:html-slug",
        "/en/global-affairs/news/:year/:month/:html-slug",
        "/en/environment-climate-change/news/:year/:month/:html-slug",
        "/en/natural-resources-canada/news/:year/:month/:html-slug",
        "/en/public-safety-canada/news/:year/:month/:html-slug",
        "/en/health-canada/news/:year/:month/:html-slug",
        "/en/immigration-refugees-citizenship/news/:year/:month/:html-slug",
        "/en/transport-canada/news/:year/:month/:html-slug",
        "/en/fisheries-oceans/news/:year/:month/:html-slug"
      ]
    },
    "note": "The official News Centre Atom updated value matches publishedDate in its JSON feed. Government-authored news only. Reproduction requires the original title, available author, reproduction notice and original link.",
    "enabled": false,
    "disabled_reason": "Confirm applicable reuse permission and report-level reproduction notice.",
    "context_reuse_hold": true,
    "requires_context_probe": true,
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "retry_attempts": 0
  },
  {
    "id": "made-in-china-journal-context",
    "name": "Made in China Journal",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "east-asia",
    "url": "https://madeinchinajournal.com/feed/",
    "reuseDocumentation": "https://press.anu.edu.au/publications/journals/made-china-journal?p=0",
    "context_article_policy": {
      "origin": "https://madeinchinajournal.com",
      "paths": [
        "/:year/:month/:day/:slug"
      ],
      "trailingSlash": true,
      "requireByline": true
    },
    "note": "CC BY-NC-ND 4.0 journal issue material only, unchanged title and link with author and licence credit; no summaries or media reuse. Low-frequency research journal.",
    "enabled": false,
    "disabled_reason": "Confirm permitted noncommercial use and report-level author and licence credit.",
    "context_reuse_hold": true,
    "requires_context_probe": true,
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "retry_attempts": 0
  },

  // Batches 02-04: inactive public-news and editorial candidates.
  {
    "id": "cbc-canada-context-candidate",
    "name": "CBC Canada",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "canada",
    "url": "https://www.cbc.ca/webfeed/rss/rss-canada",
    "enabled": false,
    "disabled_reason": "CBC requires an agreement for RSS use beyond private reading.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "bbc-us-canada-context-candidate",
    "name": "BBC US & Canada",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "north-america",
    "url": "https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml",
    "enabled": false,
    "disabled_reason": "BBC requires permission for business use of its news RSS.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "bbc-arabic-context-candidate",
    "name": "BBC Arabic",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "global",
    "url": "https://feeds.bbci.co.uk/arabic/rss.xml",
    "enabled": false,
    "disabled_reason": "BBC requires permission for business use of its news RSS.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "bbc-russian-context-candidate",
    "name": "BBC Russian",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "global",
    "url": "https://feeds.bbci.co.uk/russian/rss.xml",
    "enabled": false,
    "disabled_reason": "BBC requires permission for business use of its news RSS.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "himal-southasian-context-candidate",
    "name": "Himal Southasian",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "south-asia",
    "url": "https://www.himalmag.com/rss/",
    "enabled": false,
    "disabled_reason": "Himal Southasian reviews republication and syndication requests case by case.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "times-of-india-top-context-candidate",
    "name": "Times of India Top Stories",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "india",
    "url": "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
    "enabled": false,
    "disabled_reason": "Times Internet limits its free RSS to personal and noncommercial use.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "hindustan-times-india-context-candidate",
    "name": "Hindustan Times India",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "india",
    "url": "https://www.hindustantimes.com/feeds/rss/india-news/rssfeed.xml",
    "enabled": false,
    "disabled_reason": "Hindustan Times limits RSS to personal and noncommercial news readers.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "indian-express-india-context-candidate",
    "name": "Indian Express India",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "india",
    "url": "https://indianexpress.com/section/india/feed/",
    "enabled": false,
    "disabled_reason": "The Indian Express limits RSS to personal use and requires permission for reuse.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "indian-express-editorials-context-candidate",
    "name": "Indian Express Editorials",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "india",
    "url": "https://indianexpress.com/section/opinion/editorials/feed/",
    "enabled": false,
    "disabled_reason": "The Indian Express limits RSS to personal use and requires permission for reuse.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "ndtv-india-context-candidate",
    "name": "NDTV India",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "india",
    "url": "https://feeds.feedburner.com/ndtvnews-india-news",
    "enabled": false,
    "disabled_reason": "NDTV limits RSS to personal and noncommercial use.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "geo-news-context-candidate",
    "name": "Geo News",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "pakistan",
    "url": "https://www.geo.tv/rss/1/0",
    "enabled": false,
    "disabled_reason": "The feed XML and freshness could not be checked. Reuse permission is unverified.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "express-tribune-pakistan-context-candidate",
    "name": "Express Tribune Pakistan",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "pakistan",
    "url": "https://tribune.com.pk/feed/pakistan",
    "enabled": false,
    "disabled_reason": "The Express Tribune requires written consent for content reuse.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "naharnet-lebanon-context-candidate",
    "name": "Naharnet Lebanon",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "lebanon",
    "url": "https://www.naharnet.com/tags/lebanon/en/feed.atom",
    "enabled": false,
    "disabled_reason": "Naharnet restricts copying and storage beyond personal noncommercial use.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "arabic-post-context-candidate",
    "name": "Arabic Post",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "middle-east",
    "url": "https://arabicpost.net/feed/",
    "enabled": false,
    "disabled_reason": "Arabic Post requires written approval for content reuse and article links.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "arab-news-japan-context-candidate",
    "name": "Arab News Japan",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "japan",
    "url": "https://www.arabnews.jp/rss.xml",
    "enabled": false,
    "disabled_reason": "The Japan edition feed and freshness could not be checked. Reuse is unverified.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "guardian-international-context-candidate",
    "name": "The Guardian International",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "global",
    "url": "https://www.theguardian.com/international/rss",
    "enabled": false,
    "disabled_reason": "The Guardian requires prior written approval for automated aggregation.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "guardian-us-context-candidate",
    "name": "The Guardian US News",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "united-states",
    "url": "https://www.theguardian.com/us-news/rss",
    "enabled": false,
    "disabled_reason": "The Guardian requires prior written approval for automated aggregation.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "guardian-iran-context-candidate",
    "name": "The Guardian Iran",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "iran",
    "url": "https://www.theguardian.com/world/iran/rss",
    "enabled": false,
    "disabled_reason": "The Guardian requires prior written approval for automated aggregation.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "guardian-iraq-context-candidate",
    "name": "The Guardian Iraq",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "iraq",
    "url": "https://www.theguardian.com/world/iraq/rss",
    "enabled": false,
    "disabled_reason": "The Guardian requires prior written approval for automated aggregation.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "guardian-saudi-context-candidate",
    "name": "The Guardian Saudi Arabia",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "saudi-arabia",
    "url": "https://www.theguardian.com/world/saudiarabia/rss",
    "enabled": false,
    "disabled_reason": "The Guardian requires prior written approval for automated aggregation.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "iranwire-persian-context-candidate",
    "name": "IranWire Persian",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "iran",
    "url": "https://iranwire.com/fa/feed",
    "enabled": false,
    "disabled_reason": "IranWire prohibits text and data mining and requires a licence for business use.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "iran-news-update-context-candidate",
    "name": "Iran News Update",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "iran",
    "url": "https://irannewsupdate.com/feed/",
    "enabled": false,
    "disabled_reason": "The feed address is listed publicly. XML, freshness and reuse could not be verified.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "haaretz-israel-context-candidate",
    "name": "Haaretz Israel News",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "israel",
    "url": "https://www.haaretz.com/srv/israel-news-rss",
    "enabled": false,
    "disabled_reason": "The feed and current publisher terms could not be verified.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "israel-national-news-context-candidate",
    "name": "Israel National News",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "israel",
    "url": "https://www.israelnationalnews.com/Rss.aspx?act=.1",
    "enabled": false,
    "disabled_reason": "Israel National News offers syndication by agreement. No agreement was verified.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "marxist-editorial-context-candidate",
    "name": "Marxist.com Editorial",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "global",
    "url": "https://marxist.com/feed/rss/",
    "enabled": false,
    "disabled_reason": "The publisher changed its site. Current feed freshness and reuse are unverified.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "lexology-context-candidate",
    "name": "Lexology",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "global",
    "url": "https://www.lexology.com/rss/561791ca-35de-4f8f-b8ce-937098c9dc60.rss",
    "enabled": false,
    "disabled_reason": "Reuse terms for this feed and contributed articles could not be verified.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },
  {
    "id": "flashpoint-blog-context-candidate",
    "name": "Flashpoint Blog",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "global",
    "url": "https://flashpoint.io/blog/feed/",
    "enabled": false,
    "disabled_reason": "Flashpoint restricts automated collection and public reuse without consent.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0,
    "note": "Submitted public-news candidate. Disabled pending live RSS/Atom freshness, reuse permission and context parser validation. Editorial context only; no operational event promotion."
  },

  // Inactive editorial/public-context candidates; no collection until review is complete.
  {
    "id": "defense-news-opinion-candidate",
    "name": "Defense News Opinion",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "global",
    "url": "https://www.defensenews.com/arc/outboundfeeds/rss/category/opinion/?outputType=xml",
    "note": "Publisher-listed opinion RSS; live XML, reuse scope and context article URL validation pending. Do not activate for operational event collection.",
    "enabled": false,
    "disabled_reason": "Sightline restricts reuse beyond personal use without authorization.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0
  },
  {
    "id": "sputnik-context-economics-candidate",
    "name": "Sputnik (Economy)",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "global",
    "url": "https://feed.quanwenrss.com/feed/sputnik-economics.xml",
    "source_family": "sputnik",
    "source_class": "REGIONAL_MEDIA",
    "source_tier": "UNRATED",
    "note": "Russian state-sponsored publisher via third-party mirror. Disabled pending publisher and mirror reuse permission, verified XML, attribution and publisher article URL validation.",
    "enabled": false,
    "disabled_reason": "Third-party mirror. Official feed ownership and redistribution are unverified.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0
  },
  {
    "id": "sputnik-context-science-candidate",
    "name": "Sputnik (Science)",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "global",
    "url": "https://feed.quanwenrss.com/feed/sputnik-science.xml",
    "source_family": "sputnik",
    "source_class": "REGIONAL_MEDIA",
    "source_tier": "UNRATED",
    "note": "Russian state-sponsored publisher via third-party mirror. Disabled pending publisher and mirror reuse permission, verified XML, attribution and publisher article URL validation.",
    "enabled": false,
    "disabled_reason": "Third-party mirror. Official feed ownership and redistribution are unverified.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0
  },
  {
    "id": "sputnik-context-opinion-candidate",
    "name": "Sputnik (Opinion)",
    "type": "rss",
    "category": "editorial-context",
    "region_scope": "global",
    "url": "https://feed.quanwenrss.com/feed/sputnik-opinion.xml",
    "source_family": "sputnik",
    "source_class": "REGIONAL_MEDIA",
    "source_tier": "UNRATED",
    "note": "Russian state-sponsored publisher via third-party mirror. Disabled pending publisher and mirror reuse permission, verified XML, attribution and publisher article URL validation.",
    "enabled": false,
    "disabled_reason": "Third-party mirror. Official feed ownership and redistribution are unverified.",
    "context_only": true,
    "context_news": true,
    "map_eligible": false,
    "official_status": false,
    "retry_attempts": 0
  },
  {
    id: "un-news-humanitarian",
    name: "UN News",
    type: "rss",
    category: "humanitarian-conflict",
    region_scope: "global",
    url: "https://news.un.org/feed/subscribe/en/news/topic/humanitarian-aid/feed/rss.xml",
    enabled: false,
    disabled_reason: "Signed UN News online reuse licence has not been confirmed.",
    context_only: true,
    context_article_policy: unNewsArticlePolicy,
    retry_attempts: 0,
    registry_candidate_id: 144
  },
  ...[
    ["asia-pacific", "Asia-Pacific"],
    ["africa", "Africa"],
    ["americas", "Americas"]
  ].map(([region, label]) => ({
    id: `un-news-${region}`,
    name: `UN News (${label})`,
    type: "rss",
    category: "humanitarian-conflict",
    region_scope: region,
    url: `https://news.un.org/feed/subscribe/en/news/region/${region}/feed/rss.xml`,
    enabled: false,
    disabled_reason: "Signed UN News online reuse licence has not been confirmed.",
    context_only: true,
    context_news: true,
    context_article_policy: unNewsArticlePolicy,
    context_article_source_id: "un-news-humanitarian",
    context_article_source_name: "UN News",
    retry_attempts: 0,
    registry_candidate_id: 144
  })),
  {
    id: "global-voices",
    name: "Global Voices",
    type: "rss",
    category: "regional-news",
    region_scope: "global",
    url: "https://globalvoices.org/feed/",
    enabled: true,
    context_only: true,
    context_news: true,
    context_article_policy: globalVoicesArticlePolicy,
    retry_attempts: 0
  },
  {
    id: "global-voices-central-asia",
    name: "Global Voices (Central Asia & Caucasus)",
    type: "rss",
    category: "regional-news",
    region_scope: "central-asia-caucasus",
    url: "https://globalvoices.org/-/world/central-asia-caucasus/feed/",
    enabled: true,
    context_only: true,
    context_news: true,
    context_article_policy: globalVoicesArticlePolicy,
    context_article_source_id: "global-voices",
    context_article_source_name: "Global Voices",
    retry_attempts: 0
  },
  {
    id: "beehive-new-zealand",
    name: "New Zealand Government (Beehive)",
    type: "rss",
    category: "public-information",
    region_scope: "oceania",
    url: "https://www.beehive.govt.nz/rss.xml",
    enabled: true,
    context_only: true,
    context_news: true,
    context_article_policy: { origin: "https://www.beehive.govt.nz", paths: ["/release/:slug"] },
    retry_attempts: 0
  },
  {
    id: "ec-press-corner",
    name: "European Commission (CC BY 4.0)",
    type: "rss",
    category: "public-information",
    region_scope: "global",
    url: "https://ec.europa.eu/commission/presscorner/api/rss?language=en",
    reuseDocumentation: "https://commission.europa.eu/legal-notice_en",
    enabled: true,
    context_only: true,
    context_news: true,
    context_news_profile: "ec-public-policy",
    map_eligible: false,
    retry_attempts: 0,
    context_article_policy: {
      origin: "https://ec.europa.eu",
      paths: ["/commission/presscorner/detail/en/:ec-press-release"],
    },
  },
  {
    id: "un-geneva-press-items",
    name: "UN Geneva",
    type: "rss",
    category: "public-information",
    region_scope: "global",
    url: "https://www.ungeneva.org/en/news-media/press-items-list/rss.xml",
    enabled: false,
    disabled_reason: "Official XML and publication dates verified. No entries in the 72-hour window at validation.",
    context_only: true,
    context_news: true,
    map_eligible: false,
    retry_attempts: 0,
    context_article_policy: {
      origin: "https://www.ungeneva.org",
      paths: ["/en/news-media/press-briefing/:year/:month/:slug",
        "/en/news-media/press-release/:year/:month/:slug",
        "/en/news-media/meeting-summary/:year/:month/:slug"],
    },
  },
  {
    id: "fao-newsroom-releases",
    name: "Food and Agriculture Organization of the United Nations (FAO)",
    type: "rss",
    category: "public-information",
    region_scope: "global",
    url: "https://www.fao.org/feeds/fao-newsroom-rss",
    reuseDocumentation: "https://www.fao.org/contact-us/terms/en/",
    enabled: true,
    context_only: true,
    map_eligible: false,
    retry_attempts: 0,
    context_article_policy: {
      origin: "https://www.fao.org",
      paths: ["/newsroom/detail/:slug/en"],
    },
  },
  // Publisher-documented candidates. A worker probe must pass before activation.
  ...[
    ["mercopress-latin-america", "MercoPress", "latin-america", "https://en.mercopress.com/rss/latin-america",
      "https://en.mercopress.com/feeds", { origin: "https://en.mercopress.com", paths: ["/:year/:month/:day/:slug"] }],
    ["allafrica-business", "AllAfrica Business and Economy", "africa", "https://allafrica.com/tools/headlines/rdf/business/headlines.rdf",
      "https://allafrica.com/misc/tools/rss.html", { origin: "https://allafrica.com", paths: ["/stories/:allafrica-article"], requireByline: true }],
    ["antara-english", "ANTARA English", "southeast-asia", "https://en.antaranews.com/rss/latest-news.xml",
      "https://en.antaranews.com/rss/", { origin: "https://en.antaranews.com", paths: ["/news/:id/:slug"] }],
  ].map(([id, name, region_scope, url, reuseDocumentation, context_article_policy]) => ({
    id, name, region_scope, url, reuseDocumentation, context_article_policy,
    type: "rss", category: "editorial-context", enabled: false,
    disabled_reason: "Publisher-documented feed awaiting a successful XML, freshness and context probe.",
    requires_context_probe: true, context_only: true, context_news: true, map_eligible: false, retry_attempts: 0,
  })),
  // Additional regional editorial feeds from publishers with documented reuse terms.
  // Keep staged until a fresh worker probe and administrator approval. These
  // feeds are context-only and must share the original publisher identity.
  ...[
    ["pakistan", "Pakistan", "south-asia/pakistan", "pakistan"],
    ["india", "India", "south-asia/india", "india"],
    ["japan", "Japan", "east-asia/japan", "japan"],
    ["hong-kong-china", "Hong Kong & China", "east-asia/hong-kong-china", "east-asia"],
    ["jamaica", "Jamaica", "caribbean/jamaica", "caribbean"],
    ["dominican-republic", "Dominican Republic", "caribbean/dominican-republic", "caribbean"],
    ["mexico", "Mexico", "latin-america/mexico", "latin-america"],
  ].map(([suffix, label, topic, region_scope]) => ({
    id: `global-voices-${suffix}`,
    name: `Global Voices (${label})`,
    type: "rss", category: "editorial-context", region_scope,
    url: `https://globalvoices.org/-/world/${topic}/feed/`,
    reuseDocumentation: "https://globalvoices.org/about/global-voices-attribution-policy/",
    enabled: false,
    disabled_reason: "Awaiting live feed validation and confirmation of author, publisher, original article and licence attribution in the dashboard and Intel Wire.",
    requires_context_probe: true, context_only: true, context_news: true,
    map_eligible: false, retry_attempts: 0,
    context_article_policy: globalVoicesArticlePolicy,
    context_article_source_id: "global-voices",
    context_article_source_name: "Global Voices",
  })),
  {
    id: "allafrica-west-africa-english",
    name: "AllAfrica West Africa (English)",
    type: "rss", category: "editorial-context", region_scope: "africa",
    url: "https://allafrica.com/tools/headlines/rdf/westafrica/headlines.rdf",
    reuseDocumentation: "https://allafrica.com/misc/tools/rss.html",
    context_article_policy: { origin: "https://allafrica.com", paths: ["/stories/:allafrica-article"], requireByline: true },
    enabled: false,
    disabled_reason: "Awaiting live RDF parsing and confirmation of original publisher credit and AllAfrica homepage or section link in public display.",
    requires_context_probe: true, context_only: true, context_news: true,
    map_eligible: false, retry_attempts: 0,
    note: "Headline and original-link display only; no full-text or image republication. Same publisher family as AllAfrica Business.",
  },
  // Regional publisher expansion (2026-12-13).
  {
    "id": "pib-india",
    "name": "India Press Information Bureau",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "india",
    "url": "https://www.pib.gov.in/RssMain.aspx?Lang=1&ModId=6&Regid=1",
    "enabled": false,
    "note": "Pending endpoint/rights review; Official reuse policy; third-party exceptions; feed XML unverified"
  },
  {
    "id": "taiwan-presidential-office",
    "name": "Taiwan Presidential Office",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "taiwan",
    "url": "https://english.president.gov.tw/RSSNEWS.aspx",
    "enabled": true,
    "note": "Local XML test passed; official open data policy requires attribution and excludes restricted third-party material."
  },
  {
    "id": "dawn-pakistan",
    "name": "Dawn",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "pakistan",
    "url": "https://www.dawn.com/feeds/pakistan/",
    "enabled": false,
    "note": "Pending endpoint/rights review; Reuse restrictions; do not enable without permission or approved processing scope"
  },
  {
    "id": "khaama-afghanistan",
    "name": "Khaama Press",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "afghanistan",
    "url": "https://www.khaama.com/feed/",
    "enabled": false,
    "note": "Pending endpoint/rights review; Rights and live XML unverified"
  },
  {
    "id": "tolo-afghanistan",
    "name": "TOLOnews",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "afghanistan",
    "url": "https://tolonews.com/rss.xml",
    "enabled": false,
    "note": "Pending endpoint/rights review; Rights, language and live XML unverified"
  },
  {
    "id": "daily-star-bangladesh",
    "name": "The Daily Star",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "bangladesh",
    "url": "https://www.thedailystar.net/frontpage/rss.xml",
    "enabled": false,
    "note": "Pending endpoint/rights review; Rights and live XML unverified"
  },
  {
    "id": "myanmar-now-english",
    "name": "Myanmar Now",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "myanmar",
    "url": "https://myanmar-now.org/en/feed/",
    "enabled": false,
    "note": "Pending endpoint/rights review; Rights and live XML unverified"
  },
  {
    "id": "irrawaddy-myanmar",
    "name": "The Irrawaddy",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "myanmar",
    "url": "https://www.irrawaddy.com/feed",
    "enabled": false,
    "note": "Pending endpoint/rights review; Rights and live XML unverified"
  },
  {
    "id": "taipei-times-news",
    "name": "Taipei Times",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "taiwan",
    "url": "https://www.taipeitimes.com/xml/index.rss",
    "enabled": false,
    "note": "Pending endpoint/rights review; Rights and live XML unverified"
  },
  {
    "id": "voa-africa",
    "name": "VOA Africa",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "africa",
    "url": "https://www.voanews.com/api/z-botl-vomx-tpertmq",
    "enabled": false,
    "note": "Pending endpoint/rights review; Publisher-listed endpoint; XML inaccessible to web tool; local validation required"
  },
  {
    "id": "voa-east-asia",
    "name": "VOA East Asia",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "east-asia",
    "url": "https://www.voanews.com/api/zobo_l-vomx-tpepvmv",
    "enabled": false,
    "note": "Pending endpoint/rights review; Publisher-listed endpoint; XML inaccessible to web tool; local validation required"
  },
  {
    "id": "voa-south-central-asia",
    "name": "VOA South and Central Asia",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "south-central-asia",
    "url": "https://www.voanews.com/api/z_-mqyl-vomx-tpevyvqv",
    "enabled": false,
    "note": "Pending endpoint/rights review; Publisher-listed endpoint; XML inaccessible to web tool; local validation required"
  },
  {
    "id": "voa-middle-east",
    "name": "VOA Middle East",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "middle-east",
    "url": "https://www.voanews.com/api/zrbopl-vomx-tpeovm_",
    "enabled": false,
    "note": "Pending endpoint/rights review; Publisher-listed endpoint; XML inaccessible to web tool; local validation required"
  },
  {
    "id": "sanews-south-africa",
    "name": "SAnews",
    "type": "rss",
    "category": "defense-news",
    "region_scope": "africa",
    "url": "https://www.sanews.gov.za/south-africa-news-stories.xml",
    "enabled": false,
    "note": "Pending endpoint/rights review; Publisher-listed endpoint; XML inaccessible to web tool; local validation required"
  },

  // ---------------------------------------------------------------------------
  // Global conflict / geopolitical analysis
  // ---------------------------------------------------------------------------
  {
    id: "crisisgroup-global",
    name: "International Crisis Group",
    type: "rss",
    category: "conflict-analysis",
    region_scope: "global",
    url: "https://www.crisisgroup.org/rss",
    enabled: true
  },
  {
    id: "war-on-the-rocks",
    name: "War on the Rocks",
    type: "rss",
    category: "conflict-analysis",
    region_scope: "global",
    url: "https://warontherocks.com/feed/",
    enabled: true
  },

  // ---------------------------------------------------------------------------
  // Global defense / military technology / procurement
  // ---------------------------------------------------------------------------
  {
    id: "twz-feed",
    name: "The War Zone",
    type: "rss",
    category: "defense-tech",
    region_scope: "global",
    url: "https://www.twz.com/feed",
    enabled: true
  },
  {
    id: "breaking-defense-feed",
    name: "Breaking Defense",
    type: "rss",
    category: "defense-tech",
    region_scope: "global",
    url: "https://breakingdefense.com/feed/",
    enabled: true
  },
  {
    id: "defence-blog-feed",
    name: "Defence Blog",
    type: "rss",
    category: "defense-tech",
    region_scope: "global",
    url: "https://defence-blog.com/feed/",
    enabled: true
  },
  {
    id: "overt-defense-feed",
    name: "Overt Defense",
    type: "rss",
    category: "defense-news",
    region_scope: "global",
    url: "https://www.overtdefense.com/feed/",
    enabled: true
  },
  {
    id: "defense-advancement-feed",
    name: "Defense Advancement",
    type: "rss",
    category: "defense-tech",
    region_scope: "global",
    url: "https://www.defenseadvancement.com/feed/",
    enabled: true
  },
  {
    id: "army-technology-feed",
    name: "Army Technology",
    type: "rss",
    category: "land",
    region_scope: "global",
    url: "https://www.army-technology.com/feed/",
    enabled: true
  },
  {
    id: "airforce-technology-feed",
    name: "Airforce Technology",
    type: "rss",
    category: "air",
    region_scope: "global",
    url: "https://www.airforce-technology.com/feed/",
    enabled: true
  },
  {
    id: "naval-technology-feed",
    name: "Naval Technology",
    type: "rss",
    category: "naval",
    region_scope: "global",
    url: "https://www.naval-technology.com/feed/",
    enabled: true
  },

  // ---------------------------------------------------------------------------
  // Defense News categories
  // ---------------------------------------------------------------------------
  {
    id: "defense-news-home",
    name: "Defense News Home",
    type: "rss",
    category: "defense-news",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/",
    enabled: true
  },
  {
    id: "defense-news-global",
    name: "Defense News Global",
    type: "rss",
    category: "defense-news",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/category/global/",
    enabled: true
  },
  {
    id: "defense-news-industry",
    name: "Defense News Industry",
    type: "rss",
    category: "defense-tech",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/category/industry/",
    enabled: true
  },
  {
    id: "defense-news-air",
    name: "Defense News Air",
    type: "rss",
    category: "air",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/category/air/",
    enabled: true
  },
  {
    id: "defense-news-land",
    name: "Defense News Land",
    type: "rss",
    category: "land",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/category/land/",
    enabled: true
  },
  {
    id: "defense-news-naval",
    name: "Defense News Naval",
    type: "rss",
    category: "naval",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/category/naval/",
    enabled: true
  },
  {
    id: "defense-news-space",
    name: "Defense News Space",
    type: "rss",
    category: "space",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/category/space/",
    enabled: true
  },
  {
    id: "defense-news-unmanned",
    name: "Defense News Unmanned",
    type: "rss",
    category: "defense-tech",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/category/unmanned/",
    enabled: true
  },
  {
    id: "defense-news-pentagon",
    name: "Defense News Pentagon",
    type: "rss",
    category: "official-military",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/category/pentagon/",
    enabled: true
  },
  {
    id: "defense-news-congress",
    name: "Defense News Congress",
    type: "rss",
    category: "defense-policy",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/category/congress/",
    enabled: true
  },

  // ---------------------------------------------------------------------------
  // Naval / maritime global
  // ---------------------------------------------------------------------------
  {
    id: "naval-news-feed",
    name: "Naval News",
    type: "rss",
    category: "naval",
    region_scope: "global",
    url: "https://www.navalnews.com/feed/",
    enabled: true
  },
  {
    id: "usni-news-feed",
    name: "USNI News",
    type: "rss",
    category: "naval",
    region_scope: "global",
    url: "https://news.usni.org/feed",
    enabled: true
  },

  // ---------------------------------------------------------------------------
  // Army Recognition global feeds
  // ---------------------------------------------------------------------------
  {
    id: "army-recognition-land",
    name: "Army Recognition Land Defense",
    type: "rss",
    category: "land",
    region_scope: "global",
    url: "https://armyrecognition.com/news/army-news/feed/rss",
    enabled: false,
    note: "Disabled after local smoke test: RSS parser failed on invalid entity character."
  },
  {
    id: "army-recognition-naval",
    name: "Army Recognition Naval Defense",
    type: "rss",
    category: "naval",
    region_scope: "global",
    url: "https://armyrecognition.com/news/navy-news/feed/rss",
    enabled: false,
    note: "Disabled after local smoke test: feed was not recognized as RSS."
  },
  {
    id: "army-recognition-aerospace",
    name: "Army Recognition Aerospace Defense",
    type: "rss",
    category: "air",
    region_scope: "global",
    url: "https://armyrecognition.com/news/aerospace-news/feed/rss",
    enabled: false,
    note: "Disabled after local smoke test: RSS parser failed on invalid entity character."
  },

  // ---------------------------------------------------------------------------
  // Asia / China / India / Pakistan / Indo-Pacific
  // ---------------------------------------------------------------------------
  {
    id: "the-diplomat-asia-defense",
    name: "The Diplomat Asia Defense",
    type: "rss",
    category: "regional-defense",
    region_scope: "asia-indo-pacific",
    url: "https://thediplomat.com/category/asia-defense/feed/",
    enabled: true
  },
  {
    id: "livefist-defense",
    name: "Livefist Defence",
    type: "rss",
    category: "regional-defense",
    region_scope: "india",
    url: "https://www.livefistdefence.com/feed/",
    enabled: true
  },
  {
    id: "idrw-feed",
    name: "Indian Defence Research Wing",
    type: "rss",
    category: "regional-defense",
    region_scope: "india",
    url: "https://idrw.org/feed/",
    enabled: true,
    note: "Reverified 2026-09-09: valid RSS with 30 recent articles; restored after the earlier 404."
  },
  {
    id: "indian-defense-news",
    name: "Indian Defence News",
    type: "rss",
    category: "regional-defense",
    region_scope: "india",
    url: "https://www.indiandefensenews.in/feeds/posts/default?alt=rss",
    enabled: true
  },
  {
    id: "quwa-feed",
    name: "Quwa Defence News and Analysis",
    type: "rss",
    category: "regional-defense",
    region_scope: "pakistan-middle-east",
    url: "https://quwa.org/feed/",
    enabled: true
  },
  {
    id: "china-arms-feed",
    name: "China Arms",
    type: "rss",
    category: "regional-defense",
    region_scope: "china",
    url: "https://www.china-arms.com/feed/",
    enabled: true
  },
  {
    id: "china-defense-blog",
    name: "China Defense Blog",
    type: "rss",
    category: "regional-defense",
    region_scope: "china",
    url: "https://china-defense.blogspot.com/feeds/posts/default?alt=rss",
    enabled: true
  },

  // ---------------------------------------------------------------------------
  // Europe / UK / France / NATO-adjacent
  // ---------------------------------------------------------------------------
  {
    id: "uk-defense-journal",
    name: "UK Defence Journal",
    type: "rss",
    category: "regional-defense",
    region_scope: "uk-europe",
    url: "https://ukdefencejournal.org.uk/feed/",
    enabled: true
  },
  {
    id: "air-space-forces-feed",
    name: "Air & Space Forces Magazine",
    type: "rss",
    category: "air-space",
    region_scope: "global",
    url: "https://www.airandspaceforces.com/feed/",
    enabled: true
  },

  // ---------------------------------------------------------------------------
  // Broad global news feeds. These are useful for Intel Wire context; frontend
  // and worker promotion gates keep non-operational stories off map surfaces.
  // ---------------------------------------------------------------------------
  {
    id: "bbc-world",
    name: "BBC World",
    type: "rss",
    category: "global-news",
    region_scope: "global",
    url: "https://feeds.bbci.co.uk/news/world/rss.xml",
    enabled: true
  },
  {
    id: "bbc-middle-east",
    name: "BBC Middle East",
    type: "rss",
    category: "regional-conflict",
    region_scope: "middle-east",
    url: "https://feeds.bbci.co.uk/news/world/middle_east/rss.xml",
    enabled: true
  },
  {
    id: "bbc-europe",
    name: "BBC Europe",
    type: "rss",
    category: "regional-conflict",
    region_scope: "europe",
    url: "https://feeds.bbci.co.uk/news/world/europe/rss.xml",
    enabled: true
  },
  {
    id: "bbc-asia",
    name: "BBC Asia",
    type: "rss",
    category: "regional-conflict",
    region_scope: "asia-indo-pacific",
    url: "https://feeds.bbci.co.uk/news/world/asia/rss.xml",
    enabled: true
  },
  {
    id: "al-jazeera-all",
    name: "Al Jazeera",
    type: "rss",
    category: "global-news",
    region_scope: "global",
    url: "https://www.aljazeera.com/xml/rss/all.xml",
    enabled: true
  },
  {
    id: "france24-en",
    name: "France 24 English",
    type: "rss",
    parser: "rss",
    category: "global-news",
    region_scope: "global",
    base_url: "https://www.france24.com/",
    url: "https://www.france24.com/en/rss",
    attribution: "France 24 RSS",
    request_interval_ms: 15 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 2500,
    minimumScore: 38,
    enabled: true,
    health: "healthy",
    note: "Reverified 2026-09-09: valid RSS with 23 recent articles; existing relevance threshold retained."
  },
  {
    id: "france24-live-news",
    name: "France 24 Live News",
    type: "rss",
    parser: "rss",
    category: "global-news",
    region_scope: "global",
    base_url: "https://www.france24.com/",
    url: "https://www.france24.com/en/live-news/rss",
    attribution: "France 24 Live News RSS",
    request_interval_ms: 10 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 2500,
    minimumScore: 52,
    enabled: true
  },
  {
    id: "france24-middle-east",
    name: "France 24 Middle East",
    type: "rss",
    parser: "rss",
    category: "regional-conflict",
    region_scope: "middle-east",
    base_url: "https://www.france24.com/",
    url: "https://www.france24.com/en/middle-east/rss",
    attribution: "France 24 RSS",
    request_interval_ms: 15 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 2500,
    minimumScore: 30,
    enabled: true
  },
  {
    id: "france24-africa",
    name: "France 24 Africa",
    type: "rss",
    parser: "rss",
    category: "regional-conflict",
    region_scope: "africa",
    base_url: "https://www.france24.com/",
    url: "https://www.france24.com/en/africa/rss",
    attribution: "France 24 RSS",
    request_interval_ms: 15 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 2500,
    minimumScore: 34,
    enabled: true
  },
  {
    id: "france24-americas",
    name: "France 24 Americas",
    type: "rss",
    parser: "rss",
    category: "regional-conflict",
    region_scope: "americas",
    base_url: "https://www.france24.com/",
    url: "https://www.france24.com/en/americas/rss",
    attribution: "France 24 RSS",
    request_interval_ms: 15 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 2500,
    minimumScore: 36,
    enabled: true
  },
  {
    id: "france24-asia-pacific",
    name: "France 24 Asia-Pacific",
    type: "rss",
    parser: "rss",
    category: "regional-conflict",
    region_scope: "asia-indo-pacific",
    base_url: "https://www.france24.com/",
    url: "https://www.france24.com/en/asia-pacific/rss",
    attribution: "France 24 RSS",
    request_interval_ms: 15 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 2500,
    minimumScore: 34,
    enabled: true
  },
  {
    id: "nyt-world",
    name: "The New York Times World",
    type: "rss",
    parser: "rss",
    category: "global-news",
    region_scope: "global",
    base_url: "https://www.nytimes.com/",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
    attribution: "New York Times RSS",
    request_interval_ms: 20 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 3000,
    minimumScore: 40,
    enabled: true
  },
  {
    id: "nyt-us",
    name: "The New York Times U.S.",
    type: "rss",
    parser: "rss",
    category: "global-news",
    region_scope: "us-global",
    base_url: "https://www.nytimes.com/",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/US.xml",
    attribution: "New York Times RSS",
    request_interval_ms: 20 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 3000,
    minimumScore: 48,
    enabled: true
  },
  {
    id: "nyt-africa",
    name: "The New York Times Africa",
    type: "rss",
    parser: "rss",
    category: "regional-conflict",
    region_scope: "africa",
    base_url: "https://www.nytimes.com/",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Africa.xml",
    attribution: "New York Times RSS",
    request_interval_ms: 20 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 3000,
    minimumScore: 36,
    enabled: true
  },
  {
    id: "nyt-americas",
    name: "The New York Times Americas",
    type: "rss",
    parser: "rss",
    category: "regional-conflict",
    region_scope: "americas",
    base_url: "https://www.nytimes.com/",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Americas.xml",
    attribution: "New York Times RSS",
    request_interval_ms: 20 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 3000,
    minimumScore: 38,
    enabled: true
  },
  {
    id: "nyt-asia-pacific",
    name: "The New York Times Asia Pacific",
    type: "rss",
    parser: "rss",
    category: "regional-conflict",
    region_scope: "asia-indo-pacific",
    base_url: "https://www.nytimes.com/",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/AsiaPacific.xml",
    attribution: "New York Times RSS",
    request_interval_ms: 20 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 3000,
    minimumScore: 34,
    enabled: true
  },
  {
    id: "nyt-middle-east",
    name: "The New York Times Middle East",
    type: "rss",
    parser: "rss",
    category: "regional-conflict",
    region_scope: "middle-east",
    base_url: "https://www.nytimes.com/",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/MiddleEast.xml",
    attribution: "New York Times RSS",
    request_interval_ms: 20 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 3000,
    minimumScore: 32,
    enabled: true
  },
  {
    id: "guardian-world",
    name: "The Guardian World",
    type: "rss",
    category: "global-news",
    region_scope: "global",
    url: "https://www.theguardian.com/world/rss",
    enabled: true
  },
  {
    id: "npr-world",
    name: "NPR World",
    type: "rss",
    category: "global-news",
    region_scope: "global",
    url: "https://feeds.npr.org/1004/rss.xml",
    enabled: true
  },
  {
    id: "dw-world",
    name: "Deutsche Welle World",
    type: "rss",
    category: "global-news",
    region_scope: "global",
    url: "https://rss.dw.com/xml/rss-en-all",
    enabled: true
  },

  // ---------------------------------------------------------------------------
  // Conflict research / OSINT / strategy analysis
  // ---------------------------------------------------------------------------
  {
    id: "long-war-journal",
    name: "FDD Long War Journal",
    type: "rss",
    category: "conflict-analysis",
    region_scope: "global",
    url: "https://www.longwarjournal.org/feed",
    enabled: true
  },
  {
    id: "bellingcat",
    name: "Bellingcat",
    type: "rss",
    category: "osint",
    region_scope: "global",
    url: "https://www.bellingcat.com/feed/",
    enabled: true
  },
  {
    id: "oryx",
    name: "Oryx",
    type: "rss",
    category: "osint",
    region_scope: "global",
    url: "https://www.oryxspioenkop.com/feeds/posts/default?alt=rss",
    enabled: true
  },
  {
    id: "modern-war-institute",
    name: "Modern War Institute",
    type: "rss",
    category: "conflict-analysis",
    region_scope: "global",
    url: "https://mwi.westpoint.edu/feed/",
    enabled: true
  },
  {
    id: "csis-feed",
    name: "CSIS",
    type: "rss",
    category: "strategic-analysis",
    region_scope: "global",
    url: "https://www.csis.org/rss.xml",
    enabled: true
  },
  {
    id: "atlantic-council-feed",
    name: "Atlantic Council",
    type: "rss",
    category: "strategic-analysis",
    region_scope: "global",
    url: "https://www.atlanticcouncil.org/feed/",
    enabled: true
  },
  {
    id: "fdd-feed",
    name: "Foundation for Defense of Democracies",
    type: "rss",
    category: "strategic-analysis",
    region_scope: "global",
    url: "https://www.fdd.org/feed/",
    enabled: true
  },
  {
    id: "political-geography-now",
    name: "Political Geography Now",
    type: "rss",
    category: "conflict-analysis",
    region_scope: "global",
    url: "https://www.polgeonow.com/feeds/posts/default?alt=rss",
    enabled: true
  },

  // ---------------------------------------------------------------------------
  // Additional defense / command-and-control / cyber feeds
  // ---------------------------------------------------------------------------
  {
    id: "defense-daily",
    name: "Defense Daily",
    type: "rss",
    category: "defense-news",
    region_scope: "global",
    url: "https://www.defensedaily.com/feed/",
    enabled: true
  },
  {
    id: "global-security-review",
    name: "Global Security Review",
    type: "rss",
    category: "defense-news",
    region_scope: "global",
    url: "https://globalsecurityreview.com/feed/",
    enabled: true
  },
  {
    id: "defensescoop",
    name: "DefenseScoop",
    type: "rss",
    category: "defense-tech",
    region_scope: "global",
    url: "https://defensescoop.com/feed/",
    enabled: true
  },
  {
    id: "c4isrnet",
    name: "C4ISRNET",
    type: "rss",
    category: "defense-tech",
    region_scope: "global",
    url: "https://www.c4isrnet.com/arc/outboundfeeds/rss/",
    enabled: true
  },
  {
    id: "task-and-purpose",
    name: "Task & Purpose",
    type: "rss",
    category: "military-news",
    region_scope: "us-global",
    url: "https://taskandpurpose.com/feed/",
    enabled: true
  },
  {
    id: "shephard-media-news",
    name: "Shephard Media News",
    type: "rss",
    category: "defense-news",
    region_scope: "global",
    url: "https://www.shephardmedia.com/news/feed/",
    enabled: true
  },
  {
    id: "aviation-defense-market-reports",
    name: "Aviation and Defense Market Reports",
    type: "rss",
    category: "air",
    region_scope: "global",
    url: "https://aviationanddefensemarketreports.com/feed/",
    enabled: true
  },
  {
    id: "the-aviationist",
    name: "The Aviationist",
    type: "rss",
    category: "air",
    region_scope: "global",
    url: "https://theaviationist.com/feed/",
    enabled: true
  },
  {
    id: "militaryleak",
    name: "MilitaryLeak",
    type: "rss",
    category: "defense-news",
    region_scope: "global",
    url: "https://militaryleak.com/feed/",
    enabled: true
  },
  {
    id: "military-times-news",
    name: "Military Times News",
    type: "rss",
    category: "military-news",
    region_scope: "us-global",
    url: "https://www.militarytimes.com/arc/outboundfeeds/rss/category/news/?outputType=xml",
    enabled: true
  },
  {
    id: "edr-magazine",
    name: "EDR Magazine",
    type: "rss",
    category: "defense-news",
    region_scope: "europe",
    url: "https://www.edrmagazine.eu/feed",
    enabled: true
  },
  {
    id: "euro-sd",
    name: "European Security & Defence",
    type: "rss",
    category: "defense-news",
    region_scope: "europe",
    url: "https://euro-sd.com/feed/",
    enabled: true
  },
  {
    id: "the-record-cyber",
    name: "The Record Cyber",
    type: "rss",
    category: "cyber",
    region_scope: "global",
    url: "https://therecord.media/feed",
    enabled: true
  },
  {
    id: "bleepingcomputer",
    name: "BleepingComputer",
    type: "rss",
    category: "cyber",
    region_scope: "global",
    url: "https://www.bleepingcomputer.com/feed/",
    enabled: true
  },
  {
    id: "krebs-on-security",
    name: "Krebs on Security",
    type: "rss",
    category: "cyber",
    region_scope: "global",
    url: "https://krebsonsecurity.com/feed/",
    enabled: true
  },
  {
    id: "cisa-advisories",
    name: "CISA Advisories",
    type: "rss",
    category: "cyber",
    region_scope: "us-global",
    url: "https://www.cisa.gov/cybersecurity-advisories/all.xml",
    enabled: true
  },

  // ---------------------------------------------------------------------------
  // Regional conflict feeds
  // ---------------------------------------------------------------------------
  {
    id: "times-of-israel",
    name: "The Times of Israel",
    type: "rss",
    category: "regional-conflict",
    region_scope: "israel-palestine-middle-east",
    url: "https://www.timesofisrael.com/feed/",
    enabled: true
  },
  {
    id: "jerusalem-post",
    name: "The Jerusalem Post",
    type: "rss",
    category: "regional-conflict",
    region_scope: "israel-palestine-middle-east",
    url: "https://www.jpost.com/rss/rssfeedsheadlines.aspx",
    health: "healthy",
    last_verified: "2026-08-08",
    enabled: true
  },
  {
    id: "middle-east-eye",
    name: "Middle East Eye",
    type: "rss",
    parser: "rss",
    category: "regional-conflict",
    region_scope: "middle-east",
    base_url: "https://www.middleeasteye.net/",
    url: "https://www.middleeasteye.net/rss",
    attribution: "Middle East Eye RSS",
    request_interval_ms: 15 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 2500,
    minimumScore: 30,
    enabled: true
  },
  {
    id: "kyiv-independent",
    name: "Kyiv Independent",
    type: "rss",
    category: "regional-conflict",
    region_scope: "ukraine",
    url: "https://kyivindependent.com/news-archive/rss/",
    health: "healthy",
    last_verified: "2026-08-08",
    enabled: true
  },
  {
    id: "ukrainska-pravda-en",
    name: "Ukrainska Pravda English",
    type: "rss",
    category: "regional-conflict",
    region_scope: "ukraine",
    url: "https://www.pravda.com.ua/eng/rss/",
    enabled: true
  },
  {
    id: "moscow-times",
    name: "The Moscow Times",
    type: "rss",
    category: "regional-conflict",
    region_scope: "russia",
    url: "https://www.themoscowtimes.com/rss/news",
    enabled: true
  },
  {
    id: "balkan-insight",
    name: "Balkan Insight",
    type: "rss",
    category: "regional-conflict",
    region_scope: "balkans-europe",
    url: "https://balkaninsight.com/feed/",
    enabled: true
  },
  {
    id: "scmp-world",
    name: "South China Morning Post World",
    type: "rss",
    category: "regional-conflict",
    region_scope: "china-indo-pacific",
    url: "https://www.scmp.com/rss/91/feed",
    enabled: true
  },
  {
    id: "military-africa",
    name: "Military Africa",
    type: "rss",
    category: "regional-defense",
    region_scope: "africa",
    url: "https://www.military.africa/feed/",
    enabled: true
  },

  // ---------------------------------------------------------------------------
  // Official military feeds. Useful, but filter aggressively because these often
  // include admin, awards, medical, family, recruiting, and ceremony noise.
  // ---------------------------------------------------------------------------
  {
    id: "us-defense-gov-news",
    name: "U.S. Department of Defense News",
    type: "rss",
    category: "official-military",
    region_scope: "us-global",
    url: "https://www.defense.gov/DesktopModules/ArticleCS/RSS.ashx?max=10&ContentType=1&Site=945",
    enabled: true
  },
  {
    id: "uk-mod-news",
    name: "UK Ministry of Defence",
    type: "rss",
    category: "official-military",
    region_scope: "uk-europe-global",
    url: "https://www.gov.uk/government/organisations/ministry-of-defence.atom",
    enabled: true
  },
  {
    id: "navy-mil-top-stories",
    name: "U.S. Navy Top Stories",
    type: "rss",
    category: "official-naval",
    region_scope: "us-global",
    url: "https://www.navy.mil/DesktopModules/ArticleCS/RSS.ashx?ContentType=1&Site=1066&Category=110",
    enabled: true
  },
  {
    id: "af-mil-news",
    name: "U.S. Air Force News",
    type: "rss",
    category: "official-air",
    region_scope: "us-global",
    url: "https://www.af.mil/DesktopModules/ArticleCS/RSS.ashx?ContentType=1&Site=1&Category=752",
    enabled: true
  },
  {
    id: "us-war-dept-news",
    name: "Department of War News Feed",
    type: "rss",
    category: "official-military",
    region_scope: "us-global",
    url: "https://www.war.gov/DesktopModules/ArticleCS/RSS.ashx?max=400&ContentType=1&Site=945",
    enabled: true,
    note: "Official RSS tested locally. Broad official news source; keep strict conflict filtering."
  },
  {
    id: "faa-cleared-for-takeoff",
    name: "FAA Cleared for Takeoff",
    type: "rss",
    category: "airspace",
    region_scope: "us-global",
    url: "https://www.faa.gov/blog/cleared_for_takeoff/rss.xml",
    enabled: true,
    note: "Official FAA blog RSS tested locally. Broad aviation source; strict conflict filtering should remove general-admin noise."
  },
  {
    id: "space-systems-command",
    name: "Space Systems Command",
    type: "rss",
    category: "space",
    region_scope: "us-global",
    url: "https://www.ssc.spaceforce.mil/DesktopModules/ArticleCS/RSS.ashx?ContentType=1&Site=1352&Category=21940",
    enabled: false,
    note: "Candidate official RSS. Enable after local test."
  },
  {
    id: "dsca-news",
    name: "DSCA Security Cooperation News",
    type: "rss",
    category: "arms-sales",
    region_scope: "global",
    url: "https://www.dsca.mil/DesktopModules/ArticleCS/RSS.ashx?ContentType=700&Site=1509&isdashboardselected=0&max=100",
    enabled: true,
    note: "Official DSCA RSS tested locally. Arms-sales/procurement items should remain Intel Wire unless promoted by strict operational-event logic."
  },
  {
    id: "dsca-featured-news",
    name: "DSCA Featured News",
    type: "rss",
    category: "defense-policy",
    region_scope: "global",
    url: "https://www.dsca.mil/DesktopModules/ArticleCS/RSS.ashx?ContentType=1&SelectFeaturedContent=1&Site=1509&dashboardmoduleid=63543&max=8&formatxml=0",
    enabled: true,
    note: "Official DSCA featured-content RSS tested locally."
  },

  // ---------------------------------------------------------------------------
  // Candidate sources. Good coverage, but keep disabled until tested locally.
  // ---------------------------------------------------------------------------
  {
    id: "defense-one-all",
    name: "Defense One",
    type: "rss",
    category: "defense-policy",
    region_scope: "global",
    url: "https://www.defenseone.com/rss/all/",
    enabled: true,
    note: "Reverified 2026-09-09: valid RSS with 21 recent articles. Existing conflict relevance filtering remains required."
  },
  {
    id: "real-clear-defense",
    name: "RealClearDefense",
    type: "rss",
    category: "defense-news",
    region_scope: "global",
    url: "https://www.realcleardefense.com/rss",
    enabled: false,
    note: "Candidate. URL may be HTML page or RSS depending on server behavior."
  },
  {
    id: "military-watch-magazine",
    name: "Military Watch Magazine",
    type: "rss",
    category: "defense-news",
    region_scope: "global-russia-china-asia",
    url: "https://militarywatchmagazine.com/feeds/headlines",
    enabled: true,
    note: "Enabled after local RSS parser test on the dedicated headlines feed."
  },
  {
    id: "eurasian-times",
    name: "EurAsian Times",
    type: "rss",
    category: "regional-defense",
    region_scope: "india-china-russia-middle-east",
    url: "https://www.eurasiantimes.com/feed/",
    enabled: false,
    note: "Candidate. Broad source; enable only if filter quality is acceptable."
  },
  {
    id: "middle-east-monitor",
    name: "Middle East Monitor",
    type: "rss",
    category: "regional-conflict",
    region_scope: "middle-east",
    url: "https://www.middleeastmonitor.com/feed/",
    enabled: true,
    note: "Reverified 2026-09-09: official article RSS with 50 recent articles, including conflict-relevant items."
  },
  {
    id: "al-monitor",
    name: "Al-Monitor",
    type: "rss",
    category: "regional-conflict",
    region_scope: "middle-east",
    url: "https://www.al-monitor.com/rss",
    enabled: true,
    note: "Reverified 2026-09-09: valid RSS with 20 recent articles, including conflict-relevant items."
  },
  {
    id: "janes-defense-news",
    name: "Janes Defence News",
    type: "rss",
    category: "defense-intel",
    region_scope: "global",
    url: "https://www.janes.com/defence/rss",
    enabled: false,
    note: "Disabled after local test: provided RSS URL returned HTTP 404."
  },
  {
    id: "janes-defense-news-1",
    name: "Janes Defence News Page 1",
    type: "rss",
    category: "defense-intel",
    region_scope: "global",
    url: "https://www.janes.com/defence-intelligence-insights/defence-news/1",
    enabled: false,
    note: "Disabled after local test: page is not a valid RSS feed for the current parser flow."
  },
  {
    id: "janes-defense-news-2",
    name: "Janes Defence News Page 2",
    type: "rss",
    category: "defense-intel",
    region_scope: "global",
    url: "https://www.janes.com/defence-intelligence-insights/defence-news/2",
    enabled: false,
    note: "Disabled after local test: page is not a valid RSS feed for the current parser flow."
  },
  {
    id: "janes-defense-news-3",
    name: "Janes Defence News Page 3",
    type: "rss",
    category: "defense-intel",
    region_scope: "global",
    url: "https://www.janes.com/defence-intelligence-insights/defence-news/3",
    enabled: false,
    note: "Disabled after local test: page is not a valid RSS feed for the current parser flow."
  },
  {
    id: "janes-defense-news-4",
    name: "Janes Defence News Page 4",
    type: "rss",
    category: "defense-intel",
    region_scope: "global",
    url: "https://www.janes.com/defence-intelligence-insights/defence-news/4",
    enabled: false,
    note: "Disabled after local test: page is not a valid RSS feed for the current parser flow."
  },
  {
    id: "janes-defense-news-5",
    name: "Janes Defence News Page 5",
    type: "rss",
    category: "defense-intel",
    region_scope: "global",
    url: "https://www.janes.com/defence-intelligence-insights/defence-news/5",
    enabled: false,
    note: "Disabled after local test: page is not a valid RSS feed for the current parser flow."
  },
  {
    id: "military-times-mobile-rss",
    name: "Military Times Mobile RSS",
    type: "rss",
    category: "military-news",
    region_scope: "us-global",
    url: "https://www.militarytimes.com/m/rss/",
    enabled: false,
    note: "Disabled after local test: URL returned HTML instead of an RSS feed."
  }

  // Disabled broken/blocked sources from previous local tests:
  // - International Crisis Group CrisisWatch: 403
  // - War.gov News: 403
  // - RUSI Analysis: 404
  // - ReliefWeb RSS: 404
];

const LIVE_HTML_SOURCES = [
  {
    id: "middle-east-eye-live",
    name: "Middle East Eye Live",
    type: "html",
    parser: "live-html",
    category: "regional-conflict",
    region_scope: "middle-east",
    base_url: "https://www.middleeasteye.net/",
    url: "https://www.middleeasteye.net/live",
    attribution: "Middle East Eye Live",
    request_interval_ms: 10 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 2500,
    minimumScore: 28,
    limit: 20,
    enabled: true
  }
];

const TELEGRAM_SOURCES = [
  {
    id: "intelslava",
    name: "Intel Slava",
    type: "telegram",
    parser: "telegram-preview",
    category: "osint",
    region_scope: "global",
    base_url: "https://t.me/intelslava",
    url: "https://t.me/s/intelslava",
    channel: "intelslava",
    attribution: "Telegram / Intel Slava",
    request_interval_ms: 5 * 60 * 1000,
    retry_attempts: 1,
    retry_backoff_ms: 2000,
    minimumScore: 46,
    limit: 20,
    enabled: true
  }
];

const API_SOURCES = [
  {
    id: "reliefweb-reports",
    name: "ReliefWeb Reports",
    type: "api",
    category: "humanitarian-conflict",
    region_scope: "global",
    url: "https://api.reliefweb.int/v2/reports?appname=battlespacex-stratops-conflict-feed",
    enabled: false,
    note: "Disabled until ReliefWeb appname/API access is approved."
  },
  {
    id: "gdelt-doc-api",
    name: "GDELT Doc API",
    type: "api",
    category: "global-events",
    region_scope: "global",
    url: "https://api.gdeltproject.org/api/v2/doc/doc",
    enabled: false,
    note: "Use separate GDELT worker with throttling/backoff to avoid 429."
  },
  {
    id: "acled-api",
    name: "ACLED API",
    type: "api",
    category: "conflict-events",
    region_scope: "global",
    url: "https://api.acleddata.com/acled/read",
    enabled: false,
    note: "Requires ACLED access credentials and a dedicated adapter."
  },
  {
    id: "ucdp-api",
    name: "UCDP API",
    type: "api",
    category: "conflict-events",
    region_scope: "global",
    url: "https://ucdpapi.pcr.uu.se/api/gedevents/",
    enabled: false,
    note: "Requires a dedicated structured-event adapter before enabling."
  },
  {
    id: "cisa-kev-json",
    name: "CISA Known Exploited Vulnerabilities",
    type: "api",
    category: "cyber",
    region_scope: "global",
    url: "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
    enabled: false,
    note: "JSON feed, not RSS. Enable after adding API/JSON normalization."
  },
  {
    id: "gdacs-alerts",
    name: "GDACS Alerts",
    type: "api",
    category: "crisis-alerts",
    region_scope: "global",
    url: "https://www.gdacs.org/xml/rss.xml",
    enabled: false,
    note: "Disaster/crisis signal source. Use separate adapter and filtering before enabling."
  },
  {
    id: "newsapi-everything",
    name: "NewsAPI Everything",
    type: "api",
    category: "global-news",
    region_scope: "global",
    url: "https://newsapi.org/v2/everything",
    enabled: false,
    note: "Requires API key and query adapter."
  },
  {
    id: "event-registry-api",
    name: "Event Registry API",
    type: "api",
    category: "global-news",
    region_scope: "global",
    url: "https://eventregistry.org/api/v1/article/getArticles",
    enabled: false,
    note: "Requires API key and query adapter."
  }
];

function getRssSources(options = {}) {
  const includeDisabled = options.includeDisabled || false;

  if (includeDisabled) {
    return RSS_SOURCES.map(normalizeSourceDefinition);
  }

  return RSS_SOURCES.filter(source => source.enabled !== false).map(normalizeSourceDefinition);
}

function getApiSources(options = {}) {
  const includeDisabled = options.includeDisabled || false;

  if (includeDisabled) {
    return API_SOURCES.map(normalizeSourceDefinition);
  }

  return API_SOURCES.filter(source => source.enabled !== false).map(normalizeSourceDefinition);
}

function getLiveHtmlSources(options = {}) {
  const includeDisabled = options.includeDisabled || false;

  if (includeDisabled) {
    return LIVE_HTML_SOURCES.map(normalizeSourceDefinition);
  }

  return LIVE_HTML_SOURCES.filter(source => source.enabled !== false).map(normalizeSourceDefinition);
}

function getTelegramSources(options = {}) {
  const includeDisabled = options.includeDisabled || false;

  if (includeDisabled) {
    return TELEGRAM_SOURCES.map(normalizeSourceDefinition);
  }

  return TELEGRAM_SOURCES.filter(source => source.enabled !== false).map(normalizeSourceDefinition);
}

function getAllConflictSources(options = {}) {
  return [
    ...getRssSources(options),
    ...getLiveHtmlSources(options),
    ...getTelegramSources(options),
    ...getApiSources(options)
  ];
}

export {
  RSS_SOURCES,
  LIVE_HTML_SOURCES,
  TELEGRAM_SOURCES,
  API_SOURCES,
  getRssSources,
  getLiveHtmlSources,
  getTelegramSources,
  getApiSources,
  getAllConflictSources
};
