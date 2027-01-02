import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { classifyEventReplay, readReplayLocationEvidence } from '../../../dev/assets/js/warzone-event-replay-policy.js';
import { CALIBRATION_PREVIEW_ANCHOR, replayPresentationPoint, replayPresentationAttitude } from '../../../dev/assets/js/warzone-replay-geography.js';
import { cleanReportMarkupFragments } from '../../../dev/assets/js/warzone-report-text.js';
import { strikeArcHeight, strikeArcDistance } from '../../../dev/assets/js/warzone-strike-arc-profile.js';
import { createReportedAreaPanel, reportedAreaDetails } from '../../../dev/assets/js/warzone-replay-presentation.js';
import { popupPosition } from '../../../dev/assets/js/warzone-workspace-layout.js';
import { getLocationLevel } from '../../../apps/shared/event-location-policy.js';
import { groundPriority, readRenderPriority } from '../../../dev/assets/js/warzone-render-priority.js';
const { parse } = createRequire(import.meta.url)('@babel/parser');
const event = { id: 'one', weapon_type: 'cruise_missile', occurred_at: '2026-01-01T00:00:00Z', source_url: 'https://example.org/report', lat: 25, lon: 40, location_precision: 'LOCAL' };
const FICTIONAL_DEMO = { lon: -35, lat: 0 };
test('replay evidence preserves city precision and never uses a marker fallback for another report', () => {
    const city = { ...event, location_label: 'Example City, Example Building', metadata: { event_location: { city: 'Example City' } } };
    const first = readReplayLocationEvidence(city);
    const shown = classifyEventReplay({ ...city, ...first, lat: 30, lon: 60 });
    assert.deepEqual(shown.impact, { lat: 25, lon: 40 });
    assert.equal(shown.reportedLocationLabel, 'Example City');
    const fields = Object.fromEntries(reportedAreaDetails(city, shown, { precision: 'LOCAL' }, null, 18000));
    assert.match(fields['Geographic uncertainty'], /Approximate locality/);
    const missing = { ...event, id: 'two', lat: null, lon: null, location_precision: 'UNKNOWN' };
    const second = classifyEventReplay({ ...missing, ...readReplayLocationEvidence(missing), lat: 25, lon: 40 });
    assert.equal(second.impact, null);
    assert.equal(second.reportedLocationLabel, null);
    const regional = { ...event, location_precision: 'REGIONAL', metadata: { event_location: { region: 'South Asia' } } };
    assert.equal(classifyEventReplay(regional).impact, null);
    assert.equal(classifyEventReplay(regional).reportedLocationLabel, 'South Asia');
});
test('replay evidence retains unknown origins and disputed attribution independently', () => {
    const result = classifyEventReplay({ ...event, verification_state: 'DISPUTED' });
    assert.equal(result.kind, 'cruise'); assert.equal(result.available, true); assert.equal(result.verification, 'DISPUTED');
    assert.equal(result.originRegion, null); assert.equal(result.responsibleParty, null);
    assert.match(result.classification, /no verified impact point or flight path/);
});
test('ordinary explosions, artillery, future/undated or unsourced reports do not become aerial replay events', () => {
    for (const patch of [{ weapon_type: 'explosion' }, { weapon_type: 'artillery' }, { occurred_at: null }, { occurred_at: '2100-01-01' }, { source_url: null }, { is_simulation: true }]) assert.equal(classifyEventReplay({ ...event, ...patch }).eligible, false, JSON.stringify(patch));
});
test('reported border and airspace incidents can use the popup area mode without enabling an aerial replay', () => {
    const report = { ...event, weapon_type: null, category: 'recon', title: 'A reported airspace violation near a city' };
    assert.equal(classifyEventReplay(report).eligible, false);
    const illustration = classifyEventReplay(report, Date.now(), { allowIncidentArea: true });
    assert.equal(illustration.kind, 'neutral'); assert.equal(illustration.available, true);
    assert.equal(illustration.reportedOrigin, null);
});
test('area-only reports never gain a flight animation from a generic strike category', () => {
    for (const title of ['Car explosion reported', 'Unknown explosion after an airstrike', 'Reported drone interception', 'Unconfirmed missile strike', 'Reported missile debris incident']) {
        const info = classifyEventReplay({ ...event, weapon_type: 'unknown', category: 'strike', title }, Date.now(), { allowIncidentArea: true });
        assert.equal(info.animationKind, null, title);
    }
});
test('equipment, future plans and technology coverage keep location context without flight playback', () => {
    const examples = [
        'Air force orders new attack drones',
        'Military plans to launch cruise missiles next year',
        'Manufacturer unveils technology for cruise missile strikes',
        'New missile prototype launched in a drill',
        'Cruise missile factory opens in Iran',
    ];
    for (const title of examples) {
        const info = classifyEventReplay({ ...event, category: 'strike', title }, Date.now(), { allowIncidentArea: true });
        assert.equal(info.animationKind, null, title);
        assert.equal(info.available, true, title);
        assert.equal(info.intelligence.incidentType, 'Reported activity', title);
    }
    for (const [title, weapon, kind] of [
        ['Cruise missiles hit a warehouse', 'cruise_missile', 'cruise'],
        ['Attack drones struck a depot', 'drone', 'drone'],
        ['Ballistic missiles hit a depot', 'missile', 'missile'],
    ]) {
        assert.equal(classifyEventReplay({ ...event, title, weapon_type: weapon }).animationKind, kind, title);
    }
    const unrelatedType = { ...event, weapon_type: 'unknown', title: 'Attack drones struck a depot',
        original_source_content: 'The base also manufactures cruise missiles.' };
    assert.notEqual(classifyEventReplay(unrelatedType).animationKind, 'cruise');
});
test('missing, synthetic and regional coordinates yield summaries without guessed positions', () => {
    for (const patch of [{ lat: null }, { lon: undefined }, { location_precision: 'REGIONAL' }, { location_method: 'country_centroid' }, { location_method: 'synthetic' }]) {
        const info = classifyEventReplay({ ...event, ...patch }); assert.equal(info.available, false, JSON.stringify(patch)); assert.equal(info.impact, null);
    }
});
function harness() {
    const source = fs.readFileSync(new URL('../../../dev/assets/js/warzone-event-replay.js', import.meta.url), 'utf8'), ast = parse(source, { sourceType: 'module' });
    const tasks = new Map(), entities = new Set(), listeners = new Set(); let next = 0, reads = 0;
    const css = { '--warzone-replay-model-scale': '2', '--warzone-replay-model-scale-min': '0.1', '--warzone-replay-model-scale-max': '20', '--warzone-replay-model-min-pixel-size': '24', '--warzone-replay-line-color': '#ff0753', '--warzone-replay-animation-duration': '1s', '--warzone-replay-impact-duration': '1ms', '--warzone-replay-demo-pulse-duration-ms': '5000' };
    const observer = { observe() { }, disconnect() { listeners.delete(observer); } };
    const color = { toCssColorString: () => "#000", withAlpha(alpha) { return { alpha, withAlpha: this.withAlpha, toCssColorString: () => `rgba(0,0,0,${alpha})` }; } };
    const context = vm.createContext({
        FICTIONAL_DEMO, strikeArcHeight, strikeArcDistance, createReplayOrientation: () => ({}), CALIBRATION_PREVIEW_ANCHOR, replayPresentationPoint, replayPresentationAttitude, REPLAY_MODELS: { drone: 'Drone-Kamikazi.glb', cruise: 'Missile-Tomahawk.glb', missile: 'Missile-ICBM.glb' }, REPLAY_FIELDS: ['scale', 'scale-min', 'scale-max', 'min-pixel-size', 'heading', 'pitch', 'roll'],
        document: { documentElement: {}, createElement: () => ({ getContext: () => ({ createRadialGradient: () => ({ addColorStop() { } }), fillRect() { }, strokeRect() { }, measureText: text => ({ width: text.length }), scale() { }, beginPath() { }, roundRect() { }, fill() { }, stroke() { }, fillText() { } }) }), addEventListener: (k, f) => listeners.add(f), removeEventListener: (k, f) => listeners.delete(f) }, window: { addEventListener: (k, f) => listeners.add(f), removeEventListener: (k, f) => listeners.delete(f) },
        MutationObserver: function () { listeners.add(observer); return observer; }, getComputedStyle: () => { reads++; return { getPropertyValue: k => css[k] || '' }; },
        groundPriority, readRenderPriority,
        registerAnimationTask: (key, callback) => tasks.set(key, callback), unregisterAnimationTask: key => tasks.delete(key),
        Cesium: { BoundingSphere: class { constructor(center, radius) { Object.assign(this, { center, radius }); } }, HeadingPitchRange: class { constructor(heading, pitch, range) { Object.assign(this, { heading, pitch, range }); } }, Cartographic: { fromDegrees: (lon, lat) => ({ lon, lat }), fromCartesian: p => ({ ...p, longitude: p.lon * Math.PI / 180, latitude: p.lat * Math.PI / 180 }) }, CallbackProperty: class { constructor(callback) { this.getValue = callback; } }, Cartesian3: class { constructor(x, y, z) { Object.assign(this, { x, y, z }); } static fromDegrees(lon, lat, height) { return { lon, lat, height }; } static fromRadians(lon, lat, height) { return { lon: lon * 180 / Math.PI, lat: lat * 180 / Math.PI, height }; } }, Cartesian2: class { }, Math: { toRadians: n => n * Math.PI / 180 }, HeadingPitchRoll: class { }, Matrix4: { IDENTITY: {}, multiplyByPoint: (anchor, local) => ({ lon: anchor.lon + local.x / 111000, lat: anchor.lat + local.y / 111000, height: anchor.height + local.z }) }, Transforms: { eastNorthUpToFixedFrame: p => p, headingPitchRollQuaternion: (p, h) => ({ p, h }) }, Color: { WHITE: color, fromCssColorString: () => color } }
    });
    context.Cesium.ImageMaterialProperty = class { constructor(settings) { Object.assign(this, settings); } };
    context.Cesium.PolylineGlowMaterialProperty = class { constructor(settings) { Object.assign(this, settings); } };
    const materials = new Map();
    context.Cesium.Event = class { };
    context.Cesium.ClassificationType = { TERRAIN: 'terrain' };
    context.Cesium.Material = { _materialCache: { getMaterial: type => materials.get(type), addMaterial: (type, value) => materials.set(type, value) } };
    const surfaceSource = fs.readFileSync(new URL('../../../dev/assets/js/warzone-impact-surface.js', import.meta.url), 'utf8');
    vm.runInContext(surfaceSource.slice(surfaceSource.indexOf('export function')).replace('export ', ''), context);
    for (const name of ['createReplayTrailMaterial', 'createReportedAreaMaterial', 'createReportedAreaLabel', 'readReplayStyle', 'replayRegionCenter', 'isWithinReplayRegion', 'createEventReplay']) { const n = ast.program.body.map(node => node.declaration || node).find(node => node.id?.name === name); vm.runInContext(source.slice(n.start, n.end), context); }
    const viewer = { scene: { requestRender() { } }, entities: { add: e => { e.number = ++next; entities.add(e); return e; }, remove: e => entities.delete(e) } };
    const replay = context.createEventReplay(viewer, 'test'); return { replay, viewer, tasks, entities, listeners, css, isWithinReplayRegion: context.isWithinReplayRegion, createImpactSurface: context.createImpactSurface, reads: () => reads, tick: now => { for (const cb of [...tasks.values()]) cb(now); } };
}
test('pause/resume/seek and property edits retain the same visible model and exact progress', () => {
    const h = harness(); h.replay.load('drone', null, { preview: true }); h.replay.play(); h.tick(100); h.tick(200); h.replay.pause();
    const before = h.replay.getState().progress, model = [...h.entities][0], count = h.entities.size;
    h.tick(10000); assert.equal(h.replay.getState().progress, before);
    h.replay.configure({ 'drone-model-scale': 7, 'drone-model-heading': 45 }); assert.equal(model.model.scale, 7); assert.equal(h.entities.size, count);
    h.replay.play(); h.tick(20000); assert.equal(h.replay.getState().progress, before); h.tick(20100); assert.ok(h.replay.getState().progress > before);
    h.replay.pause(); h.replay.seek(0.6); assert.equal(h.replay.getState().progress, 0.6); assert.equal([...h.entities][0], model);
    h.replay.stop(); assert.equal(h.replay.getState().progress, 0); assert.equal(h.tasks.size, 0); h.replay.dispose(); assert.equal(h.entities.size, 0); assert.equal(h.listeners.size, 0);
});
test('historical illustrations create no path, duplicate starts reuse one scheduler task and CSS is not read per frame', () => {
    const h = harness(); h.replay.load('cruise', { lon: 40, lat: 25 }); assert.equal(h.entities.size, 2); assert.ok([...h.entities].every(e => !e.polyline));
    h.replay.play(); h.replay.play(); assert.equal(h.tasks.size, 1); const reads = h.reads(); for (let i = 0; i < 30; i++)h.tick(i * 100); assert.equal(h.reads(), reads); assert.equal(h.tasks.size, 0);
    h.replay.load('drone', null, { preview: true }); assert.equal(h.entities.size, 3); h.replay.clear(); assert.equal(h.entities.size, 0);
});
test('all existing responsive roots contain the complete replay controls', () => {
    const css = createRequire(import.meta.url)('postcss').parse(fs.readFileSync(new URL('../../../dev/assets/css/root.css', import.meta.url), 'utf8')); let count = 0;
    const inherited = new Set(css.nodes.filter(n => n.selector === ':root').flatMap(n => n.nodes.map(d => d.prop)));
    css.walkAtRules('media', m => {
        count++; const root = m.nodes.find(n => n.selector === ':root'), available = new Set([...inherited, ...root.nodes.map(n => n.prop)]);
        for (const field of ['animation-duration', 'impact-duration', 'camera-distance', 'impact-camera-distance', 'post-camera-transition-duration', 'auto-camera-restore']) assert.ok(available.has('--warzone-replay-' + field));
    }); assert.equal(count, 5);
});
test('production impact-ring factory is reused and all its entities are owned and cleaned', () => {
    const h = harness(); let calls = 0;
    h.viewer.__warzone = { createReplayImpactRings(lon, lat, radius) { calls++; assert.equal(lon, 40); assert.equal(lat, 25); return [0, 1, 2].map(() => h.viewer.entities.add({ ellipse: h.createImpactSurface(radius) })); } };
    h.replay.load('cruise', { lon: 40, lat: 25 }); assert.equal(calls, 1); assert.equal(h.entities.size, 4);
    h.replay.seek(0.5);
    assert.equal([...h.entities].filter(e => e.ellipse?.material.getValue().opacity > 0).length, 3);
    assert.ok([...h.entities].every(e => !e.billboard));
    h.replay.clear(); assert.equal(h.entities.size, 0);
});
test('stationary impact playback shows the chosen model and pulse without building a route', () => {
    const h = harness();
    const point = { lon: 40, lat: 25 };
    h.replay.load('cruise', point, { effect: 'illustrative-impact', managed: true,
        illustrationModel: 'Missile-Tomahawk.glb', origin: { lon: 10, lat: 20 } });
    const model = [...h.entities].find(entity => entity.model);
    assert.match(model.model.uri, /Missile-Tomahawk\.glb$/);
    for (const progress of [0, 0.5, 1]) {
        h.replay.seek(progress);
        assert.equal(model.position.lat, point.lat);
        assert.equal(model.position.lon, point.lon);
        assert.ok([...h.entities].every(entity => !entity.polyline));
    }
    assert.ok([...h.entities].some(entity => entity.ellipse?.material));
    h.replay.dispose();
    assert.equal(h.entities.size, 0);
});
test('Kuwait interception text retains its context without offering a strike animation', () => {
    const report = { ...event, weapon_type: 'unknown', category: 'strike', title: '2 Italians killed after Iranian suicide drones intercepted in Kuwait', summary: 'KPC headquarters hit by an Iranian unmanned aerial vehicle attack in Kuwait City.' };
    const info = classifyEventReplay(report);
    assert.equal(info.eligible, true); assert.equal(info.animationKind, null); assert.equal(info.illustrativeCountry.country, 'IR');
    assert.equal(info.originRegion, null); assert.equal(info.responsibleParty, null); assert.equal(info.reportedOrigin, null); assert.match(info.classification, /no verified impact point or flight path/);
    const unknown = classifyEventReplay({ ...report, title: 'Drone intercepted in Kuwait', summary: 'A drone hit a building in Kuwait.' });
    assert.equal(unknown.illustrativeCountry, null);
    const missile = classifyEventReplay({ ...report, title: 'Iranian missile hit in Kuwait', summary: '' });
    assert.equal(missile.animationKind, 'missile'); assert.equal(missile.illustrativeCountry.country, 'IR');
});
test('a labelled country-centre arc starts at its illustrative anchor and ends on the selected event with an attached trail', () => {
    const h = harness(), origin = { lon: 54.931495, lat: 32.166225 }, impact = { lon: 47.98, lat: 29.37 };
    h.replay.load('drone', impact, { origin });
    const model = [...h.entities].find(e => e.model), line = [...h.entities].find(e => e.polyline);
    assert.ok(line); assert.ok(Math.abs(model.position.lon - origin.lon) < 1e-9); assert.equal(model.position.lat, origin.lat);
    assert.match(model.label.text, /UNKNOWN/);
    h.replay.seek(0.5); assert.ok(model.position.height > 0); assert.deepEqual(line.polyline.positions.getValue().at(-1), model.position);
    h.replay.seek(1); assert.ok(Math.abs(model.position.lon - impact.lon) < 1e-9); assert.equal(model.position.lat, impact.lat);
    h.replay.clear(); assert.equal(h.entities.size, 0);
});
test('all calibration grid slots and synthetic strike positions are inland Saudi Arabia', () => {
    const world = JSON.parse(fs.readFileSync(new URL('../../../dev/assets/data/ne_110m_admin_0_countries.geojson', import.meta.url), 'utf8'));
    const country = world.features.find(f => f.properties.ADM0_A3 === 'SAU');
    function inRing(lon, lat, ring) {
        let inside = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
        } return inside;
    }
    const polygons = country.geometry.type === 'Polygon' ? [country.geometry.coordinates] : country.geometry.coordinates;
    const inland = (lon, lat) => polygons.some(rings => inRing(lon, lat, rings[0]) && !rings.slice(1).some(r => inRing(lon, lat, r)));
    for (let i = 0; i < 64; i++)assert.equal(inland(CALIBRATION_PREVIEW_ANCHOR.lon + (i % 8) * .012, CALIBRATION_PREVIEW_ANCHOR.lat + Math.floor(i / 8) * .012), true);
    for (let i = 0; i <= 80; i++) { const p = replayPresentationPoint(CALIBRATION_PREVIEW_ANCHOR, { lon: CALIBRATION_PREVIEW_ANCHOR.lon + .2, lat: CALIBRATION_PREVIEW_ANCHOR.lat }, i / 80); assert.equal(inland(p.lon, p.lat), true); }
});
test('public actions use the existing viewer and only frame playback inside the active region', () => {
    class Element {
        constructor() { this.children = []; this.events = {}; this.hidden = false; }
        append(...items) { this.children.push(...items); }
        setAttribute(key, value) { this[key] = value; }
        addEventListener(key, callback) { this.events[key] = callback; }
        cloneNode() { return new Element(); }
        querySelector(key) { return (this.selectors ||= {})[key] ||= new Element(); }
        remove() { }
    }
    const source = fs.readFileSync(new URL('../../../dev/assets/js/warzone-event-replay.js', import.meta.url), 'utf8');
    const ast = parse(source, { sourceType: 'module' }), node = ast.program.body.find(n => n.declaration?.id?.name === 'mountEventReplayAction').declaration;
    const loads = [], order = [], panels = [], illustrations = [];
    let replayState, placement, untracked = 0;
    let region = { id: 'external', bounds: { minLat: 0, maxLat: 10, minLon: 0, maxLon: 10 } };
    const focused = [];
    const focusModes = [];
    const viewer = { trackedEntity: { id: 'live-aircraft' }, __warzone: { setEventPresentationFocus: (id, options) => { focused.push(id); focusModes.push(options?.reportedArea === true); } } };
    const body = new Element();
    const context = vm.createContext({
        FICTIONAL_DEMO, classifyEventReplay, getLocationLevel, getReportedAreaBounds: () => null, reportedAreaRadius: () => 18000, readEventLocation: event => event.metadata?.event_location || {}, isUnsafeLocationMethod: () => false, REGIONS: [],
        isRegionTransitionInFlight: () => false, getActiveRegion: () => region, onRegionChange: () => () => { }, controls: new WeakMap(), playGeneration: 0, activeEventId: '', historical: null, playbackNotice: null, replayReportCard: null, unsubscribeAreaRegion: null, unsubscribeAreaPosition: null,
        document: { body, createElement: () => new Element(), createTextNode: text => ({ textContent: text }),
            getElementById: () => ({ content: { firstElementChild: new Element() } }), dispatchEvent() { } }, CustomEvent: class { }, finishHistoricalReplay() { context.activeEventId = ''; }, window: { __warzoneViewer: viewer },
        getAssetFocusController: () => ({ getState: () => ({ assetId: '' }) }), mountReplayInformation() { },
        REPLAY_MODELS: { drone: 'Drone-Kamikazi.glb' }, replayRegionCenter: () => null, currentReplayStage: () => null, isWithinReplayRegion: (point, region) => point.lat >= region.bounds.minLat && point.lat <= region.bounds.maxLat, readReplayStyle: () => ({ areaRadius: 18000 }),
        createReplayReportContext: () => new Element(),
        stopIllustration: null, highlightIllustrationReportedArea: () => () => {},
        playGlobeIllustration: (activeViewer, kind) => { assert.equal(activeViewer, viewer); illustrations.push(kind); return () => {}; },
        createReportedAreaPanel: options => { panels.push(options); return new Element(); },
        trackReportedAreaPanel: (trackedViewer, widget, position, options) => { assert.equal(trackedViewer, viewer); assert.equal(typeof position === 'function' ? position() : position, 'area anchor'); placement = options?.placement; return () => { untracked++; }; },
        createEventReplay: actualViewer => {
            assert.equal(actualViewer, viewer); return {
                load: (...args) => loads.push(args), getPosition: () => 'area anchor', subscribe(callback) { replayState = callback; }, frame() { order.push('frame'); }, play() { order.push('play'); }
            };
        }
    });
    vm.runInContext(source.slice(node.start, node.end), context);
    const report = { ...event, id: 'kuwait-selected', weapon_type: 'unknown', category: 'strike', title: 'Reported drone strike', lat: 29.37, lon: 47.98 };
    const explosion = { ...report, id: 'unknown-explosion', title: 'Three people injured in a car explosion', summary: 'The cause of the blast is unknown.' };
    const areaOnly = context.mountEventReplayAction(new Element(), explosion);
    assert.equal(areaOnly, null);
    assert.equal(context.mountEventReplayAction(new Element(), explosion, { compact: true }), undefined);
    assert.equal(loads.length, 0);
    const row = context.mountEventReplayAction(new Element(), report);
    assert.equal(row, null);
    assert.equal(loads.length, 0);
    region = { id: 'authorized', bounds: { minLat: 12, maxLat: 42, minLon: 28, maxLon: 65 } };
    const action = context.mountEventReplayAction(new Element(), report);
    assert.equal(action.children[0].children[0].className, 'stratops-ico-next-1');
    action.children[0].events.click();
    assert.equal(loads.length, 0, 'asset focus protects the operational camera');
    viewer.trackedEntity = null;
    const authorizedRegion = region;
    region = { id: 'external', bounds: { minLat: 0, maxLat: 10, minLon: 0, maxLon: 10 } };
    action.children[1].events.click();
    assert.equal(loads.length, 0, 'out-of-region area never mounts or moves the operational camera');
    region = authorizedRegion;
    action.children[1].events.click();
    assert.deepEqual({ ...loads[0][1] }, { lon: 47.98, lat: 29.37 });
    assert.equal(loads[0][2].effect, 'reported-area');
    assert.deepEqual(focused, [report.id]);
    assert.deepEqual(order, ['frame', 'play']);
    panels[0].onClose();
    action.children[0].events.click();
    assert.deepEqual(focused, [report.id, report.id]);
    assert.deepEqual(focusModes, [true, false]);
    assert.equal(loads[1][0], 'drone');
    assert.deepEqual({ ...loads[1][1] }, { lon: 47.98, lat: 29.37 });
    assert.deepEqual({ ...loads[1][2] }, { effect: 'illustrative-impact', managed: true, illustrationModel: 'Drone-MQ9.glb' });
    assert.deepEqual(order.slice(-2), ['frame', 'play']);
    const [notice, card] = body.children.slice(-2);
    assert.match(notice.querySelector('.wz-widget-title').textContent, /illustrative drone strike.*no verified impact point or flight path/i);
    assert.equal(card.hidden, true);
    replayState({ completionVisible: true });
    const beforeHide = untracked;
    assert.equal(card.hidden, false);
    assert.equal(placement, 'above-right');
    replayState({ completionVisible: false });
    assert.equal(card.hidden, true);
    assert.equal(untracked, beforeHide + 1);
    context.finishHistoricalReplay(report.id);
    const second = context.mountEventReplayAction(new Element(), { ...report, id: 'second', lat: 31, lon: 44 });
    second.children[1].events.click();
    assert.equal(panels[1].info.id, 'second');
    assert.deepEqual({ ...loads[2][1] }, { lat: 31, lon: 44 });
    panels[1].onClose();
    const missing = context.mountEventReplayAction(new Element(), { ...report, id: 'missing', lat: null, lon: null });
    assert.equal(missing.children[0].children[1].textContent, 'Play illustration');
    missing.children[0].events.click();
    assert.deepEqual(illustrations, ['drone']);
    assert.equal(loads.length, 3);
});
test('report text cannot override a specific structured weapon or infer launch country from a destination/manufacturer', () => {
    assert.equal(classifyEventReplay({ ...event, title: 'Iranian suicide drones intercepted in Kuwait' }).kind, 'cruise');
    for (const title of ['Missile hit in Kuwait', 'Iranian-made drones struck a building', 'Cruise missile factory opens in Iran']) {
        const info = classifyEventReplay({ ...event, title, weapon_type: 'unknown', category: 'news' });
        assert.equal(info.illustrativeCountry, null, title);
    }
});
test('cinematic framing leaves room for camera movement at region edges, including the antimeridian', () => {
    const h = harness();
    const region = { id: 'fixture', bounds: { minLon: 170, maxLon: -170, minLat: 20, maxLat: 45 } };
    assert.equal(h.isWithinReplayRegion({ lon: 179, lat: 30 }, region, 6000), true);
    assert.equal(h.isWithinReplayRegion({ lon: -179, lat: 30 }, region, 6000), true);
    assert.equal(h.isWithinReplayRegion({ lon: 170.001, lat: 30 }, region), true);
    assert.equal(h.isWithinReplayRegion({ lon: 170.001, lat: 30 }, region, 6000), false);
    assert.equal(h.isWithinReplayRegion({ lon: -169, lat: 30 }, region, 6000), false);
    h.replay.dispose();
});
test('orphaned source/style fragments are removed without removing the report caption', () => {
    const text = cleanReportMarkupFragments('src " view of damage after Kuwait Petroleum Corporation was hit by an Iranian UAV attack. Stringer - Anadolu Agency " style "margin-bottom: 15px;" 0 "float:left"');
    assert.match(text, /Kuwait Petroleum/); assert.doesNotMatch(text, /\bsrc\b|\bstyle\b|margin-bottom|float:left/);
});
test('repeated strike playback keeps the trail behind the model and starts impact only after arrival', () => {
    const h = harness(); h.replay.load('drone', null, { preview: true });
    const model = [...h.entities].find(e => e.model), line = [...h.entities].find(e => e.polyline), ring = [...h.entities].find(e => e.ellipse);
    for (let i = 0; i < 6; i++) {
        h.replay.restart(); h.tick(100); h.tick(200); assert.equal(h.tasks.size, 1);
        h.replay.seek(.3); assert.equal(ring.show, false); assert.equal(model.label.show, false);
        assert.equal(line.polyline.positions.getValue().at(-1), model.position); assert.ok(line.polyline.positions.getValue().length < 81);
        h.replay.seek(.9999); assert.equal(ring.show, true); h.replay.stop(); assert.equal(h.tasks.size, 0); assert.equal(model.show, true);
    }
});
test('path attitude follows ascent and descent while trail positions remain dynamic', () => {
    const start = { lon: 45.9, lat: 24.15 }, end = { lon: 46.1, lat: 24.15 };
    assert.ok(replayPresentationAttitude(start, end, .2, 2000).pitch > 0);
    assert.ok(replayPresentationAttitude(start, end, .8, 2000).pitch < 0);
    assert.ok(Math.abs(replayPresentationAttitude(start, end, .5).heading - 90) < .01);
    const h = harness(); h.replay.load('drone', null, { preview: true });
    const line = [...h.entities].find(e => e.polyline), property = line.polyline.positions;
    h.replay.seek(.2); const before = property.getValue().length; h.replay.seek(.4);
    assert.equal(line.polyline.positions, property); assert.ok(property.getValue().length > before);
});
test('replay camera follows above the model, retains user offset changes, and releases on clear', () => {
    const h = harness(), targets = [], frames = []; let released = 0;
    let zoomOffset = { z: 900 };
    h.viewer.camera = {
        position: { clone: () => ({ ...zoomOffset }) }, positionWC: { clone: () => ({}) }, directionWC: { clone: () => ({}) }, upWC: { clone: () => ({}) },
        lookAt: (p, offset) => targets.push({ p, offset }), lookAtTransform: (p, offset) => frames.push({ p, offset }), setView: () => released++
    };
    h.replay.load('drone', null, { preview: true }); h.replay.frame();
    assert.equal(targets.length, 1); assert.ok(targets[0].offset.z >= 2000 * .3048 && targets[0].offset.z <= 4000 * .3048);
    assert.ok(targets[0].offset.x < 0, 'eastbound replay camera is behind the model');
    assert.ok(targets[0].offset.y < 0, 'eastbound replay camera is to the model right');
    h.replay.seek(.4); zoomOffset = { z: 1500 }; h.replay.seek(1); assert.equal(targets.length, 1); assert.ok(frames.length >= 2);
    assert.equal(frames.at(-1).offset.z, 1500);
    assert.ok(Math.abs(frames.at(-1).p.lon - (CALIBRATION_PREVIEW_ANCHOR.lon + .2)) < 1e-9);
    h.replay.clear(); assert.equal(released, 1);
});

