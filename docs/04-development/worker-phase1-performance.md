# Worker Phase 1: local implementation and validation

Implementation and benchmarks: 2026-12-05. Final regression review: 2026-12-06. Local implementation only.

## Confirmed causes and corrections

The source confirms avoidable work on hot paths. It does not establish the percentage of production CPU attributable to each job. The reported EC2 credit exhaustion is production evidence supplied by the operator; these measurements were made locally.

| Files | Functions / state changed | Correction and preserved contract |
| --- | --- | --- |
| `apps/worker/src/tracking/naval/providers/aisstream.js`, new `ais-expiry.js` | `processAisStreamMessage`, `pruneAisStreamCache`, `indexAisCache`, `maintainAisCache`; heap push/pop | Replace full-cache iteration for every accepted message with a per-cache expiry heap. Exact TTL, static/position admission, timestamp handling and stable oldest-first eviction remain. Enforce the capacity immediately after insertion; previously a new insertion could leave capacity + 1 until the next prune. Explicit snapshot pruning rebuilds the index, and stale heap nodes are compacted. No timer added. |
| `apps/worker/src/tracking/merge.js`, `apps/worker/src/ais-worker.js` | `mergeGroup`, new `createNavalSnapshotMerger`; worker-owned merger | Sort field priority once per group instead of once per field. Reuse one canonical snapshot when serialized observations and merge options match exactly. Use Node's built-in V8 serialization, preserving undefined/nonfinite values unlike a JSON signature. Changes in order, metadata, provider removal or options invalidate it. Unsupported values bypass caching. Limit reuse to 50,000 records and a 16 MiB signature; larger inputs still merge normally. Military qualification, source freshness checks, enrichment, persistence and history continue through their existing paths. |
| `apps/worker/src/conflict-feed-runner.js` | `comparisonFeature`, `areNearDuplicateItems`, `dedupeConflictItems` | Reuse canonical URLs, title/summary/entity token sets, location buckets and action classifications within one invocation. An inverted URL/title-token index excludes only groups that cannot match the existing comparator. Candidate groups retain original first-match order. Similarity, corroboration, quality and time-window rules are unchanged. Cache released in `finally`. Optional local comparison counter adds no polling. |
| `apps/worker/src/conflict-supabase-writer.js` | `prepareConflictItemForDb`, `upsertConflictFeedItems` | Normalize once before preparing each storage row, rather than twice. Existing publication-age preservation, recovery safeguards, change detection and database write rules remain. Differential tests compare actual prepared/upserted payloads. |
| `apps/worker/src/intelligence-normalizer.js` | new `aliasPattern`; `matchAlias`, `findTextLocationCandidates`, `findExplicitCountryContexts` | Reuse geographic regular expressions in a bounded 4,096-pattern cache. Reset reusable matcher state. No new geography, eligibility, confidence or timestamp rules. Existing unrelated geographic changes were retained. |
| new `apps/worker/src/runtime-bounds.js`; `index.js`; `aircraft-live-poller.js`; `naval-live-poller.js`; `warzone-siren-poller.js` | `pollingDelay`, `ExpiringCache`, `readPositiveIntegerEnv`, `positiveInteger`, poller constructors, `pollOref`, `startOrefPoller` | Reject empty, nonnumeric, nonpositive, nonfinite or >2,147,483,647 ms delays instead of allowing Node's overflow-to-1ms behavior. Valid intervals and existing minimums stay intact. OREF gains an in-flight guard released on success/failure and idempotent startup. Existing Aircraft/Naval/job guards remain. |
| `index.js`, `warzone-siren-poller.js` | `geocodeCache`, `workerLogCooldowns`, `_englishCityCache` | Bound geocoding to 4,096 entries/one hour, log cooldown keys to 2,048 entries/24 hours, and English alert labels to 2,048 entries/the existing ten minutes. Lazy expiry replaces per-alert expiry timers. Cached null geocoding results remain valid until expiry, then may retry through existing throttling/quota checks. No new timer or request loop. |
| `apps/worker/package.json`, `apps/worker/package-lock.json` | worker dependency declaration / matching lock entries | Remove unused `warzone-frontend: file:../..` and its parent-package link. Preserve all other dependency versions. No install, prune, dedupe or deletion of installed dependencies was performed. |

