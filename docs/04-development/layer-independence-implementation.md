# Layer independence and geographic coverage corrections

December 5, 2026. Local implementation only. No deployment, commit, push, production writes, configuration changes, new infrastructure, paid API or recurring polling. Existing unrelated changes were preserved. No CSS, models, rendering resolution or clustering thresholds were changed.

## A. Tracker independence

The root cause was explicit state mutation and admission blocking, not a demonstrated GPU defect. Aircraft/Naval activation previously forced unrelated layers OFF; the last tracker turning OFF restored defaults. Hotspot destruction followed those state changes.

`dev/assets/js/warzone-layers.js` now keeps the existing admission entry points but removes tracker isolation:

- `applyTrackerPriority` returns the supplied selections unchanged.
- `isTrackerBlockedLayer` no longer blocks operational layers merely because a tracker is active.
- `reconcileTrackerPriority` no longer restores defaults or changes unrelated selections.
- Existing `buildSingleToggleState`, `setLayer`, `requestLayerToggle`, bulk/section and dependency admission paths inherit that independent behavior.
- Tracker confirmation text now accurately describes coexistence/resource usage; its cancellation, generation checks and authorization remain.
- Orbital admission/isolation functions were not changed. Explicitly selecting all layers can still select Orbital and invoke its separate policy; tests check this distinction.

`essential.js` lifecycle handlers were reviewed without editing them. Tracker-only transitions no longer mark `hotspots` or other event categories as changed. Consequently those transitions do not enter the unrelated hotspot-destruction branch or disable the category states driving marker suppression. Existing tracker reconciliation, cancellations, per-tracker cleanup, coalesced deferred refresh, viewer lifecycle and performance budgets remain in place. Actual visual behavior must still be checked in a browser.

## B. Geographic corrections

Changes:

| File | Functions / behavior |
| --- | --- |
| `apps/worker/src/intelligence-normalizer.js` | `normalizeConflictFeedItemForStorage` now fills top-level country/region from the same resolved incident geography already retained in `raw._event_location`, retaining existing fallbacks when unresolved. Point eligibility and original precision/confidence/reference are unchanged. |
| `apps/api/src/intel-source-sanitizer.js` | `toPublicIntelWireItem` consumes existing normalized raw incident country/region before legacy top-level fields, and exposes precision/confidence. Previously stored informational reports benefit without database backfill. No point coordinates are invented or emitted by this change. |
| `apps/shared/event-region-membership.js` | New `matchesEventCountryMembership` compares incident country with regional membership, using shared ISO lookup and `readEventLocation`. Publisher/source country is excluded. Unknown membership or unavailable boundary data keeps the previous envelope fallback, rather than fabricating a country. |
| `dev/assets/js/warzone-region-selector.js` | `primeRegionCountryBounds` caches member country codes from the existing country GeoJSON and existing regional classification. `filterEventsByRegion` applies that membership check to news/OSINT/conflict/reddit reports separately from fetch rectangles. Dedicated telemetry filters are unchanged. `isFeatureInRegion` excludes the existing Middle East country set from the South Asia presentation, avoiding Iran-driven expansion into the Middle East. |

Egypt remains geographically African and also belongs to the configured Middle East region; meaningful deliberate overlap is retained. Saudi/Iranian/Iraqi reports cannot acquire African/South Asian membership merely by falling inside a broad rectangle when their incident country is known. Unknown-country reports retain the existing boundary fallback and require further source evidence; this is not a full point-in-country polygon resolver.

Regional metadata does not grant point eligibility: LOCAL/EXACT versus REGIONAL/UNKNOWN remains enforced by existing policy. Informational/regional reports remain available through Intel Wire, including reports that cannot become operational point incidents. No production historical records were rewritten.

### Source freshness and geographic coverage audit

A read-only database aggregation found **93 stored source IDs**, all matching the current local registry. **79** had stored fetches within 24 hours; **14 enabled sources** had none. The freshness evidence is in `.generated/layer-coverage-source-audit.json`. Source identifiers are local diagnostic evidence, not a public provider inventory.

This establishes a freshness gap, not a definitive provider failure. Source-health/backoff is held in the running worker's process; initializing a new local health module would produce an empty state and would not audit production. No speculative source disabling, endpoint replacement or mass provider probing was performed. Actual HTTP errors, parser failures, empty-result cycles and scheduler causes for those 14 sources still require the existing worker logs. No new paid sources/workers are needed to inspect those logs.

Independent regional audit below counts stored sources with a recent report's normalized incident country in that region, and how many of those sources also had a fetch within 24 hours. It does not count all sources capable of covering a region and does not prove operational incident eligibility. One source can appear in several regions; unlocated reports cannot establish regional coverage.