test('strike chase framing stays rear-right for every compass direction and respects CSS distances', () => {
    for (const [lon, lat] of [[40, 26], [41, 25], [40, 24], [39, 25]]) {
        const h = harness(); let offset;
        h.css['--warzone-replay-camera-back-multiplier'] = '3';
        h.css['--warzone-replay-camera-right-multiplier'] = '1.5';
        h.viewer.camera = { lookAt: (p, value) => { offset = value; } };
        h.replay.load('cruise', { lon, lat }, { origin: { lon: 40, lat: 25 } }); h.replay.frame();
        const heading = replayPresentationAttitude({ lon: 40, lat: 25 }, { lon, lat }, 0).heading * Math.PI / 180;
        const forward = offset.x * Math.sin(heading) + offset.y * Math.cos(heading);
        const right = offset.x * Math.cos(heading) - offset.y * Math.sin(heading);
        assert.ok(Math.abs(forward + offset.z * 3) < 1e-6);
        assert.ok(Math.abs(right - offset.z * 1.5) < 1e-6);
        assert.ok(Math.atan2(offset.z, Math.hypot(offset.x, offset.y)) < Math.PI / 6, 'shallow chase angle');
    }
});
test('launch trail fades in and impact material animates on a fixed terrain surface', () => {
    const h = harness(); h.css['--warzone-replay-impact-duration'] = '1000ms';
    h.viewer.__warzone = {
        createReplayImpactRings(lon, lat, radius) {
            return [0, 1, 2].map(() => h.viewer.entities.add({ position: { lon, lat }, ellipse: h.createImpactSurface(radius) }));
        }
    };
    h.replay.load('drone', null, { preview: true }); const line = [...h.entities].find(e => e.id?.endsWith(':line'));
    assert.equal(line.polyline.material.alpha, 0); h.replay.seek(.1); assert.ok(line.polyline.material.alpha > 0 && line.polyline.material.alpha < 1);
    const ring = [...h.entities].find(e => e.ellipse);
    const { material, semiMajorAxis } = ring.ellipse;
    assert.equal(ring.ellipse.classificationType, 'terrain');
    assert.equal(ring.ellipse.height, undefined);
    h.replay.seek(.6);
    assert.equal(ring.show, true);
    const before = material.getValue();
    assert.ok(before.opacity > 0);
    h.replay.seek(.7);
    assert.notEqual(material.getValue().radius, before.radius);
    assert.equal(ring.ellipse.semiMajorAxis, semiMajorAxis);
    assert.equal(ring.ellipse.material, material);
});

