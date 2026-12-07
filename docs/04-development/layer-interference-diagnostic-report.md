# Aircraft/Naval interference diagnostic — separate from event density

December 5, 2026. Read-only source inspection and existing tests. No application source, database records, configuration, defaults, production infrastructure, commit, push or deployment changed. This report is a diagnostic artifact only.

## Evidence boundary

The requested live-browser matrix is **not completed**. Chrome launch was retried and failed with `browserType.launch: spawn EPERM`. Existing local Chrome debugging endpoints at ports 9222 and 9223 were unavailable. No connected browser/computer-control tool was exposed in this session. No browser installation, security bypass or paid resource was attempted.

There are 12 selectable regions plus the configured internal Global view: 48 selectable-region cases, or 52 including Global. **Zero cases were measured in a real browser.** Offline clustering and unit tests are not substitutes for those measurements.

U below means UNMEASURED, not zero. For every U cell, the following remain unavailable: API count for that exact toggle sequence, rendered hotspots, visible clusters, actual operational layer states, viewer/data-source entities, regular/ground primitives, frame timings, memory, unexpected visibility changes and observed hotspot disappearance.

| Configured region | Aircraft OFF / Naval OFF | Aircraft ON / Naval OFF | Aircraft OFF / Naval ON | Aircraft ON / Naval ON |
| --- | --- | --- | --- | --- |
| Global, internal | U | U | U | U |
| Middle East & Gulf | U | U | U | U |
| Levant & Eastern Med | U | U | U | U |
| Ukraine & Eastern Europe | U | U | U | U |
| Central Asia | U | U | U | U |
| South Asia | U | U | U | U |
| Europe | U | U | U | U |
| North America | U | U | U | U |
| Central America & Caribbean | U | U | U | U |
| South America | U | U | U | U |
| East Asia & Pacific | U | U | U | U |
| Oceania | U | U | U | U |
| Africa | U | U | U | U |

## A. Event density, geography and clustering

Keep [the event-density report](event-density-diagnostic-report.md) separate. Its earlier December 5 production sample measured 6,742 stored events, 329 global API records and 42 current conflict news/OSINT events at 13 LOCAL coordinate pairs. It measured 31 eligible reports mapping to 23 existing events. Geographic/content eligibility and spatial consolidation explain sparse source coverage independently of tracker switching.

Those API and offline cluster measurements were **not** performed under each of the four tracker states and must not be copied into this matrix. They are also not a new production snapshot for this follow-up.

A's proposed corrections remain geographic evidence improvements, consistent consumption of existing normalized geography, review of overlapping regional fetch rectangles, and separately scoped historical viewing. None addresses the tracker isolation policy described below. Do not inflate incident counts or enable telemetry as conflict hotspots.

## B. Confirmed application-state isolation policy

The inspected local source explicitly turns operational layers OFF when either tracker is enabled. This is a concrete state-level cause, not merely a possible Cesium occlusion or GPU-budget explanation. Production reproduction and exact deployed function equivalence remain unverified.

### State transition path

`dev/assets/js/warzone-layers.js`:

- `buildSingleToggleState` (line 494) calls `applyTrackerPriority` for Aircraft and Naval.
- `applyTrackerPriority` (line 315) assigns `state[id] = false` for layers outside its tracker/base allowlist. It is independent of region.
- `setLayer` (line 648) calls `reconcileTrackerPriority`, saves the resulting state and notifies listeners. Both trackers may coexist.
- `isTrackerBlockedLayer` (line 277) rejects attempts to enable the incompatible layers while either tracker is active. This is not a CSS-only disabled appearance.
- `notifyStateTransition` (line 342) publishes a `*` transition with all changed layer IDs when isolation changes multiple layers.
- `reconcileTrackerPriority` (line 331) restores dashboard defaults after the final tracker turns OFF, except the specifically preserved states. It does not restore an exact snapshot of every previous user choice. Consequently a sequential test can change its own baseline unless that baseline is recorded and deliberately restored through normal controls.
- `requestLayerToggle` (line 685) waits for tracker confirmation and checks a generation counter before applying changes. Cancellation or authorization failure can leave the requested tracker OFF; a checked input alone is insufficient evidence that a test state was achieved.

### Deterministic source behavior, NOT a browser measurement

| Requested tracker state | Existing policy |
| --- | --- |
| OFF / OFF | No tracker isolation. Normal defaults or explicit user selections apply; the final-tracker-off transition can restore defaults. |
| ON / OFF | Strike, missile, drone, airstrike, recon, alerts, thermal, seismic, cyber, ranges, sweepers, hotspots, military bases and satellite imagery are forced OFF. Airspace may remain enabled. |
| OFF / ON | Same isolation; Airspace is additionally forced OFF. |
| ON / ON | Both trackers coexist; isolation remains; Airspace may remain enabled. |

The tracker allowlist preserves the current states of GNSS, AOI, basemap, map labels, raised region, country borders, notice categories and orbital-assets. Preserving a state does not automatically enable it. Orbital isolation has its own separate policy and must be recorded if active during testing.

### Why hotspots can disappear

`dev/assets/js/essential.js`:

1. The `onLayerChange` handler around line 10113 receives the multi-layer state change.
2. When `hotspots` becomes false, it calls `syncHotspotRootVisibility(false)` and `destroyHotspotLayer` (line 2107), which destroys the hotspot layer instance. This is stronger than hiding existing Cesium entities.
3. `hasEnabledGlobeEventLayer` (line 2040) drives `setEventMarkersSuppressed`; when the relevant event categories are OFF, event markers are suppressed.
4. `syncImmediateEventLayerVisibility` (line 9706) propagates actual enabled states into globe category visibility.
5. `syncHotspotLayerEvents` (around line 9289) sends an empty event array when hotspots or event layers are disabled.
6. The coalesced `scheduleLayerDeferredRefresh` (line 9688) schedules hotspot/UI reconciliation and updates performance mode after the state change.

