# Global source coverage and ingestion health — review before changes

December 5, 2026. Database snapshot: **21:27:20 UTC**. Read-only investigation; no ingestion implementation, layer policy, configuration, clustering, retention, deployment, commit or push changed. Only diagnostic/report artifacts were added. Existing uncommitted work was preserved.

## Executive findings and limits

1. **93 is the stored-source population, not the complete local registry.** The current registry has 119 entries: 98 enabled, 21 disabled. All 93 stored IDs match enabled registry entries. Five enabled sources have no stored rows at all. Those five must be investigated alongside the 14 enabled sources with old stored fetch times.
2. Of the 93 stored sources, 79 have a stored fetch within 24 hours and 14 do not. All 14 are RSS sources with syntactically valid HTTP(S) URLs. This does not prove their endpoints currently work, their parser succeeds, or that they were scheduled.
3. **Production worker logs could not be retrieved.** The configured AWS CLI identity check failed at the network/proxy/TLS connection stage. No SSM command was submitted, no service was restarted, and no permission/configuration bypass was attempted. Supabase read-only SQL remained available. Supabase logs do not substitute for the EC2 worker's HTTP/parser/scheduler logs.
4. Consequently, none of the 14 can honestly be assigned a confirmed production HTTP/authentication/rate-limit/parser/empty-response failure category from this session. Per-source fetch outcomes remain explicitly UNVERIFIED in the local matrix.
5. Coverage gaps have mixed causes: limited geographic input in this sample, unresolved geography, intentionally broad defense/procurement collection, and unresolved source freshness. Zero region associations do not establish an absence of real incidents.
6. A further local consumer gap is confirmed: API informational output now includes region/precision/geographic confidence, but `normalizeIntelWireItem` in `essential.js` drops those explicit fields when creating its frontend record. It preserves country and a location label. This investigation proposes a fix but does not implement it.

## Complete source inventory audit

| Population | Count | Interpretation |
| --- | ---: | --- |
| Local registry entries | 119 | Includes deliberately disabled candidates. |
| Enabled entries | 98 | Configuration eligibility, not proof of successful production scheduling. |
| Disabled entries | 21 | Do not classify as failed or enable automatically. |
| Source IDs with stored rows | 93 | All match the current enabled registry. |
| Stored activity within 24h | 79 | Some accepted content was stored/touched; not full source health. |
| Enabled, stored history, no stored fetch in 24h | 14 | All RSS; runtime outcomes need logs. |
| Enabled, no stored rows | 5 | Could be never attempted, failed, empty, or fully rejected. |

Existing public regional coverage feeds among the stale stored group include BBC World and NYT World/U.S./Africa/Americas/Asia Pacific. The five enabled entries without storage are BBC Asia, The Jerusalem Post, U.S. Navy Top Stories, U.S. Air Force News and FAA Cleared for Takeoff. Feed existence in a registry is not proof of usable incident coverage.

Local evidence, not a public provider inventory:

- `.generated/source-health-review-db.json`: all 93 source-level storage/freshness aggregates, latest timestamps, recent totals and REGIONAL/UNKNOWN counts.
- `.generated/source-health-review-all-sources.json`: 93 rows joined to local configuration, adapter type, URL-syntax check and explicit unverified runtime outcome.
- `.generated/source-health-review-registry.json`: all 119 registry entries joined to their storage presence, including disabled and never-stored entries.
- `.generated/source-health-review-normalization.json`: current 283-report normalization outcomes and per-source rejection counts; sources with no recent publication have no recent normalization denominator, not a 0% rejection rate.

No credentials or private endpoint inventory is included in the report. Inspect detailed source identifiers locally, not in public marketing material.

## What the current health code actually distinguishes

Files: `apps/worker/src/source-health.js`, `conflict-rss-fetcher.js`, `conflict-live-fetcher.js`, `conflict-telegram-fetcher.js`, `conflict-feed-runner.js`, `conflict-supabase-writer.js`, `index.js`.

