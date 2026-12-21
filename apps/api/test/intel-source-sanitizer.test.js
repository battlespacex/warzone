import test from "node:test";
import assert from "node:assert/strict";
import { buildPublicIntelWireMedia, getPublicSourceLabel, toPublicIntelWireItem } from "../src/intel-source-sanitizer.js";

test("humanitarian registry reports retain the named publisher and public article link", () => {
    const url = "https://news.un.org/en/story/2026/12/101";
    const item = toPublicIntelWireItem({
        source_id: "un-news-humanitarian", source_name: "UN News", source_type: "rss",
        title: "UN humanitarian aid expands", url, raw: { _context_only: true, allowPublicUrl: true },
    });
    assert.equal(item.sourceLabel, "UN News");
    assert.equal(item.publicUrl, url);
});

test("Global Voices headline links preserve the publisher and public author credit", () => {
    const url = "https://globalvoices.org/2026/12/20/kazakhstan-election/";
    const report = { source_id: "global-voices", source_name: "Global Voices",
        title: "Kazakhstan elections raise questions about press freedom", url,
        raw: { _context_only: true, allowPublicUrl: true, author: "A. Reporter" } };
    const item = toPublicIntelWireItem(report);
    assert.equal(item.sourceLabel, "Global Voices · A. Reporter");
    assert.equal(item.publicUrl, url);
    assert.equal(item.full_content, undefined);
    assert.equal(toPublicIntelWireItem({ ...report, raw: { ...report.raw, author: "internal@example.test" } }).sourceLabel, "Global Voices");
});

test("Intel Wire keeps collection time separate when publication time is unknown", () => {
    const fetchedAt = "2026-12-21T07:00:00Z";
    const item = toPublicIntelWireItem({ title: "Fixture report", fetched_at: fetchedAt });
    assert.equal(item.timestamp, null);
    assert.equal(item.published_at, null);
    assert.equal(item.fetched_at, fetchedAt);
});

test("Intel Wire suppresses publisher geography and unverified geographic confidence", () => {
    const report = toPublicIntelWireItem({ title: "Public report at an unknown location",
        country: "Israel", region: "Israel, officials said", source_country: "Israel", confidence_score: 95 });
    assert.equal(report.country, null);
    assert.equal(report.region, null);
    assert.equal(report.location_confidence, null);
    assert.equal(report.confidence_score, null);
});

test("public intel wire images use publisher URLs without proxying or duplicating thumbnails", () => {
    const item = {
        id: "feed-item-1",
        title: "Regional conflict update",
        summary: "Feed item with media",
        raw: {
            "media:content": [{ url: "https://cdn.example.com/story/full.jpg", width: 1280, height: 720 }],
            "media:thumbnail": [{ url: "https://cdn.example.com/story/thumb.jpg", width: 640, height: 360 }]
        }
    };

    const media = buildPublicIntelWireMedia(item, "https://app.stratops.space/");

    assert.ok(media);
    assert.equal(media.images.length, 1);
    assert.equal(new URL(media.images[0].thumbUrl).hostname, "cdn.example.com");
    assert.equal(media.images[0].fullUrl, "https://cdn.example.com/story/full.jpg");
});

test("public intel wire items keep legitimate CMS-hosted rss images that live under default/files paths", () => {
    const item = {
        id: "feed-item-2",
        title: "Middle East update",
        summary: "Feed item with safe image",
        source_name: "Middle East Eye",
        source_type: "rss",
        url: "https://www.middleeasteye.net/news/example",
        raw: {
            "media:content": [{ url: "https://www.middleeasteye.net/sites/default/files/styles/crop_16_9/public/images-story/article-photo.jpg", width: 1400, height: 788 }]
        }
    };

    const publicItem = toPublicIntelWireItem(item, { mediaBaseUrl: "https://localhost:8080/" });

    assert.ok(publicItem.media);
    assert.equal(publicItem.media.images.length, 1);
    assert.equal(publicItem.media.images[0].thumbUrl, item.raw["media:content"][0].url);
    assert.equal(publicItem.media.images[0].fullUrl, item.raw["media:content"][0].url);
});

test("public source labeling recognizes newly added feed ids", () => {
    const nyt = getPublicSourceLabel({
        source_id: "nyt-middle-east",
        source_name: "NYT Middle East",
        source_type: "rss",
        source_category: "regional-conflict"
    });
    const meeLive = getPublicSourceLabel({
        source_id: "middle-east-eye-live",
        source_name: "Middle East Eye Live",
        source_type: "html",
        source_category: "regional-conflict"
    });
    const intelSlava = getPublicSourceLabel({
        source_id: "intelslava",
        source_name: "Intel Slava",
        source_type: "telegram",
        source_category: "osint"
    });

    assert.equal(nyt.sourceLabel, "The New York Times");
    assert.equal(meeLive.sourceLabel, "Middle East Regional Feed");
    assert.equal(intelSlava.sourceLabel, "Intel Slava");
});

test("public Intel Wire quality fields are explicit without exposing provenance", () => {
    const publicItem = toPublicIntelWireItem({
        id: "feed-quality-1",
        title: "Regional incident report",
        source_name: "Regional Alerts",
        source_type: "telegram",
        raw: {
            _event_quality: {
                corroboration_state: "UNVERIFIED",
                raw_report_count: 1,
                independent_source_family_count: 1,
                source_provenance: [{ url: "https://secret.example/raw" }],
            },
        },
    });

    assert.equal(publicItem.corroboration_state, "UNVERIFIED");
    assert.equal(publicItem.verification_state, "UNVERIFIED");
    assert.equal(publicItem.source_class, "TELEGRAM");
    assert.equal(publicItem.source_tier, "TIER_3");
    assert.equal(publicItem.raw_report_count, 1);
    assert.equal("source_provenance" in publicItem, false);
});
