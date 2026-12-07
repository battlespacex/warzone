# Satellite observations: integration, simplified navigation and validation

Local implementation and public-service checks: December 4, 2026. No production deployment, database migration, commit, push, service restart, new account, paid dependency or infrastructure provisioning was performed.

## Result and scope

The existing observation worker stores one Copernicus observation per event. The event enrichment and viewer assumed that all imagery was Copernicus. The extension preserves that worker, schema, event association, cyan markers and existing popup. A read-only event endpoint adds bounded on-demand discovery from other providers; it does not download scientific products or create another orbital tracking system.

The subsequent navigation request supersedes the original source-dropdown design. The final interface has **no source dropdown, provider-selection handlers or imagery-type dropdown**. The existing footer places the current provider/collection on the left and Previous / counter / Next on the right. Navigation is hidden for zero or one valid image. Zoom, pan and Reset view use separate controls above the image. Required information text remains accessible through the existing icon font, mouse and keyboard.

All provider availability/configuration details remain in the backend response; they are not displayed as notices alongside successfully loaded imagery. Search failure retains an existing valid Copernicus image. Rendering failures remove that image from navigation and advance to another valid result or the existing empty/error state. Navigation reuses the session's results and does not search again.

## Files and functions

| File | Task changes |
| --- | --- |
| `apps/api/src/observation-providers.js` (new) | Central provider/collection registry, environment flags, limits and URL boundaries. |
| `apps/api/src/satellite-observation-service.js` (new) | STAC, ASF and GIBS adapters; metadata normalization; authoritative-product dedupe with alternative source references; preview verification; bounded concurrency, rate limits, caching, coalescing and cancellation. |
| `apps/api/src/routes.events.js` | `createSatelliteObservationsHandler` and `/events/:id/observations` registration. Existing event routes and handlers remain. |
| `apps/api/src/satellite-context.js` | `toPublicSatelliteContext`: null cloud values stay unknown and SAR does not become 0% cloud cover. |
| `dev/assets/js/supabase.js` | `api.getSatelliteObservations`: existing API origin, cancellation signal. |
| `dev/assets/js/essential.js` | `normalizeSatelliteContextForPopup`, `openSatelliteImageryViewer`, `closeSatelliteImageryViewer` and existing Satellite action: shared metadata, on-demand discovery, empty state, cancellation and controls integration. Rendering the selected observation updates image and metadata together through the existing renderer. |
| `dev/assets/js/warzone-observation-controls.js` (new) | `navigableObservations`, `mountObservationControls`, `closeObservationControls`: unified navigation, valid-image counts, existing-popup lifecycle, image view tools, tooltip and failed-image handling. |
| `dev/partials/popups.html` | Editable `tpl-wz-observation-controls` template. Nested icon spans are preserved; JavaScript updates dedicated labels and disabled/hidden states. |
| `dev/assets/css/warzone-components.css` | Dedicated observation toolbar, navigation, separate view controls and tooltip classes using existing typography/colour tokens. Existing responsive viewer layout remains. |
| `apps/api/test/satellite-observations.test.js` (new) | Registry, normalization, provenance, safety boundaries, isolation, concurrency, cancellation, caching, GIBS and route tests. |
| `apps/api/test/satellite-observation-controls.test.js` (new) | Actual HTML-template fixture and controller event-handler tests for cross-provider navigation, metadata selection, zero/single counts, render failures, cancellation, zoom/pan/reset and tooltip. |
| `scripts/verify-satellite-observations.mjs` (new) | Explicit read-only live catalogue/preview check and local sample download; not a worker job. |
| This document (new) | Evidence, configuration, limitations and validation. |

These files already contained unrelated pending reporting, strike and user styling changes where applicable. Those changes were not reverted. Cesium initialization, camera, orbital satellites, aircraft/naval tracking and observation marker code were not edited for this task.

## Provider and collection evidence

“Operational” is a per-search result requiring catalogue results plus an accessible PNG/JPEG signature, not a static label assigned because an endpoint exists. Full downloaded samples from five access providers were also decoded and visually inspected locally. That does not substitute for testing the assembled popup in Chrome.

