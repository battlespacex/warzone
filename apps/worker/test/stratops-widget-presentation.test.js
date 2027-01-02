import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createWidgetPresentation } from "../../../dev/assets/js/warzone-widget-presentation.js";
import { createComponentDocument } from "./component-template-fixture.js";

const read = name => readFileSync(new URL(`../../../dev/${name}`, import.meta.url), "utf8");
const essential = read("assets/js/essential.js");
const managerSource = read("assets/js/warzone-widget-manager.js");
const navigation = read("partials/nav.html");
const widgets = read("partials/widgets.html");

function storage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
}

function installFunctions(context, source, names) {
    for (const name of names) {
        const code = source.match(new RegExp(`(?:async )?function ${name}\\([^]*?\\n}`));
        assert.ok(code, name);
        vm.runInContext(code[0], context);
    }
}

test("legacy visibility migrates and each presentation mode, position and feed size persists independently", () => {
    const local = storage({ wz_widget_visibility: '{"aircraft":true,"cyber":false}', wz_map_layers_open: "false" });
    const create = () => createWidgetPresentation({ getStorage: () => local });
    const first = create();
    assert.equal(first.get("aircraft"), "expanded");
    assert.equal(first.get("cyber"), "closed");
    assert.equal(first.get("layers"), "closed");
    first.set("aircraft", "minimized");
    first.set("naval", "expanded");
    first.savePosition("naval", { left: 75, top: 110 });
    first.setMaximized("feed", true);
    const restored = create();
    const panel = createComponentDocument().createElement("aside");
    restored.register("naval", panel);
    assert.equal(restored.get("aircraft"), "minimized");
    assert.equal(restored.get("cyber"), "closed");
    assert.equal(restored.isMaximized("feed"), true);
    assert.equal(panel.style.left, "75px");
    restored.resetPositions();
    assert.equal(panel.style.left, "");
    assert.equal(restored.get("naval"), "expanded");
    assert.equal(local.getItem("wz_widget_visibility"), '{"aircraft":true,"cyber":false}');
});

test("the first compact layout starts with closed widgets and resize preserves explicit modes", () => {
    let compact = true;
    const local = storage();
    const create = () => createWidgetPresentation({ getStorage: () => local, startsCompact: () => compact });
    const presentation = create();
    assert.equal(presentation.get("counter"), "closed");
    assert.equal(presentation.get("layers"), "closed");
    presentation.set("aircraft", "expanded");
    compact = false;
    presentation.reflowPositions();
    assert.equal(presentation.get("aircraft"), "expanded");
    assert.equal(presentation.get("counter"), "closed");
    assert.equal(create().get("aircraft"), "expanded");
});

