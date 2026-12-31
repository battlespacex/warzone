# StratOps targeted incident repair

The live event `549c2461-5e7b-4223-920f-b76599227835` records Florida in Camagüey as a city-level location and carries a drone weapon type. The publisher identifies Havana Port as the affected locality, aircraft and bombs as the attack method, and Florida as part of the briefing and threat context. The reviewed result is an air-delivered strike with **approximate city-level** geography. [Air & Space Forces Magazine](https://www.airandspaceforces.com/us-strikes-cuba-drone-site/)

## Release

From a clean checkout of the approved commit, after it is available to the existing release workflow, preview and publish the app and backend. Run the execute command only after reviewing the preview under the normal release process.

```powershell
$releaseCommit = (git rev-parse HEAD).Trim()
.\scripts\release-stratops.ps1 -App -Backend -ExpectedCommit $releaseCommit -DryRun
.\scripts\release-stratops.ps1 -App -Backend -ExpectedCommit $releaseCommit -Execute
```

## Repair the stored record

Run from the repository root with the approved worker database environment. The worker loads `apps/worker/.env.production` when `NODE_ENV=production` and supports the existing `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` environment variables. First run the preview against the intended database. It shows the event UUID, the retained feed row when present, and the before/after classification and geographic precision.

```powershell
$env:NODE_ENV = 'production'
$eventId = '549c2461-5e7b-4223-920f-b76599227835'
$source = 'https://www.airandspaceforces.com/us-strikes-cuba-drone-site/'
$passage = Join-Path $PWD.Path '.generated\reviewed-havana-report.txt'
New-Item -ItemType Directory -Force .generated | Out-Null
Set-Content -LiteralPath $passage -Encoding UTF8 -Value 'Aircraft dropped bombs on targets at Havana Port in Cuba. Officials discussed the strike at a press conference in Florida and described Florida infrastructure as potentially at risk. The target site contained drones and missiles.'
$repairArgs = @('--repair-incident', "--event-id=$eventId", "--source-url=$source", "--evidence=$passage")
npm.cmd --prefix apps/worker run events:reprocess -- @repairArgs
```

Review the preview for method `air strike`, location `Havana, Cuba` and level `city`. Once approved, apply and check the same event through the public API.

```powershell
npm.cmd --prefix apps/worker run events:reprocess -- @repairArgs --apply
Invoke-RestMethod "https://api.battlespacex.com/events/$eventId" | ConvertTo-Json -Depth 8
```

The repair writes only the named event and its retained article if present. It preserves timestamps, identifiers, verification and source history, and leaves stored satellite observations and imagery intact. If a row changes during repair, preview again and repeat the same scoped command. If the report is still in the configured activity window, check the Central America & Caribbean cluster, the event popup and the associated Intel Wire entry. Expect the illustrative effect to stay at the approximate reported locality, with no launch position, flight path or timing claim.

## Changed files

| File | Functions and behavior |
| --- | --- |
| `apps/shared/incident-classification.js` | `classifyReportedStrike` identifies the reported attack method. `getIncidentClassification`, `incidentClassificationLabel` and `incidentWeaponType` expose it to consumers. |
| `apps/worker/src/offline-intelligence-geography.js` | `incidentClaims` limits geographic evidence to affected locations. |
| `apps/worker/src/intelligence-normalizer.js` | `classifyConflictReport`, `resolveEventLocation`, `normalizeEventRowForStorage`, `normalizeConflictFeedItemForStorage` and `normalizeConflictItemToEventPayload` store the classification and current geographic evidence. |
| `apps/worker/src/intelligence-geography-reconciliation.js` | `repairIncidentBySource` previews and patches the selected rows. `reconcileIntelligenceGeography` persists the classification when it already reviews a row. |
| `apps/worker/src/conflict-supabase-writer.js` | `upsertConflictFeedItems` reuses reviewed evidence when the same article is fetched again. |
| `apps/worker/src/reprocess-recent-events.js` | `main` dispatches the scoped repair. |
| `apps/api/src/public-event-normalizer.js` | `toPublicEvent` and `toPublicMapEvent` deliver the stored classification. |
| `apps/api/src/intel-source-sanitizer.js`, `apps/api/src/routes.events.js` | `toPublicIntelWireItem` and `createIntelFeedHandler` deliver the same classification to retained news and provide approved locality evidence for playback. |
| `apps/shared/reporting-service.js`, `apps/shared/reporting-pdf.js` | `getMajorEvents`, `getDomainSummaries` and `buildReportLines` use the stored method for generated reports. |
| `dev/assets/js/essential.js` | `normalizeIntelWireItem` and `mergeEnrichedEventPopupDetail` pass the evidence to replay and category labels. `makeEventSignature` and `getIntelWireCardRenderSignature` recognize corrections without changing event IDs. |
| `dev/assets/js/warzone-event-cluster-model.js`, `dev/assets/js/warzone-globe.js`, `dev/assets/js/warzone-layers.js`, `dev/assets/js/warzone-taxonomy.js` | `classifyEventDomain`, `getEventMarkerText`, `getEventLayerId`, `resolveCategoryKey` and `getPlatformCategoryLabel` consume the reported method. |
| `dev/assets/js/warzone-event-replay-policy.js`, `dev/assets/js/warzone-event-replay.js` | `readReplayLocationEvidence`, `classifyStrikeIntelligence`, `classifyEventReplay`, `createEventReplay` and `mountEventReplayAction` gate and render category-specific, stationary playback through the existing controls. |
| `apps/worker/test/reported-incident-method.test.js`, `apps/worker/test/event-replay.test.mjs` | Cover the affected report, ambiguity, classification delivery, scoped repair, Play eligibility and the stationary rendering path. |
| `docs/04-development/stratops-targeted-incident-repair.md` | Records the verified source, release commands, repair preview and post-release checks. |