| Provider | Implemented/verified | Restrictions and remaining gaps |
| --- | --- | --- |
| Copernicus | Existing Sentinel-2 L2A / Sentinel-1 GRD worker, stored event observations and source quicklook resolution preserved; existing tests pass. | No fresh authenticated production worker run was performed. Existing server credentials/quota controls remain unchanged. |
| Microsoft Planetary Computer | Public STAC Sentinel-2 L2A searches and official rendered previews returned real imagery. NAIP catalogue and public JPEG access also checked. | Only these collections enabled. Landsat, Sentinel-1 RTC/GRD, MODIS and VIIRS catalogues are not claimed as supported display paths without a verified suitable preview. No Pro service or Azure resources used. |
| ASF | Public Sentinel-1 GRD metadata and actual SAR browse imagery verified, including the provider's restricted redirect chain. | Raw downloads may require Earthdata. ALOS, ALOS-2, NISAR and paid/on-demand processing are not enabled. |
| INPE / CBERS | `CBERS4-WFI-16D-2` and `CBERS4-MUX-2M-1` returned real Brazil-region composite previews. `mosaic-cbers4a-paraiba-3m-1` collection and CC BY 4.0 metadata were discovered; the adapter verifies each returned preview before publishing it. | CBERS-4A mosaic render not exercised in these examples. No claim of global coverage, operational 3 m resolution, Amazonia-1 availability or newly verified high-resolution worldwide imagery. Composite intervals and supplied colour mappings are preserved. |
| USGS | LandsatLook STAC collections `landsat-c2l2-sr` and `landsat-c2l1` discovered. | **Authentication required; disabled.** A real browse request redirected to USGS/Earthdata login. No authenticated browse/download adapter or M2M credentials were configured; this is not a functional imagery connection. |
| Element 84 | Real Sentinel-2 L2A catalogue/browse imagery, including an alternative source for the same full Sentinel product. | Only explicitly allowed public Sentinel preview hosts/paths. No requester-pays/S3-scheme assets, Landsat raw objects or arbitrary remote URLs. `sentinel-2-c1-l2a` is registered but was not independently rendered in the saved samples. |
| NASA GIBS | Real MODIS Terra, MODIS Aqua and VIIRS SNPP natural-colour WMS previews, with dates validated against GetCapabilities. | Daily regional environmental mosaics; exact acquisition time is unavailable. They are not incident-centred high-resolution scenes or evidence of an event. No NASA key required for these public WMS calls. |
| EUMETSAT | Availability/configuration entry retained. | **Usage restricted; disabled.** A specific collection's licence, commercial display terms and entitlement must be reviewed before implementing/enabling its delivery. No claim of a connected Meteosat adapter. |
| SSEC | Availability/configuration entry retained. | **Configuration required; disabled.** MCFETCH registration/key and collection-specific usage/redistribution review required. No claim of a functional authenticated adapter. |

## API, storage and access

`GET /events/:id/observations` accepts an existing UUID only. It resolves the event through the existing Supabase client and rejects missing events, archived naval signals and unsafe/non-local coordinates. Clients cannot submit arbitrary provider URLs, bounding boxes, raw downloads or processing jobs. The endpoint is read-only; no new schema, tables, storage buckets, database policy changes or provider result persistence is required.

The endpoint follows the existing public event-read boundary. New discovery UI access follows the enabled Satellite Observations layer and existing trusted-location policy. Existing guest/premium layer controls and authentication code were not changed. Production authentication/guest acceptance remains a smoke-test requirement; this implementation does not claim that the existing public event API is a new premium authorization boundary.

New results are bounded in-memory metadata, not S3 archives. Existing `event_satellite_observations` uniqueness and its Copernicus worker remain untouched. Discovery is on demand from the observation popup or the eligible event's existing Satellite action. It does not poll all events or add overlapping markers for alternative providers.

