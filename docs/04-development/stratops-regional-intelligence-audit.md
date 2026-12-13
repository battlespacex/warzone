# StratOps regional intelligence collection and visibility

## Findings and evidence

The baseline application revision is the operator-confirmed production commit `863be3c04b566d224efa51d372d7d4288a06099f`. I used read-only Supabase queries for the 72 hours ending December 13, 2026 at 18:23:48 UTC (1:23:48 p.m. Toronto). The status-provider counts in the operator's report measure a separate collection lane.

- **The regional collection mix was uneven.** The active raw conflict set contained 207 relevant reports led by Middle East Eye (35), Ukrainska Pravda English (17), and Military Watch Magazine (15). IDRW and Indian Defense News contributed 17 combined, but publisher origin does not establish incident geography. The South Asian fixture URLs below also had no exact match in the checked raw and events tables. The [provider inventory](stratops-intelligence-provider-inventory.md) records every configured conflict and general operation with measured contributions where attributable.
- **GDELT collection was skewed before normalizing articles.** At the deployed revision, one broad DOC query largely duplicated coverage of Ukraine and Middle East, and East and Southeast Asia competed in the same bounded result set. Several query phrases were unquoted. The production events table held zero rows attributed to GDELT in the measured window. Single concurrency serialized requests but did not space their starts, so fast responses could trigger the shared provider throttle. GDELT's DOC index can search translated news in 65 languages, but ArticleList coverage and linguistic representation vary. ArticleList index time, publisher country and link discovery cannot prove incident time, publication time or location. This patch does not fan out to publisher pages for GDELT or claim indexed leads as confirmed incidents. [GDELT DOC API guide](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/) · [Reported DOC endpoint throttle behavior](https://gdeltcloud.com/gdelt-api)
- **Qualified reports were lost before and after storage.** The conflict RSS adapter classified the short teaser before trying longer context. The general RSS route tested missing numeric coordinates using `Number(null)`, which is zero, then sent those records to the map path rather than its existing raw-evidence path. Its saved counter advanced even when insertion returned false. Candidate counts are now separate from successful writes. Existing metadata enrichment, quality policy and independent operational feeds are retained.
- **Map filtering concealed regional context.** Of the 207 retained reports, 146 had no assigned incident country, and 187 had no coordinate pair. A separate word-boundary scan found 10 reports mentioning South Asian terms and 30 mentioning East or Southeast Asian terms. A mention is not sufficient to assign an incident. `/events/map` requires usable coordinates inside the selected map scope. The Theatre widget previously took its headline count from that mapped dataset. The new summary uses a bounded, timestamp-filtered report projection and distinguishes incident-country, regional, strategic subject and unresolved coverage. Strategic subject matches never provide coordinates.
- **Location and deduplication were overly narrow in different ways.** Several countries and provincial names had no safe country-level reference. In the previous deduplication rule, a similar headline at the same city or country could merge without evidence that the underlying event matched. New country and area references add no coordinates. Same-URL and close time/title matches still consolidate. We removed the rule that merged primarily on headline similarity and shared geography. High-confidence corroboration and prior evidence retention remain separate.
- **The poster verification false negative was an encoding mismatch.** At the reported release the HTML's byte digest was `9607B2BBCD474E5D795037B3C6C175E7F82FAE2F02BC4E99A92D0E1D86358E3C`. The deployment verifier compared two decoded strings. It now hashes the raw response and expected file using SHA-256. The HTML compatibility copy uses the same check. Target validation, publication order, asset validation and rollback protections retain their existing paths.

## Regional comparison

The production raw columns group by assigned incident country. Africa and Europe use the country groups listed in the audit scope and assessed by production SQL. The separate events column counts in-window coordinate-bearing rows tagged with the existing `conflict` pipeline and assigned country codes. It is narrower than the complete frontend map and does not include every independent or legacy report. Replay columns use Theatre scope membership, which can overlap. The replay reprocesses the same 207 publicly attributable report projections offline. It is a display and aggregation measurement, with no rerun of collection, storage or promotion on production.

