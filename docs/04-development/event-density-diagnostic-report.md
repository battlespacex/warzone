# Event density: read-only production diagnostic

December 5, 2026, approximately 21:07–21:12 UTC. Database aggregates, live public API responses and offline replay of existing normalization/clustering code were measured separately. No implementation, environment, production data, worker, deployment, commit or push was changed. Existing unrelated worktree changes were preserved.

## Conclusion

The database total is dominated by telemetry, not map incidents. The dominant losses are upstream incident/geographic eligibility, followed by legitimate corroboration and city-level spatial consolidation. No evidence was found that the current API's 800-record page limit truncates this sample.

- 6,742 stored events include 5,640 aircraft telemetry rows and 907 signal rows.
- The live map endpoint returns 329 records globally: 287 signals and 42 news/OSINT events. It returns no aircraft telemetry, has no further page, and responds successfully through both application and direct API routes.
- Of 283 recent collected conflict reports, the current normalizer accepts 31. It rejects 149 for unreliable location, 70 for lacking operational-incident evidence and 33 as Intel Wire-only material. No normalization exceptions occurred.
- All 31 accepted reports match existing events: 17 by dedupe key, four by source URL and ten by event fingerprint. They correspond to 23 distinct events; eight reports consolidate into existing incidents. None of these matched events is expired. There is no measured unpromoted backlog among this currently eligible cohort.
- The 42 current conflict events occupy 13 distinct coordinate pairs, all labelled LOCAL rather than exact impact coordinates. Existing spatial clustering produces four groups at 900 km, six at 420 km, ten at 190 km and 13 at 85 km or below. These are offline algorithm results, not measured visible browser markers.

## Pipeline breakdown

The feed cohort, stored-event inventory and HTTP response are different populations. They must not be concatenated into a fictitious single funnel. Normalization/geography rows below partition the measured normalizer outcomes; they are not the promoter's execution order.

| Pipeline stage | Input count | Output count | Excluded / consolidated count | Reason |
| --- | ---: | ---: | ---: | --- |
| Ingestion: recent dated conflict-feed cohort | 283 stored reports | 283 inspected | Not measurable before storage | Already-stored publication timestamps within 72 hours. Provider-side omissions and historical fetch failures require worker logs; no counts invented. |
| Normalization: incident/content eligibility partition | 283 | 180 | 103 | 70 not operational incidents; 33 Intel Wire-only. |
| Geolocation: remaining normalizer outcome partition | 180 | 31 | 149 | Unreliable location; no fabricated point fallback. |
| Deduplication/corroboration of accepted reports | 31 | 23 distinct existing events | 8 consolidated | 17 key, four URL and ten fingerprint matches. Zero unmatched accepted reports. This is a read-only lookup replay, not actual insertion counts. |
| General API filtering: stored-event inventory | 6,742 | 1,102 | 5,640 | Aircraft telemetry exclusion; appropriate separation from hotspots. |
| API occurrence-time window | 1,102 | 554 | 548 | Outside current 72-hour request window. |
| Public naval signal age policy | 554 | 329 | 225 | AIS-like public signals older than 24 hours. Do not relax unrelated tracker policy to populate conflict hotspots. |
| Additional conflict ownership retention filter | 329 | 329 | 0 additional | Already within current active window. |
| Regional filtering example: country-derived Middle East bounds | 329 | 21 | 308 | 18 news/OSINT plus three signals. Bounds are not disjoint country polygons. |
| Actual global API response | 329 eligible rows | 329 returned | 0 | HTTP 200, limit 800, has_more false, zero duplicate returned IDs. |
| Frontend rendering | Not measured in browser | Not measured | Not measured | Chrome launch blocked by spawn EPERM. Layer/lens state, projection and actual DOM visibility are not available from SQL. |
| Clustering: editorial candidate replay at 420 km | 42 | 6 spatial groups | 36 consolidated into groups | Offline existing algorithm, all 42 represented. Not a rendered-marker count. |