Metadata retains original producer, mission, access provider, product identifier, dates/intervals, processing, attribution and source references separately. Missing values stay null/“Not available”; cloud cover is “Not applicable” for SAR. Displayed previews are not labelled full resolution. Dedupe uses authoritative Sentinel product URIs/IDs; it does not merge observations simply because they share a mission/time. Products without a common authoritative cross-provider ID remain separate rather than being speculatively merged.

## Bounded configuration and authentication

The API's existing secure server environment may override:

```dotenv
SATELLITE_OBSERVATION_CONCURRENCY=3
SATELLITE_OBSERVATION_TIMEOUT_MS=10000
SATELLITE_OBSERVATION_CACHE_SECONDS=300
SATELLITE_OBSERVATION_REQUESTS_PER_MINUTE=60
```

Concurrency is capped at four; timeout at 20 seconds per request; collection/result cache at 15 minutes; rate at 120 actual HTTP requests/minute including redirects. Default values above apply without environment changes. Provider work also has a bounded deadline. Maximum 24 in-flight discovery keys, 100 result-cache entries and 20 frontend cached event results. Closing the popup cancels its subscriber; shared work is cancelled once no subscribers remain. There are no provider polling timers or new render loops.

Individual public adapters may be disabled using `SATELLITE_OBSERVATION_PLANETARY_COMPUTER_ENABLED=false`, `..._ASF_ENABLED=false`, `..._INPE_ENABLED=false`, `..._EARTH_SEARCH_ENABLED=false` or `..._GIBS_ENABLED=false`. Existing Copernicus worker configuration is separate and unchanged. Setting an enable flag does not bypass hard-disabled restricted/configuration-required services.

Permanent credentials were not read, generated, changed, logged or added to Git. The implemented public Microsoft paths use public thumbnails and the official rendered-preview endpoint; Azure object SAS issuance/renewal is handled by that provider's visualization service. StratOps does not download protected raw blob assets or return permanent credentials. This is not a general authenticated SAS-asset download implementation.

For currently disabled services:

1. **USGS:** use [EarthExplorer](https://earthexplorer.usgs.gov/) / [Earthdata Login](https://urs.earthdata.nasa.gov/) to obtain the required existing account entitlements. Review [M2M](https://m2m.cr.usgs.gov/) account/API access if needed. Before any enablement, an authenticated server-side browse adapter must be implemented and tested with its applicable terms; adding an environment key alone is insufficient.
2. **SSEC:** register for a free API key through [MCFETCH](https://mcfetch.ssec.wisc.edu/), review the intended collection and redistribution permission, then implement/test server-side delivery. Do not place its key in a frontend URL or logs. No SSEC environment key is currently consumed by this implementation.
3. **EUMETSAT:** use the [data-access documentation](https://user.eumetsat.int/data-access) to select a particular free collection and verify its licence/entitlement for the intended commercial display. Do not assume all free catalogue entries have identical rights.
4. **ASF raw data:** [Earthdata registration](https://urs.earthdata.nasa.gov/) may be needed for scientific downloads; they are not part of this browse-only implementation. Do not enable HyP3 jobs or large raw downloads as a workaround.

## Licensing, attribution and cost

- Sentinel imagery use is governed by its [Copernicus data licence](https://ewds.climate.copernicus.eu/licences/ec-sentinel) and [CDSE terms](https://dataspace.copernicus.eu/terms-and-conditions), distinct from general portal content. Attribution is included in observation metadata. No endorsement is implied.
- Public Microsoft catalogue access does not require an account; its [preview terms](https://planetarycomputer.microsoft.com/terms) still apply, alongside each underlying dataset's terms. [SAS documentation](https://planetarycomputer.microsoft.com/docs/concepts/sas/) describes protected blob access, which is not used as a raw-download path here. USDA documents NAIP public-domain history in its [official notice](https://www.fsa.usda.gov/Internet/FSA_Notice/ap_26.pdf); the current catalogue's producer/licensor metadata is retained, not replaced by a blanket commercial-rights claim.
- INPE's selected collections declare CC BY 4.0, including [CBERS4-WFI-16D-2](https://data.inpe.br/bdc/stac/v1/collections/CBERS4-WFI-16D-2). Attribution identifies INPE/Brazil Data Cube; supplied composites are not represented as unmodified single acquisitions.
- [Earth Search's official documentation](https://github.com/Element84/earth-search) identifies requester-pays objects. They remain excluded. Public catalogue access is not a licence for every indexed asset.
- NASA GIBS documents [public WMS/WMTS access](https://nasa-gibs.github.io/gibs-api-docs/access-basics/) and [data-use acknowledgments](https://nasa-gibs.github.io/gibs-api-docs/). Attribution identifies NASA EOSDIS GIBS and the instruments; the imagery disclaimer rejects independent event confirmation.
- [EUMETSAT terms](https://www.eumetsat.int/about-us/terms-use) distinguish website content from satellite data policies. Its service remains disabled pending collection-specific review. MCFETCH's free registration is not treated as proof of blanket redistribution rights.

No new paid service/resource was introduced. Extra public-service requests, existing backend CPU/network traffic and client image transfer still have potential incremental costs. Zero additional AWS spend has **not** been established; production metering/billing was not inspected. Runtime imagery is loaded directly from the verified provider rather than automatically archived in S3 or processed into GeoTIFFs locally.

## Actual validation and remaining limits

- **45 targeted tests passed**, including the existing Copernicus suites and new provider/controller tests. Log: `.generated/observation-tests.log`.
- **27 adjacent event delivery/map/public normalization/naval access tests passed**. Log: `.generated/observation-nearby-tests.log`.
- Final combined run after the navigation revision: **72/72 passed**. Log: `.generated/observation-final-tests.log`.
- The existing satellite viewer/marker integration test passed separately. The broader unrelated dev-inspection suite had two failures against existing dev-panel/entry-tuner expectations in unchanged files; they were not rewritten to make it pass.
- Real live examples: California coastal/urban region and Brazil urban/agricultural region. Recorded discovery times: **5,583 ms** and **4,251 ms**; cached reads **0.04 ms** each. These are individual local API samples, not production latency or browser FPS benchmarks. Result counts were eight and eleven unique image records, including clearly labelled regional mosaics, not invented source/coverage statistics.
- Real full sample images from Microsoft, Element 84, ASF, INPE and GIBS decoded and were visually inspected. Element 84's saved image is an alternative source for a deduplicated Sentinel product. Evidence: `.generated/satellite-observation-validation/` and `.generated/observation-live-summary.json`.
- Production build passed in the existing isolated validation workspace: application **41,653 ms**, marketing **1,996 ms**. Existing marketing large-asset warnings remain. Log: `.generated/air-patrol-validation/satellite-observation-final-build.log`.
- Frontend asset validation passed: **29 JS/CSS, 392 Cesium and 74 GLB assets**. No AWS calls were made by validation. Root production/deployment outputs and unrelated work were preserved.
- Syntax and whitespace checks passed, with Git line-ending warnings only.
- A real Chrome launch was attempted and failed with **`spawn EPERM`**. DOM-fixture/controller behavior was tested, but actual popup appearance, responsive layout, pointer gestures, image enlargement at all resolutions and the live authenticated user flow remain unverified in a browser. The existing viewer supports bounded image zoom/pan/reset; a separate full-screen enlargement mode was not added.
- Fresh production Copernicus credentials/worker activity, USGS authenticated imagery, EUMETSAT, SSEC, additional Landsat/SAR collections, CBERS-4A rendering and Amazonia-1 remain unverified or disabled as described above. This is not a claim that all nine sources are functional.

After an approved API/frontend deployment, enable the existing Satellite Observations layer, open a cyan marker (or a trusted-location event's Satellite action), navigate across the returned images, and check metadata, single/empty navigation, close/reopen cancellation and mobile layout. No source picker or unavailable-provider toolbar notice should appear. Production deployment and browser acceptance are separate from the completed local code/test work.
