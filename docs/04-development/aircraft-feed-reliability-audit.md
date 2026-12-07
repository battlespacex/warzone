# Aircraft feed reliability and historical-data audit

Audit date: 2026-12-07. Local implementation only. Production Supabase queries were SELECT-only; HTTP checks were bounded reads. No provider credentials, identifiers, positions, or movement histories are included. No ingestion, eligibility, retention, quota, or deployment configuration was changed.

## Measured production evidence

These are separate samples of a changing database, not simultaneous throughput measurements.

| Measurement | Aircraft | Naval |
| --- | ---: | ---: |
| Stored `tracks` at 18:07:04 UTC | 46,142 | 2,109 |
| Updated within 5 minutes | 201 | 59 |
| Updated within 24 hours | 1,385 | 401 |
| Latest update in that sample | 18:05:56 UTC | 18:06:56 UTC |
| Legacy history rows in that sample | 2,312 | 2,373 |

At 18:12:27 UTC, military aircraft `tracks` contained 2,308 rows updated within 72 hours, all with valid coordinate ranges; 224 were updated within eight minutes. The public `/events/aircraft` read returned HTTP 200 and 1,000 records. `/health` returned HTTP 200. Both responses allowed the application origin through CORS. A healthy global API does not prove regional visibility, correct classification, or browser rendering.

| Pipeline stage | Verified result | Remaining uncertainty |
| --- | --- | --- |
| Provider response | Anonymous ADSB.lol ledger last HTTP 200; Airplanes.live anonymous ledger last HTTP 403 | Full deployed provider configuration, individual credential authorization, coverage and per-cycle rejection counts |
| Ingestion/normalization | Fresh aircraft and naval database writes continue | No accessible live EC2 cycle logs/profile; raw received/rejected totals unmeasured |
| Storage | Counts above; current aircraft rows have valid coordinate ranges | Valid ranges alone do not prove geographic precision or correct identity |
| API delivery | 1,000 returned aircraft; local route has a 1,000-record latest-first cap and 72-hour update window | Deployed source revision not compared with local HEAD; older history is truncated |
| Client eligibility | Region, subtype, trainer exclusion, identity and active/freshness checks exist | Actual rejected counts in the affected Chrome session unmeasured |
| Cesium/widget | Confirmed request/loading defects described below | No browser entity counts, FPS, memory or visual success measurements |

Provider quota account keys are hashed before storage. Anonymous ledgers were matched using deterministic hashes of public policy labels, without reading credentials or cached response bodies. ADSB.lol's ledger was updated at 18:06:03 UTC; its recorded latest response was HTTP 200 at approximately 18:05:56 UTC. Airplanes.live recorded HTTP 403 at 14:31:22 UTC and a subsequent access backoff. This does not identify whether the 403 resulted from licensing, access-tier changes, authentication, or another access policy. Ledger attempt totals are cumulative, not a daily request count. Unmatched provider accounts cannot be labelled disabled or healthy.

## Existing provider inventory

Aircraft registry: `apps/worker/src/tracking/aircraft/registry.js:createAircraftProviders` and `configuredAirplanesLive`. Adapter files are under the adjacent `providers/` directory. Defaults below are source defaults, not verified production activation or permission.

| Provider / adapter | Existing role and access gates | Availability / licensing finding |
| --- | --- | --- |
| ADSB.lol / `adsb-lol.js` | Default enabled; public military observations, freshness checks, shared quota/backoff | Recent production HTTP 200. Current official anonymous limit is 500 requests/day/IP, with HTTP 429 and Retry-After. Data ODbL 1.0; attribution/share-alike obligations require review. Registry does not attach a provider key. |
| Airplanes.live / `airplanes-live.js` | Default enabled; military/regional observations and lookups; bounded requests, three-minute cache/interval; optional key requires published OpenAPI header security scheme | Production anonymous HTTP 403 confirmed. Current plans distinguish noncommercial from commercial access. Exact authorized production access not verified. Invalid local access configuration disables this adapter only. |
| ADSB.one / `adsb-one.js` | Default enabled; public military endpoint, readsb normalization | Current availability and reuse terms not verified. Do not treat public accessibility as permission. |
| adsb.fi / `adsb-fi.js` | Default off; explicit license-approval flag required | Official terms restrict commercial use; existing gate retained. No production authorization verification. |
| ADS-B Exchange / `adsb-exchange.js` | Default off; explicit key and endpoint required | Contract/entitlement and live status unverified; no restriction bypass. |
| OpenSky / `opensky.js` | Default off; anonymous or OAuth client credentials; existing minimum interval/quota | Official operational REST use requires prior written agreement even for nonprofit operation. Production authorization and status unverified. |
| Plane Alert DB / `plane-alert-db.js` | Default enabled; military identity CSV, 24-hour cache; not a position feed | Cannot supply missing live positions. Dataset licensing must be respected independently of software licensing. |
| SkyLink / `skylink.js` | Key-gated enrichment of existing candidates; hourly minimum, seven-day positive/negative identity cache and internal monthly budget | Not a replacement global live-position feed. Production entitlement/status unverified. |
| SkySpy / `skyspy.js` | Explicit enable, aircraft enable, usage approval and host authorization; REST/optional stream | Coverage-specific input, independent identity qualification; production access and permissions unverified. |

