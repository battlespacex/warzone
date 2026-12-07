# Airspace and Cyber Status coverage implementation

Validated locally on December 5, 2026. No deployment, environment change, service restart, database mutation, commit or push was performed.

## Findings

This was a collection and evidence-lifecycle problem as well as a presentation problem:

1. Read-only production inspection found 67 stored status reports, none fetched in the previous 24 hours. Only two had country attribution; 65 were unattributed. The newest retrieval in that sample was October 30. These are stored reports, not 67 independently assessed countries. No fresh nationwide normal assessment was available.
2. The local worker environment explicitly has `STATUS_FEED_ENABLED=false`. This prevents its existing status ingestion loop from starting. The actual production environment/process flag was not inspected and must not be inferred from the local file.
3. Previously, global country rows were derived from available events and capped. They did not guarantee evaluation of the configured country union.
4. Country normalization lacked aliases used by the UI, including Palestine, Turkey and DR Congo.
5. Generic short publication-age filters excluded older aviation bulletins that remained officially valid. The database route also selected by original publication date rather than successful retrieval. The frontend source-report filter had the same age problem.
6. Country classification did not distinguish insufficient evidence from stale, previously supported evidence. Request failure was conflated with evidence freshness. The preview cache could preserve a failed source during incremental refresh and discard it at cycle completion.

News or NOTAM absence remains insufficient proof of NORMAL. Country association does not establish nationwide impact. Existing strict scope, verification and confidence checks remain in place.

## Implementation and exact change locations

| File | Functions / change |
| --- | --- |
| `apps/shared/country-reference.js` | Existing country lookup aliases; new `listLocalCountries()` uses the existing ISO inventory. |
| `apps/shared/status-signal-policy.js` | `toPublicStatusSignal`, `assessStatusSignal`, `createCountryStatusClassifier`: validity, freshness, ISO matching, classification, source availability and in-process previous classification; new `evaluateCountryStatuses`, `countryStatusTooltip`. |
| `apps/worker/src/official-status-adapters.js` | New `parseEasaBulletins`, `parseIodaSummary`; extend `getOptionalStatusSources`, `fetchOptionalStatusSource` using the existing ingestion system. |
| `apps/worker/src/status-sources.js` | Register the official active EASA catalogue with a 15-minute cache. |
| `apps/worker/src/status-fetcher.js` | `fetchSingleStatusSource`: dispatch EASA and optional IODA through existing timeout, quota, backoff and last-valid cache. |
| `apps/worker/src/status-filter.js` | `enrichStatusItem`: recognize structured records only from the dedicated approved adapters. |
| `apps/worker/src/status-feed-runner.js` | `filterRecentItems`: retain currently valid EASA bulletins; `createStatusFeedCache`: retain failed sources through completion without changing original retrieval times. |
| `apps/api/src/routes.events.js` | Existing status-feed route selects recent retrievals, keeps the bounded 300-row response and adds independent country evaluations. Unrelated observation-route work was preserved. |
| `dev/assets/js/essential.js` | `rankCountryRows`: global configured-country union; `isCurrentStatusReport`: bulletin validity; `renderStatusFeedRows`: freshness independent of request availability; `renderAirspaceStatus`, `renderCyberStatus`: readable badges and evidence tooltips. |
| `dev/assets/js/warzone-country-status-tooltip.js` | New `installCountryStatusTooltip`: once-bound delegated hover, focus, Escape and scroll handlers; shared tooltip using existing classes. |
| `dev/assets/css/warzone-components.css` | Map ADVISORY, MONITORING, LIMITED DATA and STALE DATA to the existing neutral badge styling. No widget dimensions or typography changes. Other existing CSS changes were preserved. |
| `apps/api/test/country-status-coverage.test.js` | New focused regression fixtures covering country evaluation, publication validity, stale expiry, provider failure, cache retention, IODA gates and tooltip binding. |
| `apps/api/test/status-classification.test.js` | Update country-level expected vocabulary; retain underlying national-evidence safeguards. |
| `apps/api/test/status-feed-route.test.js` | Supply the shared evaluator in the existing route fixture. |
| `apps/worker/test/regional-status-country-rows.test.js` | All regions, existing disclosure rendering, expiry scheduling and valid old bulletin visibility. |
| `apps/worker/test/status-feed-reliability.test.js` | Distinguish fresh cached evidence from unavailable sources. |
| `scripts/verify-country-status.mjs` | Explicit read-only public EASA validation against actual configured region lists; writes local aggregate verification output. |
| `docs/04-development/country-status-preflight.sql` | Repeatable read-only ingestion diagnostics. |

