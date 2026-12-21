# StratOps data integrity and reliability audit

Production evidence was collected read-only on December 21, 2026, around 07:02–07:14 UTC. The evidence includes public API responses and aggregate queries through the read-only Supabase role. The API and database samples were taken separately while ingestion continued. Local corrections and regression tests used fixtures. No production worker was started and no production data was changed.

## Regional results

Source counts are **repository-configured / enabled operations explicitly scoped to the region**, across general and conflict configuration. They exclude global, unscoped and broad Americas or Indo-Pacific operations. Some explicit scopes overlap, so the rows cannot be summed. The full configuration has 134 conflict definitions (99 enabled) and 94 general definitions (84 active in the general group after the separate tracker entries are excluded). See the [operation inventory](stratops-intelligence-provider-inventory.md) for parser and scope details.

**Healthy / failed** means recent operation outcomes. A dash means the existing production worker trace was inaccessible. **Stored** counts relevant conflict-feed rows attributed to an incident country, in 24h / 72h windows. The total number fetched or rejected cannot be reconstructed from retained rows. **API reports** counts attributed and strategic context after summary deduplication, in 24h / 72h windows. Zeros for absent keys mean no matching report in the sampled API summary. **DB map / conflict** counts 72h coordinate-bearing database rows / the subset tagged conflict or using existing conflict-like report types. This subset is a candidate count. Confirmed incident totals require additional evidence. **API map** is the public rectangle response, before frontend country membership, quality, lens and layer filters. The map timestamp is the latest API map row in UTC. It may be an observation, and overlapping rectangles can contain the same row.

| Region | Configured / enabled | Healthy / failed | Stored 24h / 72h | API reports 24h / 72h | DB map / conflict 72h | API map 72h | Latest map UTC | Coverage limitation |
| --- | ---: | --- | ---: | ---: | ---: | ---: | --- | --- |
| Middle East & Gulf | 13 / 12 | — / — | 0 / 4 | 0 / 9 | 21 / 9 | 19 | Dec 20 13:14 | Five summary reports were strategic. |
| Levant & Eastern Mediterranean | 2 / 2 | — / — | 0 / 3 | 0 / 8 | 14 / 3 | 14 | Dec 20 21:32 | Overlaps Middle East and adjacent rectangles. |
| Ukraine & Eastern Europe | 2 / 2 | — / — | 3 / 9 | 3 / 11 | 21 / 21 | 21 | Dec 21 06:11 | Summary country scope includes Russia. The map rectangle covers only part of that country. |
| Central Asia | 1 / 1 | — / — | 0 / 0 | 0 / 0 | 2 / 2 | 2 | Dec 20 13:14 | Rectangle overlaps Iran and neighboring scopes. |
| South Asia | 11 / 5 | — / — | 0 / 0 | 3 / 3 | 0 / 0 | 0 | — | All three API reports were strategic subject context. Collection and geolocation gaps remain. |
| Europe | 7 / 7 | — / — | 3 / 9 | 3 / 12 | 146 / 21 | 104 | Dec 21 07:07 | Broad map count includes observations. |
| North America | 0 / 0 | — / — | 0 / 0 | 0 / 0 | 145 / 0 | 94 | Dec 21 07:06 | Global and US-global operations exist. Mapped observations do not establish incident coverage. |
| Central America & Caribbean | 0 / 0 | — / — | 0 / 0 | 0 / 0 | 43 / 0 | 30 | Dec 21 07:06 | Broad regional and global inputs only. |
| South America | 0 / 0 | — / — | 0 / 0 | 0 / 0 | 19 / 0 | 12 | Dec 21 07:06 | Broad regional and global inputs only. |
| East Asia & Pacific | 9 / 5 | — / — | 0 / 0 | 1 / 2 | 34 / 0 | 28 | Dec 21 07:06 | Both 72h summary reports were strategic. Broad Indo-Pacific inputs are excluded from the explicit source count. |
| Oceania | 0 / 0 | — / — | 0 / 0 | 0 / 0 | 31 / 0 | 24 | Dec 21 07:07 | Global and regional inputs exist. No timed incident from the conflict subset in this snapshot. |
| Africa | 6 / 4 | — / — | 0 / 0 | 0 / 0 | 36 / 9 | 33 | Dec 21 07:06 | The rectangle overlaps the Middle East. Country-attributed conflict coverage remains unverified. |

The DB cut used the source rectangles with the existing South Asia southern boundary extension. The API was probed at the literal selector bounds. South Asia returned zero at those bounds, and extending the DB cut south past the Maldives still returned zero. No API map response was paginated. The DB column intentionally omits some public delivery filters. Differences therefore cannot be attributed to data loss or frontend rendering alone. Exact post-filter browser counts and regional rejection histories remain unverified.

