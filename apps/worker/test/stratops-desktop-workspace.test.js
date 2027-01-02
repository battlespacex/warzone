import assert from "node:assert/strict";
import test from "node:test";
import { createWidgetPresentation } from "../../../dev/assets/js/warzone-widget-presentation.js";
import { createDesktopWorkspace, mobileLayoutForViewport, planDesktopWidgets, planTabletWidgets, popupPosition, tabletLayoutForViewport, workspaceBounds } from "../../../dev/assets/js/warzone-workspace-layout.js";

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const within = (a, b) => a.left >= b.left && a.top >= b.top && a.right <= b.right && a.bottom <= b.bottom;
const widget = (id, width = 280, height = 205, saved) => ({ id, width, height, header: 40, saved });

test("desktop defaults avoid more than one visible widget and the Layers pane when space permits", () => {
    const normal = ["counter", "escalation", "cyber", "airspace"].map(id => widget(id));
    const extra = [widget("aircraft", 320, 310), widget("naval", 320, 300), widget("gnss"),
        widget("aoi", 340, 300), widget("orbital", 420, 350), widget("notices", 340, 350), widget("feed", 580, 360)];
    const viewports = [
        [1024, 768], [1280, 720], [1280, 800], [1366, 768], [1440, 900], [1536, 864],
        [1600, 900], [1600, 1000], [1600, 1200], [1680, 1050], [1920, 1080], [1920, 1200],
        [2560, 1080], [2560, 1440], [2560, 1600], [3000, 2000], [3400, 1440],
        [3440, 1440], [3840, 1600], [3840, 2160], [5120, 1440],
    ];
    for (const [width, height] of viewports) {
        const requested = width >= 2560 ? [...normal, ...extra] : normal;
        const bounds = workspaceBounds(box(20, 120, width - 40, height - 200));
        const layers = box(0, 90, 325, height - 175);
        const placements = planDesktopWidgets(bounds, requested, [layers]);
        assert.equal(placements.size, requested.length);
        const used = [layers];
        for (const { id, width: requestedWidth } of requested) {
            const rect = placements.get(id);
            assert.ok(within(rect, bounds), `${width}×${height} ${id} stays within the workspace`);
            assert.equal(rect.width, requestedWidth);
            assert.ok(!used.some(other => overlaps(rect, other)), `${width}×${height} ${id} has free space`);
            used.push(rect);
        }
    }
});

test("saved overlap is retained and temporary clamping never changes either saved coordinate", () => {
    const saved = { left: 1400, top: 620 };
    const panels = [widget("aircraft", 320, 310, saved), widget("naval", 320, 310, { ...saved }), widget("gnss")];
    const narrow = box(20, 120, 980, 480);
    const narrowPlacement = planDesktopWidgets(narrow, panels);
    assert.deepEqual(narrowPlacement.get("aircraft"), narrowPlacement.get("naval"));
    assert.ok(within(narrowPlacement.get("aircraft"), narrow));
    assert.ok(!overlaps(narrowPlacement.get("gnss"), narrowPlacement.get("aircraft")));
    assert.deepEqual(saved, { left: 1400, top: 620 });
    const largePlacement = planDesktopWidgets(box(20, 120, 1880, 880), panels);
    assert.equal(largePlacement.get("aircraft").left, saved.left);
    assert.equal(largePlacement.get("aircraft").top, saved.top);
});

test("short workspaces keep all defaults and the header strip within the available area", () => {
    const bounds = box(20, 80, 750, 215);
    const ids = ["counter", "escalation", "cyber", "airspace", "aircraft", "naval", "gnss", "aoi", "orbital", "notices", "feed"];
    const positions = planDesktopWidgets(bounds, ids.map(id => widget(id, 380, 400)));
    assert.equal(positions.size, ids.length);
    for (const position of positions.values()) assert.ok(within(position, bounds));
});

test("visible header and dock constrain popup edges without changing the marker coordinates", () => {
    const bounds = workspaceBounds(box(24, 95, 1232, 554), {
        headers: [box(20, 30, 190, 34), box(910, 30, 350, 68)],
        dock: box(340, 614, 620, 50),
    });
    assert.deepEqual(bounds, { left: 24, right: 1256, top: 110, bottom: 602 });
    const dockStatus = box(440, 500, 420, 102);
    const layers = box(24, 110, 320, 490);
    const anchor = { x: 40, y: 64, width: 300, height: 210, gap: 12 };
    const position = popupPosition(bounds, anchor, [layers, dockStatus]);
    assert.ok(within(position, bounds));
    assert.ok(!overlaps(position, dockStatus));
    assert.ok(!overlaps(position, layers));
    assert.equal(anchor.x, 40);
    assert.equal(anchor.y, 64);
    const rightEdge = popupPosition(bounds, { x: 1250, y: 480, width: 300, height: 210, gap: 12 });
    assert.ok(rightEdge.right < 1250 && within(rightEdge, bounds));
});

