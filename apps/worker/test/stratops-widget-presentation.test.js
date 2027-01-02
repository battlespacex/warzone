import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createWidgetPresentation } from "../../../dev/assets/js/warzone-widget-presentation.js";
import { createComponentDocument } from "./component-template-fixture.js";

const read = name => readFileSync(new URL(`../../../dev/${name}`, import.meta.url), "utf8");
const essential = read("assets/js/essential.js");
const controlsSource = read("assets/js/warzone-widget-controls.js");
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

test("widget dock restores shared widgets and preserves independently enabled layers without a manager", () => {
    const document = createComponentDocument(navigation + widgets);
    assert.equal(document.body.querySelector(".wz-widget-manager"), null);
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
    const context = vm.createContext({ document, CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } } });
    vm.runInContext(controlsSource.replaceAll("export function", "function"), context);
    context.bindWidgetControls({
        presentation: store, isAvailable: () => true, isLayerEnabled: id => layers.has(id),
        onLayerChange: listener => layerListeners.add(listener),
    });
    assert.equal(minimizedDock.hidden, true);
    const panel = document.querySelector('[data-widget-id="aircraft"]');
    const naval = document.querySelector('[data-widget-id="naval"]');
    const input = panel.querySelector("select");
    const list = panel.querySelector(".panel-content");
    input.value = "preserved-filter";
    list.scrollTop = 123;
    panel.focus = () => { document.activeElement = panel; };
    naval.focus = () => { document.activeElement = naval; };
    store.register("aircraft", panel);
    store.register("naval", naval);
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
    assert.equal(document.querySelector(".wz-widget-aoi-status").hidden, false);
    assert.equal(store.get("naval"), "expanded");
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

test("each Map Layers feature opens on explicit activation and can reopen independently", async () => {
    const source = read("assets/js/warzone-layers.js");
    const template = createComponentDocument(read("partials/component-templates.html"));
    const rowTemplate = template.getElementById("tpl-wz-layer-row").content;
    assert.ok(rowTemplate.querySelector("[data-open-layer-widget]"));
    assert.equal(rowTemplate.querySelector("[data-layer]").querySelector("[data-open-layer-widget]"), null);
    const enabled = new Set();
    const presentation = createWidgetPresentation({ getStorage: () => storage() });
    const opens = [];
    let trackerApproved = false;
    const setLayer = (id, on) => {
        if (on) enabled.add(id);
        else enabled.delete(id);
        return on;
    };
    const context = vm.createContext({
        __layerWarningPending: false, isTrackerBlockedLayer: () => false,
        getEffectiveLayerState: id => enabled.has(id), setLayer,
        requestLayerToggle: async id => trackerApproved && setLayer(id, !enabled.has(id)),
        DERIVED_LAYER_DEPENDENCY_IDS: new Set(),
        buildSingleToggleState: () => ({}), getTrackerIncompatibleActiveLayerIds: () => [],
        shouldWarnForLayerTransition: () => false,
        updateBulkToggleState() {}, isPremiumLayer: () => false,
        syncLayerItemState: (item, id) => { item.nextElementSibling.hidden = !enabled.has(id); },
        syncAllLayerItemStates: item => { item.nextElementSibling.hidden = !enabled.has(item.dataset.layer); },
        window: { __showWarzoneWidget: (id, options) => {
            assert.equal(options.focus, true);
            opens.push(id);
            presentation.set(id, "expanded");
        } },
    });
    vm.runInContext(source.slice(source.indexOf("const LAYER_WIDGETS ="), source.indexOf("const ALL_LAYER_DEFS =")), context);
    installFunctions(context, source, ["bindLayerItem"]);
    const mappings = vm.runInContext("LAYER_WIDGETS", context);
    assert.deepEqual(Object.keys(mappings), [
        "aircraft", "naval", "orbital-assets", "airspace", "cyber", "gnss", "aoi",
        "aviation-notam", "airspace-tfr", "naval-warnings", "military-exercises",
    ]);
    for (const [layer, [widget]] of Object.entries(mappings)) {
        presentation.set(widget, "closed");
        const button = {
            hidden: true, dataset: { openLayerWidget: widget }, listeners: new Map(),
            addEventListener(type, fn) { this.listeners.set(type, fn); },
        };
        const item = {
            dataset: { layer }, nextElementSibling: button, listeners: new Map(),
            addEventListener(type, fn) { this.listeners.set(type, fn); },
        };
        context.bindLayerItem(item, item);
        if (layer === "aircraft") {
            await item.listeners.get("click")();
            assert.equal(presentation.get(widget), "closed", "cancelled activation keeps its widget closed");
            assert.ok(!enabled.has(layer));
            trackerApproved = true;
        }
        await item.listeners.get("click")();
        assert.equal(presentation.get(widget), "expanded", layer);
        presentation.set(widget, "closed");
        assert.ok(enabled.has(layer));
        button.listeners.get("click")();
        assert.equal(presentation.get(widget), "expanded", layer);
        presentation.set(widget, "minimized");
        await item.listeners.get("click")();
        assert.equal(presentation.get(widget), "minimized", layer);
        assert.ok(!enabled.has(layer));
        button.listeners.get("click")();
        assert.equal(presentation.get(widget), "minimized", layer);
    }
    assert.equal(opens.length, Object.keys(mappings).length * 2);
});

test("registered widgets retain dismissal through visibility renders and reopen through the shared controller", () => {
    const document = createComponentDocument(widgets);
    const presentation = createWidgetPresentation();
    const ids = document.body.querySelectorAll("[data-widget-id]").map(panel => panel.dataset.widgetId);
    assert.deepEqual(new Set(ids), new Set([
        "layers", "counter", "escalation", "aircraft", "naval", "orbital", "airspace", "cyber", "gnss", "aoi", "feed",
    ]));
    for (const id of [...ids, "notices"]) {
        const panel = document.body.querySelector(`[data-widget-id="${id}"]`) || document.createElement("aside");
        presentation.register(id, panel);
        presentation.set(id, "expanded");
        assert.equal(panel.inert, false, id);
        presentation.set(id, "closed");
        presentation.render(id);
        presentation.reflowPositions();
        assert.equal(panel.inert, true, id);
        assert.equal(presentation.get(id), "closed", id);
        presentation.set(id, "expanded");
        assert.equal(panel.inert, false, id);
    }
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
