# StratOps release and missing-data checks

Prepared 2026-11-28. These are manual instructions, not evidence of a production deployment. No production service, credentials, database, bucket or distribution was changed during this investigation.

## What goes where

| Component | Local source | Release output / destination |
| --- | --- | --- |
| Operational app (`app.stratops.space`) | `dev/`, frontend imports from `apps/shared/` | Contents of `production/` to the app distribution's verified S3 origin bucket |
| Marketing (`stratops.space`) | `dev/marketing/` | Contents of `public-site/` to the marketing distribution's verified S3 origin bucket |
| API | `apps/api/`, `apps/shared/` | Existing EC2 API repository/service directory |
| Ingestion worker | `apps/worker/`, `apps/shared/` | Existing EC2 worker repository/service directory |
| Optional Node frontend/proxy | `server.js`, `server/`, package files, app build when used by that server | Existing frontend service directory, only if its routing/source changed |

`npm run build` builds both frontend sites; it does not deploy, restart the API/worker, synchronize environment files, or update Supabase. Do not upload `dev/`, `apps/`, `.env*`, `node_modules/`, private caches or the repository itself into a public S3 bucket. Upload the output folder's **contents**, without an extra `production/` or `public-site/` prefix. Preserve server-generated reports, observations, imagery and retained Cesium releases.

The latest validation build was deliberately isolated under `.generated/air-patrol-validation/workspace/`; it did not refresh the normal root `production/` output. Run the root build before publishing that normal output.

## First: diagnose missing data before changing anything

1. In Chrome Network, find the actual failing `/notices?...` request. Capture its HTTP status and whether the response is JSON, HTML, CORS failure or network failure. Copy its existing query rather than making global/force-refresh requests. Inspect `window.__stratopsNoticeDiagnostics?.()` locally; share only counts/state/status, without provider inventories or credentials. A frontend-only release cannot restore an absent backend route/provider configuration.
2. In the existing EC2 checkout, run `git status --short`, `git rev-parse HEAD` and `pm2 status`. Confirm the actual service owner, API/worker paths, ports and startup environment. Repository PM2 names are `warzone-api`, `warzone-worker` and `warzone-frontend`; the checked-in ecosystem file uses Windows paths and does **not** establish the current remote environment. Do not overwrite it or restart all services.
3. Check API `/health` on its verified local port, then the public API's `/health`. Check the same bounded `/notices?...` query locally on EC2 and publicly. The API owns this route and its in-process cache; restarting only the worker will not reload it.

Example from PowerShell, after replacing `8080` with the verified API port and `$query` with the request already made by the browser:

```powershell
$query = 'minLon=23&minLat=11&maxLon=65&maxLat=43&limit=1&military=all&status=live'
curl.exe --fail-with-body --max-time 30 http://127.0.0.1:8080/health
curl.exe --fail-with-body --max-time 30 https://api.battlespacex.com/health
$noticeCheck = Join-Path $env:TEMP 'stratops-notices-check.json'
curl.exe -sS --max-time 30 -o $noticeCheck -w '%{http_code}' -H 'Origin: https://app.stratops.space' "https://api.battlespacex.com/notices?$query"
# If this response is JSON, summarize locally without printing private provider diagnostics:
$noticeData = Get-Content -LiteralPath $noticeCheck -Raw | ConvertFrom-Json
[pscustomobject]@{ state=$noticeData.state; total=$noticeData.total; received=$noticeData.diagnostics.recordsReceived; filtered=$noticeData.diagnostics.recordsFilteredOut; withGeometry=$noticeData.diagnostics.recordsWithGeometry }
```

The example is a single regional sample, not a claim of global coverage. Status/category/geographic filters can legitimately exclude records. Reuse the browser's actual filters when comparing.

Interpretation:

- `404` or HTML: outdated API route or incorrect proxy routing. Static HTML fallback is not a valid notices response.
- `200` plus `state: unconfigured`: no usable notice configuration was loaded. Privately verify the current API process's environment and the existing authorized notice configuration. `NOTICES_ENABLED` explicitly overrides the legacy `NOTAC_ENABLED` fallback; an explicit false disables the service. Do not copy example files containing disabled defaults over working configuration.
- `401/403`: provider/API authorization failure; inspect existing configuration privately. Do not replace credentials speculatively.
- `429`: rate/backoff/quota condition; preserve quota controls, avoid repeated requests or restart loops.
- `503`: unavailable provider/service, failed route import, or upstream error. Inspect API logs privately (`pm2 logs warzone-api --lines 80 --nostream`), without posting raw credentials or source payloads.
- local API works but public API fails: inspect reverse proxy/CDN routing and origin access.
- public request works but browser blocks it: check `Access-Control-Allow-Origin` for `https://app.stratops.space`. The current API derives this origin from `apps/shared/stratops-domains.json`; deploy API and shared files together. Preserve other allowed origins; do not use wildcard CORS.
- `200` with records but no markers: compare received/filtered/geometry counts, selected region, enabled notice layers and current validity. Preserve published geometry and timestamps.

The API loads environment files with `override:false`, in this order: `apps/api/.env.production`, `apps/worker/.env.production`, root `.env.production` when `NODE_ENV=production`; otherwise `.env.local` equivalents. Values already in the PM2 process take precedence. The worker has its own loader; do not assume its effective environment matches the API. Verify actual startup selectors before changing them. Keep existing secrets, provider approvals and maintenance controls unchanged.

## Manual release sequence

1. Establish a complete reviewed release. Compare local and EC2 Git revisions and working trees. **`git pull` cannot deliver uncommitted/untracked local changes.** Many current changes are uncommitted. Either explicitly authorize a Git release separately, or use your existing reviewed file-transfer/package process. Preserve EC2-only `.env*`, caches, runtime data, reports and observation files. Do not use `git reset`, a whole-directory replacement or synchronization with deletion.
2. Validate locally from the repository root:

   ```powershell
   node --check dev/assets/js/warzone-capture-shot.js
   node --check dev/assets/js/warzone-notice-capture.js
   node --import ./apps/shared/test/provider-quota-isolation.js --test --test-isolation=none apps/api/test/notices-integration.test.js apps/api/test/geospatial-notices.test.js apps/worker/test/notice-tactical-capture.test.js apps/worker/test/capture-report-naval-recovery.test.js
   npm run build
   node scripts/model-assets.cjs --verify production
   node scripts/cesium-assets.cjs --verify production
   ```

3. If backend/shared code changed, publish a coherent backend release to the **existing** EC2 checkout before the frontend that requires it: `apps/api/src/`, `apps/worker/src/`, `apps/worker/data/` and `apps/shared/`, with their reviewed package manifests/lockfiles and any explicitly referenced runtime server/scripts files. These are release units, not an instruction to overwrite every directory or configuration. For a screenshot-only fix, no API/worker update is necessary. For missing-data recovery, verify the installed API/shared version and environment first. Never upload local `.env*` blindly.
4. If the approved revision already exists in the remote repository and the EC2 worktree is clean, use `git pull --ff-only` on the intended branch. Stop on divergence or local changes. Otherwise transfer the approved release files; pulling alone will not include current local edits. Dependency installation is only needed when the release changes package dependencies or the installed tree is incomplete; in that case use the existing lockfile-based procedure for each affected package, not a blanket reinstall. Do not copy Windows `node_modules` to another machine.
5. Run the relevant syntax and isolated tests on EC2 before restarting. Verify `NODE_ENV` and existing configuration privately. If configuration changes are required, reconcile them against the current supervisor profile first. Then restart **only** the affected verified processes:

   ```powershell
   pm2 restart warzone-api
   # Only if this release changes worker/shared ingestion code:
   pm2 restart warzone-worker
   ```

   These commands reload files under the existing process environment. If changing supervisor-provided variables, use the verified existing supervisor's production-profile procedure instead; `--update-env` alone does not guarantee the intended environment file wins. Do not run the local Windows ecosystem file on an unverified server. Do not reboot EC2 or restart unrelated websites. Keep cleanup/retirement/deletion controls disabled; no SQL migration is part of this release.
