import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";
const source = readFileSync(new URL("../../../dev/assets/js/warzone-live-airforce.js", import.meta.url), "utf8");
const context = vm.createContext({ __liveAircraftFailedModelUris: new Set(), __liveAircraftModelResourceCache: new Map(),
  LIVE_AIRCRAFT_MODEL_BASE_PATH: "/assets/images/models/air", LIVE_AIRCRAFT_MODEL_DEFAULT_CODE: "Fighter-F16",
  LIVE_AIRCRAFT_ASSET_KEY_BY_ICON_CODE: {}, getTrackMetadata: (track) => track.metadata || {},
  isTrackInFocusVisualContext: () => false, resolveTrackSubtype: (track) => track.subcategory || "aircraft",
  normalizeAircraftCategoryRole: (value) => value,
  getCssText: () => "model", normalizeAircraftRenderMode: value => value, LIVE_TRACK_RENDER_MODE: { MODEL: "model" },
  Cesium: { Resource: class { constructor(options) { Object.assign(this, options); } } } });
function declaration(name, endMarker) {
  const start = source.indexOf(`const ${name} =`);
  assert.ok(start >= 0);
  const end = source.indexOf(endMarker, start);
  assert.ok(end >= 0);
  vm.runInContext(source.slice(start, end + endMarker.length), context);
}
function fn(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0);
  vm.runInContext(source.slice(start, source.indexOf("\n}", start) + 2), context);
}
declaration("LIVE_AIRCRAFT_ASSET_FILES", "\n});");
declaration("LIVE_AIRCRAFT_EXACT_MODEL_RULES", "\n]);");
declaration("LIVE_AIRCRAFT_GLOBAL_DEFAULTS", "\n});");
for (const name of ["normalizeAircraftIconText", "normalizeAircraftAssetKey", "getAircraftAssetFile", "hasAnyPattern",
  "buildExactAircraftModelHaystack", "isAirbusA400Aircraft", "resolveExactAircraftModelAssetKey", "getLiveAircraftModelUriForCode",
  "isLiveAircraftModelCodeAvailable", "resolveFocusedAircraftFallbackModelCode", "resolveLiveTrackModelCode",
  "resolveLiveTrackModelUri", "resolveLiveTrackModelResource"]) fn(name);