test('GPU model readiness holds the flight clock and arrival still plays after the model hides', () => {
    const h = harness(); h.replay.load('missile', null, { preview: true }); const model = [...h.entities].find(e => e.model), primitive = { id: model, ready: false };
    h.viewer.scene.primitives = { length: 1, get: () => primitive }; h.replay.play(); h.tick(100); h.tick(20000); assert.equal(h.replay.getState().progress, 0);
    primitive.ready = true; h.tick(20100); h.tick(20200); assert.ok(h.replay.getState().progress > 0); assert.ok(h.replay.getState().progress < .2);
    h.replay.seek(.9999); h.viewer.scene.primitives.length = 0; h.tick(20300); h.tick(20400); assert.equal(h.replay.getState().playing, false); assert.equal(h.entities.size, 0);
    h.replay.play(); assert.equal(h.entities.size, 3); assert.equal(h.replay.getState().progress, 0); h.replay.dispose();
});

test('impact-only camera uses effect bounds and smoothly restores terrain-relative altitude', () => {
    const h = harness(), flights = [], returns = []; h.viewer.scene.globe = { getHeight: () => 400 };
    h.viewer.camera = { heading: .2, cancelFlight() { }, flyToBoundingSphere: (sphere, options) => flights.push({ sphere, options }), flyTo: options => returns.push(options) };
    h.replay.load('neutral', { lon: 40, lat: 25 }); h.replay.frame(); assert.equal(flights.length, 1); assert.ok(flights[0].options.offset.range >= 7500); assert.ok(flights[0].options.duration > 0);
    flights[0].options.complete(); h.replay.play(); for (let i = 1; i < 30; i++)h.tick(i * 100); assert.equal(returns.length, 1); assert.equal(returns[0].destination.height, 400 + 2500 * .3048); assert.ok(returns[0].duration > 0); assert.equal(h.entities.size, 0);
});