Across all regions, Supabase retained 197 relevant reports in the 72h window. Of these, 184 had no assigned incident country and zero retained report rows had coordinates. This does not mean the separate events table had no mapped incidents. The public summary returned 196 deduplicated reports in 72h and 39 in 24h. The registry had 93 rows, 86 enabled and seven disabled, with no populated last-success timestamps. The registry is configuration rather than a collection ledger. A count of responding sources for all 12 regions, per-source cooldowns and historical rejections require the worker diagnostics. A direct GDELT probe from this workstation timed out. The stored slice had zero GDELT-attributed conflict rows. The checked-in adapter already paces requests, honors Retry-After and isolates 406/422 query failures from provider-wide backoff. GDELT ArticleList is indexed public reporting and its index timestamp does not date an incident. [GDELT DOC API](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/)

## Systems and access

| System | Evidence and interpretation |
| --- | --- |
| Theater Intelligence and Intel Wire | Regional counts above. Intel Wire returned 25 items on a 25-item request. Coordinateless context and strategic reports remain separate from map and strike counts. |
| Aircraft and naval trackers | Read-only storage aggregates found 57 aircraft and 75 naval observations in the last 15 minutes, with 523 and 232 respectively in the last 24h. Storage freshness does not verify every displayed track, provider or browser timer. Layer coexistence and tracker restoration regressions were exercised locally. |
| Naval Intelligence and history | Anonymous requests returned 401. Naval Intelligence explicitly returned a restricted state. Local API tests covered membership authorization, the provider response states and cookie isolation. Production member sign-in and authenticated archive results were not exercised. |
| Airspace and NOTAM | Airspace status returned an empty list. The sampled notices response was 200 and empty. The status feed reported ready with 180 items and 498 country evaluations. Nine distinct status sources had stored rows fetched in 24h. The different routes cover different populations. Empty lists do not establish unrestricted airspace. |
| GNSS and Cyber | No current public, active, non-demo GNSS rows in the Supabase cells table. Its latest observation was June 11. This does not establish the health of raster delivery or external providers. Cyber uses the separate status path and existing limited-coverage states. A feed-wide ready response cannot verify Cyber coverage region by region. |
| Thermal and seismic | No thermal or seismic report types were found in the sampled 72h events inventory. Dedicated source operation outcomes were unavailable. This is a storage observation with unknown upstream coverage. |
| Orbital and Satellite Observations | No live orbital viewer or catalog fetch was exercised. The observations table had seven unexpired rows and a latest acquisition on December 20 at 03:47 UTC. Copernicus usage recorded a latest successful request on December 20 at 12:58 UTC and no stored HTTP 429 or failures for the sampled three UTC dates. |
| Operational reports | Reports endpoint returned 200. Ten available, unexpired reports existed and the latest period ended December 21 at 00:00 UTC. No failed report rows updated in the last 72h. PDF rendering and capture were outside the live check. |
| Activity Areas and hotspots | Local layer and AOI tests exercised their independent lifecycle and incomplete-coverage behavior. Browser placement and overlays were not exercised in production. |
| Escalation and DEFCON | A failed, stale or partial nonempty feed could still receive a score. A public position signal could also contribute if it carried a scored category or severity. The local correction withholds scores on incomplete reads, excludes position signals and admits previously excluded report rows only when both original occurrence and corroboration are present. Regional context still does not count as a strike. |

## Corrections and before/after

| Path | Before | After, verified locally |
| --- | --- | --- |
| Worker source admission | A registry read failure was returned as a missing configuration record, so source restrictions could be skipped. | An unavailable registry fails the operation with a sanitized storage error. Successful lookups still coalesce and cache, and a genuinely unregistered source keeps its existing handling. |
| Event merge | A failed or zero-row update could return success and emit an escalation alert for the uncommitted merge. | Only a confirmed saved row can advance the alert and success paths. |
| RSS publication and location | Atom modification times and parser-inferred time zones could stand in for publication. The general RSS path could use feed country for incident country and miss Atom alternate links. | Original explicit publication remains authoritative, and undated general RSS evidence stays off timed maps. General RSS stores a resolved incident country, keeps publisher geography as provenance and prefers the article's HTTP(S) link. |
| Regional reporting | The summary generation time could be mistaken for report freshness. | The API keeps generation, latest stored fetch and latest in-scope publication separate. Theater Intelligence shows the actual latest publication when available. |
| Intel Wire publication | An undated item could acquire its retrieval time or the current clock time and appear recent in publication filters. | Undated reports remain available in the unfiltered wire. The API keeps collection time separately, and publication-based display and filtering use publication evidence. |
| Guest previews and escalation | Developer previews could render a simulated sweep or enable a satellite fixture after layer enablement was denied. An out-of-band sweep could survive the normal renderer's signature check. Nonempty incomplete data could still generate DEFCON. | Preview commands honor effective access, loss of sweeper access removes visuals immediately, and incomplete evidence yields an unavailable score. Existing simulated labels and member access are preserved. |

No regional production totals were recomputed after these changes because nothing was deployed. No new provider was added. Upstream licensing and regional-language coverage gaps need review before adding collection or redistribution. No synthetic incident, timestamp, coordinate or extra source attribution was written. The existing 72-hour conflict retention, polling cadences and AWS layout remain in use.

### Files changed

