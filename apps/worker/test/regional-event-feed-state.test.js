import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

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
  assert.equal(renders(), 4);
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
