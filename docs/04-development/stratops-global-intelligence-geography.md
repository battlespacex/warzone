# Global intelligence geography

The conflict promoter previously required a mappable point. Several general worker adapters also returned early or kept only raw evidence when geolocation failed. A qualifying report can now be stored, classified and delivered through Intel Wire with a null coordinate pair. Source approval, event classification, publication time and existing retention windows still govern eligibility. Satellite availability affects the observation controls and has no role in event admission.

## How locations are represented

| Resolution | Representation |
| --- | --- |
| Exact | A precise point for an eligible source that explicitly supplies it |
| City | An approximate city reference, identified as city precision in the public payload. Gazetteer city references have no strike replay or impact pulse. |
| Administrative area | A labeled reported area with an illustrative envelope when the subdivision has usable boundary data |
| Country | A country association and illustrative reported area where country bounds are available |
| Unresolved | An Intel Wire entry under Unknown, with no point or shape |

The resolution order is explicit incident location, city, administrative area, country, then unresolved. The global offline lookup accepts documented aliases and transliterations, and uses country and subdivision qualifiers to disambiguate names. Uncertain names can stay unresolved. Incident countries are assigned to the existing regional scopes independently of map eligibility. See [the data sources, coverage and refresh procedure](../../apps/worker/data/INTELLIGENCE-GEOGRAPHY.md).

## Interpreting regional coverage

The public summary and Sources dashboard distinguish a verified incident location, an approximate locality, a regional or country-level report, subject context and unresolved geography. A stored coordinate pair alone cannot upgrade a report. A reviewed region-only report can contribute to its regional total and display a region in Intel Wire without receiving a country or point. Legacy geography can stay unresolved until it has been reviewed.

Theater Intelligence counts retained articles in its selected window. Matching syndicated editions with the same publication timestamp, substantive text and geographic scope are grouped once in the summary. This grouping does not increase the independent source count. The Escalation Meter evaluates qualifying incident evidence in its existing 72-hour window. Retained articles without qualifying incident evidence produce a limited assessment. A capped sample cannot establish that a region is empty.

Sources shows collection freshness, failures and rejection reasons alongside the last completed cycle's geographic breakdown. These are counts from the existing collection cycle. A report can belong to several regional scopes, so the scope totals should not be added together. An empty result describes the authorized sources and time window that StratOps could measure. Publisher restrictions, skipped or delayed fetches, rejected content, the 1,000-row summary limit and reports without supported locations all constrain coverage. Social media graphics are not input to the geography or evidence pipeline.

Positive offline resolutions are saved with a content key and dataset version on conflict reports. Event metadata stores the chosen level, method, source reference and any eligible area bounds. The existing conflict-worker cycle reviews a bounded batch of 24 per pass for active reports, older retained reports, authorized legacy raw evidence and events with no point. A completed review is stamped for that dataset version. Transient database errors defer the affected reconciliation stage with exponential backoff capped at six hours. When a current report becomes mappable, promotion updates the linked event in place. Historical reports retain their original dates and existing visibility window. Recovery can only use evidence still in storage.

## Implementation references

