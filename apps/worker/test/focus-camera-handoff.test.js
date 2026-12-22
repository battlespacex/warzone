import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import * as Cesium from "cesium";

const load = file => readFileSync(new URL(`../../../dev/assets/js/${file}.js`, import.meta.url), "utf8");
const air = load("warzone-live-airforce");
const naval = load("warzone-live-naval");
const shared = load("warzone-asset-focus-controller");
const essential = load("essential");
const css = readFileSync(new URL("../../../dev/assets/css/root.css", import.meta.url), "utf8");
const cssPitch = css.match(/--warzone-live-focus-entry-pitch:\s*([^;]+);/)[1];

function install(context, source, names) {
    for (const name of names) {
        const start = source.indexOf(`function ${name}(`);
        assert.notEqual(start, -1, name);
        runInContext(source.slice(start, source.indexOf("\n}", start) + 2), context);
    }
}

function fixture(assetType) {
    const aircraft = assetType === "aircraft";
    const target = Cesium.Cartesian3.fromDegrees(aircraft ? -79 : -70, aircraft ? 43 : 38, aircraft ? 8500 : 0);
    const entity = { position: target, __currentHeadingDeg: 43 };
    const scene = {
        mode: Cesium.SceneMode.SCENE3D, drawingBufferWidth: 1280, drawingBufferHeight: 800,
        mapProjection: new Cesium.GeographicProjection(), screenSpaceCameraController: {},
        requestRender() {},
    };
    const camera = new Cesium.Camera(scene);
    scene.camera = camera;
    const overview = () => camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(-76, 40, 500000),
        orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
    });
    overview();
    let tween;
    scene.tweens = { add(options) { tween = options; return {}; } };
    const sample = () => {
        const frame = Cesium.Transforms.eastNorthUpToFixedFrame(entity.position);
        const inverse = Cesium.Matrix4.inverseTransformation(frame, new Cesium.Matrix4());
        const eye = Cesium.Matrix4.multiplyByPoint(inverse, camera.positionWC, new Cesium.Cartesian3());
        const range = Cesium.Cartesian3.magnitude(eye);
        const towardTarget = Cesium.Cartesian3.normalize(
            Cesium.Cartesian3.subtract(entity.position, camera.positionWC, new Cesium.Cartesian3()), new Cesium.Cartesian3()
        );
        return {
            pitch: Cesium.Math.toDegrees(camera.pitch),
            targetPitch: Cesium.Math.toDegrees(Math.asin(-eye.z / range)),
            range,
            centered: Cesium.Cartesian3.dot(towardTarget, camera.directionWC),
        };
    };
    let arrived;
    let lockUpdates = 0;
    const lookAt = camera.lookAt.bind(camera);
    camera.lookAt = (...args) => { lockUpdates++; return lookAt(...args); };
    const fly = camera.flyToBoundingSphere.bind(camera);
    camera.flyToBoundingSphere = (sphere, options) => fly(sphere, {
        ...options, complete() { arrived = sample(); options.complete(); },
    });
    let selected = false;
    let generation = 0;
    const focusController = {
        canEnterFocus: () => true, enterFocus: () => { selected = true; generation++; return true; },
        getGeneration: () => generation, isCurrent: id => id === generation,
        isActiveAsset: () => selected, startMouseHint: () => null, recordEntryCameraPitch() {},
        getState: () => ({ assetType, assetId: "fixture" }),
        exitFocus: () => { selected = false; generation++; },
    };
    const viewer = { camera, scene, entities: { getById: () => entity } };
    const noOp = () => {};
    const context = createContext({
        Cesium, window: { __warzoneViewer: viewer }, document: { documentElement: {} },
        getComputedStyle: () => ({ getPropertyValue: name => name === "--warzone-live-focus-entry-pitch" ? cssPitch : "" }),
        performance: { now: () => 100 }, requestAnimationFrame: noOp,
        getAssetFocusController: () => focusController, clamp: Cesium.Math.clamp,
        attachImmersiveSelection: noOp, syncNavalWake: noOp,
        getCssColor: (_name, fallback) => fallback, getVesselColor: () => "#33d9ff",
        getCssNumber: (_name, fallback) => fallback,
        getLiveTrackFocusCameraPitchDeg: () => -58, getLiveTrackFocusCameraRangeMeters: () => 24000,
        getLiveTrackFocusAltitudeOffsetFt: () => 3200, getTrackReportedAltitudeFt: () => 28000,
        feetToMeters: value => value * 0.3048, getLiveTrackFocusFinalRangeMeters: () => 220000,
        normalizeDegrees: value => (value + 360) % 360,
        getLiveTrackFocusCameraHeadingOffsetDeg: () => 180, getLiveTrackFocusCameraMaxHeadingRateDegPerSec: () => 32,
        getShortestAngleDeltaDeg: () => 0,
        getPositionCartesian: () => entity.position, getTrackRenderAltitudeMeters: () => 8500,
        clearReplayEntities: noOp, ensureTrackTrailVisible: noOp, refreshLiveTrackEntityVisualStyle: noOp,
        isFocusedTrackKey: key => key === context.__liveTrackReplayState.selectedTrackKey,
        setSelectedTrack: (key, mode) => Object.assign(context.__liveTrackReplayState, { selectedTrackKey: key, mode }),
        setLiveTrackHardLockInternal: enabled => { context.__liveTrackHardLockEnabled = enabled; },
        resolveLiveTrackFocusCameraRange: () => context.__liveTrackFocusRangeMeters,
        LIVE_TRACK_FOCUS_CAMERA_PITCH_MIN_DEG: -89, LIVE_TRACK_FOCUS_CAMERA_PITCH_MAX_DEG: -8,
        LIVE_TRACK_FOCUS_CAMERA_RANGE_MIN_METERS: 30, LIVE_TRACK_FOCUS_CAMERA_SYNC_HZ: 20,
        LIVE_TRACK_FOCUS_CAMERA_POSITION_EPSILON_METERS: 4,
        __liveTrackReplayState: {}, __liveTrackRegistry: new Map(),
        __liveTrackFocusEntityRetryTimer: null, __liveTrackFocusResumeTimer: null,
        __liveTrackOverlayRoot: null, __liveTrackAoiFreeze: null, __liveTrackCtrlTiltDragState: null,
        __liveTrackFocusSmoothedTarget: null, __liveTrackFocusSmoothedTargetScratch: new Cesium.Cartesian3(),
        __liveTrackFocusMotionAnchor: null, __liveTrackLastFocusCameraTarget: null,
        __liveTrackLastFocusCameraHeadingDeg: NaN, __liveTrackLastFocusCameraPitchDeg: NaN, __liveTrackLastFocusCameraRangeMeters: NaN,
        __navalState: { renderEnabled: true, vessels: new Map([["fixture", { data: {}, entity }]]) },
        NAVAL_FOCUS_CAMERA_PITCH_MIN_DEG: -89, NAVAL_FOCUS_CAMERA_PITCH_MAX_DEG: -8,
        NAVAL_FOCUS_CAMERA_SYNC_HZ: 20, NAVAL_FOCUS_CAMERA_POSITION_EPSILON_METERS: 4,
        isNavalFocusBlocked: () => false, getEntityPosition: vessel => vessel?.position, getNavalEntryPosition: () => entity.position,
        getNavalRenderAdmission: () => new Set(["fixture"]), getNavalFocusInitialDistanceMeters: () => 650,
        applyNavalVisual: noOp, updateNavalRenderStatus: noOp, hideNavalHoverLabel: noOp,
        getNavalFocusedDistanceMeters: () => 250, getNavalFocusFinalRangeMeters: () => 120000,
        resolveNavalFocusCameraRange: () => context.__navalState.focusRangeMeters,
        setNavalFocusedZoomLock: noOp, syncNavalOverlay: noOp, syncNavalWidgetHighlight: noOp,
        emitNavalFocusChanged: noOp, dispatchNavalRegistryUpdate: noOp,
        getActiveRegion: () => null, __navalMapModeGeneration: 0, NAVAL_FOCUS_CAMERA_RANGE_METERS: 120000,
        scheduleNavalRenderReconcile: noOp, closeFocusDriftWarningModal: noOp,
        cancelAircraftFocusTerrainDisable: noOp, exitFocusedTrackMapModes: noOp,
        syncLiveTrackRenderPopulation: noOp, refreshLiveTrackVisualMode: noOp, hideLiveTrackFocusVisuals: noOp,
        clearFocusedTrackCameraLock: () => camera.lookAtTransform(Cesium.Matrix4.IDENTITY),
        requestWarzoneRenderBatched: noOp, recordLiveTrackMotionDiagnostic: noOp, pushTrackTrailPointFromCartesian: noOp,
    });
    install(context, shared, ["getAssetFocusEntryPitch"]);
    install(context, air, ["getAircraftInitialFocusCameraConfig", "resetFocusedTrackCameraOrientation",
        "syncFocusedTrackCamera", "flyToAircraftModelFocus", "focusLiveTrack", "clearLiveTrackSelection",
        "updateLiveTrackMotionFrame", "interpolateLiveTrackCartesian", "setLiveTrackPositionValue",
        "setLiveTrackOrientationValue", "setLiveTrackBillboardRotationValue"]);
    install(context, naval, ["getFocusedNavalEntry", "setNavalFocusRangeMeters", "syncFocusedNavalCamera", "focusNavalVessel", "clearNavalSelection"]);
    return {
        context, camera, entity, overview, sample, arrived: () => arrived, lockUpdates: () => lockUpdates,
        focus: options => aircraft ? context.focusLiveTrack("fixture", options) : context.focusNavalVessel("fixture", options),
        unlock: () => aircraft ? context.clearLiveTrackSelection({ resetCamera: false }) : context.clearNavalSelection(),
        finish(duration) {
            assert.equal(tween.duration, duration);
            tween.update({ time: duration / 2 });
            assert.ok(sample().pitch > -90);
            tween.update({ time: duration });
            tween.complete();
        },
    };
}

