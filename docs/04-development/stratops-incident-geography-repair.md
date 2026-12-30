# Incident geography repair

Public report placement uses incident wording or an explicit affected-site field. Publisher, reporting, publication and mentioned locations remain provenance. The existing GeoNames and Natural Earth snapshot remains the geographic reference. A new policy version invalidates older resolution stamps. The API withholds unreviewed report geography while the existing worker reviews records in place, including records that already have coordinates. The review preserves IDs, occurrence and publication times, and source URLs.

Deploy from the approved clean release checkout. If the nullable-coordinate migration is pending, apply it first using the approved database connection. The incident policy uses the existing JSON metadata fields and requires no new schema.

```powershell
psql -v ON_ERROR_STOP=1 -f .\docs\04-development\supabase-intelligence-geography-migration.sql
$releaseCommit = (git rev-parse HEAD).Trim()
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -DryRun
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -Execute
```

Run the following on the approved worker host from the deployed repository, with its existing production environment. The first command is a read-only preview. The second applies bounded, repeatable batches. Repeat the apply command until both counts reach zero. The existing worker will also continue review on its regular schedule.

```powershell
$env:NODE_ENV = 'production'
npm.cmd --prefix apps/worker run events:reprocess -- --incident-geography --limit=100
npm.cmd --prefix apps/worker run events:reprocess -- --incident-geography --limit=100 --batches=20 --apply
```

Publish the app from the same revision using the existing [app publication commands](stratops-global-intelligence-geography.md#deployment). Use the existing CloudFront invalidation in that procedure and reload any open app tab to drop its in-memory regional map cache.

On the live API, check the original event IDs supplied by the feed or operator. Compare the source URL, original time, incident country, policy version, map coordinates and observation context before and after. A report with unknown incident geography should remain marked unresolved in Intel Wire. The map should show the two cited examples in Ukraine and Cuba, outside the United States viewport. Verify their positions, context labels, cluster members and imagery in the deployed app. The imagery context is illustrative and should only attach when the stored search centre matches the reviewed event position.

```powershell
$api = 'https://api.battlespacex.com/events'
$ids = @('<original-Kyiv-event-id>', '<original-Havana-event-id>')
foreach ($id in $ids) {
    $record = (Invoke-RestMethod "$api/$id").event
    $record | Select-Object id, title, occurred_at, source_url, event_country, location_level, location_policy_version, lat, lon, map_eligible, satellite_context
}
```