test("the manager exposes all shared widgets, independent layers, and focus actions for hidden trackers", () => {
    const document = createComponentDocument(navigation + widgets);
    const nav = document.body.querySelector(".wz-widget-manager");
    const trigger = nav.querySelector("[data-widget-manager-toggle]");
    const focus = document.body.querySelector(".wz-widget-focus-status");
    const minimizedDock = document.body.querySelector(".wz-mobile-minimized-dock");
    const mobileUnfocus = document.body.querySelector("[data-mobile-unfocus]");
    const events = new Map();
    const layerListeners = new Set();
    const layers = new Set(["aircraft", "aviation-notam", "aoi"]);
    let constrained = false;
    const store = createWidgetPresentation({ minimizeOnFocus: () => constrained });
    const seen = [];
    document.querySelector = selector => document.body.querySelector(selector);
    document.querySelectorAll = selector => document.body.querySelectorAll(selector);
    document.addEventListener = (type, listener) => events.set(type, listener);
    document.dispatchEvent = event => seen.push(event);
    document.activeElement = trigger;
    trigger.focus = () => { document.activeElement = trigger; };
    const context = vm.createContext({ document, CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } } });
    vm.runInContext(managerSource.replaceAll("export function", "function"), context);
    const returnFocus = context.bindWidgetManager({
        presentation: store, isAvailable: () => true, isLayerEnabled: id => layers.has(id),
        onLayerChange: listener => layerListeners.add(listener),
    });
    assert.equal(nav.querySelectorAll("[data-manage-widget]").length, 12);
    assert.equal(minimizedDock.hidden, true);
    const panel = document.querySelector('[data-widget-id="aircraft"]');
    const naval = document.querySelector('[data-widget-id="naval"]');
    const input = panel.querySelector("select");
    const list = panel.querySelector(".panel-content");
    input.value = "preserved-filter";
    list.scrollTop = 123;
    panel.focus = () => { document.activeElement = panel; };
    naval.focus = () => { document.activeElement = naval; };
    store.register("aircraft", panel, { returnFocus });
    store.register("naval", naval, { returnFocus });
    store.set("aircraft", "expanded");
    store.set("naval", "expanded");
    assert.equal(naval.classList.contains("wz-widget--front"), true);
    panel.listeners.get("pointerdown")();
    assert.equal(naval.classList.contains("wz-widget--front"), false);
    assert.equal(panel.classList.contains("wz-widget--front"), true);

    panel.listeners.get("click")({ target: panel.querySelector("[data-panel-collapse]") });
    assert.equal(store.get("aircraft"), "minimized");
    assert.equal(panel.inert, true);
    assert.equal(panel.getAttribute("aria-hidden"), "true");
    assert.equal(minimizedDock.hidden, false);
    assert.equal(minimizedDock.querySelector('[data-minimized-widget="aircraft"]').hidden, false);
    events.get("wz:asset-focus-changed")({ detail: { assetId: "fixture", assetType: "aircraft", state: "active" } });
    assert.equal(focus.hidden, false);
    focus.querySelector("[data-focus-unfocus]").listeners.get("click")();
    assert.equal(seen.at(-1).type, "wz:widget-unfocus");
    assert.equal(seen.at(-1).detail.widgetId, "aircraft");
    focus.querySelector("[data-focus-restore]").listeners.get("click")();
    assert.equal(document.activeElement, panel);
    assert.equal(minimizedDock.hidden, true);
    assert.equal(panel.inert, false);
    assert.equal(input.value, "preserved-filter");
    assert.equal(list.scrollTop, 123);

    constrained = true;
    events.get("wz:asset-focus-changed")({ detail: { assetId: "next-fixture", assetType: "aircraft", state: "active" } });
    assert.equal(store.get("aircraft"), "minimized");
    assert.equal(focus.hidden, false);
    mobileUnfocus.listeners.get("click")();
    assert.equal(seen.at(-1).detail.widgetId, "aircraft");
    minimizedDock.querySelector('[data-minimized-widget="aircraft"]').listeners.get("click")();
    events.get("wz:asset-focus-changed")({ detail: { assetId: "next-fixture", assetType: "aircraft", state: "active" } });
    assert.equal(store.get("aircraft"), "expanded", "restoration while focused remains available");
    assert.equal(layers.has("aircraft"), true);

    panel.listeners.get("click")({ target: panel.querySelector("[data-widget-close]") });
    layers.delete("aircraft");
    for (const listener of layerListeners) listener();
    assert.equal(store.get("aircraft"), "closed");
    assert.equal(nav.querySelector('[data-managed-layer="aircraft"] [data-managed-layer-state]').textContent, "Off");
    assert.equal(nav.querySelector('[data-managed-layer="aviation-notam"] [data-managed-layer-state]').textContent, "On");
    assert.equal(document.querySelector(".wz-widget-aoi-status").hidden, false);
    nav.listeners.get("click")({ target: nav.querySelector("[data-widget-minimize-all]") });
    assert.equal(store.get("naval"), "minimized");
    assert.equal(store.get("aircraft"), "closed");
    assert.equal(layers.has("aoi"), true);
    store.set("naval", "closed");
    for (const icon of minimizedDock.querySelectorAll("[data-minimized-widget]")) {
        const id = icon.dataset.minimizedWidget;
        store.set(id, "minimized");
        assert.equal(icon.hidden, false, id);
        icon.listeners.get("click")();
        assert.equal(store.get(id), "expanded", id);
        assert.equal(icon.hidden, true, id);
        store.set(id, "closed");
    }
    assert.equal(minimizedDock.hidden, true);
    assert.equal(layers.has("aviation-notam"), true);
});