The actual promoter first applies its short-text operational prefilter: 177 of the 283 reports pass it. All 31 reports accepted by full normalization also pass that prefilter; no accepted report was lost at this gate in this sample. The insertion limit defaults to 40, exceeding this cohort's 31 eligible reports; no evidence here supports increasing it.

## Stored inventory and retention windows

“Received” below means first `created_at`, not updates to an existing row. “Dated” means current `occurred_at`; recurring telemetry updates can move that timestamp without creating a new row. These measurements are not interchangeable.

| Window | Events first created | Events dated in window | Feed reports first created |
| --- | ---: | ---: | ---: |
| 24 hours | 118 | 1,264 | 87 |
| 48 hours | 366 | 2,561 | 195 |
| 7 days | 2,207 | 5,333 | 668 |
| 30 days | 5,592 | 6,742 | 2,839 |

All 6,742 stored events have valid numeric coordinate ranges; zero have missing or invalid coordinate ranges. This does not establish exact geographic accuracy. No future occurrence timestamps were found. No duplicate non-null event dedupe keys were found.

Feed inventory: 21,493 reports; 123 valid top-level coordinate pairs, 21,370 missing pairs, zero invalid non-null pairs; 4,745 missing publication timestamps remain. No duplicate non-null feed URLs were found. Latest feed fetch was 21:01:22 UTC, so ingestion is not globally stopped.

| Stored event category / report type | Total | Dated within 72 hours |
| --- | ---: | ---: |
| military / flight_tracking | 5,640 | 3,125 |
| unverified / signal | 907 | 512 |
| strike / osint | 79 | 9 |
| strike / news | 72 | 22 |
| alert / siren_alert | 10 | 0 |
| air_activity / osint | 8 | 6 |
| military / osint | 5 | 0 |
| naval_activity / osint | 5 | 3 |
| military / news | 5 | 1 |
| ground_activity / osint | 4 | 1 |
| strike / signal | 3 | 0 |
| alert / osint | 3 | 0 |
| cyber / news | 1 | 0 |

Selected public-source event counts (stored / dated within 72 hours): Middle East Eye 25/9; Ukrinform 22/11; Ukrainska Pravda English 16/6; Kyiv Independent 15/0; Arab News 13/5; Al Jazeera 10/2; BBC News 3/2. Source aliases are counted as stored, not silently merged. Private source/channel identifiers and provider inventory are not reproduced here. These totals include differing historical/ownership eligibility and are not live API counts.

Feed category totals / recent 72-hour reports: air 6,738/126; general 4,539/14; defense_tech 4,501/67; naval 2,213/33; strategic 1,888/22; land 1,260/21; humanitarian 183/0; cyber 171/0. Broad collection relevance intentionally includes material unsuitable for an operational map.

## Missing geography

All 283 recent reports already contain `raw._event_location`. The earlier claim that every recent report has NULL coordinates no longer describes production: 33 now have valid LOCAL coordinates, 54 have REGIONAL precision and 196 remain UNKNOWN.

There is usable approximate metadata: 79 recent records have a raw country, 87 a raw region and 17 a raw city. These populations overlap. All 54 REGIONAL records preserve regional anchor coordinates. Top-level country/region fields are NULL for all 283, while raw normalized geography remains populated for some records. Consumers looking only at those top-level fields therefore miss available geographic context.

This is not evidence that 250 missing point pairs should become point markers. The policy deliberately permits only LOCAL/EXACT points. The 54 broad-region records can be candidates for explicitly approximate regional reporting, after operational relevance and source-reference review. The 196 UNKNOWN records require actual source evidence or documented reference-catalog improvement. Publisher geography, attacker nationality and country centroids cannot establish an impact position.

Affected code: `normalizeConflictFeedItemForStorage`, `normalizeConflictItemToEventPayload` in `apps/worker/src/intelligence-normalizer.js`; documented references in `operational-location-catalog.js`; shared precision/synthetic-coordinate guards in `apps/shared/event-location-policy.js`.

## Independent regional results