const globalHawkUri = "/assets/images/models/air/Drone-Globalhawk.glb";
function expectModel(track, code, uri) {
  assert.equal(context.resolveLiveTrackModelCode(track), code);
  assert.equal(context.resolveLiveTrackModelUri(track), uri);
  assert.equal(context.resolveLiveTrackModelResource(track, code).url, uri);
}
test("MQ-4C identity outranks generic fighter hints", () => {
  expectModel({ model_name: "Northrop Grumman MQ-4C Triton BAMS", subcategory: "isr", asset_key: "Fighter-F16" }, "Drone-Globalhawk", globalHawkUri);
  expectModel({ title: "Northrop Grumman MQ-4C Triton BAMS (United States Navy)", asset_key: "Fighter-F16" }, "Drone-Globalhawk", globalHawkUri);
  expectModel({ metadata: { title: "Northrop Grumman MQ4C Triton BAMS" } }, "Drone-Globalhawk", globalHawkUri);
});
test("neighboring dedicated types remain correctly mapped", () => {
  expectModel({ model_name: "Northrop Grumman RQ-4B Global Hawk" }, "Drone-Globalhawk", globalHawkUri);
  expectModel({ model_name: "General Atomics MQ-9 Reaper" }, "Drone-MQ9", "/assets/images/models/air/Drone-MQ9.glb");
  expectModel({ model_name: "F/A-18 Super Hornet" }, "Fighter-F18", "/assets/images/models/air/Fighter-F18.glb");
  assert.equal(context.resolveLiveTrackModelCode({ model_name: "MQ-1 Predator", subcategory: "uav" }), "ISR-Gulfstream");
  assert.equal(context.resolveLiveTrackModelCode({ model_name: "Unrelated UAV", subcategory: "uav" }), "ISR-Gulfstream");
});
test("transient GLB delivery error retains exact mapping rather than substituting a fighter", () => {
  context.__liveAircraftFailedModelUris.add(globalHawkUri);
  try {
    assert.equal(context.resolveLiveTrackModelCode({ model_name: "MQ-4C Triton", asset_key: "Fighter-F16" }), "Drone-Globalhawk");
    assert.equal(context.resolveLiveTrackModelUri({ model_name: "MQ-4C Triton" }), globalHawkUri);
  } finally { context.__liveAircraftFailedModelUris.delete(globalHawkUri); }
});
test("resolved URL names an existing GLB 2 asset with exact casing", () => {
  const asset = fileURLToPath(new URL("../../../dev/assets/images/models/air/" + path.basename(globalHawkUri), import.meta.url));
  const bytes = readFileSync(asset);
  assert.equal(bytes.toString("ascii", 0, 4), "glTF");
  assert.equal(bytes.readUInt32LE(4), 2);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
});
test("A400M aliases select the dedicated model globally before stale generic keys", () => {
  for (const alias of ["A400", "A-400", "A400M", "A-400M", "Airbus A400M", "Atlas"]) {
    for (const country of ["Germany", "France", "Malaysia", "Unknown"]) {
      const track = { model_name: alias, country, operator: "Unspecified", callsign: "TEST", asset_key: "Transport-C17", altitude_ft: 12000, heading_deg: 123 };
      const before = JSON.stringify(track);
      expectModel(track, "Transport-A400", "/assets/images/models/air/Transport-A400.glb");
      assert.equal(JSON.stringify(track), before);
    }
    expectModel({ type: alias }, "Transport-A400", "/assets/images/models/air/Transport-A400.glb");
  }
  expectModel({ icao_type: "A400", model_name: "C-17 Globemaster" }, "Transport-A400", "/assets/images/models/air/Transport-A400.glb");
  expectModel({ metadata: { type_code: "A400", model_name: "C-130" } }, "Transport-A400", "/assets/images/models/air/Transport-A400.glb");
  assert.equal(context.getAircraftAssetFile("Transport-A400").category, "transport");
  assert.equal(context.getAircraftAssetFile("Transport-A400").classification, "Military Transport");
});
test("A400M matching respects other ICAO types and excludes airline/callsign lookalikes", () => {
  expectModel({ icao_type: "C17", model_name: "Atlas" }, "Transport-C17", "/assets/images/models/air/Transport-C17.glb");
  expectModel({ icao_type: "C130", model_name: "Airbus A400M" }, "Transport-C130", "/assets/images/models/air/Transport-C130.glb");
  for (const track of [{ type_code: "B748", operator: "Atlas Air" }, { model_name: "Atlas Air" }, { callsign: "A400M" }, { registration: "A400" }, { model_name: "A4000" }, { model_name: "C-17" }, { model_name: "C-130" }]) {
    assert.notEqual(context.resolveLiveTrackModelCode(track), "Transport-A400");
  }
});
test("A400M is included in the registry-driven tuner and is a self-contained GLB", () => {
  fn("getAircraftModelGalleryAssets");
  assert.equal(context.getAircraftModelGalleryAssets().filter(item => item.modelCode === "Transport-A400").length, 1);
  const bytes = readFileSync(new URL("../../../dev/assets/images/models/air/Transport-A400.glb", import.meta.url));
  assert.equal(bytes.toString("ascii", 0, 4), "glTF");
  assert.equal(bytes.readUInt32LE(4), 2);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const document = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)).trim());
  assert.ok(document.meshes?.length);
  assert.ok((document.buffers || []).every(buffer => !buffer.uri || buffer.uri.startsWith("data:")));
  assert.ok((document.images || []).every(image => image.bufferView != null || image.uri?.startsWith("data:")));
});
test("A400M calibration moves model and trail together without altering flight telemetry", () => {
  context.getTrackResolvedAltitudeFt = track => track.altitude_ft;
  context.getTrackPointResolvedAltitudeFt = point => point.altitude_ft;
  context.feetToMeters = feet => feet * 0.3048;
  context.getRenderAltitudeClearanceMeters = () => 18;
  let offset = 0;
  context.getCssNumber = () => offset;
  for (const name of ["getA400ModelAltitudeOffset", "getTrackRenderAltitudeMeters", "getTrackPointRenderAltitudeMeters"]) fn(name);
  for (const feet of [500, 12000, 35000]) {
    const track = { icao_type: "A400", altitude_ft: feet, heading_deg: 200 };
    const original = JSON.stringify(track);
    for (offset of [0, 25, -10]) {
      assert.equal(context.getTrackRenderAltitudeMeters(track), feet * 0.3048 + 18 + offset);
      assert.equal(context.getTrackPointRenderAltitudeMeters(track, track), context.getTrackRenderAltitudeMeters(track));
      assert.equal(context.getA400ModelAltitudeOffset({ icao_type: "C17" }), 0);
      assert.equal(JSON.stringify(track), original);
    }
  }
});