for (const [asset, duration, range] of [
    ["aircraft", 1.5, 3200 * 0.3048 / Math.sin(Cesium.Math.toRadians(58))],
    ["naval", 1, 650],
]) {
    test(`${asset} real Cesium flight and lock keep the centered oblique angle and existing range`, t => {
        const f = fixture(asset);
        const before = f.sample().pitch;
        assert.equal(f.focus({}), true);
        f.finish(duration);
        assert.equal(f.lockUpdates(), 1);
        const arrival = f.arrived();
        const locked = f.sample();
        for (const observation of [arrival, locked]) {
            assert.ok(Math.abs(observation.targetPitch + 60) < 0.001);
            assert.ok(Math.abs(observation.pitch + 60) < 0.02);
            assert.ok(Math.abs(observation.range - range) < 0.001);
            assert.ok(observation.centered > 0.999999);
        }
        t.diagnostic(`Pitch before ${before.toFixed(4)}°, at arrival ${arrival.pitch.toFixed(4)}°, after lock ${locked.pitch.toFixed(4)}°. Range ${locked.range.toFixed(2)} m.`);

        // Simulate the pitch state left by the existing manual orbit handler.
        if (asset === "aircraft") {
            f.context.__liveTrackFocusPitchDeg = -38;
            f.context.syncFocusedTrackCamera({ visualRefresh: true });
        } else {
            f.context.__navalState.focusPitchDeg = -38;
            f.context.syncFocusedNavalCamera({ force: true });
        }
        assert.ok(Math.abs(f.sample().targetPitch + 38) < 0.001);
        for (let cycle = 0; cycle < 2; cycle++) {
            f.unlock();
            assert.ok(Cesium.Matrix4.equals(f.camera.transform, Cesium.Matrix4.IDENTITY));
            const updates = f.lockUpdates();
            f.overview();
            f.focus({});
            f.finish(duration);
            assert.equal(f.lockUpdates(), updates + 1);
            assert.ok(Math.abs(f.sample().targetPitch + 60) < 0.001);
        }
    });
}

