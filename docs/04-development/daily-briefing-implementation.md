# Daily Intelligence Briefing implementation and rollout

Local validation: December 4, 2026. No production SQL, deployment, commit, push, production cleanup or service restart was performed.

## Cause and resulting behavior

The active reporting configuration, scheduler and report widget still supported daily, weekly and 72-hour categories. Published daily history defaulted to seven days. PDF delivery buffered the complete upstream response, and the viewer fetched the complete PDF before initializing PDF.js.

The active system now exposes only Daily Intelligence Briefing. Its scheduled pipeline targets yesterday's completed UTC day, globally: `[00:00 UTC, next 00:00 UTC)`. Opening the widget reads published history; it does not generate a report. The selector orders actual available daily records by reporting date, selects the latest, and reuses the existing viewer. Shared historical formatting and snapshot helpers remain in place.

Publication reuses an available report by its existing unique report key before rendering or uploading. The existing process lock is supplemented with an exclusive local archive lock, shared by generation and archive maintenance. A demonstrably dead PID can be recovered; active, malformed or inaccessible ownership is not bypassed. Three attempts per scheduled cycle bound generation failures. Worker startup can recover yesterday only; it does not backfill the archive. Separate workers on different filesystems are not covered by this local lock; the established single-worker deployment remains required, with database uniqueness as an additional safeguard.

## Changed files and functions

| File | Changes |
| --- | --- |
| `apps/shared/reporting-config.js` | `readReportingConfig`: daily-only active flags, 30-day default/14-day fallback, 00:15 UTC default schedule. |
| `apps/shared/reporting-service.js` | `ensureOperationalReport`: reject inactive categories. Existing UTC bounds, snapshot provenance and unique keys retained. |
| `apps/shared/reporting-html.js` | Daily briefing document title. |
| `apps/worker/src/index.js` | `startReportingLoop`: remove weekly/72-hour registration, recover yesterday through the existing daily cycle on startup. |
| `apps/worker/src/reporting-pipeline-service.js` | `runDailyReportPipeline`, `generateScheduledDailyPipelines`, `persistOperationalReportAvailable`, `collectPublishedReportObjectKeys`, `cleanupPublishedDailyReports`: completed global daily publication, reuse, locks, bounded retries, period-based expiry and safe scheduled cleanup. |
| `apps/worker/src/reporting-daily-archive.js` | New shared archive lock, UTC maintenance stamp and explicit-file local cleanup helpers. |
| `apps/worker/src/reporting-render-service.js` | Existing output root can be configured through `REPORTING_OUTPUT_ROOT`; no storage migration. |
| `apps/api/src/routes.stratops.js` | Daily-only normalization/eligibility, latest-history cutoff, `sendReportPdf` streaming, conditional/range headers and disconnect cancellation. Existing authorization still precedes delivery. |
| `dev/assets/js/essential.js` | Report history, selector, empty states and initialization: daily only, actual period dates, newest first; remove type-change listener. This file also contains unrelated pre-existing changes. |
| `dev/assets/js/supabase.js` | Daily-only report history request. |
| `dev/assets/js/report-pdf-viewer.js` | `initReportPdfViewer`: URL/range loading, destruction on page exit, print/download disabled until document loads. Existing viewer controls retained in source. |
| `dev/partials/popups.html` | Remove report-type label/select only. |
| `dev/reports/template/reports-template.html` | Cover title changed to Daily Intelligence Briefing; existing cover structure retained. |
| `server/generated-report-preview.js` | Completed PDF/manifest eligibility, UTC rolling window, 30/14-day local history. Current date evaluated per request, not fixed at server startup. |
| `scripts/audit-report-storage.cjs` | Read-only PDF inventory, measured average, projection and local filesystem capacity. |
| `docs/04-development/daily-briefing-retention-preflight.sql` | Read-only report inventory, expiry comparison and index/constraint review. |
| `docs/04-development/daily-briefing-retention-activation.sql` | Optional manual alignment of existing eligible daily report expiry; not executed. |

Regression tests: `apps/worker/test/reporting-daily-archive.test.mjs`, `reporting-pipeline.test.js`, `generated-report-preview.test.js`, `report-html-viewer.test.js`, and `apps/api/test/reporting-config.test.js`, `reporting-capture-route.test.js`. Existing neighboring reporting suites were also run.

## Storage measurements

Existing render root: repository `.generated/reports`; existing local S3 fallback also uses `apps/.generated/reports`. The deployment runner already treats `.generated/reports` as runtime data. No runtime files were moved, restored or deleted. A configured `REPORTING_OUTPUT_ROOT` must be an existing durable location preserved by deployment and accessible to the same worker identity.

Read-only local inventory:

| PDF | Bytes |
| --- | ---: |
| `daily/global/2026-08-08/report.pdf` | 3,442,868 |
| `daily/global/2026-08-26/report.pdf` | 3,513,117 |
| Legacy-format `reports/daily/2026-07-27T00-00-00-00-00/global/daily-2026-07-27-global.pdf` | 14,722 |

Mean of the two canonical daily PDFs: **3,477,992.5 bytes (about 3.32 MiB)**. Thirty PDFs at that mean: **104,339,775 bytes (about 99.5 MiB)**, excluding captures, HTML, JSON, manifests, backups and object versions. This small historical sample is not a guarantee of future sizes. Local free space at measurement: **100,435,795,968 bytes**, on a 995,379,638,272-byte filesystem. These are local workstation figures, not EC2 capacity.

No weekly/72-hour PDFs were found in these local roots. Production inventory remains unverified. The old local daily manifests do not carry the current `COMPLETE` status; conservative retention does not delete or advertise them as completed. They need explicit legacy review. No PDF compression or image-quality reduction was applied without a reliable visual comparison.

