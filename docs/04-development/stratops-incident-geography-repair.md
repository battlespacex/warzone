# Incident geography repair

Public report placement uses incident wording or an explicit affected-site field. Publisher, reporting, publication and mentioned locations remain provenance. The existing GeoNames and Natural Earth snapshot remains the geographic reference. Reconciliation revisits older stamps independently of delivery. Validated geographic evidence from `incident-v2` onward can be delivered across rollout stages. The review preserves IDs, occurrence and publication times, and source URLs.

`incident-v4` reviews affected country evidence before gazetteer lookup and considers the available body and summaries for location precision. A documented country or administrative envelope can supply a labelled display anchor to the original map. The database incident coordinates remain null and satellite queries do not use the display anchor. Unresolved reports and contextual reporting remain in Intel Wire. Distinct source articles are retained. Promotion uses source identity, shared substantive evidence, or independently documented incident references and precise occurrence context for correlation.

English formal names and demonyms supplement the existing GeoNames, Natural Earth and CLDR data. This includes regional forms such as `Kyrgyz`, `South African` and `Cape Verdean`. The country-name data is distributed under the Open Government Licence. [FCDO country names](https://www.gov.uk/government/publications/country-names) · [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/)

Implementation files for this revision

- `apps/worker/src` contains collection and report retention in `conflict-rss-fetcher.js`, `conflict-media-enricher.js`, `conflict-filter.js`, `conflict-feed-runner.js` and `conflict-supabase-writer.js`. Classification, correlation and update behavior live in `intelligence-normalizer.js`, `event-quality.js`, `conflict-event-promoter.js` and the conflict intake branch in `index.js`. Recovery uses `intelligence-geography-reconciliation.js` and `reprocess-recent-events.js`.
- `apps/shared` contains compatible geography validation and query bounds in `event-location-policy.js` and `event-region-membership.js`. `source-quality-policy.js` and `reporting-service.js` keep the syndication and geography rules consistent in source accounting and reports.
- `apps/api/src` uses the same geography rules in `routes.events.js`, `public-event-normalizer.js`, `regional-intelligence-summary.js` and `intel-source-sanitizer.js`.
- `dev/assets/js` delivers the geographic evidence through `supabase.js`, `warzone-location-resolver.js`, `warzone-event-cluster-model.js` and `essential.js`. These changes affect only map admission, incident identity and the approximate-area label.

Run the production export regression locally before authorizing rollout. The CSV contains titles and stored metadata. The test compares that input with a separate replay using the retrieved source evidence. No production database connection is used by this test.

```powershell
$csv = Join-Path $env:USERPROFILE 'Downloads\Supabase Snippet Untitled query (8).csv'
New-Item -ItemType Directory -Force .generated | Out-Null
Import-Csv -LiteralPath $csv | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 .generated\incident-production-csv-rows.json
$env:STRATOPS_PRODUCTION_GEO_EXPORT = (Resolve-Path .generated\incident-production-csv-rows.json).Path
$env:STRATOPS_PRODUCTION_GEO_TABLE = '.generated\incident-v4-production-comparison.md'
node --import ./apps/shared/test/provider-quota-isolation.js --test --test-isolation=none apps/worker/test/production-incident-geography.test.js
```

Deploy from the approved clean release checkout. Verify that the existing nullable-coordinate migration is installed. If either coordinate column still reports `NO`, stop and request approval for the existing migration. This release requires no new schema changes.

```powershell
psql -v ON_ERROR_STOP=1 -c "select column_name, data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name in ('id','category','lat','lon','metadata') order by column_name;"
```

Publish the compatible frontend first and invalidate the app cache. Open tabs running the older client need a reload before the worker emits v4 records. Verify a v2 or v3 event in the existing map with the new client before continuing. [App publication commands](stratops-global-intelligence-geography.md#deployment)

```powershell
$releaseCommit = (git rev-parse HEAD).Trim()
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -DryRun
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -Execute
```

Run the following on the approved worker host from the deployed repository, with its existing production environment. The first command previews existing rows. The second applies bounded, repeatable batches. Repeat the apply command until `reports` and `events` reach zero and check `failed` and `deferred`. The report `recovered` count records reviews eligible for reactivation. The existing worker will continue review and promote eligible recent reports through its normal backlog. Original publication and event timestamps still determine the 72-hour delivery window.

```powershell
$env:NODE_ENV = 'production'
npm.cmd --prefix apps/worker run events:reprocess -- --incident-geography --limit=100
npm.cmd --prefix apps/worker run events:reprocess -- --incident-geography --limit=100 --batches=20 --apply
```

To replay retained report rows through promotion after geographic review, preview one page and then apply it. Use the returned `next_offset` until it is null. Restart from offset zero if the 72-hour backlog changes during replay. The operation can be rerun. Previously discarded reports are recoverable only if their individual source evidence is still retained.

```powershell
npm.cmd --prefix apps/worker run events:reprocess -- --recover-incidents --limit=100 --offset=0
npm.cmd --prefix apps/worker run events:reprocess -- --recover-incidents --limit=100 --offset=0 --apply
```

Check the actual worker checkpoint before running the recovery. With the approved production PostgreSQL connection already configured, use these read-only queries. The checkpoint is the latest scheduled collection cycle. A missing reconciliation value leaves prior execution unconfirmed. Take the Havana inventory before and after applying recovery and compare it with the original source evidence and IDs.

```powershell
psql -v ON_ERROR_STOP=1 -c "select completed_at, state, diagnostics #> '{coverage,reconciliation}' as reconciliation from public.stratops_conflict_health where singleton;"
psql -v ON_ERROR_STOP=1 -c "select id, published_at, title, category, url, is_conflict_relevant, country, region, lat, lon, raw->>'_incident_delivery_review' as review, raw->'cyber_relevance' as cyber_review from public.conflict_feed_items where title ilike '%Havana%' order by published_at desc;"
psql -v ON_ERROR_STOP=1 -c "select id, occurred_at, title, category, source_url, country_code, lat, lon, metadata #>> '{normalization,incident_delivery_review}' as review from public.events where title ilike '%Havana%' order by occurred_at desc;"
```

After deployment, verify eligible city and area reports using the same region and time window as the map API. A broad record should return `display_anchor` with `REGIONAL` precision from `/events/map` and null incident coordinates in the event detail. Verify unresolved reports in Intel Wire. The regional summary still returns aggregate coverage.

```powershell
$api = 'https://api.battlespacex.com/events'
$summary = Invoke-RestMethod "$api/regional-intelligence-summary"
$summary.periods.'72'.latin_america
(Invoke-RestMethod "$api/intel-feed?limit=200").items | Where-Object { $_.title -match 'Havana' } | Format-Table id, title, location_level, verification_state, published_at
```

On the live API, check the original event IDs supplied by the feed or operator. Compare the source URL, original time, incident country, policy version, map coordinates and observation context before and after. A report with unknown incident geography should remain marked unresolved in Intel Wire. The map should show the two cited examples in Ukraine and Cuba, outside the United States viewport. Verify their positions, context labels, cluster members and imagery in the deployed app. The imagery context is illustrative and should only attach when the stored search centre matches the reviewed event position.

```powershell
$api = 'https://api.battlespacex.com/events'
$ids = @('<original-Kyiv-event-id>', '<original-Havana-event-id>')
foreach ($id in $ids) {
    $record = (Invoke-RestMethod "$api/$id").event
    $record | Select-Object id, title, occurred_at, source_url, event_country, location_level, location_policy_version, lat, lon, map_eligible, satellite_context
}
```
