# Published Notice map coverage and polygon outlines

## Confirmed causes and changes

1. `createNoticeService().list()` correctly filtered all categories before applying its 200-record widget page. However, `initNoticeLayers().refresh()` treated that page as the complete map snapshot. It removed every existing entity whose notice ID was not on the page. Adding categories could therefore evict an already displayed TFR boundary. This was a shared pagination problem, not evidence of an altitude or GPU allocation limit.
2. The current list template places Previous/Next in a separate pagination container. `showList()` searched only the filter controls, obtaining null instead of the pagination button. Its lookup now covers the existing widget body, preserving the template and intentional button spans.
3. Polygon fill and outline have different closure behavior: Cesium polygon hierarchy defines a closed surface; the explicit outline polyline previously consumed coordinates verbatim. An unclosed Polygon ring could consequently have a missing final outline segment. `polygonOutline()` now appends the existing first Cartesian position when needed, for exterior and hole outlines, including MultiPolygon parts. It does not change source coordinates, close LineStrings, or infer missing vertices.

The shared `validateGeometry()` already closes valid Polygon rings, validates longitude/latitude order, and rejects invalid polygons. `normalizeNotacNotice()` sends provider geometry through that normalizer and preserves published routes as LineStrings. No parser changes were necessary. The exact source geometry behind the screenshot was not supplied: an actual published open route must remain open. The screenshot's specific gap is therefore not independently reproduced or confirmed fixed visually.

## Response and lifecycle contract

- The globe opts into `include_map=true` on its existing `/notices` request. The response adds `mapNotices`, containing all geolocated notices in the same cached, category/status/military/bounds-filtered snapshot.
- `notices`, `limit=200`, `offset`, and pagination retain their existing widget meaning. Other API consumers receive the old response shape unless they opt in.
- The frontend keeps a separate `pageRecords` list for cards. Map reconciliation uses the full map snapshot; page-only unlocated records remain available in the widget. Map selection still resolves the original notice/provenance through the existing record map.
- Notices matching multiple enabled categories remain represented once. A category toggle removes a record only when it no longer matches any enabled notice category.
- Existing cancellation/generation guards, deferred input-safe scene work, eight-entity/four-millisecond chunks, expiry, material/marker caches and single owned notice data source remain in use.
- Unchanged refreshes preserve the widget DOM/collapse state. The panel cache key includes page membership and feed health, so pagination and partial/cached indicators update when needed.
- No provider pagination limits, polling frequency, service cap, CSS, layer defaults or Aircraft/Naval policy were changed. There are no new request types, workers, packages or infrastructure. Opted-in responses are larger and intentionally represent more cached map entities; browser GPU cost and transfer cost were not measured. Existing upstream truncation/partial-feed indicators remain truthful.
- Older APIs without `mapNotices` retain legacy behavior and report `pagination.pageOnly=true`; both the API and frontend updates are needed for the correction to operate. Nothing was deployed.

## Files and functions changed

| File | Functions / changes |
| --- | --- |
| `apps/api/src/routes.notices.js` | `createNoticeService().list()` opt-in cached map snapshot |
| `dev/assets/js/warzone-notices.js` | `readDiagnostics`, new `polygonOutline`, `graphics`, `applyNoticeGraphics`, `scheduleExpiry`, `showList`, `clear`, `refresh` / deferred apply, `sync` |
| `apps/api/test/notice-area-geometry.test.js` | Paginated API diagnostics test extended to check opt-in, bounds, uniqueness and military filtering |
| `apps/worker/test/geospatial-notice-lifecycle.test.js` | 16-state API-to-Cesium fixture, pagination/entity identity, category ownership, closed rings/open routes; existing selected-scale expectations read current CSS defaults |
| This document | Results, limitations and browser procedure |

Existing uncommitted template, stylesheet, status badge and feed health work was retained. No template or stylesheet was edited for this task.

## Measured synthetic matrix

These are test fixture results, **not live provider or browser measurements**. The fixture deliberately contains 866 synthetic records: 708 aviation points; 154 TFR records (152 points, two polygons); two naval records (one circle, one open route); two exercises (one MultiPolygon with two separate areas, one point). All have valid geographic geometry. The test uses the actual API service, normalizer, deduplicator, frontend controller and Cesium Entity/CustomDataSource implementations; browser layout, WebGL and ground primitive rendering are not simulated or claimed verified.

Each area count is a notice count; the two parts of the exercise MultiPolygon are separate entities owned by one notice. Routes are reported separately from closed areas. All source reads across the matrix reused one cached import; 15 initial enabled-state requests plus eight explicit Next-page actions made 23 local fixture requests, with no provider HTTP traffic. Every next-page action preserved all map entity objects and IDs.

N = Aviation NOTAM; T = Airspace/TFR; W = Naval Warnings; E = Military Exercise Areas. 1 = enabled.

