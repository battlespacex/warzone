import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { initTheaterPanel, updateTheaterPanel } from "../../../dev/assets/js/warzone-theater-panel.js";

const source = readFileSync(new URL("../../../dev/assets/js/essential.js", import.meta.url), "utf8");

function fixture() {
  const values = new Map();
  const defcon = [];
  const list = { innerHTML: "", textContent: "" };
  let renders = 0;
  const context = vm.createContext({
    __regionalEventFeed: { state: "loading", lastSuccessAt: null, lastFailureAt: null },
    setText: (key, value) => values.set(key, value),
    updateDefcon: (score) => defcon.push(score),
    debouncedRenderRaw: () => renders++,
    countBy: () => [],
    isReportedConflictMapEvent: (event) => event.fixtureHistory === true,
    document: { getElementById: () => list },
  });
  for (const name of ["getRegionalEventFeedMessage", "recordRegionalEventRead", "renderEscalation", "renderStrikeCounters"]) {
    const body = source.match(new RegExp(`function ${name}\\([^]*?\\n}`))[0];
    vm.runInContext(body, context);
  }
  return { values, defcon, list, context, renders: () => renders };
}

test("a failed or partial snapshot cannot display the successful-empty score", () => {
  const { values, defcon, context, renders } = fixture();
  for (const [state, label] of [
    ["loading", "Loading regional data"],
    ["unavailable", "Regional data unavailable"],
    ["failed", "Regional data request failed"],
    ["partial", "Partial regional data"],
  ]) {
    context.recordRegionalEventRead(state);
    context.renderEscalation([]);
    context.renderStrikeCounters([]);
    assert.equal(values.get("escalation-score"), "—");
    assert.equal(values.get("escalation-label"), label);
    assert.equal(values.get("stat-total"), "—");
  }
  assert.deepEqual(defcon, []);
  context.recordRegionalEventRead("ready", { loadedAt: "2026-01-01T12:00:00.000Z" });
  context.renderEscalation([]);
  context.renderStrikeCounters([]);
  assert.equal(values.get("escalation-score"), 0);
  assert.equal(values.get("escalation-label"), "No scored activity");
  assert.equal(values.get("stat-total"), 0);
  assert.equal(context.__regionalEventFeed.lastSuccessAt, "2026-01-01T12:00:00.000Z");
  assert.ok(context.__regionalEventFeed.lastFailureAt);
  assert.equal(renders(), 5);
});

test("Theater Intelligence rejects a foreign theater classification in a regional view", (t) => {
  const previous = globalThis.document;
  const panel = { innerHTML: "", firstElementChild: {}, prepend() {} };
  globalThis.document = { getElementById: () => panel, createElement: () => ({}) };
  t.after(() => { globalThis.document = previous; });
  initTheaterPanel();
  const reports = [{ report_type: "news", theater: { id: "taiwan-strait", score: 4 } }];
  updateTheaterPanel(reports, "", { id: "global" });
  assert.match(panel.innerHTML, /Taiwan/);
  updateTheaterPanel(reports, "", { id: "north_america", label: "North America" });
  assert.doesNotMatch(panel.innerHTML, /Taiwan/);
  assert.match(panel.firstElementChild.textContent, /North America.*No named theater/);
  updateTheaterPanel([], "", { id: "south_asia", label: "South Asia" });
  assert.match(panel.firstElementChild.textContent, /South Asia.*72-hour.*Coverage may be incomplete/);
});

test("an AOI scan cannot publish after its region changes", async () => {
  const aoi = readFileSync(new URL("../../../dev/assets/js/warzone-aoi-lens.js", import.meta.url), "utf8");
  let region = "a";
  let release;
  const result = new Promise((resolve) => { release = resolve; });
  const panels = [];
  const context = vm.createContext({
    state: { scanGeneration: 0 },
    getActiveRegion: () => ({ id: region }),
    getActiveLens: () => "live",
    showPanel() {},
    setPanelBody: (body) => panels.push(body),
    buildSummary: () => result,
    renderSummaryHtml: () => "obsolete fixture",
  });
  vm.runInContext(aoi.match(/async function renderSummary\([^]*?\n}/)[0], context);
  const pending = context.renderSummary([]);
  region = "b";
  release({});
  assert.equal(await pending, null);
  assert.equal(panels.length, 1);
  assert.match(panels[0], /Scanning/);
});

test("the regional summary labels unavailable data and successful empty coverage", () => {
  const summary = { textContent: "" };
  const meta = { textContent: "" };
  let availability = "Regional data request failed";
  const context = vm.createContext({
    document: { getElementById: (id) => id === "executive-summary" ? summary : meta },
    getActiveRegion: () => ({ id: "south_asia", label: "South Asia" }),
    getActiveLens: () => "flashpoint",
    getRegionalEventFeedMessage: () => availability,
  });
  vm.runInContext(source.match(/function renderSummary\([^]*?\n}/)[0], context);
  context.renderSummary([]);
  assert.equal(summary.textContent, availability);
  assert.match(meta.textContent, /Lens: Flashpoints \| Region: South Asia \| Incidents analyzed: —/);
  availability = "";
  context.renderSummary([]);
  assert.match(summary.textContent, /Historical coverage may be incomplete/);
  assert.match(meta.textContent, /Incidents analyzed: 0/);
});

test("retained history remains countable without scoring it as current escalation", () => {
  const { values, context } = fixture();
  const rows = [
    { category: "strike", severity: "high", lat: 30, lon: 10, fixtureHistory: true },
    { category: "recon", severity: "low", lat: 20, lon: 10, fixtureHistory: true },
  ];
  context.recordRegionalEventRead("stale");
  context.renderStrikeCounters(rows);
  assert.equal(values.get("stat-total"), 1);
  assert.equal(values.get("stat-mapped"), 1);
  context.recordRegionalEventRead("ready");
  context.renderEscalation(rows);
  assert.equal(values.get("escalation-score"), 0);
  context.renderEscalation([...rows, { category: "alert", severity: "critical" }]);
  assert.equal(values.get("escalation-score"), 17);
});