Existing viewer initialization, camera, satellite initialization, authentication, operational layers, tracking, notice geometry and onboarding were not edited for this task. Other uncommitted changes were not reverted.

## Sources, authentication and display rights

| Source | Result | Authentication / rights |
| --- | --- | --- |
| EASA CZIB | Integrated active bulletin metadata, original/revision date, date-only validity, country association and original bulletin link. 13 active bulletins successfully parsed, normalized and classified in the live check. Advisory applicability remains operator/route/FIR/altitude specific; no blanket closure inference. | Public catalogue, no key. [EASA copyright policy](https://www.easa.europa.eu/en/copyright-disclaimer) permits reproduction with acknowledgement subject to stated exclusions. EASA attribution and original links are retained; no wholesale PDF copying. |
| FAA NAS status / existing NOTAM integration | Existing adapters retained. Airport notices remain airport evidence; absence does not imply open national airspace. [FAA restrictions](https://www.faa.gov/air_traffic/publications/us_restrictions) were reviewed as operator-specific legal notices; no speculative index scraping or new national-closure parser. | Existing provider configuration/quotas unchanged. FAA bulletin applicability must be assessed from the actual notice. NOTAM credentials and availability remain separate from country evaluation. |
| Cloudflare Radar | Existing approved aggregate and outage adapters retained and exercised through the quota/cache path. Live L3 and L7 aggregate calls each yielded 10 public country-associated records classified MONITORING. One outage sample produced 5 raw records / 2 public records; these did not establish an active country condition. | Existing server-side Radar Read token, `CLOUDFLARE_RADAR_ENABLED` and `CLOUDFLARE_RADAR_USAGE_APPROVED`. Local flags/token were present; no secret was output or changed. [Official API guide](https://developers.cloudflare.com/radar/get-started/first-request/). Existing approval gate retained; free API access alone does not grant unrestricted redistribution of all Cloudflare content. |
| IODA | Implemented an optional bounded global country-summary adapter, disabled by default. Public API contract tested read-only. Empty summaries never imply normal; outage indicators never establish an attack. | Requires both `IODA_ENABLED=true` and `IODA_USAGE_APPROVED=true`. The actual response carries Georgia Tech copyright / All Rights Reserved. Commercial display rights remain unverified, so do not enable merely because the endpoint is public. [API specification](https://github.com/CAIDA/ioda-api/wiki/API-Specification). |
| RIPE Atlas | Evaluated, not integrated or enabled. No measurements or probes initiated. | [Terms, article 4.5](https://www.ripe.net/about-us/legal/ripe-atlas-service-terms-and-conditions/) require prior permission for commercial use. |
| RIPEstat | Evaluated, not integrated or enabled. | [Terms, article 3.3](https://www.ripe.net/about-us/legal/ripestat-service-terms-and-conditions/) require written permission for commercial integration/repackaging. |
| Existing OSINT / OONI | Retained as supplementary source reports. Missing geographic attribution remains explicit rather than assigning the publisher's country. | Existing source access and attribution rules unchanged. Reports do not become verified nationwide conditions. |

No subscriptions, dependencies, AI calls or AWS resources were added. Existing worker/network/database usage is still usage, and is not a promise of zero incremental traffic charges. Newly enabled ingestion should be reviewed under existing quotas before rollout.

## Coverage actually measured

- Every configured country in all 12 regional lists plus Global is evaluated independently for both domains. Global now uses the union of **91 configured countries**, yielding **182 evaluations**, rather than an event-derived shortlist.
- The API can produce evaluations for the existing **249 ISO country/territory entries**. This is evaluation coverage, not a claim of sufficient global monitoring coverage.
- EASA public check: HTTP 200, 13 parsed, 13 retained, 13 public advisories. Countries: Afghanistan, Iran, Iraq, Jordan, Lebanon, Libya, Mali, Russia, Saudi Arabia, Somalia, Sudan, Syria and Ukraine.
- With EASA alone, the configured Global union produced 13 ADVISORY and 169 LIMITED DATA domain evaluations. Cyber coverage is absent from that EASA-only test by design.
- Separate successful Radar aggregate samples covered 16 unique country codes: US, IN, KR, CY, BR, HK, DE, JP, CN, BG, CA, MY, IL, GB, TR and FR. These are provider-reported activity context, not comprehensive cyber monitoring or confirmed cyberattacks.
- The combined production dataset after deployment has not been measured. The separate provider samples are not a simultaneous production coverage snapshot.

The exact insufficient-country lists for each region in the EASA-only check are saved in `.generated/country-status-live-verification.json`, together with the timestamp and counts. In that check, airspace countries outside the 13 above remain LIMITED DATA; every cyber country remains LIMITED DATA. Radar can supply MONITORING for supported country associations when enabled and current. All other countries still require reliable country-specific evidence. No fabricated NORMAL was added.

## Evaluation, validity and caching

- Airspace: NORMAL requires comprehensive authoritative current normal evidence; ADVISORY denotes applicable notice/advisory evidence; RESTRICTED requires verified restriction/partial closure in its stated scope; CLOSED requires verified comprehensive country closure.
- Cyber: NORMAL requires comprehensive authoritative recent monitoring; MONITORING is country-associated reporting/aggregate indicators; ELEVATED/CRITICAL require stronger verified scope/impact evidence. Connectivity anomalies do not establish malicious causes.
- LIMITED DATA means insufficient evidence. STALE DATA means previously supported evidence exceeded retrieval freshness. Resolved/cancelled/expired/superseded incidents are not promoted as ongoing or retained as stale ongoing incidents.
- Airspace retrieval freshness is one hour; cyber retrieval freshness is 24 hours. Ordinary publication limits remain one day / seven days, with existing vulnerability guidance handled separately. Official valid bulletins/notices use their actual validity instead of a news publication-age cutoff.
- EASA date-only validity includes the stated final UTC calendar day; date precision is explicitly retained. A catalogue record does not expose the full bulletin's applicability: the original source must be consulted.
- Existing worker interval defaults to 15 minutes, minimum one minute. Source TTL/backoff and quota controls remain; no per-country requests, duplicate widget fetchers or additional intervals were added.
- API database retrieval remains bounded to 300 records successfully fetched within 30 days. It does not promise an unlimited historical source archive. Very old reports outside that bound yield insufficient coverage rather than current evidence.
- Provider failure preserves the original retrieval time and marks availability separately. Valid evidence stays usable until its actual freshness boundary; timestamps are not refreshed on failure.
- Frontend scheduled evidence expiry updates classification without provider calls. Stale evidence also schedules its validity end so it cannot remain cached as stale forever after expiry.
- Tooltip includes explanation, original source, successful retrieval/publication UTC timestamps, coverage, confidence and availability. Prior classification is retained in the existing process classifier where available; it is not a new durable history database.

## Validation

The targeted suite passed **45/45** tests:

```powershell
node --import ./apps/shared/test/provider-quota-isolation.js --test --test-isolation=none apps/api/test/country-status-coverage.test.js apps/api/test/status-classification.test.js apps/api/test/status-feed-route.test.js apps/worker/test/regional-status-country-rows.test.js apps/worker/test/status-live-cache.test.js apps/worker/test/status-feed-reliability.test.js apps/worker/test/status-pipeline-integration.test.js apps/worker/test/optional-status-providers.test.js
```

Log: `.generated/country-status-tests.log`. The quota-isolation preload prevents fixture requests from consuming the normal provider quota ledger.

`npm run build` passed using the existing isolated output workspace and current repository source: application Webpack compiled successfully; marketing compiled with two asset-size/performance warnings and passed its page/asset checks. Final compiled CSS was checked for the new badge selectors. Output validation passed for 29 application JavaScript/CSS assets, 392 Cesium assets and 74 GLB assets, with AWS calls forbidden by `-ValidateOnly`. Logs: `.generated/air-patrol-validation/country-status-final-build.log` and `.generated/country-status-output-validation.log`. Eleven changed JavaScript implementation files passed syntax checks, and scoped `git diff --check` passed. Root deployment outputs were preserved by the isolated build. Runtime Chrome validation was attempted but blocked by `browserType.launch: spawn EPERM`. Actual tooltip appearance, full entry flow, authentication, viewer/satellite initialization counts and live production refresh have not been verified in a browser. No FPS or performance improvement is claimed.

## Approved rollout still required

1. Review the existing deployment diff; do not include unrelated runtime data or secrets.
2. Check the actual production worker's `STATUS_FEED_ENABLED` setting. The local setting is false; enable the intended existing status worker only as part of an authorized deployment/configuration change. No new service is needed.
3. Deploy the reviewed worker/API/frontend together through the existing release procedure. No database migration is required by this task. Restart only the affected existing process when authorized.
4. Keep IODA disabled until commercial usage rights are documented. Keep RIPE integrations disabled without permission. Preserve Radar's existing explicit usage approval gate and server-side credentials.
5. Confirm ingestion logs/source health and increasing recent mapped report counts with the read-only preflight SQL. A 200 response containing insufficient data is not proof of global monitoring.
6. In a real browser, check every region, badge hover/keyboard focus, source details, stale expiry and provider-unavailable behaviour. Confirm shared requests on region changes and preserve existing widget dimensions, layers, authentication and onboarding.
7. Record a new production coverage snapshot. Until this is done, production recovery is unverified.