Naval registry: `apps/worker/src/tracking/naval/registry.js:createNavalProviders`; adapter files under `tracking/naval/providers/`.

| Provider | Existing access and activation | Licensing / live verification |
| --- | --- | --- |
| AISStream | Default enabled, API key required; persistent WebSocket/cache/stream lease | Credential validity, current terms and upstream session status not verified. Fresh naval writes do not establish which provider supplied them. |
| Fintraffic / Digitraffic | Default enabled; public MQTT, bounded snapshot/cache/reconnect | Official CC BY 4.0 permits commercial reuse with attribution. Geographic coverage is limited; live session not measured. |
| Kystverket | Default off; public Norwegian AIS adapter | Code cites Norwegian open-government terms and restricted vessel classes; current service/terms need external confirmation. |
| BarentsWatch | Default off; OAuth client credentials | Registration/attribution gates; actual account rights and status unverified. |
| VesselAPI | Default off; API key, five-hour minimum, seven-day identity cache/internal monthly budget | Existing enrichment budget is not evidence of an account entitlement. |
| OpenAIS | Default off; configured service/token | Service-specific access and redistribution terms unverified. |
| MarinePlan | Default off; configured key/area | Account permissions and live availability unverified. |
| AISHub | Default off; username and 60-second minimum | Contribution/access and reuse permission require verification. |
| MarineTraffic | Default off; API key | Account/product-specific permission; no free or commercial rights assumed. |
| Spire | Default off; token | Contract-specific permission; status unverified. |
| VesselFinder | Default off; API key | Account/product-specific permission; status unverified. |

Separate naval-intelligence publication/catalog integrations under `apps/worker/src/naval-intel/` are informational sources, not additional live AIS position providers. No new feeds were enabled or probed.

Official sources checked:

- https://www.adsb.lol/docs/open-data/free-adsb-api
- https://airplanes.live/api-plans/
- https://airplanes.live/api-docs/
- https://github.com/adsbfi/opendata
- https://opensky-network.org/about/terms-of-use
- https://www.digitraffic.fi/en/terms-of-service/

REST Countries is absent from the inspected aircraft/AIS ingestion and aircraft feed paths. Its restriction is not a demonstrated cause of this failure. This is not a claim that it is unused elsewhere in StratOps. Being free or generating no revenue does not establish rights to operational API access.

## Confirmed code defects and local correction

1. `dev/assets/js/supabase.js:api.getAircraftTracks` had no deadline on either HTTP delivery/body parsing or direct Supabase retrieval. A pending request held the shared refresh promise indefinitely. It also discarded HTTP failure status.
2. `essential.js:refreshAircraftHistoryCache` swallowed fetch errors, and its `finally` cleared the loading flag without scheduling a widget refresh. A widget rendered while a request was pending could retain its loading text after the request completed.
3. `getAircraftWidgetItems` reduced empty/error/history conditions to loading or a generic empty message. It could not distinguish an unavailable feed from a valid empty regional result.

The correction adds one 20-second deadline per existing request, cancellation propagation and cleanup, retained HTTP status, request error state, a completion-triggered widget render, and explicit loading/empty/historical/delayed/unavailable/connection-failure messages. Retained records and their timestamps are preserved. Existing `.wz-aircraft-empty` styling is reused, including informational status alongside retained records. No retry loop, subscription, polling interval or eligibility rule was added. A generic API failure is not claimed to prove a particular provider outage.

Modified functions: `api.getAircraftTracks`, `refreshAircraftHistoryCache`, `getAircraftLivePipelineDiagnostics`, `getAircraftWidgetItems`, `renderAircraftMovementsWidget`. New helpers: `boundedAircraftRequest`, `aircraftFeedPresentation` in `warzone-aircraft-feed-state.js`.

## Additional findings requiring review, not changed

- The optional public-air fallback treats a successful empty response as active. When explicitly enabled, that state makes active widget records depend on public live keys instead of the database source. An empty or heavily filtered response can therefore yield zero despite database observations. Default fallback enablement is off; deployment/browser configuration is unverified. Do not alter eligibility without reviewing which feed is authoritative.
- `server.js:handleAircraftFeedProxy` has a shared upstream promise without an abort deadline. A hung upstream can retain it across client timeouts. Its direct fetch also does not use the worker's shared quota store. This needs a separately reviewed proxy/quota correction; no backend behavior was changed here.
- `normalizeAircraftHistoryRow` prioritizes update/last-seen timestamps for activity classification. A database update is not necessarily a new source observation. A follow-up should verify observed-time provenance before any freshness-policy change.
- The 1,000-row delivery cap limits access to older records from the 72-hour working window. It did not explain a globally empty response at audit time. Do not increase limits indiscriminately.
- Current provider-health code distinguishes empty successful responses from failures and maintains per-provider backoff/in-flight guards. The worker's dedicated aircraft poller prevents overlapping cycles. No evidence justified changing their frequency or Phase 1 optimizations.