These are deterministic counts from the actual 329-row public response, applying each existing region's bounds. Country-derived bounds were computed using the live country GeoJSON and the existing `isFeatureInRegion` / `computeRegionBoundsFromFeatures` functions. Fallback static bounds were retained where the existing algorithm returns none. No extra per-country provider calls were made.

| Region | Bound source | API-bounds records | News/OSINT candidates | Signals | Offline clusters at 190 km |
| --- | --- | ---: | ---: | ---: | ---: |
| Global (internal) | static | 329 | 42 | 287 | 10 |
| Middle East & Gulf | country-derived | 21 | 18 | 3 | 4 |
| Levant & Eastern Med | country-derived | 3 | 0 | 3 | 0 |
| Ukraine & Eastern Europe | static | 24 | 24 | 0 | 6 |
| Central Asia | country-derived | 3 | 3 | 0 | 1 |
| South Asia | country-derived | 18 | 18 | 0 | 4 |
| Europe | static | 142 | 24 | 118 | 6 |
| North America | country-derived | 134 | 0 | 134 | 0 |
| Central America & Caribbean | country-derived | 32 | 0 | 32 | 0 |
| South America | country-derived | 10 | 0 | 10 | 0 |
| East Asia & Pacific | country-derived | 8 | 0 | 8 | 0 |
| Oceania | static | 16 | 0 | 16 | 0 |
| Africa | country-derived | 30 | 18 | 12 | 4 |

These regions overlap and must not be summed. In particular, broad rectangular African and Southern Asian extents admit Middle East coordinates. Their 18 news/OSINT records are not proof of 18 African or South Asian incidents. South Asia's computed minimum longitude is approximately 42.7 degrees; Africa's maximum longitude approximately 52.5 degrees. Country-derived bounding rectangles are geographic fetch envelopes, not precise country membership tests. Static-only counts were also measured but should not be substituted for the current loaded-boundary state.

Zeros are already present in the editorial API dataset for several regions, before rendering. That demonstrates a supply/eligibility gap for those regions, not a hidden Cesium-only loss. It does not distinguish provider failure from genuinely absent eligible reports without per-source worker logs.

## Historical-view feasibility

The current implementation and live endpoint use 72 hours, not 48. A real request with `window_hours=720` returned `meta.window_hours=72`. Local `MAP_EVENTS_MAX_WINDOW_HOURS` is 72. Conflict-owned records are separately constrained by shared 72-hour eligibility; frontend history policy cannot override that by itself.

After general telemetry exclusion but BEFORE public naval-age filtering and conflict retention, the stored inventory is:

| Requested historical window | All remaining event types | Non-signal rows | Conflict-owned rows |
| --- | ---: | ---: | ---: |
| 24 hours | 305 | 18 | 18 |
| 48 hours | 418 | 26 | 26 |
| 72 hours | 554 | 42 | 42 |
| 7 days | 806 | 92 | 84 |
| 14 days | 1,094 | 188 | 129 |
| 30 days | 1,102 | 192 | 129 |

These are inventory counts, not promised map outputs. Longer windows can add authentic historical reports but cannot turn them into current threats or overcome missing source geography. Historical viewing requires an explicit separate mode across API, frontend expiry, classification and dependency-aware storage retention. Records already physically retired cannot be recovered through a larger query parameter. No deletion or retention control was changed in this audit.

## Rendering and production verification