- Worker collection and storage: `apps/worker/src/index.js`, `conflict-rss-fetcher.js` and `source-registry-cache.js`.
- API publication and regional summary: `apps/api/src/intel-source-sanitizer.js` and `regional-intelligence-summary.js`.
- Application display and access: `dev/assets/js/essential.js`, `warzone-dev-panel.js` and `warzone-theater-panel.js`.
- Regression coverage: `apps/worker/test/conflict-processing.test.js`, `database-health.test.js`, `dev-visual-inspection.test.js` and `regional-event-feed-state.test.js`, plus `apps/api/test/intel-source-sanitizer.test.js` and `regional-intelligence-summary.test.js`.

## Production limits and manual release

The focused and adjacent suites passed 149 of 151 tests. The two failures are existing source assertions for the Dev Panel mount and entry scene tuner. Both were reproduced against the committed baseline files. Syntax checks and isolated application and marketing production builds passed. The build emitted two existing marketing asset-size warnings. Production browser interactions and post-change collection remain unverified.

The workstation's AWS CLI stopped at its configured proxy, so EC2 process health, PID CPU and memory, cycle completion, worker revision and per-provider cooldowns could not be verified. The one workstation GDELT timeout does not establish a production outage. Review at least three completed production cycles and compare operation details with the stored snapshots before attributing the regional deficits to provider errors.

The checkout includes audit work alongside UI and account changes in commit `4eac685`. Review the entire commit before publishing it, or isolate the reviewed audit hunks in the usual Git workflow. In a clean checkout of the approved release commit on the workstation, use the normal build:

```powershell
git diff --cached --check
git diff --cached --stat
npm run build
```

After approving the reviewed commit, push using the existing Git workflow. On EC2:

```powershell
Set-Location 'C:\websites\warzone-worker\warzone'
if (git status --porcelain) { throw 'EC2 checkout has working-tree changes' }
git pull --ff-only origin main
if ($LASTEXITCODE -ne 0) { throw 'Backend pull failed' }
git rev-parse HEAD
```

Confirm the deployed SHA matches the approved SHA before restarting the two affected services. Run these under the existing PM2 identity:

```powershell
pm2 restart warzone-api
pm2 restart warzone-worker
pm2 status
Invoke-RestMethod 'https://api.battlespacex.com/health' -TimeoutSec 15
$workerPort = Read-Host 'Existing worker listener port'
$h = Invoke-RestMethod "http://127.0.0.1:$workerPort/diagnostics/health" -TimeoutSec 10
$h.service.database
$h.service.jobs.general.operationDetails | Where-Object outcome -in 'failed','cooldown','empty'
$h.service.jobs.conflict.operationDetails | Where-Object outcome -in 'failed','cooldown','empty'
$h.service.jobs.conflict.coverage
```

For CPU and memory, use the actual worker Node process rather than a PM2 or shell wrapper. Confirm the Node PID from the existing process tree before sampling. The following returns normalized CPU against total instance capacity.

```powershell
$workerNodeId = [int](Read-Host 'Verified warzone-worker Node PID')
$first = Get-Process -Id $workerNodeId -ErrorAction Stop
$elapsed = [System.Diagnostics.Stopwatch]::StartNew()
Start-Sleep -Seconds 10
$second = Get-Process -Id $workerNodeId -ErrorAction Stop
if ($first.StartTime -ne $second.StartTime) { throw 'Worker restarted during the sample' }
[pscustomobject]@{
    InstanceCpuPercent = [math]::Round(100 * ($second.CPU - $first.CPU) / ($elapsed.Elapsed.TotalSeconds * [Environment]::ProcessorCount), 2)
    WorkingSetMB = [math]::Round($second.WorkingSet64 / 1MB, 1)
}
```

Upload the approved `production/` artifacts to the existing app S3 bucket using the desktop tool, assets first and the protected HTML last. Retain previous hashes, private document protections and rollback objects. This audit has no marketing source changes, so skip marketing publication for this release. After the upload, invalidate the existing app distribution and run the existing protected entry check. [Existing S3 publication procedure](stratops-s3-entry-publication.md)

```powershell
$appId = aws --profile stratops-deploy cloudfront list-distributions --query "DistributionList.Items[?Aliases.Items && contains(Aliases.Items, 'app.stratops.space')].Id | [0]" --output text
if ($LASTEXITCODE -ne 0 -or !$appId -or $appId -eq 'None') { throw 'App distribution was not resolved' }
aws --profile stratops-deploy cloudfront create-invalidation --distribution-id $appId --paths '/*'
if ($LASTEXITCODE -ne 0) { throw 'App invalidation failed' }
$hash = (Get-FileHash -LiteralPath production/pages/index.html -Algorithm SHA256).Hash
node scripts/check-stratops-public-entry.cjs entry $hash
Invoke-RestMethod 'https://api.battlespacex.com/events/regional-intelligence-summary' -TimeoutSec 15
```

In the browser, confirm guest and member entry, sign-out with a simulated sweep enabled, independent aircraft/naval toggles, withheld scores for stale or unavailable regions, and the 24h/72h Theater Intelligence values. Pair the browser checks with the worker cycle diagnostics before declaring coverage improved.