test('hiding a demonstration model does not hold its trail clock waiting for an invisible primitive', () => {
    const h = harness(); h.replay.load('cruise', null, { preview: true }); h.viewer.scene.primitives = { length: 0, get() { } }; h.replay.presentation({ model: false }); h.replay.play(); h.tick(100); h.tick(200); assert.ok(h.replay.getState().progress > 0); h.replay.dispose();
});

test('unknown-origin historical playback remains impact-only without an invented model route', () => { const h = harness(); h.replay.load('neutral', { lon: 32.62, lat: 46.64 }); assert.ok([...h.entities].every(e => !e.polyline)); h.replay.seek(.5); assert.ok([...h.entities].find(e => e.ellipse).show); h.replay.dispose(); });

function cameraHarness(h) {
    const flights = [], returns = [], following = [];
    const snapshot = { destination: { x: 7000000, y: 200, z: 300 }, direction: { x: -1, y: 0, z: 0 }, up: { x: 0, y: 0, z: 1 } };
    const vector = value => ({ ...value, clone: () => ({ ...value }) });
    h.viewer.camera = {
        positionWC: vector(snapshot.destination), directionWC: vector(snapshot.direction), upWC: vector(snapshot.up), position: vector({ x: 1000, y: -2000, z: 1000 }),
        heading: 0, cancelFlight() { }, setView() { }, lookAt() { }, lookAtTransform: (...args) => following.push(args),
        flyToBoundingSphere: (sphere, options) => flights.push({ sphere, options }), flyTo: options => returns.push(options)
    };
    return { flights, returns, snapshot, following };
}