function workspaceFixture() {
    const frames = [];
    const viewport = new EventTarget();
    const doc = new EventTarget();
    const css = new Map();
    const style = () => {
        const values = new Map();
        return { setProperty: (key, value) => values.set(key, value), getPropertyValue: key => values.get(key), removeProperty: key => values.delete(key) };
    };
    const element = rect => Object.assign(new EventTarget(), {
        rect, style: style(), dataset: {}, getClientRects() { return this.hidden ? [] : [this.rect]; },
        getBoundingClientRect() { return this.rect; }, hasAttribute: () => true,
        setAttribute() {}, querySelector: selector => selector.startsWith(".panel-head") ? { offsetHeight: 40 } : null,
        classList: { contains: () => false, toggle() {} },
        focus() { this.focused = true; },
    });
    const frame = element(box(24, 100, 1500, 680));
    const dock = element(box(300, 763, 600, 48));
    const header = element(box(30, 20, 700, 56));
    doc.body = { classList: { contains: () => false }, dataset: {}, style: {
        setProperty: (key, value) => css.set(key, value), getPropertyValue: key => css.get(key) ?? "",
    } };
    doc.querySelector = selector => ({ ".warzone-ui-layer": frame, ".wz-dock": dock })[selector];
    doc.querySelectorAll = () => [header];
    viewport.getComputedStyle = () => ({ visibility: "visible",
        getPropertyValue: name => name === "--wz-mobile-widget-bottom-clearance" ? "100px" : "12px",
    });
    viewport.matchMedia = () => ({ matches: false });
    viewport.requestAnimationFrame = fn => frames.push(fn);
    const workspace = createDesktopWorkspace(viewport, doc);
    const storage = new Map();
    const create = () => createWidgetPresentation({ workspace, getStorage: () => ({
        getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
    }) });
    const panel = size => Object.assign(element(box(0, 0, ...size)), { offsetParent: frame, offsetWidth: size[0], offsetHeight: size[1] });
    return { viewport, doc, frame, dock, header, css, create, panel, frames, storage, workspace,
        flush() { const callbacks = frames.splice(0); callbacks.forEach(fn => fn()); },
    };
}

test("all requested phone viewport pairs fit one primary widget with room for the globe and map details", () => {
    const phones = [[320,568], [360,640], [360,780], [375,667], [375,812], [390,844], [393,852],
        [400,800], [412,915], [414,896], [428,926], [430,932], [440,956], [480,960], [540,960]];
    for (const [short, long] of phones) {
        for (const [width, height] of [[short, long], [long, short]]) {
            const layout = mobileLayoutForViewport(width, height, true);
            assert.equal(layout, width < height ? "portrait" : "landscape");
            assert.equal(mobileLayoutForViewport(width, height, false), layout, "keyboard and mouse viewports also fit");
            const bounds = workspaceBounds(box(35, 56, width - 70, height - 156));
            const panelWidth = layout === "portrait" ? bounds.right - bounds.left : Math.floor(width * .44);
            const panelHeight = Math.min(Math.floor(height * .4), bounds.bottom - bounds.top);
            const { positions, parked } = planTabletWidgets(bounds, [
                widget("notices", panelWidth, panelHeight), widget("layers", panelWidth, panelHeight),
                widget("feed", panelWidth, panelHeight),
            ], "layers", layout, 8, false);
            const panel = positions.get("layers");
            assert.equal(positions.size, 1);
            assert.deepEqual(parked, new Set(["notices", "feed"]));
            assert.ok(within(panel, bounds));
            assert.ok(panel.left >= 35 && width - panel.right >= 35);
            assert.ok(height - panel.bottom >= 100 && panel.height <= height * .4);
            if (layout === "portrait") {
                assert.equal(panel.bottom, bounds.bottom);
                assert.ok(panel.top > bounds.top);
            } else {
                assert.equal(panel.left, bounds.left);
                assert.ok(bounds.right - panel.right >= panel.width);
            }
            const popup = popupPosition(bounds, { x: width - 10, y: height - 12, width: 312, height: 220, gap: 8 }, [panel]);
            assert.ok(within(popup, bounds), "mapped popups stay in the safe frame");
        }
    }
    assert.equal(mobileLayoutForViewport(600, 960, true), null);
    assert.equal(mobileLayoutForViewport(960, 600, true), null);
    assert.equal(mobileLayoutForViewport(1060, 492, true), "landscape");
    assert.equal(mobileLayoutForViewport(1060, 492, false), null);
});