| Region | Sources with recent incident-country association | Also fetched within 24h |
| --- | ---: | ---: |
| Global, internal | 22 | 21 |
| Middle East | 12 | 12 |
| Levant | 8 | 8 |
| Ukraine / Eastern Europe | 17 | 16 |
| Central Asia | 0 | 0 |
| South Asia | 0 | 0 |
| Europe | 17 | 16 |
| North America | 0 | 0 |
| Central America / Caribbean | 0 | 0 |
| South America | 0 | 0 |
| East Asia | 1 | 1 |
| Oceania | 0 | 0 |
| Africa | 0 | 0 |

The query retained 283 reports dated within 72 hours. Previous diagnosis found 54 regional and 196 unknown locations; these are not automatically converted to points. Correct membership can reduce misleading regional counts; no increase in authentic global event supply or production density is claimed. Per-region output: `.generated/layer-coverage-region-audit.json`.

## C. Clustering

No replacement thresholds were selected. Earlier 900/420/190/85 km offline results remain algorithm measurements, not browser evidence. Existing altitude buckets, collision handling, event counts, interaction and limits remain unchanged. Selecting thresholds requires a real regional-camera trace after tracker independence is deployed/tested through an approved process.

## D. Historical viewing

See [the separate feasibility assessment](historical-event-viewing-feasibility.md). The active 72-hour window, API maximum, threat totals and database retirement policy remain unchanged.

## E. Validation and limits

**99 targeted tests passed**:

```powershell
node --test --test-isolation=none apps/worker/test/tracker-priority-mode.test.js apps/worker/test/tracker-layer-confirmation.test.js apps/worker/test/layer-admission-bulk.test.js apps/worker/test/conflict-retention.test.js apps/worker/test/conflict-processing.test.js apps/worker/test/event-region-membership.test.js apps/worker/test/map-events-bootstrap.test.js
```

Includes 13 configured regions (12 selectable plus internal Global) x four tracker combinations = **52 state-level matrix cases**. Each compares every unrelated effective layer state before/after and after disabling trackers. The layer policy is region-independent; these cases do not instantiate a viewer or pretend to measure regional rendering.

Tests modified/created:

- `tracker-priority-mode.test.js`: isolated VM uses explicit test-only feature stubs rather than importing an undefined bundler compile-time global; independent state matrix, authorization and notification checks.
- `tracker-layer-confirmation.test.js`: approved coexistence expectations, preservation after disabling trackers, existing orbital/cancellation/generation/authorization checks.
- `layer-admission-bulk.test.js`: independent section/dependency controls and separate explicit Orbital isolation.
- `conflict-retention.test.js`: supplies missing `syncStrikeArcLayerEvents` and current-map-source dependencies in the existing extracted-function fixture; production expiry implementation unchanged.
- New `event-region-membership.test.js`: real regional catalogue checks, source-country separation, storage consistency, regional informational API output and no invented point.

JavaScript syntax checks passed for changed implementation modules. Scoped `git diff --check` passed. `npm run build` passed using current source with the existing isolated output wrapper in `.generated/air-patrol-validation/workspace`; application compiled successfully and marketing passed with existing asset-size/performance warnings. Root deployment outputs were preserved. Output validation passed: 29 app JS/CSS assets, 392 Cesium assets, 74 GLB assets. `-ValidateOnly` forbids AWS calls.

Logs: `.generated/layer-independence-tests.log`, `.generated/air-patrol-validation/layer-independence-build.log`, `.generated/layer-independence-output-validation.log`.

Additional nearby validation (`intel-source-sanitizer.test.js`, `intel-wire-performance.test.js`, `intel-wire-refresh.test.js`) produced **7 passes and one browser-launch failure**. The failing refresh case could not launch Chrome (`spawn EPERM`); it is not counted as a passed regression. Log: `.generated/layer-independence-intel-tests.log`. Across these runs: 106 passing code-level tests and one blocked browser test.

Chrome was retried and still failed with `browserType.launch: spawn EPERM`. Actual rendered hotspot/cluster counts, entity/primitive counts, FPS, memory, entry/auth flows and production behavior remain unverified. **Zero browser matrix cases are claimed as passed.** Exact collection steps are in [the browser capture procedure](layer-independence-browser-validation.md).

Remaining risks: coexistence can increase client render load; existing budgets are preserved but performance has not been measured. Unknown country and failed country-GeoJSON loading retain the prior rectangular fallback. Historical stored top-level metadata is not bulk-repaired; API fallback consumes existing raw metadata. Source failure causes need existing worker logs. No infrastructure, storage retention, API quota or additional recurring request changes were made.