| Region | Production fetched / accepted / rejected | Production stored | Stored coordinate pairs | Stored without coordinates | Production conflict-pipeline event rows | Offline summary replay, 72h |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| South Asia | Historical operation traces unavailable | 0 | 0 | 0 | 0 | 3 reports, all strategic subjects without an incident location |
| East Asia | Historical operation traces unavailable | 6 | 1 | 5 | 0 | 8 reports, including 2 strategic subject and 5 country-level reports |
| Southeast Asia | Historical operation traces unavailable | 0 | 0 | 0 | 0 | 0 reports |
| East Asia and Pacific | Historical operation traces unavailable | 6 in the sampled East/Southeast countries | 1 | 5 | 0 | 8 reports, including 2 strategic subject and 5 country-level reports |
| Middle East and Central Asia | Historical operation traces unavailable | 29 | 12 | 17 | 10 | Middle East selector shows 42, including 1 strategic subject, 28 country-level and 1 region-level report; the Central Asia selector has 0 |
| Africa sample | Historical operation traces unavailable | 0 | 0 | 0 | 0 | 1 report, strategic subject |
| Europe sample | Historical operation traces unavailable | 14 | 7 | 7 | 7 | 15 reports, including 1 strategic subject and 7 country-level |
| Other assigned countries | Historical operation traces unavailable | 12 | 0 | 12 | 0 | Included by their Theatre scope, where applicable |
| Country unassigned | Historical operation traces unavailable | 146 | 0 | 146 | 9 | Classified separately from strategic subject evidence |
| Global | Historical operation traces unavailable | 207 | 20 | 187 | 26 | 204 deduplicated reports, including 9 strategic subjects, 40 country-level, 1 region-level and 134 with unresolved geography |

The South Asia raw result is zero across Pakistan, India, Afghanistan, Bangladesh, Sri Lanka, Nepal, Bhutan and Maldives in this snapshot. It does not contradict the one mapped report observed by the operator: the browser can include legacy and other map rows outside the tagged SQL subset. The offline 24-hour summary was 55 global records and zero scoped South Asia records. This remains a regional collection gap, not evidence of regional inactivity.

## Independent article checks

At the production database snapshot, none of the eight exact publication identifiers below matched a 72-hour raw conflict or coordinate-independent event URL. This proves those URLs were absent from the two queried tables, not that the worker never fetched them. A syndicated equivalent could have a different URL, a rejected fetch may have no database trace, and older incidents can appear in a recently published article. Publisher records were examined directly; no generated search summary was used as intelligence.

