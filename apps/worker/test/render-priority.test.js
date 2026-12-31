import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrimitiveCollection } from "cesium";
import { addGroundPrimitiveByPriority, groundPriority, readRenderPriority } from "../../../dev/assets/js/warzone-render-priority.js";

test("root hotspot priorities keep the satellite focus button above the event graphics", () => {
    const root = readFileSync(new URL("../../../dev/assets/css/root.css", import.meta.url), "utf8");
    const components = readFileSync(new URL("../../../dev/assets/css/warzone-components.css", import.meta.url), "utf8");
    const variables = new Map([...root.matchAll(/(--[\w-]+): ([^;]+);/g)].map(([, name, value]) => [name, value]));
    const resolve = name => {
        const value = variables.get(name);
        return value?.startsWith("var(") ? resolve(value.slice(4, -1)) : Number(value);
    };
    const icons = resolve("--warzone-satellite-observation-z-base") - 2; // Three existing stack positions.
    assert.ok(icons > resolve("--layer-event-cluster-z"));
    assert.ok(icons > resolve("--layer-cluster-number-z"));
    assert.match(components, /\.wzhs-satellite-observation \{ z-index: calc\(var\(--warzone-satellite-observation-z-base\)/);
    assert.ok(resolve("--z-viewer-satellite-imagery") > resolve("--z-popup-event"));
    const oldPopup = resolve("--z-popup-event");
    variables.set("--layer-satellite-observation-z", "70");
    assert.equal(resolve("--warzone-satellite-observation-z-base"), 70);
    assert.equal(resolve("--z-popup-event"), oldPopup);
});

test("ground priorities use Cesium collection ordering and retain insertion order for ties", () => {
    const collection = new PrimitiveCollection({ destroyPrimitives: false });
    const item = name => ({ name });
    addGroundPrimitiveByPriority(collection, item("first default"), 0);
    addGroundPrimitiveByPriority(collection, item("foreground"), 20);
    addGroundPrimitiveByPriority(collection, item("background"), -10);
    addGroundPrimitiveByPriority(collection, item("second default"), 0);
    assert.deepEqual(Array.from({ length: collection.length }, (_, i) => collection.get(i).name),
        ["background", "first default", "second default", "foreground"]);
    collection.destroy();
});

test("Cesium samples numerical priorities independently from root custom properties", () => {
    const original = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
    const values = new Map([["--layer-satellite-observation-eye-priority", "50000"], ["--layer-gnss-fill-ground", "4.6"]]);
    globalThis.document = { documentElement: {} };
    globalThis.getComputedStyle = () => ({ getPropertyValue: name => values.get(name) || "" });
    try {
        assert.equal(readRenderPriority("--layer-satellite-observation-eye-priority"), 50000);
        values.set("--layer-satellite-observation-eye-priority", "61000");
        assert.equal(readRenderPriority("--layer-satellite-observation-eye-priority"), 61000);
        assert.equal(groundPriority("--layer-gnss-fill-ground"), 5);
        assert.equal(readRenderPriority("--missing", 33), 33);
    } finally {
        Object.assign(globalThis, original);
    }
});
