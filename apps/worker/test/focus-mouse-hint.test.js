import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const load = (path) => readFileSync(new URL(`../../../dev/assets/${path}`, import.meta.url), "utf8");
const source = (file) => load(`js/${file}.js`).replace(/^import .*;$/gm, "").replace(/^export /gm, "");

function harness() {
    const timers = new Map();
    const regionListeners = new Set();
    let now = 0;
    let resizeObservers = 0;
    let region = { id: "fixture-region" };
    const window = { ...target() };
    const document = Object.assign(target(), { documentElement: {}, createElement: element });
    const panel = element();
    const canvas = {};
    const context = {
        AbortController, document, window, queueMicrotask,
        CustomEvent: class { constructor(type, init) { Object.assign(this, { type, ...init }); } },
        performance: { now: () => now },
        getComputedStyle: () => ({
            getPropertyValue: (name) => ({
                "--focus-hint-initial-delay": "0.8s", "--focus-hint-idle-delay": "10000ms",
            })[name] ?? "",
        }),
        setTimeout(fn, delay) { const id = Symbol(); timers.set(id, { fn, at: now + delay }); return id; },
        clearTimeout: (id) => timers.delete(id),
        getActiveRegion: () => region,
        onRegionChange(fn) { regionListeners.add(fn); return () => regionListeners.delete(fn); },
        requestAnimationFrame: () => 1,
        cancelAnimationFrame() {},
        ResizeObserver: class {
            observe() { resizeObservers++; }
            disconnect() { resizeObservers--; }
        },
    };
    const controller = runInNewContext(`
        ${source("warzone-focus-mouse-hint")}
        ${source("warzone-asset-focus-controller")}
        getAssetFocusController();
    `, context);
    return {
        canvas, panel, document, window, controller, timers, regionListeners,
        observerCount: () => resizeObservers,
        changeRegion(id) {
            region = { id };
            for (const listener of regionListeners) listener({ region });
        },
        advance(ms) {
            now += ms;
            for (const [id, timer] of timers) {
                if (timer.at <= now) {
                    timers.delete(id);
                    timer.fn();
                }
            }
        },
    };
}

function target() {
    const subscriptions = new Map();
    return {
        subscriptions,
        addEventListener(type, fn, { signal } = {}) {
            const listeners = subscriptions.get(type) || new Set();
            subscriptions.set(type, listeners);
            listeners.add(fn);
            signal?.addEventListener("abort", () => listeners.delete(fn), { once: true });
        },
        dispatchEvent(event) {
            subscriptions.get(event.type)?.forEach(fn => fn(event));
        },
    };
}

function element() {
    const classes = new Set();
    return {
        isConnected: true, style: {}, children: [], offsetTop: 126, offsetHeight: 72,
        setAttribute() {},
        classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
        appendChild(child) { this.children.push(child); },
        after(sibling) { this.hint = sibling; },
        remove() { this.isConnected = false; },
    };
}