test('demonstration completion restores the configured terrain-relative altitude once and stale framing cannot run afterward', () => {
    const h = harness(), c = cameraHarness(h), clock = { shouldAnimate: false, multiplier: 1 }; h.viewer.clock = clock;
    let complete = 0; h.replay.subscribe(s => { if (s.completed) complete++; });
    h.replay.load('drone', null, { preview: true }); h.replay.frame(); const delayed = c.flights[0].options.complete;
    h.replay.play(); h.tick(100); h.tick(200); assert.equal(h.replay.getState().progress, 0); delayed(); h.tick(300); h.replay.seek(.9999); h.tick(400); h.tick(500);
    assert.equal(complete, 1); assert.equal(c.returns.length, 1); assert.equal(c.returns[0].destination.height, 762);
    assert.ok(c.returns[0].duration > 0);
    const before = c.following.length; delayed(); h.replay.frame(); h.replay.restoreCamera(); assert.equal(c.following.length, before); assert.equal(c.flights.length, 2, 'initial and arrival only'); assert.equal(c.returns.length, 1);
    assert.equal(h.tasks.size, 0); assert.equal(h.entities.size, 0); assert.equal(h.viewer.clock, clock); assert.deepEqual(clock, { shouldAnimate: false, multiplier: 1 }); h.replay.dispose();
});

test('reported interceptions keep a location indicator without a model, trajectory or ground impact', () => {
    const h = harness(); let impacts = 0; h.viewer.__warzone = { createReplayImpactRings() { impacts++; return []; } };
    h.replay.configure({ 'impact-duration': 1000 }); h.replay.load('neutral', { lon: 40, lat: 25 }, { effect: 'reported-location', label: 'Reported drone interception' });
    assert.equal(impacts, 0); assert.equal(h.entities.size, 1); const marker = [...h.entities][0];
    assert.ok(marker.show); assert.ok(marker.label.show); assert.match(marker.label.text, /drone interception/); assert.match(marker.label.text, /altitude unknown/);
    assert.equal(marker.model, undefined); assert.equal(marker.ellipse, undefined); assert.equal(marker.polyline, undefined);
    h.replay.play(); h.tick(100); h.tick(200); assert.ok(marker.show); assert.ok(h.replay.getState().progress < 1);
    for (let i = 3; i < 15; i++)h.tick(i * 100); assert.equal(h.entities.size, 0); assert.equal(h.tasks.size, 0); h.replay.dispose();
});

