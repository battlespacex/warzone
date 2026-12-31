import test from "node:test";
import assert from "node:assert/strict";
import { Cartesian2, Cartographic, EntityCollection, JulianDate, Math as CesiumMath, ScreenSpaceEventType } from "cesium";

globalThis.window ||= {};
globalThis.__STRATOPS_DEV_TOOLS__ = false;
const { bindEventMarkerPicking, setIndependentSatelliteObservations, setIndependentSatelliteOverlay, setSatelliteImageryLayerVisible } =
    await import("../../../dev/assets/js/warzone-globe.js");
const { applyHotspotNodeAnchorPosition } = await import("../../../dev/assets/js/warzone-hotspots.js");

class Element extends EventTarget {
    children = [];
    style = {};
    classList = new Set();
    clientWidth = 800;
    clientHeight = 600;
    append(...children) { this.children.push(...children); }
    prepend(child) { this.children.unshift(child); }
    setAttribute() {}
    getAttribute() { return this.src; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 90 }; }
}

test("independent observations use the original Cesium focus icon, hover and viewer click", () => {
    const original = { document: globalThis.document, window: globalThis.window,
        getComputedStyle: globalThis.getComputedStyle, requestAnimationFrame: globalThis.requestAnimationFrame };
    let hoverFrame;
    const body = new Element();
    const document = new EventTarget();
    Object.assign(document, { body, documentElement: new Element(), createElement: () => new Element() });
    Object.assign(globalThis, {
        document,
        window: { innerWidth: 800, innerHeight: 600 },
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
        requestAnimationFrame: callback => { hoverFrame = callback; return 1; },
    });
    const canvas = new Element();
    const time = JulianDate.now();
    const entities = new EntityCollection();
    const viewer = {
        entities, clock: { currentTime: time },
        scene: {
            canvas, drawingBufferWidth: 800, drawingBufferHeight: 600,
            requestRender() {},
            frameState: { mapProjection: { ellipsoid: { cartesianToCartographic: () => undefined } } },
            pick: () => entities.values[0]?.show ? { id: entities.values[0] } : undefined,
        },
    };
    const context = {
        id: "preview-id", status: "available", provider: "Copernicus", acquisitionTime: "2026-09-14T11:05:00Z",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        imageUrl: "https://catalogue.dataspace.copernicus.eu/odata/v1/Assets(2fb65e32-21ba-423b-ab39-959fe37e4c81)/$value",
    };
    try {
        setSatelliteImageryLayerVisible(viewer, false);
        setIndependentSatelliteObservations(viewer, [
            { lat: 31.95, lon: 35.93, context },
            { lat: 31.95, lon: 35.93, context: { ...context, id: "expired", expiresAt: "2020-01-01T00:00:00Z" } },
        ]);
        assert.equal(entities.values.length, 1);
        const [marker] = entities.values;
        assert.equal(marker.show, false);
        assert.equal(marker.billboard.image.getValue(time), "/assets/images/icons/satellite-observation.png");
        const point = Cartographic.fromCartesian(marker.position.getValue(time));
        assert.ok(Math.abs(CesiumMath.toDegrees(point.latitude) - 31.95) < 0.00001);
        assert.ok(Math.abs(CesiumMath.toDegrees(point.longitude) - 35.93) < 0.00001);
        setSatelliteImageryLayerVisible(viewer, true);
        assert.equal(marker.show, true);

        bindEventMarkerPicking(viewer);
        let detail;
        document.addEventListener("wz:satellite-imagery-selected", event => { detail = event.detail; });
        const handler = viewer.__warzoneEventMarkerPickHandler;
        const position = new Cartesian2(300, 200);
        handler.getInputAction(ScreenSpaceEventType.MOUSE_MOVE)({ endPosition: position });
        hoverFrame();
        const [preview] = body.children;
        preview.classList.remove = preview.classList.delete.bind(preview.classList);
        const [header, content] = preview.children[0].children;
        assert.equal(header.children[0].textContent, "Independent Satellite Observation");
        assert.equal(content.children[0].children[0].src, context.imageUrl);
        assert.match(content.children[2].textContent, /Copernicus.*14 Sept? 2026.*11:05 UTC/);

        handler.getInputAction(ScreenSpaceEventType.LEFT_CLICK)({ position });
        assert.equal(detail.independentObservation, true);
        assert.equal(detail.satelliteContext.imageUrl, context.imageUrl);
        assert.equal(detail.lat, 31.95);
        setSatelliteImageryLayerVisible(viewer, false);
        assert.equal(marker.show, false);
        setSatelliteImageryLayerVisible(viewer, true);
        assert.equal(marker.show, true);
        assert.equal(entities.values[0], marker);
        handler.destroy();
    } finally {
        setIndependentSatelliteObservations(viewer);
        Object.assign(globalThis, original);
    }
});

test("independent markers stay in the hotspot overlay across zoom and only fall back when it unmounts", () => {
    const original = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
    Object.assign(globalThis, {
        document: { documentElement: {} },
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
    });
    const viewer = { entities: new EntityCollection(), scene: { requestRender() {} } };
    const context = {
        id: "overlap-preview", provider: "Copernicus", status: "available",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        imageUrl: "https://catalogue.dataspace.copernicus.eu/odata/v1/Assets(2fb65e32-21ba-423b-ab39-959fe37e4c81)/$value",
    };
    const css = new Map();
    const satelliteEl = { style: { setProperty: (key, value) => css.set(key, value) } };
    const node = { satelliteEl };
    let events;
    try {
        setSatelliteImageryLayerVisible(viewer, true);
        setIndependentSatelliteObservations(viewer, [{ lat: 31.95, lon: 35.93, context }]);
        const [billboard] = viewer.entities.values;
        assert.equal(billboard.show, true);
        setIndependentSatelliteOverlay(viewer, (observations, visible) => {
            events = observations;
            node.satelliteAvailable = observations.length > 0;
            node.satelliteLayerVisible = visible;
            node.independentObservation = observations[0]?.independentObservation;
        });
        assert.equal(billboard.show, false);
        assert.equal(events[0].satellite_context, context);
        assert.equal(node.independentObservation, true);
        for (const [x, y] of [[100, 150], [220, 310], [390, 410]]) {
            applyHotspotNodeAnchorPosition(node, { x, y }, { width: 800, height: 600 });
            assert.equal(satelliteEl.hidden, false);
            assert.equal(css.get("--wzhs-anchor-x"), `${x}px`);
            assert.equal(css.get("--wzhs-anchor-y"), `${y}px`);
            assert.equal(billboard.show, false);
        }
        setSatelliteImageryLayerVisible(viewer, false);
        applyHotspotNodeAnchorPosition(node, { x: 100, y: 150 }, { width: 800, height: 600 });
        assert.equal(satelliteEl.hidden, true);
        assert.equal(billboard.show, false);
        setSatelliteImageryLayerVisible(viewer, true);
        setIndependentSatelliteOverlay(viewer, null);
        assert.equal(events.length, 0);
        assert.equal(billboard.show, true);
    } finally {
        setIndependentSatelliteOverlay(viewer, null);
        setIndependentSatelliteObservations(viewer);
        Object.assign(globalThis, original);
    }
});