| Region | Original source and interpretation |
| --- | --- |
| South Asia | [AP on Pakistan–Afghanistan security concerns](https://apnews.com/article/c9de2e90de84b307e095821f9d201e3d). Recent strategic and counterterrorism reporting with historical context. No precise location can be assigned to the policy statement. |
| South Asia | [The Daily Star on the Bangladesh Army parade](https://www.thedailystar.net/news/news/pm-reaches-chattogram-attend-army-president-parade-public-programme-4359501). Recent ceremonial reporting that should be excluded from combat and security incident counts. |
| East Asia | [Taiwan Ministry of National Defense activity bulletin](https://air.mnd.gov.tw/en/News/News_Detail.aspx?CID=214&ID=59458). Official source for reported activity, not evidence of a strike. |
| Southeast Asia | [AP on the Myanmar–Malaysia naval repatriation](https://apnews.com/article/74398300eedadac698a1d4ffcc6c82ff). Regional and humanitarian context; transport by military vessels does not establish combat. |
| Africa | [AP on the Baidoa fighting](https://apnews.com/article/e8202cde70e97b2a58018542e0bf54c0) and [AP on the helicopter crash](https://apnews.com/article/3ddc3659e4734d885ac23af6a73295fc). Separate incident reports in the same area, with distinct facts and publication times. |
| Europe | [AP on the Serbian site explosion and earlier incidents](https://apnews.com/article/6e781ec22341cf89205b27059c907f9e). Historical references require individual occurrence dates. |
| Middle East | [AP on multiple Middle East developments](https://apnews.com/article/6fdedcb3fc6103b5af10481cda63fd8b). Distinct reports, including Yemen, grouped in one article. The article title or publisher cannot locate all events. |

An additional [India–Nepal joint exercise release](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2341241&lang=1&reg=48) demonstrates a valid strategic category outside the current window. Exercise classification keeps routine drills out of active incident maps. Defense Post, Asia Times, Euronews, Bloomberg, Daily Star, Deutsche Welle, Deccan Chronicle, official releases, and International Crisis Group remain candidates for an evidence-based access review; any existing feed entries retain their configuration. This audit did not clear new automated access and redistribution rights. Bloomberg publishes restrictive terms, the Defense Post describes publication scope without granting redistribution rights, and DW offers separate syndication services. ReliefWeb requires a pre-approved appname and author-specific rights. Public pages or RSS existence alone were insufficient to approve a new source. [Bloomberg terms](https://bloomberg.com/notices/tos) · [The Defense Post editorial scope](https://thedefensepost.com/about/) · [DW distribution](https://www.dw.com/downloads/35915853/contentbox_english.pdf#page=1) · [ReliefWeb API terms](https://apidoc.reliefweb.int/)

## Operational diagnostics and remaining verification

The reported four conflict failures and nine general failures are operation counts. AWS access failed at the existing proxy, and no historic worker process logs were reachable here. Supabase retains accepted data and event evidence, without a journal of rejected provider responses. The exact providers, past HTTP responses, access restrictions, retry times and stage for each of those failures cannot be recovered from the supplied totals. Current absence or no retained rows is not attributed to an outage without the relevant trace.

The existing loopback-only worker health route now carries bounded operation details for completed general and conflict cycles. It includes provider/query label, parser/operation, configured scope, HTTP status, classified failure, last success, and earliest cooldown expiry. Actual retry occurs on the first eligible scheduled cycle. Empty results and skips are separate from errors. RSS diagnostics include parsed, invalid and relevance-rejected counts where the adapter can distinguish them. GDELT reports fetched, evaluated, accepted, stored and missing incident time. An index-only result stays in discovery diagnostics and cannot create a timed incident. Conflict diagnostics also include aggregate fetched/accepted, storage changes by scope, promotion counts and rejection reasons. None of these fields includes raw provider errors, credentials or request URLs. Source scope is collection intent; storage scope derives from observed report evidence. Region-level fetched or rejected counts are unavailable for undifferentiated global inputs.

Changes do not schedule a second worker, add new provider endpoints, extend the 72-hour policy, or enable deletion. The general cron and conflict tick remain as configured. The serial GDELT queue has nine queries with their existing result limits. Five-second pacing can add up to 40 seconds to an all-immediate, all-nine cycle while waiting asynchronously; upstream waits and existing shared cooldown still apply. This is a rate-limit bound, not a measured production cycle duration. The supplied 36.238 seconds was a production **conflict** cycle before this patch, separate from the **general** GDELT queue. Read-only replay on the local workstation ran in about 1.0 ms median and 1.2 ms p95 over 500 warmed iterations for 207 rows. Production worker CPU and memory after deployment remain unmeasured.

The regional API returns counts only. It uses one coalesced query per API process per five minutes during successful continuous demand, with a hard 1,000-row limit and a visible sample label at the limit. A failed refresh has a 30-second retry cooldown and returns unavailable. The production table already has `idx_conflict_feed_items_published_at`. The replay projection was approximately 44 KB uncompressed (about 0.38 GB per 30 days at one query every five minutes per API process and this volume). Actual billed transfer depends on query volume, encoding and the existing plan; the replay is not an invoice forecast. Estimated fixed incremental infrastructure cost is zero. No schema migration is required. Restored general RSS raw writes share the existing 30-item cap per feed per general tick. Additional valid conflict rows may increase writes within the existing collection envelope. RSS body reclassification uses payload already received, with no new publisher request.

## Verification and release commands

Local verification passed for 94 focused Node tests, the PowerShell poster regression, JavaScript syntax checks, the isolated full build and the frontend asset integrity validator. Chrome launch was blocked by the environment. Production PM2, browser behavior, AWS account cost and post-change throughput have no live verification in this audit.

Run tests from the repository root. Run builds from an isolated reviewed checkout without the pending gateway, membership, audience, marketing and recovery changes. Verify the API and worker with the same approved SHA as the app.

~~~powershell
node --import ./apps/shared/test/provider-quota-isolation.js --test --test-isolation=none apps/api/test/regional-intelligence-summary.test.js apps/worker/test/collection-reliability.test.js apps/worker/test/conflict-processing.test.js apps/worker/test/conflict-retention.test.js apps/worker/test/conflict-sources.test.js apps/worker/test/intelligence-normalizer.test.js apps/worker/test/regional-event-feed-state.test.js
.\scripts\tests\poster-response-integrity.test.ps1
npm run build
.\scripts\deploy-production.ps1 -SkipBuild -ValidateOnly
~~~

Use the existing controlled backend release lane after separate approval. The `ExpectedCommit` flag is available with the independently reviewed recovery automation. Otherwise use the existing clean committed-source backend lane and verify local and remote SHA before running it.

~~~powershell
$releaseCommit = (git rev-parse HEAD).Trim()
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -DryRun
# Approved publication only:
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -Execute
$target = Get-Content .\scripts\release\targets.json -Raw | ConvertFrom-Json
$publish = @{ Bucket=$target.App.Bucket; DistributionId=$target.App.Distribution
    Profile=$target.Profile; PublicBaseUrl=("https://" + $target.App.Domain)
    TargetEnvironment="production"; SkipBuild=$true }
.\scripts\deploy-production.ps1 @publish
# Approved operational app publication only, after confirming the current app HTML and origin ownership:
.\scripts\deploy-production.ps1 @publish -Execute
~~~

Use the [coordinated Gateway runbook](stratops-entry-gateway.md) instead of a standalone `-Execute` if the installed gateway serves the app from a private EC2 copy. Publish only operational app assets and its matching HTML according to the current release lane. The marketing site is outside this release.

~~~powershell
$summary = Invoke-RestMethod 'https://app.stratops.space/api/events/regional-intelligence-summary' -TimeoutSec 15
$summary.periods.'72'.south_asia
$summary.periods.'24'.east_asia
# On EC2, use the already enabled loopback health endpoint and approved worker listener port:
$workerPort = Read-Host 'Existing worker listener port'
$health = Invoke-RestMethod ("http://127.0.0.1:$workerPort/diagnostics/health") -TimeoutSec 10
$health.service.jobs.general.operationDetails | Where-Object outcome -in 'failed','cooldown','empty'
$health.service.jobs.conflict.operationDetails | Where-Object outcome -in 'failed','cooldown','empty'
$health.service.jobs.conflict.coverage
# Verify the deployed Poster Generator bytes without changing the site:
$poster = Invoke-WebRequest 'https://app.stratops.space/poster' -UseBasicParsing -TimeoutSec 30
$poster.RawContentStream.Position = 0
(Get-FileHash -InputStream $poster.RawContentStream -Algorithm SHA256).Hash
(Get-FileHash -LiteralPath .\production\poster\index.html -Algorithm SHA256).Hash
~~~

After two full general and conflict cycles, compare provider-attributed output, storage, unresolved counts and map events by region with the snapshot. Check all 24-hour, 72-hour and seven-day labels, poster aliases, older-coordinate handling, and unaffected layers in the live browser. Confirm CPU, memory, request counts and Supabase transfer on the same observation window before changing AWS commitments.

The provider contribution snapshot can be reproduced with a read-only query. Coordinate-bearing storage rows remain a distinct measure from events delivered by the map endpoint.

~~~sql
select source_id, country,
       count(*) as relevant_reports,
       count(*) filter (where lat is not null and lon is not null) as coordinate_rows
from public.conflict_feed_items
where is_conflict_relevant
  and published_at > now() - interval '72 hours'
  and published_at <= now()
group by source_id, country
order by relevant_reports desc, source_id, country;
~~~

Rollback uses the [existing release journals and release runbook](single-command-deployment.md). For the current journaled backend release, run `.\scripts\release-stratops.ps1 -Rollback -ReleaseId $backendReleaseId -DryRun` and use `-Execute` only after inspecting the preview. For the app, restore the prior verified HTML and Cesium manifest with the corresponding retained assets and existing invalidation procedure, including the private document if the gateway is active. Restore the paired API and client if rolling both back. This release adds no migration and does not require deleting any intelligence records, disabling a provider, or editing protected receipts.

## Changed files

- Worker orchestration, configuration, collection and diagnostics. `apps/worker/src/index.js`, `sources.json`, `collection-diagnostics.js`, `source-health.js`, `worker-health.js`, `conflict-feed-runner.js`, `conflict-rss-fetcher.js`, `conflict-live-fetcher.js`, `conflict-reliefweb-fetcher.js`.
- Relevance, incident location and summary scope. `apps/worker/src/conflict-filter.js`, `intelligence-normalizer.js`, `operational-location-catalog.js` and `apps/shared/regional-intelligence.js`.
- Regional summary API and Theatre panel. `apps/api/src/routes.events.js`, `regional-intelligence-summary.js`, `dev/assets/js/essential.js`, `supabase.js`, `warzone-theater-panel.js`.
- Poster verifier and targeted tests. `scripts/deploy-production.ps1`, `scripts/tests/poster-response-integrity.test.ps1`, `apps/api/test/regional-intelligence-summary.test.js`, `apps/worker/test/collection-reliability.test.js`.
- Audit and inventory. `docs/04-development/stratops-regional-intelligence-audit.md` and `stratops-intelligence-provider-inventory.md`.