test('all three demonstration types play their full flight before impact and survive pause and background suspension', () => {
    for (const kind of ['drone', 'cruise', 'missile']) {
        const h = harness(); h.css['--warzone-replay-impact-duration'] = '1000ms'; h.replay.load(kind, null, { preview: true });
        const model = [...h.entities].find(e => e.model), ring = [...h.entities].find(e => e.ellipse);
        h.viewer.scene.primitives = { length: 1, get: () => ({ id: model, ready: true }) }; h.replay.play(); h.tick(100); h.tick(200);
        assert.ok(model.show); assert.equal(ring.show, false); const before = h.replay.getState().progress;
        h.replay.pause(); h.tick(100000); assert.equal(h.replay.getState().progress, before); h.replay.play(); h.tick(100100); assert.equal(h.replay.getState().progress, before);
        for (let i = 1; i < 8; i++)h.tick(100100 + i * 100); assert.ok(model.show); assert.equal(ring.show, false);
        [...h.listeners].find(fn => fn.name === 'visibility')(); h.tick(9999999); assert.ok(model.show, 'resume does not jump to impact');
        for (let i = 1; i < 15; i++)h.tick(9999999 + i * 100); assert.equal(h.entities.size, 0); assert.equal(h.tasks.size, 0);
        h.replay.play(); assert.equal(h.entities.size, 3); h.replay.dispose(); assert.equal(h.entities.size, 0);
    }
});

test('location framing retains the existing regional altitude instead of diving into a point', () => {
    const h = harness(), c = cameraHarness(h); h.viewer.camera.positionCartographic = { height: 250000 };
    h.replay.load('neutral', { lon: 40, lat: 25 }, { effect: 'reported-location', label: 'Reported drone interception' }); h.replay.frame();
    assert.ok(c.flights[0].options.offset.range >= 250000); h.replay.restoreCamera(); assert.deepEqual(c.returns[0].destination, c.snapshot.destination); h.replay.dispose();
});

test('public regional pulse animates, restores its previous view, and removes its temporary geometry', () => {
    const h = harness(), c = cameraHarness(h);
    h.replay.load('neutral', { lon: 40, lat: 25 }, { effect: 'reported-area', label: 'Reported drone interception' });
    const [area] = h.entities;
    assert.equal(h.entities.size, 1); assert.equal(area.point.pixelSize, 5); assert.equal(area.model, undefined); assert.equal(area.polyline, undefined);
    assert.ok(area.billboard.image);
    h.replay.frame(); assert.ok(c.flights[0].options.offset.range >= 90000);
    c.flights[0].options.complete(); h.replay.play(); h.tick(100); const initial = area.ellipse.material.color.alpha;
    for (let i = 2; i <= 13; i++)h.tick(i * 100); assert.ok(area.ellipse.material.color.alpha > initial);
    for (let i = 14; i <= 26; i++)h.tick(i * 100);
    assert.equal(h.entities.size, 1); assert.equal(c.returns.length, 0);
    for (let i = 27; i <= 67; i++)h.tick(i * 100);
    assert.equal(h.entities.size, 0); assert.equal(h.tasks.size, 0); assert.equal(c.returns.length, 1); assert.deepEqual(c.returns[0].destination, c.snapshot.destination);
});

test('Reported Area uses circular local, regional and compact country indicators', () => {
    const source = fs.readFileSync(new URL('../../../dev/assets/js/warzone-event-replay.js', import.meta.url), 'utf8');
    const node = parse(source, { sourceType: 'module' }).program.body.find(item => item.id?.name === 'reportedAreaRadius');
    const size = vm.runInNewContext(`${source.slice(node.start, node.end)}; reportedAreaRadius`);
    const bounds = { minLat: 19, maxLat: 24, minLon: -86, maxLon: -74 };
    const district = size({ method: 'text_district' }, 'city', null, 18000);
    const city = size({}, 'city', null, 18000);
    const administrative = size({}, 'administrative', bounds, 18000);
    const country = size({}, 'country', bounds, 18000);
    assert.ok(district < city && city < administrative);
    assert.ok(country < city);
    assert.ok(size({}, 'country', { ...bounds, maxLat: 19.02 }, 18000) < country);
    const h = harness();
    h.replay.load('neutral', null, { effect: 'reported-area', bounds, areaRadius: country });
    const [area] = h.entities;
    assert.equal(area.rectangle, undefined);
    assert.equal(area.ellipse.semiMajorAxis, country);
    assert.equal(area.ellipse.semiMinorAxis, country);
    h.replay.dispose();
    assert.equal(h.entities.size, 0);
});

test('public fictional playback uses a model, holds the finished view and fades before camera restoration', () => {
    const h = harness(), c = cameraHarness(h);
    h.replay.load('drone', null, { preview: true, managed: true, presentationAnchor: { lon: 40, lat: 25 } });
    const [object, completion, trail] = h.entities;
    assert.match(object.model.uri, /Drone-Kamikazi/);
    assert.ok(Math.abs(object.position.lon - 40) < 0.02);
    assert.match(object.label.text, /FICTIONAL/);
    assert.equal(object.label.show,false);
    assert.equal(completion.billboard,undefined);
    h.replay.frame();
    h.replay.play();
    h.tick(100);
    assert.equal(h.replay.getState().progress, 0);
    c.flights[0].options.complete();
    const start = object.position;
    h.tick(200);
    h.tick(300);
    assert.ok(object.position.lon > start.lon);
    const initialOffset = c.following.at(-1)[1];
    assert.equal(initialOffset.z, 450);
    assert.deepEqual(trail.polyline.positions.getValue().at(-1), object.position);
    for (let i = 4; i <= 43; i++)h.tick(i * 100);
    assert.ok(c.following.some(([, offset]) => offset?.z === 450 &&
        Math.hypot(offset.x - initialOffset.x, offset.y - initialOffset.y) > 300), 'the camera changes its offset as the flyby turns');
    assert.equal(completion.show, false);
    assert.equal(object.show, false);
    assert.equal(trail.show, false);
    const arrivalProgress = h.replay.getState().progress;
    h.tick(4400);
    assert.equal(h.replay.getState().progress, arrivalProgress);
    c.flights[1].options.complete();
    assert.equal(completion.show, true);
    assert.ok(completion.ellipse.material.color.alpha > 0.99);
    for (let i = 45; i <= 129; i++)h.tick(i * 100);
    assert.equal(completion.ellipse.material.color.alpha, 1);
    for (let i = 130; i <= 135; i++)h.tick(i * 100);
    assert.ok(completion.ellipse.material.color.alpha < 1);
    for (let i = 136; i <= 140; i++)h.tick(i * 100);
    assert.equal(h.replay.getState().progress, 1);
    h.replay.restoreCamera();
    h.replay.clear({ keepRecovery: true });
    assert.deepEqual(c.returns[0].destination, c.snapshot.destination);
    assert.equal(h.entities.size, 0);
    assert.equal(h.tasks.size, 0);
});

test('fictional completion keeps its shared terrain anchor after the arrival camera starts', () => {
    const h = harness(), c = cameraHarness(h);
    h.css['--warzone-replay-demo-pulse-duration-ms'] = '8000';
    let terrain = 200;
    h.viewer.scene.globe = { getHeight: () => terrain };
    h.replay.load('missile', null, { preview: true, managed: true, presentationAnchor: { lon: 40, lat: 25 } });
    const [model, circle, trail] = h.entities;
    h.replay.frame();
    c.flights[0].options.complete();
    const progressAt = ms => h.replay.seek(ms / (4000 + 8000 + 3500 + 750));
    progressAt(3950);
    assert.ok(model.model.color.alpha > 0 && model.model.color.alpha < 1);
    assert.ok(trail.polyline.material.color.alpha > 0 && trail.polyline.material.color.alpha < 1);
    terrain = 400;
    progressAt(4001);
    const anchor = h.replay.getCompletionPosition();
    assert.equal(anchor.height, 400);
    assert.ok(Math.abs(anchor.lat - model.position.lat) < 1e-9);
    assert.ok(Math.abs(anchor.lon - model.position.lon) < 1e-9);
    assert.equal(c.flights[1].sphere.center, anchor);
    assert.equal(circle.show, false);
    terrain = 700;
    c.flights[1].options.complete();
    progressAt(5000);
    assert.equal(circle.show, true);
    assert.equal(circle.position, anchor);
    assert.equal(h.replay.getCompletionPosition(), anchor);
    h.replay.dispose();
});

