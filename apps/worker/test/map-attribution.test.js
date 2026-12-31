import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const sourceRoot = new URL('../../../dev/', import.meta.url);

test('intro and operational viewers use the same native credit surface outside the globe image role', () => {
    const globe = readFileSync(new URL('assets/js/warzone-globe.js', sourceRoot), 'utf8');
    const html = readFileSync(new URL('partials/globe.html', sourceRoot), 'utf8');
    assert.match(html, /id="warzone-globe"[^>]+>[\s]*<\/div>\s*<aside id="warzone-cesium-credit-container"/);
    assert.equal([...globe.matchAll(/creditContainer: cesiumCreditsEl,\s*creditViewport: cesiumCreditsEl/g)].length, 2);
    const start = globe.indexOf('function getCesiumCreditContainer(');
    const end = globe.indexOf('\nfunction ', start + 1);
    let mounted;
    const document = {
        getElementById: () => mounted,
        createElement: tag => ({ tag, setAttribute(name, value) { this[name] = value; } }),
    };
    const mount = runInNewContext(`${globe.slice(start, end)}\ngetCesiumCreditContainer`, { document });
    const globeElement = { after(element) { mounted = element; } };
    const node = mount(globeElement);
    assert.equal(node.tag, 'aside');
    assert.equal(node.hidden, undefined);
    assert.equal(node['aria-hidden'], undefined);
    assert.equal(mount(globeElement), node);
});

test('a capture snapshots the current frame credit list and paints its text and logos', async () => {
    const source = readFileSync(new URL('assets/js/warzone-capture-shot.js', sourceRoot), 'utf8');
    const credit = (textContent, images = []) => ({ textContent, querySelectorAll: () => images });
    const logo = { src: 'https://example.test/provider.png', alt: 'Native provider logo' };
    let frameCredits = [credit('Previous provider')];
    let onFrame;
    const drawn = [], glyphs = [];
    const canvas = { width: 800, height: 400, getContext: () => ctx };
    const ctx = {
        canvas, save() {}, restore() {}, fillRect() {},
        drawImage(image) { drawn.push(image); },
        fillText(value) { glyphs.push(value); },
        measureText(value) { return { width: value.length * 7 }; },
    };
    const scene = {
        canvas: { width: 800, height: 400 }, requestRender() {},
        postRender: { addEventListener(callback) { onFrame = callback; return () => {}; } },
    };
    const api = runInNewContext(`${source.replace(/\bexport /g, '')}\n({ copyNextSceneFrame, paintMapCaptureCredits })`, {
        document: { createElement: () => canvas, getElementById: () => ({ querySelectorAll: () => frameCredits }) },
        window: { clearTimeout, setTimeout }, queueMicrotask,
        Image: class {
            naturalHeight = 18;
            naturalWidth = 40;
            set src(value) { this.url = value; this.onload(); }
        },
    });
    const pending = api.copyNextSceneFrame({ scene });
    onFrame();
    frameCredits = [credit('Current Imagery'), credit('Terrain Contributors'), credit('', [logo]), credit('Current Imagery')];
    const frame = await pending;
    frameCredits = [credit('Subsequent provider')];
    await api.paintMapCaptureCredits(ctx, frame);
    assert.deepEqual(glyphs.filter(text => text !== '·'), ['Current', 'Imagery', 'Terrain', 'Contributors']);
    assert.equal(drawn[0], scene.canvas);
    assert.equal(drawn[1].url, logo.src);
});

test("capture bakes overlapping focus icon masks once at the framebuffer scale", async () => {
    const source = readFileSync(new URL("assets/js/warzone-capture-shot.js", sourceRoot), "utf8");
    const draws = [];
    const assigns = [];
    const images = [];
    const style = { width: "20px", height: "16px", maskImage: 'url("https://stratops.space/focus.png")', backgroundColor: "rgb(12, 240, 255)" };
    const originals = Array.from({ length: 2 }, () => ({ getClientRects: () => [{}] }));
    const copies = Array.from({ length: 2 }, () => ({ style: { setProperty: (...args) => assigns.push(args) } }));
    const canvas = {
        toDataURL: () => "data:image/png;base64,aGVsbG8=",
        getContext: () => ({ drawImage: (...args) => draws.push(args), fillRect() {} }),
    };
    const bake = runInNewContext(`${source.replace(/\bexport /g, '')}\nbakeObservationIcons`, {
        window: { getComputedStyle: () => style },
        document: { createElement: () => canvas },
        Image: class {
            naturalWidth = 32;
            naturalHeight = 32;
            set src(value) { images.push(value); this.onload(); }
        },
    });
    await bake({ querySelectorAll: () => originals }, { querySelectorAll: () => copies }, 1.5);
    assert.deepEqual([canvas.width, canvas.height], [30, 24]);
    assert.equal(images.length, 1);
    assert.deepEqual(draws[0].slice(1), [3, 0, 24, 24]);
    assert.equal(assigns.filter(([property, value]) => property === "background" && value.includes("data:image/png")).length, 2);
    assert.equal(assigns.some(([property]) => property === "opacity" || property === "transform"), false);
});