| N T W E | Available | Retrieved for map | Widget page | Location-only / rendered markers | Valid areas / rendered area notices | Rendered routes | Excluded by pagination | Entities | Conflicting IDs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 0 0 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 0 0 0 | 708 | 708 | 200 | 708 | 0 | 0 | 0 | 708 | 0 |
| 0 1 0 0 | 154 | 154 | 154 | 152 | 2 | 0 | 0 | 154 | 0 |
| 1 1 0 0 | 862 | 862 | 200 | 860 | 2 | 0 | 0 | 862 | 0 |
| 0 0 1 0 | 2 | 2 | 2 | 0 | 1 | 1 | 0 | 2 | 0 |
| 1 0 1 0 | 710 | 710 | 200 | 708 | 1 | 1 | 0 | 710 | 0 |
| 0 1 1 0 | 156 | 156 | 156 | 152 | 3 | 1 | 0 | 156 | 0 |
| 1 1 1 0 | 864 | 864 | 200 | 860 | 3 | 1 | 0 | 864 | 0 |
| 0 0 0 1 | 2 | 2 | 2 | 1 | 1 | 0 | 0 | 3 | 0 |
| 1 0 0 1 | 710 | 710 | 200 | 709 | 1 | 0 | 0 | 711 | 0 |
| 0 1 0 1 | 156 | 156 | 156 | 153 | 3 | 0 | 0 | 157 | 0 |
| 1 1 0 1 | 864 | 864 | 200 | 861 | 3 | 0 | 0 | 865 | 0 |
| 0 0 1 1 | 4 | 4 | 4 | 1 | 2 | 1 | 0 | 5 | 0 |
| 1 0 1 1 | 712 | 712 | 200 | 709 | 2 | 1 | 0 | 713 | 0 |
| 0 1 1 1 | 158 | 158 | 158 | 153 | 4 | 1 | 0 | 159 | 0 |
| 1 1 1 1 | 866 | 866 | 200 | 861 | 4 | 1 | 0 | 867 | 0 |

Additional tests retain a TFR entity while enabling other categories, preserve a TFR/exercise overlap until both owners are disabled, and verify polygon exteriors/holes, MultiPolygon, Circle, open LineString/corridor behavior, stale responses, region changes, local expiry, screenshots and popup controls. Tests assert coordinate inputs are unchanged by outline closure.

## Local validation and remaining browser checks

Run the scoped suite:

```powershell
node --test --test-isolation=none apps/worker/test/geospatial-notice-lifecycle.test.js apps/api/test/notice-area-geometry.test.js apps/api/test/geospatial-notices.test.js apps/api/test/notices-integration.test.js apps/worker/test/notice-button-label.test.js apps/worker/test/notice-tactical-capture.test.js apps/worker/test/notices-dragging.test.js apps/worker/test/optional-notice-startup.test.js
```

Result: 105 passed, zero failed. JavaScript syntax checks passed. Test log: `.generated/notice-regression-test.log`.

`npm run build` passed in the existing isolated wrapper at `.generated/air-patrol-validation/workspace`, which imports the current repository build configuration/source and redirects outputs to its own `production` and `public-site`. Build log: `.generated/air-patrol-validation/notice-independence-build.log`. Existing asset-size/performance warnings remain. Root deployment outputs were not rebuilt or replaced.

The read-only artifact validator also passed:

```powershell
& .\scripts\deploy-production.ps1 -SkipBuild -ValidateOnly -BuildDirectory '.generated/air-patrol-validation/workspace/production'
```

It verified 29 application JavaScript/CSS assets, 392 Cesium assets and 74 GLB assets without AWS requests. No commit, push or deployment occurred.

Chrome launch was attempted with the existing Playwright dependency and installed Chrome channel; it failed with `browserType.launch: spawn EPERM`. No dependencies were installed. Actual visual closure, ground polyline rendering, performance and live counts remain unverified.

For manual browser verification, use the local frontend **and updated local API**, select the same region and retain the same camera pose. Test the 16 rows above through the existing layer controls. After each existing request/chunk finishes, capture:

```javascript
console.log(JSON.stringify(window.__stratopsNoticeDiagnostics?.(), null, 2));
```

In Network, inspect the existing `/notices?include_map=true...` response: `total` is available filtered notices, `notices.length` is widget page size, `mapNotices.length` is retrieved geolocated notices, and `diagnostics.matchedGeometry` describes all matching geometry. Frontend diagnostics expose `pageReceived`, `received`, `withGeometry`, geometry classifications, `rendered`, `renderedBoundaries` (includes routes), `renderedLocationMarkers`, `entityCount`, duplicate IDs and pagination status. An entity count verifies allocation, not pixel visibility; inspect the globe as well.

Enable TFR alone, note a specific boundary and its notice ID, enable the other categories, then advance the widget page. The same boundary must remain visible and selectable. Disable categories individually, check shared-category notices, inspect popup metadata, return to the original camera angle and inspect the closing edge. Preserve a genuinely open route. Repeat in other regions with actual published areas. Do not enable unsupported feeds or issue extra provider requests for this validation. Upstream partial snapshots can still lack data; this change cannot restore geometry a provider did not supply.