test('each cinematic GLB uses the same local presentation geometry regardless of the report', () => {
    const presentationAnchor = { lon: 40, lat: 25 };
    const h = harness();
    const heightChecks = [];
    h.viewer.scene.globe = { getHeight(point) { heightChecks.push(point); return 500; } };
    let path;
    for (const [kind, asset] of Object.entries({ drone: 'Drone-Kamikazi.glb', cruise: 'Missile-Tomahawk.glb', missile: 'Missile-ICBM.glb' })) {
        h.replay.load(kind, null, { preview: true, managed: true, presentationAnchor });
        const [model, completion, trail] = h.entities;
        assert.ok(model.model.uri.endsWith(asset), kind);
        assert.match(model.label.text, /FICTIONAL/);
        const start = model.position;
        h.replay.seek(0.3);
        const points = trail.polyline.positions.getValue();
        assert.deepEqual(points.at(-1), model.position);
        assert.ok(start.height > 500);
        assert.ok(Math.abs(completion.position.lon - presentationAnchor.lon) < 0.02);
        assert.equal(completion.position.height, 500);
        assert.equal(completion.ellipse.height, undefined, 'decorative ellipse follows the surface');
        assert.equal(trail.polyline.material.getType(), 'StratOpsReplayTrail');
        assert.equal(trail.polyline.material.getValue().glow, 0.12);
        const offsets = points.map(point => point.lon - presentationAnchor.lon);
        if (path) assert.deepEqual(offsets, path);
        path = offsets;
    }
    assert.equal(heightChecks.length, 6);
    assert.deepEqual(heightChecks.filter((_, i) => i % 2 === 0), [presentationAnchor, presentationAnchor, presentationAnchor]);
    h.replay.dispose();
    assert.equal(h.entities.size, 0);
});

test('managed Reported Area keeps breathing without auto-completing until closed', () => {
    const h = harness();
    const states = [];
    h.replay.load('neutral', { lon: 40, lat: 25 }, { effect: 'reported-area', managed: true });
    h.replay.subscribe(state => states.push(state));
    assert.equal([...h.entities][0].billboard, undefined);
    h.replay.play();
    for (let i = 1; i <= 170; i++)h.tick(i * 100);
    assert.ok(states.every(state => !state.completed));
    assert.equal(h.entities.size, 1);
    assert.equal(h.tasks.size, 1);
    h.replay.clear();
    assert.equal(h.entities.size, 0);
    assert.equal(h.tasks.size, 0);
});

test('Reported Area follows its projected globe anchor and hides offscreen', () => {
    const source = fs.readFileSync(new URL('../../../dev/assets/js/warzone-replay-presentation.js', import.meta.url), 'utf8');
    const declaration = parse(source, { sourceType: 'module' }).program.body.find(n => n.declaration?.id?.name === 'trackReportedAreaPanel').declaration;
    let screen = { x: 300, y: 250 }, update, removed = false;
    let workspace = null;
    const position = { id: 'approved-location' };
    const context = vm.createContext({
        popupPosition,
        desktopWorkspace: { getBounds: () => workspace, getPopupObstacles: () => [] },
        Cesium: {
            Cartesian2: class { }, EllipsoidalOccluder: class { isPointVisible() { return true; } },
            SceneTransforms: { worldToWindowCoordinates(_scene, point) { assert.equal(point, position); return screen; } }
        },
        document: { documentElement: { clientWidth: 1000, clientHeight: 700 } },
    });
    vm.runInContext(source.slice(declaration.start, declaration.end), context);
    const widget = { style: {}, offsetWidth: 300, offsetHeight: 400 };
    const viewer = {
        camera: { positionWC: {} }, scene: {
            globe: { ellipsoid: {} }, canvas: { clientWidth: 960, clientHeight: 660, getBoundingClientRect: () => ({ left: 20, top: 20 }) },
            postRender: { addEventListener(fn) { update = fn; return () => { removed = true; }; } }
        }
    };
    const untrack = context.trackReportedAreaPanel(viewer, widget, position);
    assert.equal(widget.style.transform, 'translate3d(336px, 254px, 0)');
    screen = { x: 930, y: 640 }; update();
    assert.equal(widget.style.transform, 'translate3d(634px, 292px, 0)');
    screen = { x: 970, y: 640 }; update();
    assert.equal(widget.style.visibility, 'hidden');
    untrack();
    assert.ok(removed);
    screen = { x: 300, y: 500 };
    widget.offsetHeight = 150;
    const untrackContext = context.trackReportedAreaPanel(viewer, widget, () => position, { placement: 'above-right' });
    assert.equal(widget.style.transform, 'translate3d(392px, 354px, 0)');
    screen = { x: 900, y: 200 }; update();
    assert.equal(widget.style.transform, 'translate3d(548px, 54px, 0)');
    workspace = { left: 24, top: 112, right: 976, bottom: 590 };
    update();
    assert.equal(widget.style.transform, 'translate3d(548px, 112px, 0)');
    untrackContext();
});

test('reported area details distinguish publication and occurrence and label the radius as illustrative', () => {
    const info = { intelligence: { incidentType: 'Reported activity' }, sources: [{ name: 'Fixture publisher' }] };
    const fields = Object.fromEntries(reportedAreaDetails({
        occurredAt: '2026-12-21T08:00:00Z', timestampBasis: 'source_publication',
        locationLabel: 'Fixture locality', confidence: 64
    }, info, { precision: 'LOCAL' }, null, 18000));
    assert.match(fields.Published, /21 Dec 2026.*08:00 UTC/);
    assert.equal(fields['Reported occurrence'], undefined);
    assert.equal(fields.Boundary, '18 km illustrative radius');
    assert.equal(fields['Reported confidence'], '64%');
});

test('Reported Area reuses the widget header and X invokes the close action', () => {
    class Element {
        children = [];
        attributes = {};
        append(...children) { this.children.push(...children); }
        setAttribute(name, value) { this.attributes[name] = value; }
        addEventListener(name, handler) { this[name] = handler; }
    }
    const originalDocument = globalThis.document;
    let closes = 0;
    try {
        globalThis.document = { createElement: () => new Element() };
        const widget = createReportedAreaPanel({
            event: {}, info: { intelligence: { incidentType: 'Fixture report' }, sources: [] },
            geography: { precision: 'LOCAL' }, radius: 18000, onClose: () => { closes++; }
        });
        const [container] = widget.children;
        const [header] = container.children;
        const [close] = header.children[1].children;
        assert.equal(container.className, 'wz-widget-milbase');
        assert.equal(header.className, 'wz-widget-header');
        assert.equal(close.children[0].className, 'stratops-ico-close-1');
        assert.equal(close.attributes['aria-label'], 'Close Reported Area');
        close.click();
        assert.equal(closes, 1);
    } finally {
        globalThis.document = originalDocument;
    }
});

test('historical completion restores selection only after camera settlement', () => {
    const source = fs.readFileSync(new URL('../../../dev/assets/js/warzone-event-replay.js', import.meta.url), 'utf8');
    const calls = [];
    let settle;
    const context = vm.createContext({
        activeEventId: 'incident', playGeneration: 1, playbackNotice: null, unsubscribeAreaRegion: null,
        unsubscribeAreaPosition: () => calls.push('untrack'),
        historical: { restoreCamera(callback) { settle = callback; }, clear() { calls.push('clear'); } },
        document: { dispatchEvent(event) { calls.push(event.detail.id); } },
        CustomEvent: class { constructor(_name, options) { this.detail = options.detail; } },
    });
    vm.runInContext(source.match(/function finishHistoricalReplay\([^]*?\n}/)[0], context);
    context.finishHistoricalReplay('incident');
    assert.deepEqual(calls, ['untrack', 'clear']);
    settle();
    assert.deepEqual(calls, ['untrack', 'clear', 'incident']);
});

