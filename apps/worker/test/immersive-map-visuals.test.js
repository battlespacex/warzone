import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseExpressionAt } from "acorn";
import * as Cesium from "cesium";
import { appendObservedWake, attachImmersiveSelection, createImmersiveTrailMaterial } from "../../../dev/assets/js/warzone-immersive-map.js";

test("wake geometry retains bounded real observations, rejecting repeats and breaking on observation gaps", () => {
    const now = 10_000_000;
    const fix = (lon, time) => ({ lon, lat: 10, last_seen_at: time });
    let points = [];
    for (let i = 0; i < 25; i++) points = appendObservedWake(points, fix(i / 100, now - 900_000 + i * 1000), now);
    assert.equal(points.length, 16);
    assert.deepEqual(points.at(-1), { lon: 0.24, lat: 10, time: now - 876_000 });
    assert.strictEqual(appendObservedWake(points, fix(0.24, now), now), points);
    assert.strictEqual(appendObservedWake(points, fix(0.25, now + 1), now), points);
    assert.strictEqual(appendObservedWake(points, fix(0.25, now - 900_000), now), points);
    assert.deepEqual(appendObservedWake(points, fix(0.3, now), now), [{ lon: 0.3, lat: 10, time: now }]);
});

test("Cesium glow materials keep the configured green and emphasize selected routes", () => {
    const green = Cesium.Color.fromCssColorString("#51ea79");
    const trail = createImmersiveTrailMaterial(green).getValue(Cesium.JulianDate.now());
    const focus = createImmersiveTrailMaterial(green, { selected: true, taper: false }).getValue(Cesium.JulianDate.now());
    assert.ok(trail.color.equals(green));
    assert.ok(focus.color.equals(green));
    assert.ok(focus.glowPower > trail.glowPower);
    assert.ok(trail.taperPower < focus.taperPower);
});

test("synthetic aircraft trail retains its material, positions and focused geometry through camera updates", () => {
    const source = readFileSync(new URL("../../../dev/assets/js/warzone-live-airforce.js", import.meta.url), "utf8");
    const functions = ["getAircraftTrailGlow", "createAircraftTrailMaterial", "getOrCreateTrackTrailEntity",
        "getFocusedRouteGeometryInputs", "canReuseFocusedRouteGeometry", "getFocusedRouteGeometry"].map(name => {
        const start = source.indexOf(`function ${name}(`);
        return source.slice(start, parseExpressionAt(source, start, { ecmaVersion: "latest" }).end);
    });
    const positions = [Cesium.Cartesian3.fromDegrees(-30, 10, 1000), Cesium.Cartesian3.fromDegrees(-29.99, 10, 1000)];
    const entities = new Map();
    const viewer = { camera: {}, entities: { getById: key => entities.get(key),
        add: entity => { entities.set(entity.id, entity); return entity; } } };
    entities.set("track-test", { position: positions[1] });
    let builds = 0;
    const config = { "--warzone-live-track-focus-glow": 0.35 };
    const runtime = runInNewContext(functions.join("\n") + "\n({getOrCreateTrackTrailEntity,getFocusedRouteGeometry})", {
        Cesium, window: { __warzoneViewer: viewer }, immersiveMapEnabled: () => true,
        getCssNumber: (key, fallback) => config[key] ?? fallback,
        clamp: (n, min, max) => Math.max(min, Math.min(max, n)),
        shouldRenderLiveTrackTrail: (_key, track) => track.allowed,
        getLiveTrackStyleConfig: () => ({ trailColor: "#0de94f", trailOpacity: 0.8, trailWidth: 4 }),
        getLiveTrackSubtypeTrailWidth: (_track, width) => width, isFocusedTrackKey: () => true,
        getTrackTrailPositions: () => positions, applyLiveTrackFocusVisibility() {},
        __liveTrackTrails: new Map([["test", [{ position: positions[0], ts: 1 }]]]),
        __liveTrackFocusedRouteGeometryCache: null, LIVE_TRACK_FOCUS_ROUTE_HEAD_INVALIDATION_METERS: 1,
        getPositionCartesian: entity => entity.position, isFocusedTerrainModeActive: () => false,
        getLiveTrackTrailSmoothingStrength: () => 0, getCartesianDistanceMeters: Cesium.Cartesian3.distance,
        buildFocusedRouteGeometry: () => ({ positions, build: ++builds }),
    });
    const trail = runtime.getOrCreateTrackTrailEntity(viewer, "test", { allowed: true });
    const material = trail.polyline.material;
    const renderedPositions = trail.polyline.positions;
    const geometry = runtime.getFocusedRouteGeometry("test");
    for (const angle of [0.2, 1.4, 3]) {
        viewer.camera.heading = angle;
        viewer.camera.pitch = -angle / 2;
        viewer.camera.positionWC = new Cesium.Cartesian3(angle * 10000, 0, 1);
        assert.equal(runtime.getFocusedRouteGeometry("test"), geometry);
        assert.equal(runtime.getOrCreateTrackTrailEntity(viewer, "test", { allowed: true }), trail);
        assert.equal(trail.polyline.material, material);
        assert.equal(trail.polyline.positions, renderedPositions);
        assert.equal(renderedPositions.getValue(), positions);
    }
    assert.equal(builds, 1);
    entities.get("track-test").position = Cesium.Cartesian3.fromDegrees(-29.98, 10, 1000);
    assert.notEqual(runtime.getFocusedRouteGeometry("test"), geometry);
    assert.equal(builds, 2);
    assert.equal(material.getValue().color.toCssHexString().slice(0, 7), "#0de94f");
    assert.equal(material.getValue().glow, 0.35);
    config["--warzone-live-track-focus-glow"] = 0.2;
    runtime.getOrCreateTrackTrailEntity(viewer, "test", { allowed: true });
    assert.equal(trail.polyline.material.getValue().glow, 0.2);
    assert.equal(runtime.getOrCreateTrackTrailEntity(viewer, "test", { allowed: false }), null);
});

