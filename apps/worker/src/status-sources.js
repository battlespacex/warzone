// apps/worker/src/status-sources.js
// StratOps status-layer source registry.
// Purpose: production-safe ingestion for cyber + airspace + infrastructure
// disruption signals using only clearly allowed public APIs/RSS feeds.
//
// Important:
// - Do not enable sources that require scraping hidden/private endpoints.
// - Optional providers use their approved adapters and require explicit opt-in.
// - Cloudflare Radar should use documented API access, not radar.cloudflare.com scraping.

import { normalizeSourceDefinition } from "../../shared/source-quality-policy.js";
import { getOptionalStatusSources } from './official-status-adapters.js';

const STATUS_SOURCES = [
  {id:'easa-czib',name:'EASA Conflict Zone Information Bulletins',type:'api',adapter:'easa_czib',category:'aviation_disruption',region_scope:'global',enabled:true,
    url:'https://www.easa.europa.eu/en/domains/air-operations/czibs?cz_status=2518',cache_ttl_ms:15*60*1000,docs_url:'https://www.easa.europa.eu/en/copyright-disclaimer',note:'Published active advisory metadata and source links only; not nationwide closure or flight planning.'},
  {
    id: "faa-nas-status", name: "FAA NAS Status", type: "api", adapter: "faa_xml",
    category: "aviation_disruption", region_scope: "United States", enabled: true,
    url: "https://nasstatus.faa.gov/api/airport-status-information",
    fallback_urls: ["https://www.fly.faa.gov/flyfaa/xmlAirportStatus.jsp"],
    cache_ttl_ms: 15 * 60 * 1000,
    docs_url: "https://nasstatus.faa.gov/static/media/NASStatusUserGuide.cccc6d48.pdf",
    note: "Public FAA government data, no key; US airport restrictions/delays, not a global NOTAM service."
  },
  {
    id: "cisa-kev", name: "CISA Known Exploited Vulnerabilities", type: "api", adapter: "cisa_kev",
    category: "cyber_advisory", region_scope: "global", enabled: true,
    url: "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
    fallback_urls: ["https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json"],
    cache_ttl_ms: 6 * 60 * 60 * 1000,
    docs_url: "https://github.com/cisagov/kev-data", license: "CC0-1.0",
    note: "Free, key-free official mirror fallback. Catalog additions are vulnerability advisories, not regional live attacks."
  },
  {
    id: "ooni-incidents-api",
    name: "OONI Incidents API",
    type: "api",
    adapter: "ooni_incidents",
    category: "internet_outage",
    region_scope: "global",
    url: "https://api.ooni.io/api/v1/incidents/search?limit=25",
    attribution_url: "https://ooni.org/",
    enabled: true
  },
  {
    id: "ooni-rss",
    name: "OONI Blog RSS",
    type: "rss",
    adapter: "rss",
    category: "cyber_disruption",
    region_scope: "global",
    url: "https://ooni.org/index.xml",
    enabled: true
  },
  {
    id: "the-record-rss",
    name: "The Record",
    type: "rss",
    adapter: "rss",
    category: "cyber_disruption",
    region_scope: "global",
    url: "https://therecord.media/feed",
    enabled: true
  },
  {
    id: "bleepingcomputer-rss",
    name: "BleepingComputer",
    type: "rss",
    adapter: "rss",
    category: "cyber_disruption",
    region_scope: "global",
    url: "https://www.bleepingcomputer.com/feed/",
    enabled: true
  },
  {
    id: "securityweek-rss",
    name: "SecurityWeek",
    type: "rss",
    adapter: "rss",
    category: "cyber_disruption",
    region_scope: "global",
    url: "https://www.securityweek.com/feed/",
    enabled: true
  },
  {
    id: "thehackernews-rss",
    name: "The Hacker News",
    type: "rss",
    adapter: "rss",
    category: "cyber_disruption",
    region_scope: "global",
    url: "https://thehackernews.com/feeds/posts/default?alt=rss",
    enabled: true
  },
  {
    id: "twz-status-fallback",
    name: "The War Zone",
    type: "rss",
    adapter: "rss",
    category: "aviation_disruption",
    region_scope: "global",
    url: "https://www.twz.com/feed",
    enabled: true
  },
  {
    id: "defense-news-global-status-fallback",
    name: "Defense News Global",
    type: "rss",
    adapter: "rss",
    category: "airspace_restriction",
    region_scope: "global",
    url: "https://www.defensenews.com/arc/outboundfeeds/rss/category/global/",
    enabled: true
  },

  // Candidate only: official service exists, but production use should wait for
  // explicit public endpoint approval and/or API key handling.
  {
    id: "gpsjam-candidate",
    name: "GPSJam.org",
    type: "candidate",
    adapter: "gpsjam_stub",
    category: "gps_jamming",
    region_scope: "global",
    url: "https://gpsjam.org/",
    enabled: false,
    note: "Enable only if public API/download access or permission is available."
  },
  {
    id: "aviation-status-candidate",
    name: "Official Aviation / NOTAM Candidate",
    type: "candidate",
    adapter: "aviation_stub",
    category: "airspace_restriction",
    region_scope: "global",
    url: "https://www.faa.gov/air_traffic/publications/us_restrictions",
    enabled: false,
    note: "Do not scrape paid/private flight tracking or unofficial NOTAM mirrors."
  }
];

function getStatusSources(env=process.env) {
  return [...STATUS_SOURCES,...getOptionalStatusSources(env)].map(normalizeSourceDefinition);
}

function getEnabledStatusSources(env=process.env) {
  return getStatusSources(env).filter((source) => source.enabled === true);
}

function getStatusSourcesByType(type = "") {
  const key = String(type || "").trim().toLowerCase();
  return getStatusSources().filter((source) => String(source.type || "").toLowerCase() === key);
}

export {
  STATUS_SOURCES,
  getStatusSources,
  getEnabledStatusSources,
  getStatusSourcesByType
};
