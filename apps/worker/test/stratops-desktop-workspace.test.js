import assert from "node:assert/strict";
import test from "node:test";
import { createWidgetPresentation } from "../../../dev/assets/js/warzone-widget-presentation.js";
import { createDesktopWorkspace, planDesktopWidgets, popupPosition, workspaceBounds } from "../../../dev/assets/js/warzone-workspace-layout.js";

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
    doc.body = { classList: { contains: () => false }, dataset: {}, style: { setProperty: (key, value) => css.set(key, value) } };
    doc.querySelector = selector => ({ ".warzone-ui-layer": frame, ".wz-dock": dock })[selector];
    doc.querySelectorAll = () => [header];
    viewport.getComputedStyle = () => ({ visibility: "visible", getPropertyValue: () => "12px" });
    viewport.matchMedia = () => ({ matches: false });
    viewport.requestAnimationFrame = fn => frames.push(fn);
    const workspace = createDesktopWorkspace(viewport, doc);
    const storage = new Map();
    const create = () => createWidgetPresentation({ workspace, getStorage: () => ({
        getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
    }) });
    const panel = size => Object.assign(element(box(0, 0, ...size)), { offsetParent: frame, offsetWidth: size[0], offsetHeight: size[1] });
    return { viewport, doc, frame, dock, header, css, create, panel, frames,
        flush() { const callbacks = frames.splice(0); callbacks.forEach(fn => fn()); },
    };
}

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