test("aircraft, naval and orbital guidance use one transition, idle timer and scoped input binding", async () => {
    for (const assetType of ["aircraft", "naval", "satellite"]) {
        const f = harness();
        const { window, panel, canvas, controller } = f;
        const viewer = { scene: { canvas } };
        const floating = assetType !== "satellite";
        const begin = () => {
            assert.ok(controller.enterFocus({ assetType, assetId: "fixture-asset" }));
            return controller.startMouseHint(viewer, () => panel, { floating });
        };
        const guidance = begin();
        assert.equal(controller.startMouseHint(viewer, () => panel), guidance);
        f.advance(2000);
        assert.equal(panel.hint, undefined);
        guidance.ready();
        guidance.ready();
        const hint = panel.hint;
        const visible = () => hint.classList.contains("is-visible");
        assert.equal(hint.children.length, 5);
        assert.equal(f.observerCount(), floating ? 1 : 0);
        if (floating) assert.equal(hint.style.top, "198px");
        f.advance(799);
        assert.equal(visible(), false);
        f.advance(1);
        assert.equal(visible(), true);
        window.dispatchEvent({ type: "wheel", target: panel });
        assert.equal(visible(), true);
        window.dispatchEvent({ type: "pointermove", pointerId: 1, target: canvas, clientX: 10, clientY: 10, buttons: 0 });
        window.dispatchEvent({ type: "pointerdown", pointerId: 1, target: canvas, clientX: 10, clientY: 10 });
        window.dispatchEvent({ type: "pointerup", pointerId: 1, target: canvas });
        assert.equal(visible(), true);
        window.dispatchEvent({ type: "pointerdown", pointerId: 1, target: canvas, clientX: 10, clientY: 10 });
        window.dispatchEvent({ type: "pointermove", pointerId: 1, target: canvas, clientX: 12, clientY: 10, buttons: 1 });
        if (floating) controller.noteMouseHintInteraction("drag");
        f.advance(20000);
        assert.equal(visible(), false);
        assert.equal(f.timers.size, 0);
        window.dispatchEvent({ type: "pointerup", pointerId: 1, target: canvas });
        if (floating) controller.noteMouseHintInteraction("release");
        f.advance(9999);
        window.dispatchEvent({ type: "wheel", target: canvas, deltaY: 4 });
        if (floating) controller.noteMouseHintInteraction("zoom");
        f.advance(9999);
        assert.equal(visible(), false);
        f.advance(1);
        assert.equal(visible(), true);

        const replacement = begin();
        assert.equal(hint.isConnected, false);
        assert.equal(window.subscriptions.get("pointerdown")?.size ?? 0, floating ? 0 : 1);
        guidance.ready();
        replacement.ready();
        assert.notEqual(panel.hint, hint);
        f.changeRegion("new-fixture-region");
        await Promise.resolve();
        assert.equal(panel.hint.isConnected, false);
        assert.equal(f.timers.size, 0);
        assert.equal(f.regionListeners.size, 0);
        assert.equal(window.subscriptions.get("wheel")?.size ?? 0, 0);
        assert.equal(f.observerCount(), 0);

        const unlocking = begin();
        unlocking.ready();
        controller.exitFocus("unlock");
        assert.equal(panel.hint.isConnected, false);
        assert.equal(f.timers.size, 0);
        assert.equal(window.subscriptions.get("pointerup")?.size ?? 0, 0);
    }
});

test("asset entry flights use the configured tilt and preserve range, duration and orbital pitch", () => {
    const aircraft = source("warzone-live-airforce").split("function focusLiveTrack(")[1].split("function clearLiveTrackSelection(")[0];
    const naval = source("warzone-live-naval").split("function focusNavalVessel(")[1].split("function getNavalObservationProviderLabel(")[0];
    const orbital = source("warzone-mil-sats").split("function commitSatelliteSelection(")[1].split("function stopTimers(")[0];
    const root = load("css/root.css");
    assert.match(root, /--warzone-live-focus-entry-pitch:\s*-60;/);
    assert.match(aircraft, /getAircraftInitialFocusCameraConfig\([^]*?initialPitchDegrees\s*\)/);
    assert.match(aircraft, /__liveTrackFocusPitchDeg = getAssetFocusEntryPitch\([^]*?options\.pitchDegrees/);
    assert.match(aircraft, /toRadians\(__liveTrackFocusPitchDeg\),\s*__liveTrackFocusRangeMeters/);
    assert.match(aircraft, /duration: Number\(options\.duration \?\? 1\.5\)/);
    assert.match(naval, /focusPitchDeg = getAssetFocusEntryPitch\([^]*?options\.pitchDegrees/);
    assert.match(naval, /toRadians\(__navalState\.focusPitchDeg\),\s*__navalState\.focusRangeMeters/);
    assert.match(naval, /duration: Number\(options\.duration \?\? 1\.0\)/);
    assert.match(orbital, /duration: 1\.2,[^]*?toRadians\(-28\),\s*950000/);
    for (const focus of [aircraft, naval, orbital]) assert.match(focus, /mouseHint\?\.ready\(\)/);
});

test("guidance uses existing arrow glyphs, stays click-through, and pauses decorative motion", () => {
    const css = load("css/warzone-components.css");
    const icons = load("fonts/stratops/style.css");
    for (const direction of ["top", "bottom", "previous", "next"]) {
        assert.ok(icons.includes(`.stratops-ico-${direction}-1:before`));
    }
    assert.match(css, /\.wz-focus-mouse-hint\s*\{[^}]*pointer-events: none/);
    assert.match(css, /\.motion-paused \.wz-focus-mouse-hint\.is-visible \.font-icon \{ animation: none; \}/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.wz-focus-mouse-hint \{ transition: none; \}/);
});
