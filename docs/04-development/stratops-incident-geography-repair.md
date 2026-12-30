# Incident geography repair

Public report placement uses incident wording or an explicit affected-site field. Publisher, reporting, publication and mentioned locations remain provenance. The existing GeoNames and Natural Earth snapshot remains the geographic reference. A new policy version invalidates older resolution stamps. The API withholds unreviewed report geography while the existing worker reviews records in place, including records that already have coordinates. The review preserves IDs, occurrence and publication times, and source URLs.

Deploy from the approved clean release checkout. If the nullable-coordinate migration is pending, apply it first using the approved database connection. The incident policy uses the existing JSON metadata fields and requires no new schema.

```powershell
psql -v ON_ERROR_STOP=1 -f .\docs\04-development\supabase-intelligence-geography-migration.sql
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

Publish the app from the same revision using the existing CloudFront invalidation and reload any open app tab. [App publication commands](stratops-global-intelligence-geography.md#deployment)

Check the actual worker checkpoint before running the recovery. With the approved production PostgreSQL connection already configured, use these read-only queries. The checkpoint is the latest scheduled collection cycle. A missing reconciliation value leaves prior execution unconfirmed. Take the Havana inventory before and after applying recovery and compare it with the original source evidence and IDs.

```powershell
psql -v ON_ERROR_STOP=1 -c "select completed_at, state, diagnostics #> '{coverage,reconciliation}' as reconciliation from public.stratops_conflict_health where singleton;"
psql -v ON_ERROR_STOP=1 -c "select id, published_at, title, category, url, is_conflict_relevant, country, region, lat, lon, raw->>'_incident_delivery_review' as review, raw->'cyber_relevance' as cyber_review from public.conflict_feed_items where title ilike '%Havana%' order by published_at desc;"
psql -v ON_ERROR_STOP=1 -c "select id, occurred_at, title, category, source_url, country_code, lat, lon, metadata #>> '{normalization,incident_delivery_review}' as review from public.events where title ilike '%Havana%' order by occurred_at desc;"
```

After deployment, eligible city reports should appear on the map with city precision. Administrative and country reports should appear in Theater Intelligence with their geographic precision and source verification status. Use the same active region and time window in the app. Unresolved reports are available in Intel Wire. Verify the summary and wire with these read-only calls.

```powershell
$api = 'https://api.battlespacex.com/events'
$summary = Invoke-RestMethod "$api/regional-intelligence-summary"
$summary.periods.'72'.latin_america
$summary.areaReports.'72'.latin_america | Format-Table id, title, country, location_level, verification_state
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
