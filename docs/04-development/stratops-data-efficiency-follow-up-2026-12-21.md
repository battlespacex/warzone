# StratOps data efficiency and South Asia follow-up

The [previous audit](stratops-data-integrity-audit-2026-12-21.md) remains the coverage baseline. This follow-up used read-only Supabase aggregates, one 24-hour gateway log window and public reporting. Gateway counts cover December 20 07:10 through December 21 07:10 UTC. PostgreSQL statistics were sampled around 07:25 UTC. The changes and measurements below are local. Production deployment, database changes and changes to Spend Cap are outside this release preparation.

## Supabase request drivers

| Production gateway traffic | Calls in 24 hours | Confirmed explanation |
| --- | ---: | --- |
| Quota read and compare-and-swap | 39,357 reads + 39,303 writes | About 40% of 194,783 sampled edge log records. The shared ledger protects actual reservations. Cache hits and waiters also committed unchanged cache state, denied requests opened a second transaction to record the decision, and a successful cache fill separately released its lease. Compare-and-swap remains mandatory for state changes. |
| Raw evidence lookups | 21,961 | All filtered by hash. The lookup compares recent evidence before reusing it, including publication, attribution and payload. A hash hit alone does not prove the complete evidence is equivalent. |
| Copernicus daily usage reads | 15,007 | All filtered by UTC date. The worker read usage even for candidate events that already had a usable observation or a retry hold. |
| Copernicus usage RPC | 1,425 HTTP 404 responses | The RPC is absent in the production catalog. Each compatibility write tried it before using the existing table read and update path. |
| Satellite observation reads | 11,799 | 10,738 filtered by event ID. These include retry and existing-observation checks. The sample does not distinguish served cache hits or per-job origins. |
| Worker state reads | 12,814 | State and checkpoint lookups. The sample quantifies the traffic. It does not establish which reads can safely share a lifetime. |
| Tracks, events and naval log writes | 11,683 / 11,672 / 11,288 | POSTs are requests, not row counts. Existing writes support observations and delivery freshness. No tracker storage cadence or policy was changed. |
| Conflict feed reads | 6,885 | 6,729 URL-batch reads for merge comparisons and 112 publication-window reads. The 197 in-window rows contained 1.52 MB of uncompressed raw JSON, with a maximum of 64.5 KB per row. The merge and replay paths still need original evidence and retry behavior. This is a payload measurement, independent of actual network compression or billed egress. |

Quota CAS alone received about 191 MB of request bodies in this window, including ledger state and cached responses. The supplied 187,936 daily requests, weekly warnings and egress refer to separate billing or dashboard windows. The 404 finding describes one confirmed source of gateway error traffic. A full daily reduction or a bill reduction requires a comparable post-release sample.

## Growth and retention

| Relation | Total MiB | Index MiB | Live / dead tuple estimates | Last autovacuum UTC |
| --- | ---: | ---: | ---: | --- |
| `event_sources` | 449.9 | 181.2 | 1,480,027 / 0 | Aug 10 |
| `conflict_feed_items` | 224.2 | 7.6 | 22,890 / 4,206 | Dec 11 |
| `tracks` | 183.5 | 134.7 | 40,014 / 1,872 | Dec 21 06:07 |
| `active_alerts` | 93.0 | 19.3 | 146,166 / 5,421 | Aug 7 |
| `aircraft_tracks_log` | 56.3 | 55.7 | 1,763 / 79 | Dec 21 07:15 |
| `stratops_provider_quota` | 50.5 | 0.2 | 1,464 / 192 | Dec 19 |
| `events` | 31.8 | 13.1 | 8,983 / 622 | Dec 21 06:37 |

