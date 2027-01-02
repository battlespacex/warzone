# StratOps X Intelligence Sources

Open **X Intelligence Sources** in the existing StratOps admin portal. Add the approved publisher accounts, choose their scan intervals, then enable ingestion in the section. The list accepts inactive accounts without making upstream requests. Six sources can be active at once. The global interval is inherited unless a source has its own override. **Apply the default to all sources** clears existing overrides.

The worker saves each source’s cursor and pagination state in the existing Supabase quota ledger. A single reservation covers each paid request. Due sources with verified account IDs and identical initial windows can share a request. If the shared results span more than a page, the worker switches to individual searches of the same window without advancing any cursor from the partial shared page. Individual scans keep the same cutoff while following pages, subject to the budget. Enabling or re-enabling an account starts from its activation time. After a prolonged interruption, the scheduler uses a bounded fresh window. Shortening or extending an interval recalculates eligibility from the most recent successful scan in the current activation period.

After saving, the API wakes the running worker over the existing authenticated loopback diagnostics link. A five-second configuration check is the fallback. The worker checks the latest configuration immediately before dispatch and aborts an active request when it receives a pause or removal notification. A previously dispatched request may still be billed. A full ten-read allowance is reserved before dispatch, including pages that are rejected after retrieval and ambiguous request failures.

The dashboard shows locally estimated daily and billing-cycle costs. The ledger stops at 110 daily reads, 3,400 cycle reads and USD $17 per cycle at the verified unit price. It includes incomplete and conservatively billed attempts. Check actual charges and the provider-enforced limit in the X Developer Console. Keep auto-recharge off and avoid automatic credit purchases. If making a manual credit purchase, verify that its CAD conversion and taxes fit the CAD $30 monthly cash budget.

X post text, media and geographic information are never persisted or shown. The authenticated admin dashboard can link to the most recent eligible post returned for a source for up to five minutes. It is marked as an unverified reference and links to X, where the original publication and current availability can be checked. Source deletion and deactivation hide those links immediately. Public reporting uses only the mapped publisher’s independently collected, authorized context RSS records. Assign an approved context RSS source ID to enable this path. The original publisher’s article link, byline, publication time and attribution remain with that article. A post is not a second source for corroboration. The feature creates no incidents, tactical alerts, or map/tracking data.

## Production installation

1. Confirm the X use case and publisher permissions. In the X Developer Console, verify the app’s USD $17 billing-cycle spending limit, disabled auto-recharge, the current billing-cycle start date in UTC, and the price of a Recent Search Post read. Use this app exclusively for the budgeted worker. If other clients have already used its allowance, activate at the start of a fresh billing cycle with fresh daily capacity. Do not clear a ledger to recover allowance.
2. Verify that [the Supabase quota ledger](supabase-provider-quota.sql) and the existing audience administration schema are installed. Apply [the X administration migration](stratops-x-news-admin.sql) to the existing database. This adds a service-role-only RPC that checks the admin session, applies revision-checked configuration changes atomically, enforces the six-source limit and writes to the existing audit table. It uses the existing quota ledger row and preserves its totals.
3. From the reviewed backend release checkout, run the [protected backend release](single-command-deployment.md). Check the dry run selects **warzone-api** and **warzone-worker** before execution. The authenticated API serves the dashboard HTML and JavaScript. Use the existing internal settings for the wake link. The API must have `STRATOPS_ADMIN_WORKER_PORT` set to the worker’s actual local HTTP port, and the worker must have `STRATOPS_LOCAL_HEALTH_DIAGNOSTICS=true`. Keep the diagnostics endpoint private.

   ```powershell
   .\scripts\release-stratops.ps1 -Backend -DryRun
   .\scripts\release-stratops.ps1 -Backend -Execute
   ```
4. On the existing Windows production server, edit the worker’s private dotenv file. The credential belongs in this worker file only. Use an authorized administrator account, verify the file’s access controls, and enter the token in the editor so it does not appear in shell history.

   ```powershell
   $workerEnvFile = 'C:\websites\warzone-worker\warzone\apps\worker\.env.production'
   if (!(Test-Path -LiteralPath $workerEnvFile -PathType Leaf)) { throw 'Expected worker environment file is missing.' }
   & icacls.exe $workerEnvFile
   & notepad.exe $workerEnvFile
   ```

   ```dotenv
   X_BEARER_TOKEN=
   X_NEWS_USAGE_APPROVED=false
   X_NEWS_BILLING_ANCHOR_UTC=
   X_NEWS_POST_READ_MICRO_USD=5000
   ```

   Enter the actual bearer token and the provider-confirmed cycle start as `YYYY-MM-DD`. The worker uses that day for subsequent monthly billing anniversaries, including short months. If X’s billing rules or price change, pause collection and update the server settings. Express the price in USD millionths, rounded up. Set `X_NEWS_USAGE_APPROVED=true` only after use-case approval. Inherited PM2 variables take precedence over dotenv, so remove stale overrides using the existing protected environment procedure. Restart only the worker to pick up changes to the private server environment.
5. Verify the normal admin portal opens its **X Intelligence Sources** section, the worker reports readiness and the global switch is off. Add and activate approved accounts, then save the global switch only when paid operation is authorized. Routine edits use the dashboard and take effect without restarting. Verify the X Developer Console during the first approved paid cycle.

For a credential-only restart, use the authorized PM2 operator and its existing daemon:

```powershell
$env:PM2_HOME = 'C:\pm2'
$workerPm2 = 'C:\Users\Administrator\AppData\Roaming\npm\pm2.cmd'
$workerDaemonId = [int](Get-Content -Raw -LiteralPath 'C:\pm2\pm2.pid')
$workerDaemon = Get-CimInstance Win32_Process -Filter "ProcessId=$workerDaemonId" -ErrorAction Stop
if (!$workerDaemon -or $workerDaemon.CommandLine -notmatch '(?i)pm2.*daemon\.js' -or
    (Invoke-CimMethod -InputObject $workerDaemon -MethodName GetOwner).User -ne 'SYSTEM') {
    throw 'Expected production PM2 daemon was not verified.'
}
& $workerPm2 restart warzone-worker
if ($LASTEXITCODE -ne 0) { throw 'Worker restart failed.' }
& $workerPm2 status warzone-worker
```

To pause, turn the global dashboard switch off. Keep the ledger across rollbacks. Do not roll back to the older independently scheduled X implementation with its activation environment variables still set.

References: [Recent Search](https://docs.x.com/x-api/posts/search-posts-recent), [X pricing and spending limits](https://docs.x.com/x-api/getting-started/pricing), [X Developer Policy](https://docs.x.com/developer-terms/policy).

