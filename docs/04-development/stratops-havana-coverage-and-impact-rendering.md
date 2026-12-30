# Havana coverage and impact rendering

## Production evidence and local results

A read-only check on December 30, 2026 UTC found 60 Havana or Cuba title matches in the rolling 72-hour conflict feed. Of these, 41 relevant reports mentioned the incident or related strikes. The configured USNI feed had already stored its Havana dispatch with a publication date and source URL. The row had no incident country or coordinates, and the baseline normalizer rejected it as `unreliable_location`. The live map API returned 23 records for Central America and Caribbean, with zero Cuban strikes. A separate database count also found zero Cuban strike rows in the window. [USNI News](https://news.usni.org/2026/12/28/u-s-f-35s-strike-cuban-drone-facilities-in-havana-officials-say) · [Associated Press via ABC News](https://abcnews.com/US/wireStory/trump-us-launched-strikes-cubas-drone-missile-program-139204916) · [UN Security Council transcript](https://transcripts.un.org/en/sc/10314)

The offline replay of the same stored reports produced one Havana strike from USNI. Reaction and analysis coverage stayed in the report feed. The event uses the documented city reference and labels it approximate. Its timestamp uses the original publication time because the stored USNI report lacks a verified incident clock time. The regression fixture also covers a reported calendar date, with separate publication and ingestion times. [GeoNames city reference](https://www.geonames.org/3553478/havana.html)

The existing collection mix supplied the incident. Reuters and AP direct RSS definitions remain disabled. The optional ReliefWeb adapter uses the original publication field and publisher URL when supplied, under the existing appname approval. The public regional listing carried UN coverage, but an approved API fetch was outside the evidence obtained here. GDELT ArticleList index times remain discovery metadata. [ReliefWeb reports API](https://apidoc.reliefweb.int/read/resources/reports/) · [ReliefWeb access terms](https://apidoc.reliefweb.int/)

The production observation table returned 51 recently updated records, of which 24 were available, 26 expired and one unavailable. The Havana incident had no event row to associate. Public coverage discussed separately licensed satellite imagery, which was outside the verified StratOps provider results. The imagery popup now distinguishes a completed empty search, partial coverage and unavailable sources. [Published reporting on the satellite imagery](https://antigua.news/2026/12/29/havana-port-cuba-us-strike-satellite-images-damage)

## Implementation

| Files | Functions and behavior |
| --- | --- |
| `apps/worker/src/operational-location-catalog.js`, `conflict-filter.js`, `intelligence-normalizer.js`, `conflict-reliefweb-fetcher.js` | Added attributed locality and country references. `scoreConflictNews`, `findQualifiedIncidentCountry`, `hasOperationalEventSignal`, `hasLiveHappeningSignal`, `classifyCategory`, `inferReportedStrikeType`, `readConflictOccurrence`, `normalizeConflictFeedItemForStorage` and `normalizeConflictItemToEventPayload` handle brief incident wording, separate report and occurrence times, and keep speculation and follow-up coverage out of promotion. `normalizeReliefWebItem` and `fetchReliefWebConflictItems` use the provider's original report fields. Country-level evidence stays available without a point marker. |
| `apps/worker/src/conflict-feed-runner.js`, `index.js`, `worker-health.js`, `docs/04-development/supabase-conflict-health-migration.sql` | `runConflictFeedFetch`, `runConflictFeedCycle`, `persistConflictHealth` and `createWorkerHealth.complete` expose bounded collection, rejection, promotion and storage counts. The migration adds a single service-role checkpoint with monotonic updates. The existing worker schedule and provider backoff drive recovery. |
| `apps/shared/event-region-membership.js`, `regional-intelligence.js`, `apps/api/src/routes.events.js`, `dev/assets/js/supabase.js`, `warzone-region-selector.js` | `intersectsLongitudeBounds`, `applyEventLongitudeBounds`, `getReportRegionCountries`, `readMapBounds`, `buildMapEventsQuery`, `getMapEvents`, `mergeRealtimeMapEvent`, `primeRegionCountryBounds`, `filterEventsByRegion` and `getRegionEventRequestBounds` cover the Caribbean islands and fetch Oceania conflict reports on both sides of the date line. |
| `apps/api/src/regional-intelligence-summary.js`, `dev/assets/js/essential.js`, `warzone-theater-panel.js`, `warzone-observation-controls.js` | `readCollectionState`, `createRegionalIntelligenceSummary`, `refreshTheaterReportSummary`, `getReportCollectionMessage`, `render`, `getMapEventsRegionRequest`, `selectHotspotActivityEvents`, `syncHotspotLayerEvents`, `refreshHotspotActivityStatus`, the event popup detail and display paths, and the observation controls report the source and display states through the existing panels. |
| `dev/assets/js/warzone-impact-surface.js`, `warzone-globe.js`, `warzone-event-replay.js` | `createImpactSurface`, `createEventMarkerPulseEntity`, `addEventEntity`, `applyEventPulseFrame`, `applyEventLod`, `makeImpactPulseEntities`, `animateImpactPulse`, `createReplayImpactRings` and `createEventReplay` use terrain-draped circles with material-driven pulses. The legacy missile pulse uses a 22 km default world radius before animation scaling. Replay uses its existing radius and removes the second outline per wave. |
| Tests | Updated `apps/api/test/regional-intelligence-summary.test.js`, `routes-events-map.test.js`, `satellite-observation-controls.test.js`, and `apps/worker/test/event-region-membership.test.js`, `event-replay.test.mjs`, `fixtures/conflict-database.js`. |

## Verification and release

The isolated `npm run build` passed. Deployment validation checked 30 application JS/CSS assets, 392 Cesium assets, 74 GLBs and the async poster chunk. PostgreSQL 17 validated migration reapplication, anonymous and authenticated denial, service-role access, and out-of-order checkpoint protection. The selected tests passed 135 of 149, with the same 14 failures reproduced at HEAD. The Havana fixture covers RSS parsing, storage, duplicate URL handling, promotion, API delivery and report attribution, along with the 24-, 48- and 72-hour boundaries. Browser launch was blocked, leaving visual terrain clipping, tracker coexistence, sign-in and the Cesium lifecycle unverified in a live browser. The production requests were read-only. Production worker rollout, database migration and client rendering remain pending.

Run from the clean, reviewed release checkout with its existing production configuration. Apply the migration through the approved database session, then release the backend before the app so the API can handle the wrapped Oceania bounds. The app commands apply to the verified S3-backed entry lane. An EC2-backed entry requires its existing coordinated document update. [S3-backed publication](stratops-s3-entry-publication.md) · [EC2-backed gateway runbook](stratops-entry-gateway.md)

```powershell
psql -v ON_ERROR_STOP=1 -f .\docs\04-development\supabase-conflict-health-migration.sql
$releaseCommit = (git rev-parse HEAD).Trim()
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -DryRun
# After approval
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -Execute
npm.cmd run build
$target = Get-Content .\scripts\release\targets.json -Raw | ConvertFrom-Json
$app = @{ Bucket = $target.App.Bucket; DistributionId = $target.App.Distribution
    Profile = $target.Profile; PublicBaseUrl = "https://$($target.App.Domain)"
    TargetEnvironment = "production"; SkipBuild = $true }
.\scripts\deploy-production.ps1 @app -ValidateOnly
.\scripts\deploy-production.ps1 @app -DryRun
# After app publication approval
.\scripts\deploy-production.ps1 @app -Execute
```