Thus the inspected source predicts disappearance through deliberate state mutation, category visibility and hotspot lifecycle cleanup. It does not establish whether an additional rendering-only issue occurs when the enabled state remains true.

## Shared resources, async refresh and budgets

- Aircraft and naval visuals use the shared viewer entity collection. Sharing that collection is not itself evidence of cross-layer deletion.
- `warzone-live-airforce.js`: `setLiveTrackVisibilityFilter`, `syncLiveTrackRenderPopulation` (line 3390) and `purgeLiveTrackRenderEntities` manage the aircraft registry/render population. The purge filters IDs beginning `track-`; it does not indiscriminately clear the viewer collection. Large populations suspend collection events during reconciliation and have cancellation/finish handling; a stuck suspension is unverified, not established as the cause.
- `warzone-live-naval.js`: `setNavalLayerVisible` (line 3553) changes naval render state, cancels naval work, removes its vessel render entities and hides its overlay when disabled. This inspection found no blanket viewer/data-source/primitive `removeAll` call in the aircraft, live-naval or military-tracks modules searched.
- `warzone-military-tracks.js` removes owned icon/trail/orbit entities by reference. No demonstrated deletion of unrelated hotspot entities was found there.
- `essential.js` tracker callbacks use existing history/realtime pipelines; `syncTracksRealtimeChannel`, `syncAircraftLivePipelines`, private naval history refresh and deferred hotspot reconciliation require real-browser timing inspection for races. No duplicated subscription or accumulating async work was proved by this audit.
- `warzone-globe.js`: `setPerformanceMode` (line 9240) adjusts render scheduling, terrain/imagery cache and screen-space-error budgets based on visible count, focus and adaptive profile. These changes must be measured separately from state isolation; no FPS, GPU memory or visual-disappearance attribution is justified without a browser trace.
- Existing `getStratOpsPerformanceDiagnostics` in `essential.js` counts viewer/data-source entities, primitives, ground primitives, event records, layers, hotspots, frame sample and JS heap when available. It is exposed as `window.__getStratOpsPerformanceDiagnostics` only in development inspection environments or when its existing diagnostic flag was already enabled. This investigation did not enable any flag.
- `performance.memory` is JS heap, not GPU or total tab memory. Primitive count is not draw-call count. A DOM node count does not establish visible hotspot count. Frame-rate calculations must distinguish request-render idle time from interactive frame stalls.

## Existing tests actually run

No tests were written or changed. Separate processes with `--test-isolation=none` were used after the default test runner also encountered process restrictions:

- `tracker-layer-confirmation.test.js`: **7 passed**. Includes cancel preserving layers, approval applying isolation and generation/authorization safeguards.
- `layer-admission-bulk.test.js`: **1 passed**. Checks coherent bulk/section layer admission.
- `tracker-priority-mode.test.js`: **did not execute its individual tests** because import fails with `ReferenceError: __STRATOPS_DEV_TOOLS__ is not defined` in the standalone test environment. No source or configuration was patched to bypass it.

The initial combined run is not counted as an additional pass. These tests substantiate local state behavior, not production rendering or the 52 browser cases. No production build was run because this is a source-read-only investigation.

## Proposed corrections, requiring review

1. Decide whether Aircraft/Naval should coexist with operational event layers. If yes, narrowly revise tracker admission/isolation so toggling a tracker does not force unrelated operational states OFF or block their controls. Existing tests explicitly encode isolation, so this is a behavior-policy change requiring reviewed expectations, not a speculative renderer patch.
2. Preserve prior explicit layer selections when the final tracker is disabled, rather than restoring unrelated dashboard defaults, if that is the desired interaction contract.
3. Retain tracker-owned cleanup, shared viewer lifecycle, cancellation, request coalescing and measured performance optimizations. Do not remove resource safeguards wholesale.
4. Repair the standalone test environment's missing compile-time flag only after approval; then run state tests and actual browser regressions independently.
5. If hotspots still disappear while recorded effective states remain ON, investigate entity `show`/ancestor visibility, renderer membership, occlusion, outstanding collection-event suspension, data-source visibility and async completion order. Do not assume that second defect exists before measuring it.

No additional paid API, infrastructure or recurring polling is proposed. Real browser profiling can use the existing workstation and DevTools; it requires an execution environment with browser access or a trace captured from the user's already running session. No paid service is needed.

## Remaining live validation

For each region, record a fixed baseline of operational toggles, authorization, lens, camera and viewport. Use the normal UI and its confirmation dialog to enter all four tracker conditions. Wait for the region response and tracker population to settle; record a consistent observation interval and then switch back to the baseline. Repeat both tracker-enabling orders for the ON/ON case to expose order-dependent behavior.

Capture actual Network response metadata, effective layer states before/after, hotspot diagnostics and visible DOM/projection state, viewer/data-source entities and primitive collections, a Performance trace, JS heap and Chrome task/GPU memory as separate measurements. Check immediately after toggle and again after deferred/API updates. Do not equate prior API counts with new requests or claim zero counts where diagnostics are unavailable.

Existing read-only console entry points, if already exposed in the running build:

```javascript
console.log(JSON.stringify({
  capturedAt: new Date().toISOString(),
  cameraHeightMetres: window.__warzoneViewer?.camera?.positionCartographic?.height,
  hotspots: window.__warzoneHotspotDiagnostics?.(),
  runtime: window.__getStratOpsPerformanceDiagnostics?.()
}, null, 2));
```

Missing diagnostic functions mean unavailable instrumentation, not empty scene state. No full matrix, browser FPS, memory result or production repair is claimed. Implementation stops here for review.
