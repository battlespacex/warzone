import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { initTheaterPanel, refreshTheaterReportSummary, selectTheaterHistory, updateTheaterPanel } from "../../../dev/assets/js/warzone-theater-panel.js";

const source = readFileSync(new URL("../../../dev/assets/js/essential.js", import.meta.url), "utf8");
const ui = readFileSync(new URL("../../../dev/assets/js/warzone-ui.js", import.meta.url), "utf8");

function fixture() {
  const values = new Map();
  const defcon = [];
  const list = { innerHTML: "", textContent: "", prepend() {} };
  const badge = { dataset: {} }, level = {}, meter = { dataset: {} };
  let renders = 0;
  const context = vm.createContext({
    __regionalEventFeed: { state: "loading", lastSuccessAt: null, lastFailureAt: null },
    setText: (key, value) => values.set(key, value),
    getActiveRegion: () => ({ id: "global" }),
    getActiveLens: () => "live",
    debouncedRenderRaw: () => renders++,
    updateHotspotActivityStatus: () => {},
    countBy: () => [],
    isReportedConflictMapEvent: (event) => event.fixtureHistory === true,
    document: { getElementById: id => ({
      "wz-defcon-badge": badge, "wz-defcon-level": level,
      "escalation-score": { closest: () => meter },
    })[id] || list, createElement: () => ({}) },
  });
  vm.runInContext(ui.match(/function updateDefcon\([^]*?\n}/)[0], context);
  const update = context.updateDefcon;
  context.updateDefcon = (score, label) => { defcon.push(score); update(score, label); };
  for (const name of ["getRegionalEventFeedMessage", "recordRegionalEventRead", "renderEscalation", "renderStrikeCounters", "makeWidgetRenderSignature"]) {
    const body = source.match(new RegExp(`function ${name}\\([^]*?\\n}`))[0];
    vm.runInContext(body, context);
  }
  return { values, defcon, list, context, badge, level, meter, renders: () => renders };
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
    assert.equal(values.get("escalation-score"), "Unavailable");
    assert.equal(values.get("escalation-label"), label);
    assert.equal(values.get("stat-total"), "—");
  }
  assert.deepEqual(defcon, [null, null, null, null]);
  context.recordRegionalEventRead("ready", { loadedAt: "2026-01-01T12:00:00.000Z" });
  context.renderEscalation([]);
  context.renderStrikeCounters([]);
  assert.equal(values.get("escalation-score"), "Unavailable");
  assert.equal(values.get("escalation-label"), "Insufficient eligible intelligence");
  assert.equal(values.get("stat-total"), 0);
  assert.equal(context.__regionalEventFeed.lastSuccessAt, "2026-01-01T12:00:00.000Z");
  assert.ok(context.__regionalEventFeed.lastFailureAt);
  assert.equal(renders(), 5);
});

test("Theater Intelligence rejects a foreign theater classification in a regional view", (t) => {
  const previous = globalThis.document;
  const panel = { innerHTML: "", firstElementChild: {}, prepend() {} };
  globalThis.document = { getElementById: (id) => id === "wz-theater-panel" ? panel : null, createElement: () => ({}) };
  t.after(() => { globalThis.document = previous; });
  initTheaterPanel();
  const reports = [{ report_type: "news", occurred_at: new Date().toISOString(), theater: { id: "taiwan-strait", score: 4 } }];
  updateTheaterPanel(reports, "", { id: "global" });
  assert.match(panel.innerHTML, /Taiwan/);
  updateTheaterPanel(reports, "", { id: "north_america", label: "North America" });
  assert.doesNotMatch(panel.innerHTML, /Taiwan/);
  assert.match(panel.firstElementChild.textContent, /North America.*1 mapped report/);
  updateTheaterPanel([], "", { id: "south_asia", label: "South Asia" });
  assert.match(panel.firstElementChild.textContent, /South Asia.*coverage is limited/);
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
  assert.equal(values.get("escalation-score"), "Unavailable");
  context.renderEscalation([...rows, { category: "military", report_type: "signal", severity: "high" }]);
  assert.equal(values.get("escalation-score"), "Unavailable");
  context.renderEscalation([{ ...rows[0], metadata: { timeline: { timestamp_basis: "source_occurrence" },
    event_quality: { corroboration_state: "CORROBORATED" } } }]);
  assert.equal(values.get("escalation-score"), 10);
  context.renderEscalation([...rows, { category: "alert", severity: "critical" }]);
  assert.equal(values.get("escalation-score"), 17);
  context.recordRegionalEventRead("partial");
  context.renderEscalation([...rows, { category: "alert", severity: "critical" }]);
  assert.equal(values.get("escalation-score"), "Unavailable");
  assert.equal(values.get("escalation-label"), "Partial regional data");
});