| Runtime evidence | Correct interpretation | Current behavior / caveat |
| --- | --- | --- |
| Successful fetch, parsed items > 0 | Retrieval worked; examine relevance/date/normalization separately | `recordSourceSuccess` marks healthy based on normalized parsed item count, before all downstream eligibility. |
| Successful fetch, zero parsed items | Successful empty retrieval, not HTTP failure | Status is currently `stale`, reason `successful_fetch_returned_no_items`, with a successful timestamp. Reason and last_success must be retained when interpreting this status. |
| Parsed items > 0, accepted count = 0 | Relevance/content rejection, not empty provider response | `summarizeSourceHealth` exposes retrieved_count and accepted_count separately. |
| Accepted items, unchanged content | Successful rediscovery; not necessarily new content | Writer increments unchanged_count and periodically touches fetched_at after five minutes without changing original publication time. Thus recent fetched_at does not mean a newly published event. |
| 401 / 403 | Authentication/access restriction; do not assume missing key for a public RSS feed | Six-hour cooldown. No authentication failure for any specific source was proven here. |
| 429 | Rate limiting | Honors Retry-After subject to existing backoff logic. Do not reset reservations or retry aggressively. |
| 404 | Missing endpoint | Disabled in process until recheck/restart; not an automatic permanent registry edit. A restart alone is not a verified endpoint repair. |
| Parser error | Unexpected payload/schema/XML | Distinct parser_error state; compare response content type and feed contract using existing bounded diagnostics. |
| TLS validation failure | Transport/certificate problem | 24-hour cooldown; do not disable certificate verification. |
| Repeated transient failure | Bounded retry/cooldown | 30/60/120/300-second steps; after three failures at least 30-minute cooldown. |
| Skipped by shouldAttemptSource | Existing cooldown or disabled state | Retrieve last failure, last success and retry_after; a skipped cycle is not a new HTTP attempt. |
| Prior cycle still running | Scheduler overlap protection | `runConflictFeedCycle` logs a skipped tick and preserves one running cycle; default interval 15 minutes, minimum one minute. Guard is released in finally. |

Per-source structured log marker: `[conflict] per-source diagnostics:`. Other relevant markers are feed enabled/disabled, sync started/finished, previous sync still running, raw inserted/updated/unchanged/freshness, failed source count and promotion diagnostics. Source warning logs are deliberately rate-suppressed; absence of repeated warning lines does not prove recovery.

The structured entries do not include every HTTP status code as a dedicated field; some classifications require existing warning logs. Reading a new local `getSourceHealth()` map would produce a new process's state, not production history. Do not use it to declare all sources healthy/unknown in production.

### Missing production evidence

The outstanding requirement is one recent complete worker cycle plus preceding failures and scheduler status, or a bounded existing log extract. [Read-only EC2 collection instructions](source-health-ec2-log-collection.md) provide one PowerShell block. It reads existing PM2 logs only, exports selected counters locally, does not call PM2 or SSM, and does not restart anything. If log rotation removed the relevant history, the result is missing evidence; do not fabricate a failure reason or create extra polling to compensate.

## Geographic coverage by region

The independent association audit uses normalized incident-country metadata and the corrected local region catalogue. Existing source labels such as global are declared scope, not evidence of actual geographic reporting. A publisher's country and a named attacker are not incident locations.

| Region | Recent source-country associations | Also with stored fetch within 24h | Assessment |
| --- | ---: | ---: | --- |
| Global, internal | 22 | 21 | Not complete global monitoring. |
| Middle East & Gulf | 12 | 12 | Stronger sample representation, still limited geolocation. |
| Levant | 8 | 8 | Informational country association does not imply eligible local incidents. |
| Ukraine / Eastern Europe | 17 | 16 | Stronger sample representation; one associated source lacks recent storage. |
| Europe | 17 | 16 | Overlaps the preceding region; do not add counts. |
| Central Asia | 0 | 0 | No sampled explicit country mentions in the bounded keyword diagnostic either; input gap in this window, not proof of no incidents. |
| South Asia | 0 | 0 | 15 reports have selected regional country mentions, 13 with UNKNOWN geography. Attribution/metadata gap plus uncertain source health. |
| North America | 0 | 0 | 24 selected country/institution mentions, 14 UNKNOWN. Many references may be actors, policy or defense procurement. |
| Central America / Caribbean | 0 | 0 | One selected country mention; insufficient incident association. |
| South America | 0 | 0 | No selected country mentions in this sample; existing Americas feeds need runtime verification. |
| East Asia | 1 | 1 | Thin association coverage; BBC Asia has no storage history. |
| Oceania | 0 | 0 | No selected country mentions in this sample; input gap remains. |
| Africa | 0 | 0 | Nine selected country mentions, seven UNKNOWN; metadata gap and stale regional feeds both warrant review. |

Mention diagnostics cover a documented bounded set of English country/institution names, not every country, language or alias. They overlap, are not exhaustive, do not identify incident geography and must never generate points or be treated as additional events. “Washington” or “Pentagon” in foreign-conflict reporting is not a North American attack. The seven zero-association regions cannot be given one uniform root cause from these data.

## REGIONAL / UNKNOWN metadata and normalization