test("heat styling reuses the cluster pulse budget and excludes civilian and parent-ring graphics", () => {
    const globe = readFileSync(new URL("../../../dev/assets/js/warzone-globe.js", import.meta.url), "utf8");
    const start = globe.indexOf("function isImmersiveEventHeat(");
    const end = parseExpressionAt(globe, start, { ecmaVersion: "latest" }).end;
    const enabled = runInNewContext(globe.slice(start, end) + "\nisImmersiveEventHeat", {
        immersiveMapEnabled: () => true, getEventClusterCount: event => event.cluster_count,
    });
    const cluster = { cluster_count: 3, pulse_eligible: true };
    assert.equal(enabled(cluster), true);
    assert.equal(enabled({ ...cluster, pulse_eligible: false }), false);
    assert.equal(enabled({ ...cluster, _civilianObservation: true }), false);
    assert.equal(enabled({ ...cluster, _isClusterParentRing: true }), false);
    assert.equal(enabled({ ...cluster, cluster_count: 1 }), false);
});

test("selection cue follows the existing entity at bounded cadence and cleans up on unlock", t => {
    const previousWindow = globalThis.window;
    const previousDocument = globalThis.document;
    t.after(() => {
        if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
        if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
    });
    globalThis.window = { __stratopsConfig: { immersiveMapVisuals: false }, matchMedia: () => ({ matches: true }) };
    globalThis.document = { createElement: () => ({
        getContext: () => ({ beginPath() {}, arc() {}, stroke() {} }),
    }) };
    let added = 0, removed = 0, renders = 0, tick, cleanup, cue;
    const viewer = { clock: { currentTime: Cesium.JulianDate.now() }, scene: {
        requestRender() { renders++; },
        primitives: {
            add: () => { added++; return { add: options => { cue = options; return cue; } }; },
            remove() { removed++; },
        },
    } };
    const controller = {
        registerTask(_key, callback, options) { assert.equal(options.hz, 15); tick = callback; },
        registerCleanup(callback) { cleanup = callback; },
        removeTask() { tick = null; },
    };
    const entity = { show: true, position: new Cesium.ConstantPositionProperty(Cesium.Cartesian3.fromDegrees(10, 30)) };
    attachImmersiveSelection(viewer, controller, () => entity, "#51ea79");
    assert.equal(added, 0);
    globalThis.window.__stratopsConfig.immersiveMapVisuals = true;
    attachImmersiveSelection(viewer, controller, () => entity, "#51ea79");
    assert.equal(cue.id, entity);
    assert.equal(cue.rotation, undefined);
    entity.show = false;
    tick({ timestamp: 100 });
    assert.equal(cue.show, false);
    cleanup();
    assert.equal(removed, 1);
    assert.equal(tick, null);
    assert.ok(renders >= 2);
});