6. Repeat local/public API health and bounded notices checks. Stop if either fails. Validate existing sign-in, event/Intel Wire responses and tracker availability without force-refreshing providers. Redact logs before sharing.
7. Publish the built app contents from `production/` into the **verified app S3 origin**. The existing `scripts/deploy-production.ps1` validates the selected alias/bucket and publishes assets before HTML; it forbids deletion of retained release assets. Supply your existing verified targets and AWS profile; do not guess them:

   ```powershell
   # Review plan; no -Execute, so uploads/invalidation are not performed:
   .\scripts\deploy-production.ps1 -TargetEnvironment production -Profile '<existing-profile>' -Bucket '<verified-app-bucket>' -DistributionId '<verified-app-distribution>' -PublicBaseUrl 'https://app.stratops.space' -SkipBuild
   # Only after approving that exact plan, rerun with -Execute.
   ```

   Keep the complete `assets/cesium/releases/<release>/` tree, including worker imports, models and lazily loaded JS chunks. Do not upload just `bundle.js`. Do not delete prior hashed assets used by open tabs. If copying manually, upload assets first and entry HTML last. The deployment script handles its configured invalidations; do not invalidate unrelated distributions. A failed distribution target check is a stop condition, not a reason to bypass validation.
8. Publish `public-site/` only when updating marketing, to its separately verified origin. It does not belong in the operational app bucket unless a reviewed routing design explicitly shares that origin. API recovery and screenshot fixes do not require a marketing deployment.
9. Restart `warzone-frontend` only if the existing Node proxy/server or its configuration changed and that service is actually used. S3-served static changes do not require an EC2 frontend restart.
10. After CDN deployment, verify the actual live HTML references the new hashed scripts, all referenced assets return success with appropriate MIME types, and a new browser session has no CORS/worker-import errors. Check NOTAMs in a region with returned valid records; verify sign-in and existing operational layers. Test header Capture and NOTAM Draw/Save, open the resulting PNG, and inspect that it contains imagery and annotations. A build passing is not proof of live data or browser export success.

## Screenshot defect and limits of this investigation

Both save paths previously opened `showSaveFilePicker` before image composition. Chrome can create an empty destination file before the later composition fails. That explains how a file with a `.png` name can exist while Photos reports corruption; it does not prove which rendering/branding/overlay error occurred in the reported browser session.

The local correction completes composition before opening the picker, retains download fallback when asynchronous work exhausts transient activation, and aborts failed writable streams. Existing framebuffer copying still occurs during Cesium `postRender`; no viewer reinitialization, resolution reduction or persistent drawing-buffer change was introduced. Failed composition now leaves no picker-created file. Existing zero-byte files cannot be repaired; retry after the underlying capture error is resolved.

Live API access was blocked by this execution environment's network proxy. Headless Chrome launch was blocked with `spawn EPERM`. The production cause of missing notices and the real-browser capture result therefore remain unverified. Share only sanitized HTTP/status/counts and the immediate capture Console error to resolve the remaining production-specific failure.

Local validation completed: 58 targeted tests passed across the four files listed above; JavaScript syntax and Git whitespace checks passed. `npm run build` passed for both application and marketing in the isolated validation workspace, with existing asset-size warnings. Generated asset verification passed for 72 GLBs and 392 Cesium assets. Only `captureShot()` in `warzone-capture-shot.js`, the Save handler in `startNoticeCapture()` in `warzone-notice-capture.js`, their two existing regression test files and this guide were changed for this task. Earlier uncommitted work was retained; no backend, credentials, environment, SQL or infrastructure changes were made.