The same 283-report cohort remains: 33 LOCAL, 54 REGIONAL and 196 UNKNOWN. Current normalization yields 31 eligible reports, 149 unreliable-location rejections, 70 non-operational reports and 33 Intel Wire-only reports; zero normalization exceptions. The unreliable-location outcome is 149/283 (52.65% of this cohort), not the fraction of every fetched provider item. Non-operational/procurement material should remain informational.

Previously measured usable raw fields: 79 countries, 87 regions and 17 cities, overlapping populations. The 54 REGIONAL reports retain approximate regional anchors. They must not become precise incident markers. All 196 UNKNOWN reports cannot be geocoded by assigning publisher/attacker countries.

Recent local changes correctly retain normalized raw geography during storage and expose it through `toPublicIntelWireItem` in `apps/api/src/intel-source-sanitizer.js`, including legacy rows with NULL top-level fields. These changes are local, not assumed deployed.

Confirmed remaining consumer issue: `normalizeIntelWireItem` in `dev/assets/js/essential.js` creates a new frontend object with country and a location label, but omits the explicit region, location_precision and location_confidence properties that the API provides. Proposed correction: carry those fields through unchanged and use them for informational filtering/approximation disclosure; preserve the existing UI and do not add points.

The worker's geographic backlog repair selects missing coordinate pairs and writes only repairs that obtain actual point coordinates. It does not rewrite regional-only metadata into point coordinates. Therefore historical informational metadata should be consumed through the API fallback rather than starting a mass database backfill. This is a preservation choice, not evidence that regional reports were never collected.

## Source expansion feasibility — proposals only

All update frequencies below are qualitative expectations, not measured rates or guaranteed SLAs. No proposed source was integrated. Before any activation, use the existing worker/cache with bounded metadata-only requests; do not add workers, article crawling or database polling. Additional requests/storage can consume existing paid-resource allowances: to meet a strict no-increase budget, propose replacements within existing request/retention budgets rather than an automatic additive rollout.