The `event_sources` page sample had 8,152 rows, no repeated `(event_id, raw_item_id, support_type)` within the sample, and 8,151 links without a matching event. The table's cumulative statistics recorded no deletes. The live rows and 181 MiB of indexes make persistent source associations a stronger explanation for its size than dead rows. The existing atomic source-link RPC is absent. Nine calls returned 404 during the sample and the worker uses its existing compatibility check. The sample does not establish a global duplicate count, how many links are safe to retire, or whether reports reference them.

Conflict maintenance returned HTTP 200, but the existing `conflict` and `working_history` maintenance controls were both disabled, with backup and review fields unset. The table contained 17,948 dated rows older than 72 hours and 4,745 undated rows. The existing wire head and report references are separate preservation rules. This storage retention finding does not extend the 72-hour operational reporting window. There were 815 expired alerts by timestamp and zero with both an expired timestamp and `active` status.

The largest individual indexes were `idx_tracks_updated_at` at 105.4 MiB and the two aircraft log time indexes at 27.8 and 27.3 MiB. Cumulative stats recorded approximately 240 million `tracks` updates, 111 million aircraft log updates and 12.5 million conflict-feed updates. The heavily updated tracking tables vacuumed recently. Tuple estimates and index size cannot measure physical bloat or prove that an index can be dropped. The relatively old autovacuum timestamps on the association and alert tables are evidence for review alongside their tuple estimates, workload and dependencies. No prune, table rewrite, index rebuild or maintenance-control change is included. [PostgreSQL statistics](https://www.postgresql.org/docs/18/monitoring-stats.html), [routine vacuuming](https://www.postgresql.org/docs/18/routine-vacuuming.html)

## South Asia and availability

- The 72-hour comparison window was December 18 07:10 through December 21 07:10 UTC. Supabase held 197 relevant raw reports, of which 184 had no country and all 184 carried `not_found` location metadata. No retained raw report had a coordinate pair. None had an attributed South Asian country. The prior API sample returned three South Asian strategic-context reports and zero South Asia mapped rows. A new public summary request from this session failed at the connection, so those API results are the previous audit's sample.
- AP reported fatal Bangladesh clashes on December 19 within that 72-hour window. The retained conflict slice had no title or summary matching the distinctive terms `Dhaka` or `Hasina`. That demonstrates missing coverage in the retained sample. The data does not show whether an upstream source supplied the story and it was rejected. AP's December 20 India–Pakistan diplomatic report was published inside the 24-hour comparison window, but the shooting it discussed took place on Thursday before the 72-hour window. It is recent reporting about an older incident. A comparison that counts article publication as incident occurrence will produce a different result. The other platforms' comparable feeds, policies and counts were unavailable. [AP on Bangladesh](https://apnews.com/article/db8cfa6577cbd3b181e208b493a5ccf2), [AP on the India–Pakistan border report](https://apnews.com/article/7a89279ae7db5828581c3f47d5703300)
- Four enabled South Asia-scoped conflict RSS feeds are India-focused defense outlets and Quwa's Pakistan–Middle East defense feed. The enabled South Asia GDELT operation contributes wider search coverage. The regional list leaves Bangladesh and Afghanistan general-news feeds, Dawn's Pakistan feed and India's official PIB feed disabled pending endpoint or reuse review. It provides no comparable dedicated feed for Bhutan, Maldives, Nepal or Sri Lanka. Global sources can cover these places, but the retained records cannot demonstrate consistent coverage. The prior GDELT probe timed out and the earlier stored slice had no attributed GDELT conflict rows. The existing pacing and 429/Retry-After isolation passed fixture tests. A successful ArticleList response is an article discovery result, so the worker cannot use its index timestamp as occurrence evidence. The production operation trace must distinguish rate limiting, timeout, genuine empty responses and items with no incident time. [GDELT DOC API](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/)
- The country gap mixes genuine unresolved incidents, country references that describe actors, strategic stories and a repair defect. The backlog was down-selecting geographic repairs to results with coordinates, so older reports with valid regional attribution could stay unassigned. A sampled southern Lebanon headline now persists the country on replay. The targeted normalizer also recognizes explicit incident headlines such as an event “in central Bangladesh” as country-level evidence. Both paths leave coordinates null. There is no new mapping rule, source, polling cadence or verification exception. The country fix does not backfill the missing Bangladesh article.
- Aircraft was evaluated separately using aggregate `aircraft_tracks_log` counts. In the literal South Asia selector rectangle, 28 retained track records had a last observation in the 24-hour cut and one in the last 15 minutes. Extending the rectangle south to include Maldives returned the same counts. These are latest-seen records in a rectangle, which can overlap neighboring countries. They establish some stored observations, without measuring full regional coverage, browser rendering, membership access or upstream delivery. The previous audit's anonymous naval-history and Naval Intelligence checks returned HTTP 401. Empty airspace and GNSS results in that audit did not establish provider health. The existing naval restrictions and GNSS availability handling remain in place.

## Local changes and measured behavior

| Path | Before | After |
| --- | ---: | ---: |
| Shared quota, successful cache fill | 10 RPCs | 8 RPCs |
| Shared quota, warm cache hit | 4 RPCs | 3 RPCs |
| Shared quota, non-cacheable denied reservation | 4 RPCs | 2 RPCs |
| Twelve eligible Copernicus candidates with existing available observations | 14 usage reads | 2 usage reads |
| Five Copernicus increments with the RPC absent | 5 missing-RPC probes | 1 probe and 5 correctly counted increments. The same client rechecks after an hour. Permission and other unexpected failures propagate. |
| One retained fixture with explicit regional evidence but no map point | Country absent | One country repair on the first replay, no repair on the next, unchanged publication and zero markers. |

The registry sync writes source configuration and has no update path for `last_success_at`. The prior audit found zero populated success timestamps across 93 registry rows. The loopback health endpoint now keeps bounded per-operation observations for general, conflict and status jobs. It carries the previous real success through failures and cooldowns, records a separate last-nonempty time, distinguishes cached and empty outcomes, and reports registry cache counters. Source health is local to the process and resets on restart. An unobserved source has no recorded health. No database writes or registry schema changes are needed. Conflict diagnostics also expose repair, freshness and retention outcomes. Theater Intelligence shows the existing unavailable or partial state without appending an empty-map message when that read did not complete.

Source files changed by this follow-up:

- `apps/shared/provider-quota-store.js` and `apps/shared/provider-quota.js` for `transact` and `createQuotaFetch`.
- `apps/worker/src/copernicus-runner.js` and `apps/worker/src/copernicus-usage.js` for `processOneEvent`, `runCopernicusSatelliteSync` and `incrementUsage`.
- `apps/worker/src/intelligence-normalizer.js` and `apps/worker/src/conflict-feed-runner.js` for `resolveEventLocation`, qualified country fallback and `runConflictFeedSync`.
- `apps/worker/src/worker-health.js`, `apps/worker/src/index.js` and `apps/worker/src/status-fetcher.js` for `createWorkerHealth`, both cycle summaries, loopback diagnostics and the status-source outcome.
- `dev/assets/js/warzone-theater-panel.js` for the existing panel's `render` status message.

The focused and adjacent suites passed 135 tests with zero failures and one automatic subprocess test skipped by the host. The same ledger restart assertion separately passed using two Node invocations from PowerShell. A concurrent file-lock test returned a transient Windows `EPERM` once and passed on the isolated-suite rerun. Syntax checks, scoped Git diff checks and isolated production-mode app and marketing builds passed, with two build warnings. Test files changed were `collection-reliability.test.js`, `conflict-processing.test.js`, `conflict-retention.test.js`, `copernicus-throughput.test.js`, `provider-quota.test.js` and `regional-event-feed-state.test.js` under `apps/worker/test/`.

## EC2 checks before release

Run under the existing PM2 identity. The health endpoint requires the existing loopback diagnostic flag. If it returns 404, confirm the listener and approved flag configuration with the operator. These commands use process names and IDs and avoid printing command lines, credentials or environment values.

```powershell
Set-Location 'C:\websites\warzone-worker\warzone'
git rev-parse HEAD
pm2 status
$workerWrapperId = [int]((pm2 pid warzone-worker | Select-Object -Last 1).Trim())
$processList = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name
$descendants = @($processList | Where-Object ProcessId -eq $workerWrapperId)
for ($i = 0; $i -lt $descendants.Count; $i++) {
    $descendants += @($processList | Where-Object ParentProcessId -eq $descendants[$i].ProcessId)
}
$descendants | Format-Table -AutoSize
$workerNodeId = [int](Read-Host 'Verified worker Node PID')
if ($workerNodeId -notin @($descendants | Where-Object Name -eq 'node.exe' | Select-Object -ExpandProperty ProcessId)) {
    throw 'PID does not belong to the worker process tree'
}
Get-NetTCPConnection -OwningProcess $workerNodeId -State Listen | Select-Object LocalAddress, LocalPort
$workerPort = [int](Read-Host 'Existing worker diagnostics listener port')
$first = Get-Process -Id $workerNodeId -ErrorAction Stop
$timer = [System.Diagnostics.Stopwatch]::StartNew()
Start-Sleep -Seconds 10
$last = Get-Process -Id $workerNodeId -ErrorAction Stop
if ($last.StartTime -ne $first.StartTime) { throw 'Worker restarted during sample' }
[pscustomobject]@{
    CpuPercentOfInstance = [math]::Round(100 * ($last.CPU - $first.CPU) / ($timer.Elapsed.TotalSeconds * [Environment]::ProcessorCount), 2)
    WorkingSetMiB = [math]::Round($last.WorkingSet64 / 1MB, 1)
}
```

Run the next block after three distinct general and conflict completion timestamps. Keep the same UTC time cut when comparing worker, API and Supabase samples. Match each operation's count and outcome to its job totals and any omitted rows. For GDELT inspect `httpStatus`, `failure`, `retryEligibleAt`, `fetched` and `withoutIncidentTime`. A failed or cooldown operation can still have an older success timestamp.

```powershell
$h = Invoke-RestMethod "http://127.0.0.1:$workerPort/diagnostics/health" -TimeoutSec 10 -ErrorAction Stop
$h.service.startedAt
$h.service.database
$h.sourceRegistry
foreach ($job in 'general','conflict','status','copernicus','reporting') {
    $cycle = $h.service.jobs.$job
    [pscustomobject]@{
        Job = $job
        State = $cycle.state
        CompletedAt = $cycle.completedAt
        Successful = $cycle.successfulOperations
        Empty = $cycle.emptyOperations
        Failed = $cycle.failedOperations
        Cooldown = $cycle.cooldownOperations
        Omitted = ($cycle.operationDetailsOmitted | ConvertTo-Json -Compress)
    }
}
$h.service.jobs.general.operationDetails | Where-Object {
    $_.provider -match 'gdelt' -or $_.operation -match 'gdelt' -or $_.scope -match 'South Asia'
} | Select-Object provider, scope, outcome, failure, httpStatus, lastSuccessAt, retryEligibleAt, fetched, accepted, stored, withoutIncidentTime
$h.service.jobs.conflict.operationDetails | Where-Object {
    $_.scope -match 'india|pakistan|afghan|bangladesh|south.asia|sri.lanka|nepal|maldiv|bhutan'
} | Select-Object provider, scope, outcome, failure, httpStatus, fetched, accepted, lastSuccessAt, retryEligibleAt
$h.service.jobs.conflict.coverage | ConvertTo-Json -Depth 6
$h.service.sourceHealth | ConvertTo-Json -Depth 5
```

## Manual publication

1. Review and commit the listed source and test files in the approved release. Use `git diff --cached --check` and `git diff --cached --name-only` before committing. Existing uncommitted build outputs, CSS and prior audit edits were present in the original checkout. Use the normal build from a clean checkout of the reviewed SHA. The build produces `production/` and `public-site/` as usual. Publish only the app for this follow-up.

```powershell
Set-Location (Read-Host 'Clean checkout path for the approved release')
if (git status --porcelain) { throw 'Build checkout has pending changes' }
git rev-parse HEAD
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Production build failed' }
```

2. After the release commit is approved and pushed through the usual Git workflow, use the following on EC2. Record the previous SHA for rollback. The API also imports the shared quota code, so restart both affected PM2 services once under their normal identity.

```powershell
Set-Location 'C:\websites\warzone-worker\warzone'
$approvedSha = Read-Host 'Approved full release commit SHA'
if ($approvedSha -notmatch '^[0-9a-f]{40}$') { throw 'Expected a full Git commit SHA' }
if (git status --porcelain) { throw 'EC2 checkout has pending changes' }
$previousSha = (git rev-parse HEAD).Trim()
git fetch origin main
if ($LASTEXITCODE -ne 0) { throw 'Git fetch failed' }
git merge-base --is-ancestor $approvedSha origin/main
if ($LASTEXITCODE -ne 0) { throw 'Approved commit is absent from origin/main' }
git merge --ff-only $approvedSha
if ($LASTEXITCODE -ne 0 -or (git rev-parse HEAD).Trim() -ne $approvedSha) { throw 'Approved fast-forward failed' }
pm2 restart warzone-api
if ($LASTEXITCODE -ne 0) { throw 'API restart failed' }
pm2 restart warzone-worker
if ($LASTEXITCODE -ne 0) { throw 'Worker restart failed' }
pm2 status
Invoke-RestMethod 'https://api.battlespacex.com/health' -TimeoutSec 15 -ErrorAction Stop
```

3. From the clean build, upload the app artifacts using the existing desktop S3 tool. Upload and retain the new hashed assets before uploading `production/pages/index.html` to the protected `pages/index.html` key with `text/html`. Keep prior hashes and S3 access controls, with sync deletion disabled. The marketing site has no changes in this follow-up. [Existing S3 publication and rollback](stratops-s3-entry-publication.md)

```powershell
$appId = aws --profile stratops-deploy cloudfront list-distributions --query "DistributionList.Items[?Aliases.Items && contains(Aliases.Items, 'app.stratops.space')].Id | [0]" --output text
if ($LASTEXITCODE -ne 0 -or !$appId -or $appId -eq 'None') { throw 'App distribution was not resolved' }
aws --profile stratops-deploy cloudfront create-invalidation --distribution-id $appId --paths '/' '/pages/index.html'
if ($LASTEXITCODE -ne 0) { throw 'Entry invalidation failed' }
$hash = (Get-FileHash -LiteralPath production/pages/index.html -Algorithm SHA256).Hash
node scripts/check-stratops-public-entry.cjs entry $hash
if ($LASTEXITCODE -ne 0) { throw 'Protected entry verification failed' }
```

If the approved build includes other changed unversioned app paths, include those paths in the same invalidation. Verify anonymous entry protection, guest and member onboarding, South Asia's 24h and 72h reporting, unavailable versus empty map states, and existing restricted history behavior in the browser. Restore the prior private entry object from the approved local artifact if the UI gate fails and use the existing invalidation and hash verification for that object. For backend rollback, revert the reviewed change through the normal Git release workflow and follow the same fast-forward and two-service verification sequence. Neither rollback requires database or infrastructure changes.

For acceptance, capture comparable 24-hour gateway counters before and after and normalize quota calls against workload. Confirm that missing Copernicus RPC errors reduce to occasional probes, the three measured job cycles retain failure and timing evidence, and provider calls, alert counts, membership access and data freshness do not regress. Production CPU, browser interactions, actual savings and end-to-end provider health remain pending those checks.
