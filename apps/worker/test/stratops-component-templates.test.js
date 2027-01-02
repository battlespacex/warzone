import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { classifyEventDomain, getReportRecencyTime } from "../../../dev/assets/js/warzone-event-cluster-model.js";
import { isReportedConflictMapEvent } from "../../shared/map-event-policy.js";
import { createComponentDocument, installComponentBindings, readComponentTemplates } from "./component-template-fixture.js";

const scripts = new URL("../../../dev/assets/js/", import.meta.url);
const source = readFileSync(new URL("essential.js", scripts), "utf8");
const { parseDocument, DomUtils } = createRequire(import.meta.url)("htmlparser2");

test("the operational page includes each migrated template and retains a unique set of template IDs", () => {
    const page = readFileSync(new URL("../../../dev/pages/index.html", import.meta.url), "utf8");
    const registered = new Set();
    for (const name of ["widgets", "popups", "map-details", "replay-widgets", "notice-templates", "component-templates"]) {
        assert.ok(page.includes(`partials("${name}")`));
        const markup = readFileSync(new URL(`../../../dev/partials/${name}.html`, import.meta.url), "utf8");
        for (const match of markup.matchAll(/<template\s+id="([^"]+)"/g)) {
            assert.ok(!registered.has(match[1]), `Duplicate template ${match[1]}`);
            registered.add(match[1]);
        }
    }
    const editable = new Set([...readComponentTemplates("component-templates").keys(), ...readComponentTemplates("notice-templates").keys()]);
    assert.ok(editable.size > 50);
    for (const name of readdirSync(scripts).filter(name => name.endsWith(".js"))) {
        const script = readFileSync(new URL(name, scripts), "utf8");
        for (const match of script.matchAll(/(?:cloneComponentTemplate|cloneComponentFragment|setPanelBody)\(["'](tpl-wz-[^"']+)["']\s*\)/g)) {
            assert.ok(registered.has(match[1]), `${name} requires ${match[1]}`);
        }
        for (const match of script.matchAll(/cloneNoticeTemplate\(["']([^"']+)["']/g)) {
            assert.ok(editable.has(`tpl-wz-notice-${match[1]}`), `${name} requires notice template ${match[1]}`);
        }
    }
});

test("map details and the report gate have independent roots and the widget area uses one wrapper", () => {
    const readPartial = name => readFileSync(new URL(`../../../dev/partials/${name}.html`, import.meta.url), "utf8");
    const gate = readPartial("popups");
    const details = readPartial("map-details");
    const widgets = readPartial("widgets");
    const page = readFileSync(new URL("../../../dev/pages/index.html", import.meta.url), "utf8");
    assert.match(page, /partials\("popups"\)[^]*?partials\("map-details"\)[^]*?partials\("globe"\)/);
    assert.match(gate, /id="warzone-gate-layer"[^>]*>\s*<div id="wz-intro-modal"/);
    assert.match(gate, /id="wz-operational-reports-modal"/);
    const document = parseDocument(gate + details);
    const parentId = id => DomUtils.getElementById(id, document.children)?.parent.attribs?.id;
    for (const id of ["wz-intro-modal", "wz-region-modal", "wz-operational-reports-modal", "wz-pricing-modal"]) {
        assert.equal(parentId(id), "warzone-gate-layer", id);
    }
    assert.notEqual(parentId("wz-event-popup"), "warzone-gate-layer");
    assert.doesNotMatch(gate, /class="(?:primary-content|secondary-content)"|id="wz-event-popup"/);
    assert.match(details, /id="wz-event-popup"/);
    assert.match(details, /id="wz-siren-stack"/);
    assert.match(widgets, /^<div class="secondary-content warzone-ui-layer">/);
    assert.match(source, /#warzone-gate-layer > :not\(#wz-operational-reports-modal\)/);
});

test("event popup templates bind content, retain gallery and replay controls, and clear stale details", () => {
    const document = createComponentDocument();
    const image = { previewUrl: "/preview.png", fullUrl: "/full.png", alt: "Observation" };
    const publishedAt = "2026-08-08T12:00:00.000Z";
    const reports = [{
        title: "<strong>Provider text</strong>", severity: "high", satellite_available: true,
        activity_domain: "air_activity", report_type: "news",
        metadata: { timeline: { timestamp_basis: "source_publication", published_at: publishedAt } },
    }];
    const replayActions = [];
    const context = vm.createContext({
        document,
        getEventPopupMedia: detail => ({ images: detail.images || [], imageCaption: "Current view" }),
        getPopupRelatedItems: () => reports,
        classifyEventDomain,
        getReportRecencyTime,
        isReportedConflictMapEvent,
        formatTime: value => value,
        getPlatformSeverityClass: value => value,
        getPlatformSeverityLabel: value => value,
        sanitizeEventPopupText: (value, fallback) => value || fallback,
        normalizeSatelliteContextForPopup: value => value,
        getSatelliteCollectionLabel: () => "Observation",
        formatSatelliteRelation: () => "",
        formatSatelliteUtcTime: value => value,
        mountEventReplayAction: (host, report) => replayActions.push([host, report]),
    });
    installComponentBindings(context);
    for (const name of ["renderEventPopupSatelliteContext", "renderEventPopupMedia", "renderEventPopupRelatedEvents"]) {
        vm.runInContext(source.match(new RegExp(`function ${name}\\([^]*?\\n}`))[0], context);
    }
    const host = document.createElement("div");
    context.renderEventPopupSatelliteContext(host, { status: "available", imageUrl: "/preview.png", provider: "Copernicus", disclaimer: "Context" });
    assert.equal(host.querySelector("img").src, "/preview.png");
    assert.match(host.textContent, /Provider: Copernicus/);
    context.renderEventPopupSatelliteContext(host, null);
    assert.equal(host.hidden, true);
    assert.equal(host.children.length, 0);

    context.renderEventPopupMedia(host, { images: [image, image] }, { activeIndex: 1 });
    assert.match(host.querySelector(".wz-event-popup-media__eyebrow").textContent, /2 of 2/);
    assert.equal(host.querySelectorAll("[data-popup-media-nav]").length, 2);
    assert.equal(host.querySelector("img").dataset.fullSrc, "/full.png");
    context.renderEventPopupMedia(host);
    assert.equal(host.children.length, 0);

    context.renderEventPopupRelatedEvents(host, { civilianObservation: true });
    const row = host.querySelector("[data-popup-related-index]");
    assert.equal(row.dataset.popupRelatedIndex, 0);
    assert.equal(row.querySelector(".wz-event-popup-related__headline").textContent, reports[0].title);
    assert.equal(row.querySelector("strong"), null);
    assert.deepEqual(replayActions, [[row.nextSibling, reports[0]]]);
    assert.equal(row.querySelector('[data-field="activity"]'), null);
    assert.equal(row.querySelector('[data-field="time"]').textContent, `Published ${publishedAt}`);

    context.renderEventPopupRelatedEvents(host);
    assert.equal(host.querySelector('[data-field="activity"]').textContent, "air activity");
    reports.length = 0;
    context.renderEventPopupRelatedEvents(host);
    assert.equal(host.hidden, true);
    assert.equal(host.children.length, 0);
});