| Candidate / region | Purpose and reliability limits | Access / rights verification | Expected cadence and impact |
| --- | --- | --- | --- |
| Existing BBC, France 24 and NYT regional feeds; Americas/Africa/Asia | First priority is verified repair of already configured coverage. Reporting is supplementary, not confirmed national/incident status. | Existing integrations; confirm actual endpoint outcome and existing rights. Do not assume RSS means unrestricted commercial reuse. | Event-driven newsroom updates; repair within existing scheduling, not new workers. No promised density increase. |
| [MercoPress regional RSS](https://en.mercopress.com/feeds); South/Central American context | Established South Atlantic reporting, narrower than comprehensive Latin America coverage. Politics/general news remain informational. | Official feed page welcomes website news updates with original-article backlinks. Preserve attribution; no blanket licence for third-party images/full articles. Strongest clearly documented syndication candidate here. | Event-driven news; metadata-only existing RSS adapter, replacement-slot proposal. |
| [Beehive government feeds](https://www.beehive.govt.nz/feeds); Oceania / Pacific policy | Primary official New Zealand statements, not independent incident corroboration or broad Pacific surveillance. | [Copyright policy](https://beehive.govt.nz/copyright) permits accurate attributed Crown text reproduction without charge, excluding logos, third-party material and most photographs. | Release-driven, potentially irregular; one relevant feed rather than every minister/portfolio. |
| [OSCE newsroom and Central Asian field offices](https://www.osce.org/about/terms-of-use); Central Asia | Primary institutional security/governance reporting; not a comprehensive breaking-conflict feed. | [RSS is documented](https://www.osce.org/secretariat/48837), but current feed contract and [copyright conditions](https://www.osce.org/about/copyright-policy) need final use-specific review. Do not guess a new endpoint. | Event-driven institutional releases, less frequent than general news; one shared feed after approval. |
| [India PIB](https://www.pib.gov.in/); South Asia | Official government reporting, including defense announcements. Procurement and government claims are not automatically incidents. | [Copyright policy](https://www.pib.gov.in/ContentPage.aspx?lang=2&menuid=186&reg=3) permits accurate attributed use of original material free of charge, excluding third-party material. Current RSS/feed contract still needs verification; do not add an invented URL. | Release-driven; no per-ministry crawler or new worker proposed. |
| [Government of Canada news RSS](https://www.canada.ca/en/news/subscribe-emails.html); North America | Official policy/defense/emergency context; not a continent-wide incident source. | Public RSS is documented. [General Crown permission guidance](https://ised-isde.canada.ca/site/ised/en/copyright-written-permission) is not blanket commercial permission: confirm the applicable departmental licence before product reuse. | Release-driven; existing RSS adapter if rights approved. |
| [Africanews RSS](https://www.africanews.com/page/widgets/); Africa | Established regional newsroom; article claims still require attribution/corroboration. | Free RSS/widget availability is documented; [terms](https://www.africanews.com/page/terms/) still require review for the intended aggregate product. Widget permission is not automatically permission to store full articles or images. | Newsroom/event-driven; one RSS feed after approval, no embedded-widget redesign. |
| Existing [ReliefWeb integration](https://apidoc.reliefweb.int/index.html); multiple underserved regions | Humanitarian situational context, not automatic attack events. | Already registered but disabled. Current documentation requires a pre-approved appname. Source materials retain original-owner rights; current terms could not be retrieved in this review. Keep disabled pending access/rights approval. | Organization/report-driven; bounded existing adapter only if approved, no second integration. |
| [CNA RSS](https://www.channelnewsasia.com/rss); Asia | Useful regional journalism but not currently an eligible default commercial ingestion proposal. | Official page states personal/non-commercial use. Do not enable without suitable permission. | No scheduled requests proposed. |
| [RNZ Pacific](https://www.rnz.co.nz/about/legal); Oceania | Reputable regional reporting; useful as external links. | Official terms prohibit using RSS to aggregate content on other websites; written permission needed for the proposed use. Do not ingest by default. | No scheduled requests proposed. |

These sources are not sponsors, partners or endorsed integrations. No paid subscriptions, credentials or agreements were created.

## Proposed corrections, ordered for approval

1. Obtain the existing worker log evidence for all 98 enabled entries, prioritizing the 14 stale-stored and five never-stored entries. Preserve successful-empty versus failed-versus-filtered distinctions. Correlate startup interval, skipped ticks, cycle durations, per-source counters and writer freshness.
2. For confirmed endpoint/parse/access defects only, propose exact endpoint/parser changes with fixtures. Respect 401/403 access and 429 Retry-After; do not bypass paywalls, quotas, anti-bot measures or TLS verification. No blanket backoff reduction.
3. Carry region/precision/geographic confidence through the frontend informational adapter without changing map-point eligibility or UI design.
4. Preserve/consume approximate regional evidence for information and reporting, not precise hotspots. Review source-supported locality references individually; never geocode actor/publisher country as an impact.
5. If logging leaves a specific ambiguity, propose a small bounded audit field/counter in the existing worker. Prefer existing logs; do not create a new telemetry service/table or recurrent database writes.
6. Consider only rights-eligible source replacements after the existing-feed repairs. Keep clustering and active/history retention unchanged and measure actual eligible output before asserting improved global density.

## Implementation preservation and practical Chrome validation

Aircraft/Naval independence was not reverted. `isTrackerBlockedLayer` remains independent, tracker reconciliation does not restore unrelated defaults, and the separate orbital policy remains. No layer defaults or render thresholds were touched.

Use the existing local browser/development server for the new local code; production still runs its deployed revision. Follow [the existing browser validation procedure](layer-independence-browser-validation.md): all 12 selectable regions x OFF/OFF, ON/OFF, OFF/ON, ON/ON, existing confirmation dialogs, fixed camera/viewport and foreground capture. Record Network map response rows separately from hotspot diagnostics and effective states. Internal Global is not exposed through normal controls and should not be enabled by configuration for this test.

Read-only console snapshot:

```javascript
console.log(JSON.stringify({
  capturedAt: new Date().toISOString(),
  cameraHeightMetres: window.__warzoneViewer?.camera?.positionCartographic?.height,
  hotspots: window.__warzoneHotspotDiagnostics?.(),
  runtime: window.__getStratOpsPerformanceDiagnostics?.()
}, null, 2));
```

In the existing local development session, if already exposed, `await window.__sampleStratOpsFrameTimes?.(5000)` gives a bounded sample. Missing diagnostics mean unmeasured. JS heap is not GPU/whole-tab memory. Do not change production flags, inject application modules or create duplicate loops.

## Verification performed

Source-health and registry tests: **9 passed** with `node --test --test-isolation=none apps/worker/test/source-health.test.js apps/worker/test/conflict-sources.test.js`; log `.generated/source-health-review-tests.log`. These verify local policy, not production fetch outcomes. The existing 283-report cohort was replayed read-only; production SELECTs and registry/consumer inspection were completed. Public publisher documentation was checked for source proposals.

No build was run because no implementation was changed. Production HTTP/parser/scheduler outcomes for individual sources and real-browser render metrics remain unverified. The report is ready for review; ingestion fixes wait for approval and, where necessary, the missing log evidence.