| Files | Functions and responsibilities |
| --- | --- |
| `apps/worker/src/intelligence-normalizer.js`, `offline-intelligence-geography.js`, `geography-name-key.js` | `classifyConflictReport` classifies independently of geography. `resolveEventLocation`, `resolveOfflineIntelligenceLocation`, `normalizeConflictFeedItemForStorage`, `normalizeConflictItemToEventPayload` and `normalizeEventRowForStorage` resolve, record and preserve the precision of a location. |
| `apps/worker/src/index.js`, `conflict-event-promoter.js`, `conflict-supabase-writer.js` | `insertEventIfValid` and `insertEvent` admit eligible events without points. The RSS and social paths, `normalizeAcledEvent`, `normalizeUcdpEvent`, `processNotamFeed` and `finalizeNetworkEvent` hand eligible records to shared storage. `promoteConflictFeedItemsToEvents` and `upsertConflictFeedItems` preserve identity, dates and verified geography while enriching existing records. |
| `apps/worker/src/conflict-feed-runner.js`, `intelligence-geography-reconciliation.js`, `supabase-intelligence-geography-migration.sql` | `runConflictFeedSync`, `runConflictFeedCycle` and `reconcileIntelligenceGeography` use the existing work cycle. The migration supports null coordinates, indexes review candidates and grants the review-stamp RPC to the service role. |
| `apps/api/src/routes.events.js`, `public-event-normalizer.js`, `intel-source-sanitizer.js`, `regional-intelligence-summary.js`, `apps/shared/event-location-policy.js` | `createIntelFeedHandler`, `toPublicEvent`, `toPublicIntelWireItem`, `createRegionalIntelligenceSummary`, `readEventLocation`, `getLocationLevel` and `getReportedAreaBounds` carry geography through public delivery and separate it from point eligibility. |
| `dev/assets/js/essential.js`, `warzone-event-replay-policy.js`, `warzone-event-replay.js`, `warzone-globe.js` | `normalizeIntelWireItem`, `getIntelWireCountryLabel` and the country filter keep unresolved entries available. `classifyEventReplay`, `mountEventReplayAction` and `createEventMarkerPulseEntity` use the precision metadata to show a city approximation or reported area. |
| `apps/worker/data/`, `scripts/build-intelligence-geography.mjs` | The three compressed geography files are versioned worker data. Deploy them together. |
| `apps/worker/test/global-intelligence-geography.test.js`, `conflict-processing.test.js`, `conflict-retention.test.js`, `event-region-membership.test.js` | Regression coverage exercises all twelve supported map regions, precision and ambiguity, null-point admission, Intel Wire delivery, identity preservation, recovery and retry backoff. |

## Verification

The focused suite passed all 160 tests. The isolated production build passed with two existing marketing bundle-size warnings. The artifact validator checked 30 application assets, 392 Cesium assets and 74 models. PostgreSQL 17 accepted the migration twice and verified nullable event coordinates, unchanged publication dates and a service-role-only review RPC. Five adjacent replay tests still fail with the same failures recorded on the baseline. Chrome launch was blocked by the local sandbox, leaving interactive Cesium, onboarding and sign-in checks pending.

## Deployment

Run from the clean, reviewed release checkout with the approved commit on the configured production branch. Confirm that the three compressed geography files are part of that commit. The SQL commands use the existing approved database connection. Apply the conflict health migration first if the earlier Havana release has not installed it. Deploy the backend before the app.

```powershell
# If the earlier Havana release has not installed the conflict health migration.
psql -v ON_ERROR_STOP=1 -f .\docs\04-development\supabase-conflict-health-migration.sql
psql -v ON_ERROR_STOP=1 -f .\docs\04-development\supabase-intelligence-geography-migration.sql

$releaseCommit = (git rev-parse HEAD).Trim()
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -DryRun
# Run after backend release approval.
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -Execute

npm.cmd run build
$target = Get-Content .\scripts\release\targets.json -Raw | ConvertFrom-Json
$app = @{ Bucket = $target.App.Bucket; DistributionId = $target.App.Distribution
    Profile = $target.Profile; PublicBaseUrl = "https://$($target.App.Domain)"
    TargetEnvironment = "production"; SkipBuild = $true }
.\scripts\deploy-production.ps1 @app -ValidateOnly
.\scripts\deploy-production.ps1 @app -DryRun
# Run after app publication approval.
.\scripts\deploy-production.ps1 @app -Execute
```

The app commands apply to the S3-backed publication lane. Follow the coordinated gateway procedure if the entry document comes from EC2. [S3-backed publication](stratops-s3-entry-publication.md) · [EC2-backed gateway runbook](stratops-entry-gateway.md)

After release, check the worker reconciliation counts and API delivery for an unresolved report, a country or administrative report, and a city report. Confirm that the same event ID remains after any upgrade and that Intel Wire remains available if observation providers are unavailable. The reconciliation batch runs on the current worker schedule.