Dependency inspection found no runtime import of the frontend package, Cesium or Webpack in the worker/shared source. Reporting still imports two pure cluster helper functions directly from the repository's `dev/assets/js/warzone-event-cluster-model.js`; that module remains. Required dynamic Playwright and PDF.js imports also remain. This manifest correction prevents reinstalling the parent package link; it does not prove every previously nested installed directory was caused by that link or remove those directories.

Other state must not be expired blindly: for example, the IMO-to-temporary-track map records aliases needed for later identity reconciliation. It was not converted into an arbitrary TTL cache. Provider-owned TTLs, committed-write bounds, quota controls and identity semantics remain separate.

## Reproducible measurements

Harness: `scripts/benchmark-worker-phase1.mjs`. Frozen pre-change source fixture: `apps/worker/test/fixtures/worker-phase1-before.json` (five relevant modules captured from the working tree before this task's modifications, including previously approved local work). Differential tests use the same fixture. Pure-module loading avoids starting the worker, opening provider connections or writing to Supabase.

These are medians from three independent local Windows runs on Node v24.22.0. Each process used identical synthetic inputs before and after. Timing includes inspector allocation sampling overhead. CPU is process CPU time, which can exceed wall time because Node also uses background threads. Windows CPU-time granularity makes short samples unreliable.

| Operation / workload | Wall ms before → after | Wall reduction | CPU ms before → after | CPU reduction | Sampled JS allocation MiB before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Warm AIS: 500 accepted messages, 50,000 cached contacts | 527.31 → 3.01 | 99.43% | 531 → 0 recorded | Not resolvable at timer granularity | 2,174.87 → 0.96 (99.96% less) |
| Unchanged naval canonical merge: 10 repetitions, 10,000 observations | 379.02 → 24.32 | 93.58% | 547 → 16 | 97.07% | 681.77 → 0.04 (99.99% less JS allocation; native buffers excluded) |
| Deduplication: 400 reports sharing title tokens | 2,250.33 → 614.79 | 72.68% | 2,312 → 719 | 68.90% | 1,582.32 → 278.96 (82.37% less) |
| Geographic normalization: 1,000 short reports | 324.75 → 220.38 | 32.14% | 359 → 235 | 34.54% | 224.06 → 164.80 (26.45% less) |
| Cold AIS: create/fill cache and handle first message at 50,000 contacts | 11.68 → 17.91 | 53.29% slower | 0 recorded → 31 | Not resolvable at timer granularity | 22.48 → 27.98 (24.48% more) |

Allocation sampling estimates cumulative JavaScript allocation, including collected objects. It is not live RAM, total allocation or exact bytes allocated. V8 snapshot signatures allocate outside the JavaScript heap: the unchanged-merge sample adds approximately 10.87 MiB external memory before GC across ten calls, with zero median external delta after GC. One current signature (up to 16 MiB), the result and the AIS index remain retained between calls. Warm-up/index construction are excluded from warm timings and shown separately for AIS. Mass expiry and heap compaction can still cause bounded bursts of work.

| Memory sample | Heap-used delta MiB before → after | RSS delta MiB before → after |
| --- | ---: | ---: |
| Warm AIS | 5.19 → 1.05 | 32.70 → 0.03 |
| Unchanged naval merging | 67.66 → 0.05 | 108.08 → 14.79 |
| Shared-token deduplication | 51.08 → 24.62 | 12.40 → 2.83 |
| Short-report normalization | 31.51 → 37.82 | 1.34 → 0.73 |
| Cold AIS | 21.82 → 27.51 | 4.19 → 8.12 |

These are end-of-operation deltas, not peak memory or a leak test. Heap-used increased in the normalization sample despite lower sampled allocation because collection timing differs. Its median retained heap delta after GC was -486,448 bytes before versus +668,896 after, including retained matcher cache. Negative deltas reflect GC and are not negative allocations. No claim is made that worker resident memory fell by these amounts.

Work counters:

- Warm AIS full-cache entry visits: **25,000,000 → 0** across 500 messages. Cold index construction and explicit snapshot prune still visit the cache.
- Shared-token dedupe comparisons: **79,800 → 79,800**. Savings here come from feature reuse; quadratic candidate comparison remains possible. A separate 100-report disjoint-token differential fixture performs **4,950 → 0** comparisons with identical output.
- Writer normalization: **800 → 400** executions for 400 reports; output remains 400 records. The 20-report varied geography/timestamp regression verifies 40 → 20 calls and equal stored payloads.
- Standalone normalization still executes 1,000 times in each timing sample; only reusable matcher work changes.

Raw runs and median summaries are available locally under `.generated/worker-phase1/benchmark-{1,2,3}.json` and `benchmark-medians.json`. The fixture and harness make the benchmark reproducible without those ignored artifacts:

```powershell
node --expose-gc scripts/benchmark-worker-phase1.mjs .generated/worker-phase1/benchmark-new.json
```

## Regression and build results

Focused suite: **98 passed, 0 failed**. Covers AIS TTL, capacity and timestamp ties, heap compaction, mixed position and static messages, exact baseline merge results, deduplication and corroboration ordering, storage normalization, caches, timer bounds, provider health and private naval history. The final edge cases verify provider removal, ordering and oversized signatures in the snapshot cache, invalid delays through both live poller constructors and configuration readers, and OREF protection through response processing, failure recovery and restart after explicit stop.

```powershell
node --import ./apps/shared/test/provider-quota-isolation.js --test --test-isolation=none apps/worker/test/worker-phase1.test.mjs apps/worker/test/aisstream-normalization.test.js apps/worker/test/aircraft-live-poller.test.js apps/worker/test/naval-live-poller.test.js apps/worker/test/conflict-processing.test.js apps/worker/test/conflict-retention.test.js apps/worker/test/naval-worker.test.js apps/worker/test/tracking-naval-providers.test.js apps/worker/test/naval-identity-integrity.test.js apps/worker/test/naval-private-history.test.js
```

Additional suite: **51 passed, 3 failed** across `intelligence-normalizer`, `intelligence-entry`, `tracking-merge`, `tracking-provider-health` and `reporting-intelligence`. All three failures reproduce using the saved pre-change normalizer: `intelligence-normalizer.test.js:182` (coordinate eligibility), `:239` (expected Kharkiv coordinates), `:290` (normal versus unknown status severity). They remain unresolved and are not counted as passes. The status writer was not changed. Baseline replay artifacts are under `.generated/worker-phase1/`.

`npm run build` passed through the existing isolated build wrapper in `.generated/air-patrol-validation/workspace`, covering application and marketing builds without overwriting deployment outputs. Existing Webpack asset-size warnings remain. `deploy-production.ps1 -SkipBuild -ValidateOnly` passed: **29 application JS/CSS assets, 392 Cesium assets and 74 GLB assets**. Validation made no AWS requests. Relevant JavaScript syntax checks and scoped whitespace checks passed.

Validation and documentation files include `apps/worker/test/worker-phase1.test.mjs`, its baseline fixture, the benchmark harness, this report, [the Phase 2 plan](worker-phase2-plan.md) and [the worker deployment and rollback procedure](worker-phase1-deployment.md). Existing unrelated changes remain in the working tree. The reporting and geography hunks that share Phase 1 files are listed in the deployment procedure to keep them out of a worker-only release.

## Limits and review gates

- No production process profile, CPU-credit recovery, sustained memory, backlog/freshness or other hosted-site responsiveness has been measured after these changes. The 15–20% total-server target remains unverified.
- Signature reuse still serializes input once per naval cycle. Qualification, enrichment and persistence checks still run. Changes to the snapshot bypass reuse. Semantically equal inputs can also miss reuse when V8 serializes them differently, such as some cloned arrays. They follow the normal merge path.
- Index maintenance costs memory and cold-start work. Snapshot reuse is bounded; unsupported/oversized inputs receive the original merge behavior.
- Geocode eviction/expiry permits retries under existing throttles. Real hit rates and retry volume need observation after a separately approved rollout.
- Dependency manifests are consistent, but clean worker-only installation and Windows production runtime compatibility have not been tested against a newly installed dependency tree. No production dependency directories were altered.
- The three pre-existing tests, production PM2 logging failure and historical restart cause remain open. Phase 2 is a plan only.
- No changes to schedule frequencies, source admission, active-event windows, retention policies, infrastructure tier or production services were made by this task.