test("phone rotation and keyboard reflow preserve temporary and persisted widget state", () => {
    const h = workspaceFixture();
    const visual = Object.assign(new EventTarget(), { scale: 1, height: 840, offsetTop: 0 });
    Object.assign(h.viewport, { innerWidth: 1600, innerHeight: 840, visualViewport: visual });
    const presentation = h.create();
    presentation.bindWorkspace();
    const feed = h.panel([270, 200]);
    const layers = h.panel([270, 200]);
    const selected = { filter: "naval", scrollTop: 92 };
    feed.selection = selected;
    presentation.register("feed", feed);
    presentation.register("layers", layers, { fixed: true });
    presentation.savePosition("feed", { left: 420, top: 140 });
    presentation.set("layers", "expanded");
    presentation.set("feed", "expanded");
    h.flush();
    const stored = h.storage.get("wz_widget_presentation");
    const size = (width, height) => {
        Object.assign(h.viewport, { innerWidth: width, innerHeight: height });
        visual.height = height;
        h.frame.rect = box(14, 54, width - 30, height - 112);
        h.dock.rect = box(44, height - 52, width - 88, 44);
        h.viewport.dispatchEvent(new Event("resize"));
        h.flush();
    };
    size(390, 844);
    assert.equal(h.doc.body.dataset.mobileLayout, "portrait");
    assert.equal(layers.inert, true);
    assert.equal(presentation.get("layers"), "expanded");
    assert.equal(feed.inert, false);
    assert.equal(h.frame.rect.top + parseFloat(feed.style.top) + feed.offsetHeight, h.workspace.getBounds().bottom);
    size(844, 390);
    assert.equal(h.doc.body.dataset.mobileLayout, "landscape");
    assert.equal(feed.style.left, "0px");
    assert.equal(h.frame.rect.top + parseFloat(feed.style.top), h.workspace.getBounds().top);
    assert.equal(feed.selection, selected);
    visual.height = 280;
    visual.dispatchEvent(new Event("scroll"));
    visual.dispatchEvent(new Event("resize"));
    assert.equal(h.frames.length, 1);
    h.flush();
    assert.equal(h.css.get("--wz-tablet-keyboard-gap"), "110px");
    assert.equal(h.workspace.getBounds().bottom, 180);
    visual.height = h.viewport.innerHeight;
    visual.dispatchEvent(new Event("resize"));
    h.flush();
    assert.equal(h.css.get("--wz-tablet-keyboard-gap"), "0px");
    assert.equal(feed.selection, selected);
    visual.height = 280;
    visual.scale = 2;
    visual.dispatchEvent(new Event("resize"));
    h.flush();
    assert.equal(h.css.get("--wz-tablet-keyboard-gap"), "0px");
    presentation.savePosition("feed", { left: 20, top: 30 });
    assert.equal(h.storage.get("wz_widget_presentation"), stored);
    size(768, 1024);
    assert.equal(h.doc.body.dataset.mobileLayout, undefined);
    assert.equal(h.doc.body.dataset.tabletLayout, "portrait");
    size(1600, 840);
    assert.equal(h.doc.body.dataset.tabletLayout, undefined);
    assert.equal(feed.style.left, "420px");
    assert.equal(feed.style.top, "140px");
    assert.equal(h.storage.get("wz_widget_presentation"), stored);
});

test("resize and fullscreen schedule one layout, restore saved coordinates and retain presentation state", () => {
    const h = workspaceFixture();
    const presentation = h.create();
    presentation.bindWorkspace();
    const aircraft = h.panel([320, 270]);
    const notices = h.panel([320, 240]);
    presentation.register("aircraft", aircraft);
    presentation.register("notices", notices, { fixed: true });
    presentation.savePosition("aircraft", { left: 1000, top: 430 });
    presentation.savePosition("notices", { left: 1320, top: 160 });
    presentation.set("aircraft", "expanded", { focus: true });
    presentation.set("notices", "expanded");
    h.flush();
    assert.equal(aircraft.style.left, "1000px");
    assert.equal(notices.style.left, "1204px", "legacy fixed coordinates are clamped in viewport space");
    assert.equal(aircraft.focused, true);
    presentation.set("aircraft", "minimized");
    h.frame.rect = box(24, 100, 855, 340);
    h.dock.rect = box(220, 402, 535, 55);
    h.viewport.dispatchEvent(new Event("resize"));
    h.doc.dispatchEvent(new Event("fullscreenchange"));
    assert.equal(h.frames.length, 1);
    h.flush();
    assert.equal(presentation.get("aircraft"), "minimized");
    assert.equal(aircraft.inert, true);
    presentation.set("aircraft", "expanded", { focus: true });
    h.flush();
    assert.ok(parseFloat(aircraft.style.left) < 1000);
    assert.ok(parseFloat(aircraft.style.top) < 430);
    h.frame.rect = box(24, 100, 1500, 680);
    h.dock.rect = box(300, 763, 600, 48);
    h.doc.dispatchEvent(new Event("fullscreenchange"));
    h.flush();
    assert.equal(aircraft.style.left, "1000px");
    assert.equal(aircraft.style.top, "430px");
    assert.equal(h.create().get("aircraft"), "expanded");
    presentation.resetPositions();
    h.flush();
    assert.notEqual(aircraft.style.left, "1000px");
});