test("eligible zero activity restores green level five and evidence-only changes refresh the widget", () => {
  const { values, context, badge, level, meter } = fixture();
  const report = { id: "fixture", fixtureHistory: true, category: "ground_activity", severity: "low" };
  const admitted = { ...report, metadata: { timeline: { timestamp_basis: "source_occurrence" },
    event_quality: { corroboration_state: "CONFIRMED" } } };
  assert.notEqual(context.makeWidgetRenderSignature([report], true), context.makeWidgetRenderSignature([admitted], true));
  context.recordRegionalEventRead("ready");
  context.renderEscalation([admitted]);
  assert.equal(values.get("escalation-score"), 0);
  assert.equal(values.get("escalation-label"), "No scored activity");
  assert.equal(meter.dataset.assessment, "low");
  assert.equal(badge.dataset.level, "5");
  assert.equal(level.textContent, "5");
  for (const [score, expected] of [[59, "5"], [60, "4"], [100, "3"], [140, "2"], [180, "1"]]) {
    context.updateDefcon(score);
    assert.equal(badge.dataset.level, expected);
  }
  context.recordRegionalEventRead("stale");
  context.renderEscalation([admitted]);
  assert.equal(badge.dataset.level, "unavailable");
  assert.equal(level.textContent, "Unavailable");
  assert.equal(meter.dataset.assessment, "unavailable");
});

test("history windows use the original report time and seven days never extends conflict retention", () => {
  const now = Date.parse("2026-01-08T00:00:00Z");
  const ago = (hours) => new Date(now - hours * 3600_000).toISOString();
  const rows = [
    { id: "new", report_type: "news", occurred_at: ago(3) },
    { id: "retained", report_type: "news", occurred_at: ago(50) },
    { id: "expired", report_type: "news", occurred_at: ago(3), raw: { _original_occurred_at: ago(90) } },
    { id: "other", report_type: "seismic", occurred_at: ago(100) },
  ];
  assert.deepEqual(selectTheaterHistory(rows, 24, now).map(row => row.id), ["new"]);
  assert.deepEqual(selectTheaterHistory(rows, 72, now).map(row => row.id), ["new", "retained"]);
  assert.deepEqual(selectTheaterHistory(rows, 168, now).map(row => row.id), ["new", "retained", "other"]);
});

test("strategic reports remain visible separately from mapped totals and failed refreshes are stale", async t => {
  const previous = globalThis.document;
    const makeNode = () => ({ children: [], append(...children) { this.children.push(...children); } });
    const panel = { ...makeNode(), firstElementChild: {}, set innerHTML(value) { this.html = value; this.children = []; }, get innerHTML() { return this.html; } };
    const period = { value: "72", addEventListener() {} };
    globalThis.document = { getElementById: id => id === "wz-theater-panel" ? panel : period, createElement: makeNode };
  t.after(() => { globalThis.document = previous; });
  let now = Date.parse("2026-12-20T10:00:00Z");
  t.mock.method(Date, "now", () => now);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  initTheaterPanel();
  updateTheaterPanel([], "", { id: "south_asia", label: "South Asia" });
  refreshTheaterReportSummary(async () => ({
    asOf: new Date(now).toISOString(),
    periods: { 72: { south_asia: { reports: 5, strategic: 5, subjectContext: 5 } } },
        areaReports: { 72: { latin_america: [{ title: "A tanker was boarded", country: "Cuba", location_level: "country",
            raw_report_count: 1, verification_state: "REPORTED", published_at: new Date(now - 25 * 3600_000).toISOString() }] } },
  }));
  await flush();
  assert.doesNotMatch(panel.innerHTML, /sr-only/);
  assert.match(panel.firstElementChild.textContent, /5 regional reports.*No reported mapped activity/);
    updateTheaterPanel([], "", { id: "latin_america", label: "Central America & Caribbean" });
    assert.equal(panel.children[0].children[0].children[0].textContent, "A tanker was boarded");
    assert.match(panel.children[0].children[0].children[1].textContent, /Cuba \(country level\).*single source.*reported/);
    period.value = "24";
    updateTheaterPanel([], "", { id: "latin_america", label: "Central America & Caribbean" });
    assert.equal(panel.children.length, 0);
    period.value = "72";
  updateTheaterPanel([], "Regional data unavailable", { id: "south_asia", label: "South Asia" });
  assert.match(panel.firstElementChild.textContent, /Regional data unavailable.*5 regional reports/);
  assert.doesNotMatch(panel.firstElementChild.textContent, /No reported mapped activity/);
  now += 5 * 60_000;
  const fail = async () => { throw new Error("fixture"); };
  refreshTheaterReportSummary(fail);
  await flush();
  assert.match(panel.firstElementChild.textContent, /Stale report summary: 5 regional reports/);
  now += 10 * 60_000;
  refreshTheaterReportSummary(fail);
  await flush();
  assert.match(panel.firstElementChild.textContent, /Regional report totals unavailable/);
  assert.doesNotMatch(panel.firstElementChild.textContent, /0 regional reports/);
});