## Historical capabilities and retention

`adsb-worker.js:upsertAdsbTrackHistory` upserts `aircraft_tracks_log` on `track_key`; `ais-worker.js:upsertNavalTrackHistory` upserts `naval_tracks_log` on `mmsi`. They are last-known snapshots, not time-series tracks. The production audit confirmed one row per distinct identity in both logs. Never interpret an API array of those snapshots as a reconstructed historical route.

At 18:12:27 UTC, aircraft history had 2,311 rows and no `ended_at` values; five observations had just crossed the 72-hour cutoff. The oldest last-seen was December 4 at 18:10 UTC. `index.js:pruneStaleData` explicitly prunes aircraft log observations older than 72 hours on its existing schedule; this small boundary overrun is not proof that pruning is broken. Naval legacy history held 2,373 distinct vessel snapshots, with oldest last-seen June 3. No complete physical naval-history retention guarantee was established by this audit.

The aircraft history route queries a selected identity's log within 24 hours and a bounded limit, but the one-row upsert does not provide sufficient successive positions for a flight replay. Private naval history has separate asset/position tables, premium server authorization, bounded requests and auth-loss cleanup in source. **Both private tables are absent from the connected production database.** Those history routes therefore cannot be considered working there. No SQL installation or access-policy change was performed.

Proposed experience for later review: keep Live distinct from an explicitly titled Historical / Last-known mode; show observation time, delay, source and precision; reuse current authorized access gates. Show snapshot-only information when that is all that exists; never interpolate missing movements or call stale positions live. Start with already retained, lawfully redistributable, appropriately delayed observations. Selecting delay rules, enabling unavailable naval storage, adding aircraft time-series storage or extending retention requires separate review and is outside this implementation.

## Validation and limitations

The new regression suite exercises stalled operations, abort propagation, success, error/status preservation, direct database cancellation, loading/empty/history/delay states, refresh coalescing, failure recovery and superseded requests. Source syntax checks passed. Focused combined suite: 99/99 passed, including all configured-region Aircraft/Naval state combinations, confirmations, worker overlap safeguards, provider-health isolation and private naval writer tests. This is not browser-rendering evidence.

Broader existing provider adapter tests are not clean: the ADSB.lol suite encountered two failures; Airplanes.live six; a repeated naval adapter run encountered one AISHub failure. These fixtures invoke the existing shared/persistent quota layer, producing local `QUOTA_HELD`/429 results instead of mocked responses (or preventing the expected mocked request). The affected worker/test implementations were not changed for this task. These failures do not prove production provider behavior; do not bypass production quota safeguards to make tests pass. Detailed local outputs are under `.generated/aircraft-feed-validation/`.

Chrome launch again failed with `browserType.launch: spawn EPERM`. No browser rendering, memory or FPS result is claimed. AWS CLI production identity access was not available in this session, so live EC2 scheduler logs, actual provider environment, and the deployed Git revision were not verified. The database and public API measurements above are live evidence; local source defaults are not deployment evidence.

## Existing-browser verification

After reviewing and running the local app, enter a region, enable Aircraft, and inspect the widget. Exercise all four Aircraft/Naval combinations without changing other layer selections. In DevTools, log only aggregate diagnostics:

```js
const d = window.__getWarzoneAircraftPipelineDiagnostics?.();
console.log({
  fetchState: d?.historyFetchState,
  fetchPending: d?.historyFetchInFlight,
  httpStatus: d?.historyHttpStatus,
  lastSuccessfulRead: d?.historyLastLoadedAt,
  publicCached: d?.publicAir?.cachedTrackRecords,
  publicRendered: d?.publicAir?.renderedTrackKeys,
  widgetState: document.getElementById('wz-aircraft-panel')?.dataset.feedState,
  widgetRows: document.querySelectorAll('#wz-aircraft-panel .wz-aircraft-item').length
});
```

Check the `/events/aircraft` status and record count in Network without sharing response positions or identifiers. Test a valid empty region/filter, Recent/Ended with retained observations, offline mode with cache, a blocked request, and recovery. Loading must end within the request deadline once the tab is executing; failed refreshes must retain records with a warning. Repeated toggles must not clear unrelated layers or duplicate subscriptions. Confirm timestamps remain visible and stale records are never labelled live. Background tabs can suspend JavaScript timers; a deadline is not a guarantee that a suspended tab executes UI updates in real time.