- Production homepage and both map API routes returned HTTP 200. Both map responses contained 329 events with correct application-origin CORS headers; the prior CORS failure was not reproduced.
- The served entry bundle `bundle.d810b50c.js` matches the local root `production` entry bundle by SHA256. This identifies that artifact only; it does not establish the running worker's Git commit or prove every uncommitted source correction is deployed.
- Recent raw location metadata, valid stored LOCAL coordinates and the live 72-hour API contract show that important prior corrections are active. Full worker revision/configuration and latest per-cycle rejection/merge counters remain unverified.
- `applyHotspotFilters`, `isOperationalMapEvent`, military relevance, current lens, dedicated aircraft/naval exclusion, trusted coordinates and layer visibility all run before or around the hotspot layer. The 42 editorial rows are candidates, not a measured post-filter browser count.
- All 42 pass the existing cluster module's point-eligibility check. The offline spatial algorithm represents all 42 in its output; zero duplicate IDs were returned by the API.
- `ensureHotspotLayer` currently passes maxEvents 1,800, maxCards 92 and **minItemsForCluster 1**. The module default of 2 is overridden; singleton rejection must not be diagnosed using the default alone. Current group counts are below the documented caps. More distant zoom configurations have their own caps.
- Projection discards off-screen/occluded points, zoom changes grouping, EVENT zoom intentionally suppresses aggregate clusters, collision handling affects labels and layer state can suppress graphics. These are inspected conditions, not measured losses in the user's session.
- Existing browser instrumentation is `window.__warzoneHotspotDiagnostics?.()` / `window.__hotspotLayer?.getDiagnostics?.()`. Chrome launch here failed with `browserType.launch: spawn EPERM`; actual rendered nodes, hidden/off-screen counts, selected lens and effective layer state cannot be measured here. Zero is not substituted for unavailable counts.

The missing browser evidence can be collected read-only in production DevTools after choosing the affected region. Record the region, lens and enabled layer switches with this output:

```javascript
console.log(JSON.stringify({
  capturedAt: new Date().toISOString(),
  cameraHeightMetres: window.__warzoneViewer?.camera?.positionCartographic?.height,
  hotspots: window.__warzoneHotspotDiagnostics?.()
}, null, 2));
```

`eventCount`, `cachedClusterCount` and `domNodeCount` measure different stages. A DOM node count alone does not prove that every node is on-screen or unoccluded.

## Validation and proposed corrections — approval required

Existing conflict processing, retention and map-bootstrap tests were run without changing them: **33 passed, one failed, 34 total**. The failure is the extracted expiration-function fixture calling `syncStrikeArcLayerEvents` without providing that dependency. This does not prove a production runtime error, and the fixture was not altered to make it pass. Test log is in the local temporary directory, `stratops-density-tests.log`. No build was run because no implementation was changed.

Recommended next steps, in order:

1. Capture one production browser diagnostic snapshot with region, camera altitude, lens and enabled layers. Compare 42 candidates with the actual post-filter input, cluster count and DOM/projection state. Fix a renderer only if that comparison demonstrates an unintended loss.
2. Review operational reports rejected for geography against original source text and documented locality references. Improve only supported deterministic resolution; retain LOCAL/REGIONAL precision, confidence and provenance. Do not convert country associations into point incidents.
3. Align geographic metadata consumers: either consume existing raw normalized geography consistently or populate top-level country/region from the same verified normalized object. This can improve regional reporting without inventing coordinates. Validate source-vs-incident geography before changing it.
4. Review regional polygon membership versus rectangular fetch envelopes. A narrow country-membership/geometry correction could prevent misleading regional attribution; do not claim it will increase event density.
5. Decide whether to introduce an explicitly historical 24h/48h/7d/14d/30d view. Preserve the active 72-hour map and exclude historical records from current threat totals. Audit storage-release policy before promising historical availability.
6. Verify the actual worker revision and per-source health/log counters using existing deployment diagnostics. No duplicate worker, new source subscription or polling loop is justified by this sample. Repair the isolated test fixture only after approval.

Performance/cost: the proposed metadata consistency and deterministic geography changes need no paid API or additional infrastructure. Longer historical windows increase returned rows, payloads, clustering work and retained storage; existing limits/pagination and offline benchmarks must be evaluated first. No guarantee of zero incremental usage charges is possible. This investigation used bounded reads, a single public map sample per API route and one country-boundary retrieval; it introduced no recurring polling or infrastructure.

Local diagnostic outputs: `.generated/event-density-production-snapshot.json`, `.generated/event-density-cluster-diagnostics.json`, `.generated/event-density-regions.json`, `.generated/event-density-source-diagnostics.json`. Source-specific diagnostics are local evidence and must not be published as a provider inventory.