test("dragging a desktop panel does not move its existing peers when the new position is saved", () => {
    const h = workspaceFixture();
    const presentation = h.create();
    presentation.bindWorkspace();
    const aircraft = h.panel([320, 240]);
    const feed = h.panel([320, 240]);
    let dragging = false;
    aircraft.classList.contains = name => dragging && name === "is-dragging";
    presentation.register("aircraft", aircraft);
    presentation.register("feed", feed);
    presentation.set("aircraft", "expanded");
    presentation.set("feed", "expanded");
    h.flush();
    const originalFeed = { left: feed.style.left, top: feed.style.top };
    dragging = true;
    aircraft.style.left = originalFeed.left;
    aircraft.style.top = originalFeed.top;
    presentation.reflowPositions();
    assert.equal(feed.style.left, originalFeed.left);
    assert.equal(feed.style.top, originalFeed.top);
    presentation.savePosition("aircraft", { left: parseFloat(originalFeed.left), top: parseFloat(originalFeed.top) });
    dragging = false;
    h.flush();
    assert.equal(feed.style.left, originalFeed.left);
    assert.equal(feed.style.top, originalFeed.top);
});

test("phone Layers keeps its CSS position and only its visible rectangle obstructs map popups", () => {
    const h = workspaceFixture();
    const layers = h.panel([320, 654]);
    const feed = h.panel([320, 250]);
    const querySelector = h.doc.querySelector;
    h.doc.querySelector = selector => selector === "#wz-map-layers-pane" ? layers : querySelector(selector);
    let layersOpen = false;
    h.doc.body.classList.contains = name => name === "is-map-layers-open" && layersOpen;
    const presentation = h.create();
    presentation.bindWorkspace();
    presentation.register("layers", layers, { fixed: true, renderVisibility: visible => { layersOpen = visible; } });
    presentation.register("feed", feed);
    Object.assign(h.viewport, { innerWidth: 768, innerHeight: 1024 });
    h.frame.rect = box(24, 90, 720, 800);
    h.dock.rect = box(80, 940, 608, 48);
    presentation.set("layers", "expanded");
    h.flush();
    assert.ok(h.workspace.owns(layers));
    assert.match(layers.style.top, /px$/);

    Object.assign(h.viewport, { innerWidth: 390, innerHeight: 844 });
    h.frame.rect = box(35, 90, 320, 654);
    layers.rect = box(35, 90, 320, 654);
    h.viewport.dispatchEvent(new Event("resize"));
    h.flush();
    assert.equal(layers.style.left, "");
    assert.equal(layers.style.top, "");
    assert.equal(h.workspace.owns(layers), false);
    assert.deepEqual(h.workspace.getPopupObstacles().filter(rect => rect.width === 320), [layers.rect]);

    presentation.set("feed", "expanded");
    h.flush();
    assert.equal(layers.inert, true);
    assert.equal(presentation.get("layers"), "expanded");
    assert.ok(!h.workspace.getPopupObstacles().includes(layers.rect));
    presentation.set("feed", "minimized");
    h.flush();
    assert.equal(layers.inert, false);
    assert.ok(h.workspace.getPopupObstacles().includes(layers.rect));
});