test('user camera input or another asset focus yields ownership and prevents a later camera return', () => {
    for (const target of ['canvas', 'focus']) {
        const h = harness(), c = cameraHarness(h); h.viewer.scene.canvas = {};
        h.replay.load('missile', null, { preview: true }); h.replay.frame();
        const yieldCamera = [...h.listeners].find(fn => fn.name === 'yieldCamera'); assert.ok(yieldCamera);
        yieldCamera(target === 'canvas' ? { target: h.viewer.scene.canvas } : { detail: { assetId: 'live-aircraft' } });
        const before = c.flights.length; h.replay.seek(1); h.replay.restoreCamera(); c.flights[0].options.complete();
        assert.equal(c.flights.length, before); assert.equal(c.returns.length, 0); h.replay.clear(); assert.equal(h.tasks.size, 0); h.replay.dispose(); assert.equal(h.listeners.size, 0);
    }
});

test('failed GPU initialization terminates once without playing an impact and can be retried', () => {
    const h = harness(), c = cameraHarness(h); let failures = 0; h.replay.subscribe(state => { if (state.failed) failures++; });
    h.viewer.scene.primitives = { length: 0, get() { } }; h.replay.load('cruise', null, { preview: true }); h.replay.frame(); h.replay.play();
    h.tick(100); h.tick(30100); h.tick(40000); assert.equal(failures, 1); assert.equal(h.entities.size, 0); assert.equal(h.tasks.size, 0); assert.equal(c.returns.length, 1); assert.match(h.replay.getState().error, /initialization/);
    h.replay.play(); const model = [...h.entities].find(e => e.model); h.viewer.scene.primitives = { length: 1, get: () => ({ id: model, ready: true }) };
    h.tick(50000); h.tick(50100); assert.equal(h.replay.getState().error, null); assert.ok(h.replay.getState().progress > 0); h.replay.dispose();
});

test('event popup restoration is independent of arc visibility and cannot reopen a different or dismissed event', () => {
    const source = fs.readFileSync(new URL('../../../dev/assets/js/essential.js', import.meta.url), 'utf8');
    const start = source.indexOf('    let replayPopupDetail=null;'), end = source.indexOf('    document.addEventListener("wz:satellite-imagery-selected"', start);
    assert.ok(start >= 0 && end > start); const handlers = new Map(), classes = new Set(), shown = [];
    const context = vm.createContext({
        activePopupDetail: { id: 'report' }, popup: { classList: { add: c => classes.add(c), remove: c => classes.delete(c) }, addEventListener() { } },
        positionPopupNearMarker: position => shown.push(position), getPopupAnchorScreenPosition: () => ({ x: 20, y: 30 }), document: { addEventListener: (name, fn) => handlers.set(name, fn) }
    });
    vm.runInContext(source.slice(start, end), context);
    handlers.get('wz:strike-playback-start')({ detail: { id: 'report', hidePopup: true } }); assert.ok(classes.has('wz-strike-popup-faded'));
    handlers.get('wz:strike-playback-finish')({ detail: { id: 'report' } }); assert.equal(classes.has('wz-strike-popup-faded'), false); assert.deepEqual(shown, [{ x: 20, y: 30 }]);
    handlers.get('wz:strike-popup-restore')({ detail: { id: 'report' } }); assert.equal(shown.length, 1, 'duplicate arc restoration does not remount the popup');
    handlers.get('wz:strike-playback-start')({ detail: { id: 'report', hidePopup: false } }); assert.equal(classes.has('wz-strike-popup-faded'), false);
    handlers.get('wz:strike-playback-start')({ detail: { id: 'report', hidePopup: true } }); context.activePopupDetail = { id: 'another' };
    handlers.get('wz:strike-playback-finish')({ detail: { id: 'report' } }); assert.equal(shown.length, 1);
    context.activePopupDetail = null; handlers.get('wz:strike-popup-restore')({ detail: { id: 'report' } }); assert.equal(shown.length, 1);
});

test('existing synthetic demonstration GLBs are present and valid binary glTF assets', () => {
    for (const name of ['Drone-Kamikazi.glb', 'Missile-Tomahawk.glb', 'Missile-ICBM.glb']) {
        const bytes = fs.readFileSync(new URL('../../../dev/assets/images/models/air/' + name, import.meta.url));
        assert.equal(bytes.subarray(0, 4).toString(), 'glTF', name); assert.equal(bytes.readUInt32LE(4), 2, name); assert.equal(bytes.readUInt32LE(8), bytes.length, name);
    }
});

test('synthetic completion starts and overlaps three outline waves at 40 percent of visible radius', () => {
    const h = harness();
    h.css['--warzone-replay-demo-pulse-duration-ms'] = '8000';
    h.replay.load('drone', null, {preview:true, managed:true, presentationAnchor:{lon:40,lat:25}});
    const [model, completion] = h.entities;
    const total = 4000 + 8000 + 3500 + 750;
    const at = ms => h.replay.seek(ms / total);
    const material = completion.ellipse.material;
    const radius = completion.ellipse.semiMajorAxis;
    const inverse = x => 0.5 - Math.sin(Math.asin(1 - 2 * x) / 3);
    const revealStart = 850 * inverse(.25);
    const stagger = inverse(.4);
    const wave = (8000 - revealStart) / (1 + 2 * stagger);
    const start = 4000 + revealStart;
    at(3000); assert.equal(completion.show,false); assert.equal(material.waveOpacity0,0); assert.equal(model.label.show,false);
    at(start - 1); assert.equal(material.waveOpacity0,0);
    at(start); assert.ok(Math.abs(material.reveal - .4) < 1e-9);
    at(start + 10); assert.ok(material.waveOpacity0 > 0); assert.ok(material.reveal < 1);
    at(start + stagger * wave); assert.ok(Math.abs(material.waveRadius0 - .4) < 1e-9);
    at(start + stagger * wave + 10); assert.ok(material.waveOpacity0 > 0 && material.waveOpacity1 > 0);
    at(start + 2 * stagger * wave); assert.ok(Math.abs(material.waveRadius1 - .4) < 1e-9);
    at(start + 2 * stagger * wave + 10); assert.ok(material.waveOpacity0 > 0 && material.waveOpacity1 > 0 && material.waveOpacity2 > 0);
    assert.equal(completion.ellipse.semiMajorAxis,radius);
    assert.equal(completion.ellipse.material,material);
    assert.equal(completion.billboard,undefined);
    at(12100); assert.ok([0,1,2,3,4,5].every(i => material['waveOpacity'+i] === 0)); assert.equal(material.color.alpha,1);
    at(15499); assert.equal(material.color.alpha,1); assert.ok([0,1,2,3,4,5].every(i => material['waveOpacity'+i] === 0));
    at(15750); assert.ok(material.color.alpha < 1 && material.color.alpha > 0);
    at(total); assert.ok(material.color.alpha < 1e-9);
    h.replay.clear(); assert.equal(h.entities.size,0);
});
test('fictional preview camera accepts a CSS distance below the former minimum', () => {
    const h = harness(); let offset;
    h.css['--warzone-replay-demo-chase-distance'] = '200';
    h.css['--warzone-replay-demo-chase-height'] = '150';
    h.viewer.camera = { lookAt: (_p, value) => { offset = value; } };
    h.replay.load('drone', null, {preview:true, managed:true, presentationAnchor:{lon:40,lat:25}});
    h.replay.frame();
    assert.equal(offset.z,150);
    assert.ok(Math.hypot(offset.x, offset.y) < 500);
    h.replay.clear();
});