test("AOI results complete while the widget stays dismissed and the drawing remains available", async () => {
    const presentation = createWidgetPresentation();
    const polygon = [{ lon: 0, lat: 0 }];
    const output = [];
    let settle;
    const context = vm.createContext({
        state: { polygon, scanGeneration: 0 }, getActiveRegion: () => ({ id: "fixture" }), getActiveLens: () => "all",
        setPanelBody: value => output.push(value), renderSummaryContent: summary => summary,
        buildSummary: () => new Promise(resolve => { settle = resolve; }),
    });
    installFunctions(context, read("assets/js/warzone-aoi-lens.js"), ["renderSummary"]);
    presentation.set("aoi", "expanded");
    const scan = context.renderSummary(polygon);
    presentation.set("aoi", "minimized");
    settle("completed results");
    await scan;
    assert.equal(presentation.get("aoi"), "minimized");
    assert.equal(context.state.polygon, polygon);
    assert.deepEqual(output, ["tpl-wz-aoi-scanning", "completed results"]);
});

test("Intel Wire refresh defers while closed and the reader closes without altering the feed", () => {
    const presentation = createWidgetPresentation();
    const document = createComponentDocument(`${widgets}<section id="wz-intel-wire-detail-modal"></section>`);
    const feed = document.body.querySelector('[data-widget-id="feed"]');
    const reader = document.getElementById("wz-intel-wire-detail-modal");
    const returnControl = createComponentDocument(read("partials/component-templates.html")).body.querySelector(".wz-intel-wire-detail__return");
    assert.equal(returnControl.textContent.trim(), "Back to Intel Wire");
    assert.equal(returnControl.parentElement.getAttribute("data-intel-wire-modal-close"), "");
    const feedList = feed.querySelector("#live-feed-list");
    feedList.scrollTop = 151;
    const trigger = document.createElement("button");
    let returnedFocus = false;
    trigger.focus = () => { returnedFocus = true; };
    let renders = 0;
    let finishClose;
    const context = vm.createContext({
        document: { ...document, querySelector: selector => document.body.querySelector(selector) },
        widgetPresentation: presentation, __intelWirePresentationBound: false, __intelWirePanelActive: false,
        __intelWireRenderPending: false, __lastFeedSignature: null, __intelWireDetailModalLastFocusedElement: trigger,
        isDocumentHidden: () => false, requestAnimationFrame: callback => callback(),
        window: { setTimeout: callback => { finishClose = callback; return 1; } },
        stopIntelWireCardMedia() {}, refreshIntelWireRelativeTimes() {}, positionExpandedFeedPanel() {}, rerenderVisibleIntelWireMediaCards() {},
        buildIntelWireViewModel: () => ({ baseEvents: [] }), makeWidgetRenderSignature: () => "events",
        __intelWireCountryFilter: "filter", __intelWireTimeFilter: "6h", renderFeed: () => { renders++; },
    });
    presentation.register("feed", feed);
    installFunctions(context, essential, ["isIntelWirePanelActive", "renderCurrentIntelWireView", "bindIntelWirePanelLifecycle", "closeIntelWireDetailModal"]);
    context.renderCurrentIntelWireView();
    assert.equal(renders, 0);
    assert.equal(presentation.get("feed"), "closed");
    presentation.set("feed", "expanded");
    assert.equal(renders, 1);
    presentation.set("feed", "minimized");
    context.renderCurrentIntelWireView();
    assert.equal(renders, 1);
    context.closeIntelWireDetailModal();
    assert.equal(reader.inert, true);
    assert.equal(returnedFocus, true);
    finishClose();
    assert.equal(reader.hidden, true);
    assert.equal(presentation.get("feed"), "minimized");
    assert.equal(context.__intelWireCountryFilter, "filter");
    assert.equal(feedList.scrollTop, 151);
});