test("a synchronous aircraft arrival still activates the camera lock", () => {
    const f = fixture("aircraft");
    assert.equal(f.focus({ duration: 0 }), true);
    assert.ok(f.arrived());
    assert.equal(f.lockUpdates(), 1);
    assert.equal(f.context.__liveTrackHardLockEnabled, true);
    assert.equal(f.context.__liveTrackIsCameraFlying, false);
    assert.ok(Math.abs(f.sample().targetPitch + 60) < 0.001);
});

test("aircraft interpolation advances during focus and unlock, and the lock centers the updated position", () => {
    const f = fixture("aircraft");
    const start = Cesium.Cartesian3.clone(f.entity.position);
    const end = Cesium.Cartesian3.fromDegrees(-78.99, 43, 8500);
    const motion = { phase: "interpolation", startCartesian: start, endCartesian: end, startedAt: 0, durationMs: 2000, sourceTimestamp: 10000 };
    f.entity.__liveTrackMotionState = motion;
    f.focus({});
    let traveled = 0;
    for (const time of [250, 750, 1500]) {
        assert.equal(f.context.updateLiveTrackMotionFrame(f.entity, time), true);
        assert.equal(f.entity.__liveTrackMotionState, motion);
        const distance = Cesium.Cartesian3.distance(f.entity.position, start);
        assert.ok(distance > traveled);
        traveled = distance;
    }
    f.finish(1.5);
    assert.ok(f.sample().centered > 0.999999);
    assert.ok(Math.abs(f.sample().targetPitch + 60) < 0.001);
    f.unlock();
    assert.equal(f.entity.__liveTrackMotionState, motion);
    assert.equal(f.context.updateLiveTrackMotionFrame(f.entity, 2000), false);
    assert.ok(Cesium.Cartesian3.equals(f.entity.position, end));
    assert.equal(f.entity.__liveTrackLastCommittedSourceTimestamp, 10000);
});

test("manual globe rotation yields during aircraft and naval focus and resumes after unlock", () => {
    let frame;
    let now = 0;
    let rotations = 0;
    const context = createContext({
        window: {}, document: {}, Date: { now: () => now },
        setTimeout() {},
    });
    install(context, essential, ["initGlobeRotation"]);
    const viewer = { scene: { canvas: { addEventListener() {} }, requestRender() {},
        postRender: { addEventListener(fn) { frame = fn; } }, camera: { rotate() { rotations++; } } } };
    context.initGlobeRotation(viewer);
    context.window.__globeRotation.paused = false;
    const tick = () => { now += 20; frame(); };
    tick(); tick();
    assert.equal(rotations, 1);
    for (const assetType of ["aircraft", "naval"]) {
        context.window.__warzoneFocusDiagnostics = { state: "active", assetType };
        const before = rotations;
        tick(); tick();
        assert.equal(rotations, before);
        context.window.__warzoneFocusDiagnostics = { state: "inactive", assetType: "" };
        tick(); tick();
        assert.equal(rotations, before + 1);
    }
});
