import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as Cesium from "cesium";
import { classifyEventReplay } from "../../../dev/assets/js/warzone-event-replay-policy.js";
import { isUnverifiedSirenReport } from "../../shared/event-location-policy.js";

const assets = new URL("../../../dev/assets/", import.meta.url);
const read = file => readFileSync(new URL(file, assets), "utf8");
const warning = () => ({ id: "warning-fixture", title: "Civil safety warning: take shelter immediately",
    category: "alert", occurred_at: new Date().toISOString() });

function fixture({ preference = "off", missingAsset = false, rejectPlay = false } = {}) {
    const banners = [];
    let plays = 0;
    const element = () => Object.assign(new EventTarget(), {
        dataset: {}, classList: { toggle() {}, add() {} }, setAttribute() {}, remove() {},
    });
    const button = element();
    const document = { getElementById(id) {
        if (id === "wz-siren-stack") return { appendChild: banner => banners.push(banner) };
        if (id === "tpl-siren-banner") return { content: { cloneNode() {
            return { firstElementChild: Object.assign(element(), { querySelector: element }) };
        } } };
        return button;
    } };
    const source = read("js/warzone-siren-alert.js").replace(/^import .*$/gm, "").replace(/export function/g, "function");
    const api = runInNewContext(source + "\n({ sirenAlertFromEvent, bindAlertSoundControl, automaticAlertEligibility })", {
        document, isUnverifiedSirenReport, isLayerEnabled: () => true, onLayerChange() {},
        isStratOpsFeatureEnabled: key => key !== "system.audio",
        localStorage: { getItem: () => preference, setItem() {} },
        setTimeout: () => 1, clearTimeout() {}, setInterval: () => 2, clearInterval() {},
        Audio: class {
            constructor() { if (missingAsset) throw new Error("audio unavailable"); }
            play() { plays++; return rejectPlay ? Promise.reject(new Error("autoplay denied")) : Promise.resolve(); }
            pause() {}
        },
    });
    return { ...api, button, banners, plays: () => plays };
}

test("automatic banners admit fresh warnings and significant developments once, independently of audio", () => {
    const h = fixture();
    h.bindAlertSoundControl();
    const event = warning();
    h.sirenAlertFromEvent(event);
    h.sirenAlertFromEvent(event);
    h.sirenAlertFromEvent({ ...event, id: "development", title: "Major development reported", category: "strike", severity: "high" });
    assert.equal(h.banners.length, 2);
    assert.match(h.banners[0].className, /--red/);
    assert.match(h.banners[1].className, /--orange/);
    assert.equal(h.plays(), 0);
    assert.equal(h.automaticAlertEligibility({ ...event, occurred_at: "2020-01-01" }), null);
    assert.equal(h.automaticAlertEligibility({ ...event, raw: { _context_only: true } }), null);
    const incoming = read("js/essential.js").split("export function handleIncomingEvent(")[1];
    assert.ok(incoming.indexOf("sirenAlertFromEvent(normalized)") < incoming.indexOf("isOperationalMapEvent(normalized)"));
    assert.doesNotMatch(incoming, /estimateSirenOrigin/);
});

test("alert sound opt-in and mute preserve banners with missing audio and blocked playback", async () => {
    for (const options of [{}, { missingAsset: true }, { rejectPlay: true }]) {
        const h = fixture(options);
        h.bindAlertSoundControl();
        h.button.dispatchEvent(new Event("click"));
        h.sirenAlertFromEvent(warning());
        await Promise.resolve();
        assert.equal(h.banners.length, 1);
        assert.equal(h.plays() > 0, !options.missingAsset);
        const beforeMute = h.plays();
        h.button.dispatchEvent(new Event("click"));
        h.sirenAlertFromEvent({ ...warning(), id: "after-mute", title: "Possible evacuation warning" });
        assert.equal(h.plays(), beforeMute);
        assert.match(h.banners[1].className, /--yellow/);
    }
    assert.ok(statSync(new URL("audio/stratops-siren.mp3", assets)).size > 0);
});

test("a sourced, classified incident can play without map coordinates", () => {
    const report = { title: "Cruise missile attack reported", category: "strike", source_url: "https://example.test/report",
        published_at: "2026-01-01T00:00:00Z" };
    const replay = classifyEventReplay(report);
    assert.equal(replay.illustrationKind, "cruise");
    assert.equal(replay.available, false);
    assert.equal(replay.impact, null);
    assert.equal(classifyEventReplay({ ...report, disputed: true }).illustrationKind, null);
    assert.equal(classifyEventReplay({ ...report, source_url: null }).illustrationKind, null);
    const css = read("css/root.css");
    assert.match(css, /--warzone-replay-overlay-duration: 6500ms;[\s\S]*--warzone-replay-overlay-impact-duration: 3000ms;/);
    assert.ok(Number(css.match(/--z-siren-stack: (\d+)/)[1]) > Number(css.match(/--z-widget-map-layers: (\d+)/)[1]));
    assert.doesNotMatch(readFileSync(new URL("../partials/replay-widgets.html", assets), "utf8"), /tpl-wz-event-illustration/);
    for (const asset of ["Drone-Kamikazi.glb", "Missile-ICBM.glb", "Missile-Tomahawk.glb"]) {
        assert.ok(statSync(new URL(`images/models/air/${asset}`, assets)).size > 0);
    }
});