## Schedule, retention and protection

- Default cron: `15 0 * * *`, UTC. The existing local worker environment explicitly overrides it to **00:12 UTC** through `REPORTING_SNAPSHOT_CRON`; that environment was not changed. Production values are unverified.
- `REPORTING_PUBLISHED_RETENTION_DAYS=30` is the default; `14` is the supported fallback. Public history follows the same setting.
- Maintenance runs through the existing daily cycle, once per successful UTC maintenance date. Failure does not stamp completion, permitting a later retry.
- The window is the latest 30 completed UTC calendar days, independent of whether today's generation succeeds. Old PDFs are not retained indefinitely simply because newer generation failed.
- Published cleanup only processes owned daily report objects under the canonical instance prefix, with key-date consistency checks. Old report entries are expired and their file references removed from the active index. Database report rows/snapshots remain for historical dependency safety.
- Local cleanup requires `COMPLETE`, targets only named report artifacts and manifest-declared image basenames, rejects symlink escapes, and removes the manifest last. No unrestricted directory deletion is used. Unknown, partial and legacy files remain for review.
- Underlying events, raw sources, satellite observations and unrelated files are outside this cleanup.
- Weekly/72-hour cron registration is removed from source. Existing running production processes will retain their old code until an approved worker deployment/restart; live job removal has not been verified.
- PDF cache policy is private with mandatory revalidation. Authorization is checked on delivery. Supported upstream ETag/Last-Modified and byte-range behavior are preserved through the API.

## Validation actually performed

- **62/62 targeted reporting tests passed**, including UTC windows, 14/30 policy, completed reuse, bounded retries, lock ownership/recovery, safe cleanup, maintenance idempotency, selector ordering and HTTP streaming/range/304 behavior. Log: `.generated/daily-report-final-tests.log`.
- JavaScript syntax checks and `git diff --check` passed. Git reported line-ending normalization warnings, not whitespace errors.
- **Production frontend build passed**, both application and marketing, in the existing isolated validation workspace. App build: 96,422 ms; marketing: 1,852 ms. Marketing emitted existing large-asset recommendations. Log: `.generated/air-patrol-validation/daily-briefing-completion-build.log`.
- Local deployment validation passed: **29 JS/CSS assets, 392 Cesium assets and 74 GLB assets**; no AWS requests.
- Broader viewer source suite: **3 passed, 2 failed** due to existing thumbnail-CSS and 404 Home-link expectations against unchanged files. No unrelated UI changes were made to silence them.
- Real PDF browser generation test could not run: Playwright browser absent; explicit installed Chrome launch was denied with `spawn EPERM`. Download/print/thumbnails/zoom visual acceptance and freshly rendered PDF layout therefore remain unverified.
- No live EC2/S3 inventory, cost verification, PostgreSQL execution, production scheduler verification or production user-flow test was performed.

## Production rollout sequence: manual review before approval

1. Inventory the actual existing worker archive using `node scripts/audit-report-storage.cjs <actual-report-root>` and, if applicable, its existing fallback root. Inspect S3 current/noncurrent objects, bucket lifecycle, backups, EC2 free storage, scheduled processes and worker count read-only. Preserve all runtime data. Stop if the configured root is temporary or shared with unknown writers.
2. Assess existing S3 storage, request, egress and backup costs. Thirty days can increase byte-days over seven; versioned deletions may retain noncurrent objects. The PDF-only estimate does not establish budget neutrality. Choose 14 if required, but verify its budget too. No new infrastructure is required by this implementation.
3. Run `docs/04-development/daily-briefing-retention-preflight.sql` manually and export old expiry values. Verify actual objects exist for rows to retain, and review report ownership, current version and existing protected dependencies. Stop on unexpected schema, keys or inventory.
4. Only if needed, review and manually execute `docs/04-development/daily-briefing-retention-activation.sql`. Match `policy.days` to 30 or 14. Its whitelist assumes the default `reports` prefix; custom prefixes require review first. It only adjusts expiry of existing available global daily records with completed 24-hour windows. It does not resurrect expired/missing reports. Rollback restores each exported old expiry; do not blanket-reset or delete records. These SQL files have not been executed or validated on production.
5. Review the reporting source/test changes separately from unrelated pending work. Use the existing controlled deployment process only after approval, including API, worker and frontend. Do not upload unrelated source archives or overwrite generated reports. Set approved `REPORTING_PUBLISHED_RETENTION_DAYS`; set `REPORTING_SNAPSHOT_CRON=15 0 * * *` only if adopting the recommended schedule. Preserve all other environment values and credentials.
6. After an approved worker restart, verify only the daily job is registered, startup reuse does not regenerate an existing completed report, failures stop at three attempts and maintenance logs have no ownership/deletion errors. Confirm only one worker owns this archive. Do not manually invoke a production cleanup merely to test it.
7. Verify the widget on the deployed site: no type selector; newest valid reporting date selected; changing dates resets to page one; completed PDF reused; no generation on open. Check authorized/unauthorized access, 200/206/304 delivery, cancellation, thumbnails, zoom, fit width, print and download. Verify the existing cover visually and the exact UTC reporting bounds.
8. Observe the next scheduled cycle and its bounded deletion results against the previewed archive population. Stop on unexpected files, duplicate publication, inaccessible protected reports or storage failures. Review legacy files separately before any unrelated cleanup. No missing historical reports should be fabricated or automatically backfilled.

The local implementation is ready for this review. Full production and browser acceptance, and any claim of unchanged AWS spend, remain pending the checks above.
