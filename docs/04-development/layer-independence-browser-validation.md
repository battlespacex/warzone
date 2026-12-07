# Existing-browser validation — no installation required

Local changes are not deployed. Use the existing local StratOps browser session and development server to validate the new code. A production session still runs the previously deployed implementation until separately approved deployment. Do not compare them as the same revision.

1. Open DevTools, Network and Performance. Keep the tab foreground, use a fixed viewport and record browser version, region, lens, camera altitude, entitlement and all initial operational switches. Leave DevTools Disable cache OFF during comparison. Ensure Orbital is OFF for tracker independence tests; test its separate policy separately.
2. For each of Middle East, Levant, Ukraine, Central Asia, South Asia, Europe, North America, Central America/Caribbean, South America, East Asia, Oceania and Africa, test OFF/OFF, ON/OFF, OFF/ON, ON/ON using normal controls and existing confirmation dialogs. Global is configured internally but hidden from selection; do not change configuration to expose it. State tests cover Global; browser Global remains unavailable through the normal UI.
3. After each transition wait for the region map response and tracker population to settle. In Network filter `events/map`; record `meta.rows`, `has_more`, offset and all returned pages. If no new map request occurred on toggle, record cache reuse and the previous response's time rather than claiming a fresh response. Count signals separately from conflict events.
4. Capture a Performance recording including the toggle, settling period and a repeatable camera movement. Take the following snapshot before and after each toggle. In a local development session the existing runtime diagnostics should already be exposed. Missing fields mean unavailable instrumentation, not zero.

```javascript
console.log(JSON.stringify({
  capturedAt: new Date().toISOString(),
  viewport: {width: innerWidth, height: innerHeight, dpr: devicePixelRatio},
  cameraHeightMetres: window.__warzoneViewer?.camera?.positionCartographic?.height,
  hotspots: window.__warzoneHotspotDiagnostics?.(),
  runtime: window.__getStratOpsPerformanceDiagnostics?.()
}, null, 2));
```

5. If already exposed, obtain a foreground 5-second frame sample:

```javascript
console.log(JSON.stringify(await window.__sampleStratOpsFrameTimes?.(5000), null, 2));
```

Do not enable production flags, inject application modules, create extra render loops or force layer state from the console. Idle request-render samples are not interactive FPS; record camera movement consistently. Record Chrome Task Manager tab memory separately from JS heap. GPU memory is shared and cannot be inferred from primitive count or `performance.memory`.

6. Compare `runtime.layers` actual effective states before/after. Compare hotspot `eventCount`, `cachedClusterCount`, `domNodeCount` separately. Inspect which hotspot nodes are actually on-screen/unoccluded; DOM count alone is not visible count. Compare `runtime.cesium` viewer/data-source entities, data-source count, primitives, ground primitives and event records. Confirm the original hotspots persist after the deferred refresh and another normal API refresh.
7. For ON/ON test Aircraft-then-Naval and Naval-then-Aircraft. Turn off each tracker separately and confirm all unrelated selections persist, including intentionally OFF switches. Verify section controls and normal explicit stop/clear actions. Test orbital isolation independently after returning to a recorded baseline.
8. Record one row per region/condition: revision/environment, API count and request timestamp/cache reuse, effective layer states, hotspot input/visible hotspots/visible clusters, entity and primitive counts, frame sample/trace, JS heap/tab memory, unexpected changes and disappearance after immediate/deferred refresh. Save console JSON, Network evidence and trace locally; do not share credentials or private response bodies.

There are 48 selectable-region/condition rows plus the optional four internal Global cases. Until these are captured, browser rendering/performance remain unverified. No automated browser success or measured improvement is claimed by the code-level matrix.