test("globe illustration uses the shared scene and scheduler and releases only its own entities", () => {
    const source = read("js/warzone-event-replay.js");
    const declaration = source.slice(source.indexOf("export function playGlobeIllustration"), source.indexOf("function highlightIllustrationReportedArea"));
    const impactSource = read("js/warzone-impact-surface.js").replace(/^import .*$/gm, "").replace("export function", "function");
    const trailSource = source.slice(source.indexOf("function createReplayTrailMaterial"), source.indexOf("function createReportedAreaMaterial"));
    const css = read("css/root.css").replaceAll("var(--color-red-glow)", "#fd3741");
    const entities = new Cesium.EntityCollection();
    const marker = entities.add({ id: "existing-marker" });
    let tick, finished = 0;
    const camera = {
        frustum: { near: 1 }, positionCartographic: { height: 20000 },
        directionWC: new Cesium.Cartesian3(0, 0, -1), rightWC: Cesium.Cartesian3.UNIT_X, upWC: Cesium.Cartesian3.UNIT_Y,
        getPickRay(pixel, ray) {
            ray.origin = new Cesium.Cartesian3(0, 0, 1000);
            ray.direction = Cesium.Cartesian3.normalize(new Cesium.Cartesian3((pixel.x - 400) / 800, (300 - pixel.y) / 600, -1), new Cesium.Cartesian3());
            return ray;
        },
    };
    const scene = {
        mode: Cesium.SceneMode.SCENE3D, requestRender() {},
        primitives: { length: 1, get: () => ({ id: entities.values.find(entity => entity.model), ready: true }) },
    };
    const play = runInNewContext(impactSource + trailSource + declaration.replace("export function", "function") + "\nplayGlobeIllustration", {
        Cesium, groundPriority: () => 0,
        readReplayStyle: () => ({ labelFont: "11px sans-serif", scale: 1, "min-pixel-size": 24, "scale-max": 44 }),
        REPLAY_MODELS: { cruise: "Missile-Tomahawk.glb" },
        applyReplayModelOrientation: value => value,
        registerAnimationTask: (_, callback) => { tick = callback; },
        unregisterAnimationTask: () => {},
        document: { documentElement: {} }, window: {},
        getComputedStyle: () => ({ getPropertyValue: name => css.match(new RegExp(`${name}: ([^;]+)`))[1] }),
    });
    const stop = play({ camera, canvas: { clientWidth: 800, clientHeight: 600 }, entities, scene }, "cruise", () => finished++);
    assert.equal(tick(0), true);
    const actor = entities.values.find(entity => entity.model);
    const trail = entities.values.find(entity => entity.polyline);
    const effect = entities.values.find(entity => entity.plane);
    const label = entities.values.find(entity => entity.label);
    const time = Cesium.JulianDate.now();
    assert.equal(actor.model.uri.getValue(time), "/assets/images/models/air/Missile-Tomahawk.glb");
    assert.match(label.label.text.getValue(time), /NO MAPPED PATH OR IMPACT/);
    for (let ms = 100; ms < 6500; ms += 100) assert.equal(tick(ms), true);
    assert.equal(trail.polyline.positions.getValue(time).length, 17);
    assert.equal(effect.show, false);
    assert.equal(tick(6500), true);
    assert.equal(actor.show, false);
    assert.equal(trail.show, false);
    assert.equal(effect.show, true);
    const firstOpacity = effect.plane.material.getValue(time).opacity;
    for (let ms = 6600; ms < 9500; ms += 100) assert.equal(tick(ms), true);
    assert.ok(effect.plane.material.getValue(time).opacity < firstOpacity);
    assert.equal(tick(9500), false);
    stop();
    assert.deepEqual(entities.values, [marker]);
    assert.equal(finished, 1);
});

test("reported-area highlighting affects only an existing matching marker and restores it", () => {
    const source = read("js/warzone-event-replay.js");
    const highlightSource = source.slice(source.indexOf("function highlightIllustrationReportedArea"), source.indexOf("let historical,"));
    const classes = new Set();
    const card = { dataset: { clusterId: "area" }, __clusterItems: [{ id: "fixture" }],
        classList: { add: name => classes.add(name), remove: name => classes.delete(name) } };
    const entities = new Cesium.EntityCollection();
    const marker = entities.add({ id: "fixture-fill", billboard: { show: true, color: Cesium.Color.WHITE } });
    const unrelated = entities.add({ id: "other-fill", billboard: { color: Cesium.Color.RED } });
    const time = Cesium.JulianDate.now();
    const highlight = runInNewContext(highlightSource + "\nhighlightIllustrationReportedArea", {
        Cesium, document: { querySelectorAll: () => [card] },
        getComputedStyle: () => ({ getPropertyValue: () => "#00aa99" }),
    });
    const stop = highlight({ entities, clock: { currentTime: time } }, "fixture");
    assert.ok(classes.has("is-illustration-reported-area"));
    assert.ok(marker.billboard.color.getValue(time).equals(Cesium.Color.fromCssColorString("#00aa99")));
    assert.ok(unrelated.billboard.color.getValue(time).equals(Cesium.Color.RED));
    stop();
    assert.equal(classes.size, 0);
    assert.ok(marker.billboard.color.getValue(time).equals(Cesium.Color.WHITE));
    assert.deepEqual(entities.values, [marker, unrelated]);
});