test("each requested tablet viewport fits its panels and leaves central globe space", () => {
    const viewports = [[600, 960], [768, 1024], [800, 1280], [810, 1080], [820, 1180], [834, 1194], [900, 1200], [1024, 1366]];
    for (const [short, long] of viewports) {
        for (const [width, height] of [[short, long], [long, short]]) {
            const layout = tabletLayoutForViewport(width, height, true);
            assert.equal(layout, width < height ? "portrait" : "landscape");
            const bounds = box(20, 84, width - 40, height - 160);
            const panelWidth = layout === "portrait" ? width * 0.78 : width * 0.29;
            const { positions, parked } = planTabletWidgets(bounds,
                ["feed", "layers", "gnss"].map(id => widget(id, panelWidth, height * 0.52)), "layers", layout);
            const layers = positions.get("layers");
            assert.ok(within(layers, bounds));
            assert.equal(parked.has("gnss"), true);
            if (layout === "portrait") {
                assert.equal(positions.size, 1);
                assert.equal(layers.bottom, bounds.bottom);
            } else {
                assert.equal(positions.size, 2);
                assert.ok(positions.get("feed").left - layers.right >= (bounds.right - bounds.left) * 0.3);
            }
        }
    }
    const narrow = box(12, 65, 696, 255);
    const { positions } = planTabletWidgets(narrow, [widget("aircraft", 300), widget("naval", 300)], "aircraft", "landscape");
    assert.equal(positions.size, 1, "a second panel yields to the map");
    assert.equal(tabletLayoutForViewport(720, 480, true), "landscape");
    assert.equal(tabletLayoutForViewport(720, 480, false), null);
    assert.equal(tabletLayoutForViewport(550, 680, false), "portrait");
    assert.equal(tabletLayoutForViewport(430, 932, true), null);
    assert.equal(tabletLayoutForViewport(1280, 800, false), null);
});

test("rotation and virtual keyboard reflow preserve desktop coordinates and mounted widget state", () => {
    const h = workspaceFixture();
    const visual = Object.assign(new EventTarget(), { scale: 1, height: 740, offsetTop: 0 });
    Object.assign(h.viewport, { innerWidth: 1600, innerHeight: 840, visualViewport: visual });
    let coarse = false;
    h.viewport.matchMedia = query => ({ get matches() { return query.includes("coarse") && coarse; } });
    const presentation = h.create();
    presentation.bindWorkspace();
    const aircraft = h.panel([280, 270]);
    const feed = h.panel([280, 240]);
    presentation.register("aircraft", aircraft);
    presentation.register("feed", feed);
    presentation.savePosition("aircraft", { left: 420, top: 140 });
    presentation.set("aircraft", "expanded");
    presentation.set("feed", "expanded");
    h.flush();
    assert.equal(aircraft.style.left, "420px");
    const stored = h.storage.get("wz_widget_presentation");
    const size = (width, height) => {
        Object.assign(h.viewport, { innerWidth: width, innerHeight: height });
        visual.height = height;
        h.frame.rect = box(24, 90, width - 48, height - 160);
        h.dock.rect = box(80, height - 65, width - 160, 48);
        h.viewport.dispatchEvent(new Event("resize"));
        h.flush();
    };
    coarse = true;
    size(768, 1024);
    assert.equal(h.doc.body.dataset.tabletLayout, "portrait");
    assert.equal(aircraft.inert, true);
    assert.equal(presentation.get("aircraft"), "expanded");
    assert.equal(feed.inert, false);
    presentation.set("aircraft", "expanded", { focus: true });
    h.flush();
    assert.equal(aircraft.inert, false);
    assert.equal(aircraft.focused, true);
    assert.equal(feed.inert, true);
    presentation.savePosition("aircraft", { left: 10, top: 10 });
    assert.equal(h.storage.get("wz_widget_presentation"), stored);
    size(1024, 768);
    assert.equal(h.doc.body.dataset.tabletLayout, "landscape");
    assert.equal(feed.inert, false);
    Object.assign(visual, { height: 420, offsetTop: 30 });
    visual.dispatchEvent(new Event("resize"));
    visual.dispatchEvent(new Event("scroll"));
    assert.equal(h.frames.length, 1);
    h.flush();
    assert.equal(h.css.get("--wz-tablet-visible-height"), "420px");
    assert.equal(h.css.get("--wz-tablet-keyboard-gap"), "318px");
    assert.ok(parseFloat(feed.style.top) + h.frame.rect.top + feed.offsetHeight <= 450);
    visual.scale = 2;
    visual.dispatchEvent(new Event("resize"));
    h.flush();
    assert.equal(h.css.get("--wz-tablet-keyboard-gap"), "0px");
    coarse = false;
    size(1600, 840);
    assert.equal(h.doc.body.dataset.tabletLayout, undefined);
    assert.equal(h.css.get("--wz-tablet-visible-height"), "");
    assert.equal(aircraft.style.left, "420px");
    assert.equal(h.storage.get("wz_widget_presentation"), stored);
});
