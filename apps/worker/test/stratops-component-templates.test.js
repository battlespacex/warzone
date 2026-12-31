import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import vm from "node:vm";
import { createComponentDocument, installComponentBindings, readComponentTemplates } from "./component-template-fixture.js";

const scripts = new URL("../../../dev/assets/js/", import.meta.url);
const source = readFileSync(new URL("essential.js", scripts), "utf8");

test("the operational page includes each migrated template and retains a unique set of template IDs", () => {
    const page = readFileSync(new URL("../../../dev/pages/index.html", import.meta.url), "utf8");
    const registered = new Set();
    for (const name of ["widgets", "popups", "replay-widgets", "notice-templates", "component-templates"]) {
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

test("event popup templates bind content, retain gallery and replay controls, and clear stale details", () => {
    const document = createComponentDocument();
    const image = { previewUrl: "/preview.png", fullUrl: "/full.png", alt: "Observation" };
    const reports = [{ title: "<strong>Provider text</strong>", severity: "high", satellite_available: true }];
    const replayActions = [];
    const context = vm.createContext({
        document,
        getEventPopupMedia: detail => ({ images: detail.images || [], imageCaption: "Current view" }),
        getPopupRelatedItems: () => reports,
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
    reports.length = 0;
    context.renderEventPopupRelatedEvents(host);
    assert.equal(host.hidden, true);
    assert.equal(host.children.length, 0);
});
