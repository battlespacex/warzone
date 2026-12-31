# StratOps source workbook and local administration

The Sources tab exports the complete inventory it can verify from worker diagnostics and the database registry. It includes disabled review candidates and credential-gated adapters. Protected URLs are blank when exporting them could expose credentials or private endpoints. An export is unavailable when the full inventory cannot be reconciled. Dashboard filters do not affect the workbook.

Edit the blue columns on the Sources sheet, or add rows with a blank Source ID. The import also accepts UTF-8 CSV with the same headers. The preview identifies exact duplicates and shows potential publisher and source-family overlaps. Exclude duplicate rows or explicitly select an existing configuration to update. Missing rows are retained. Save an inactive candidate, then record documented permission, test it and enable it when eligible. A successful feed test can return zero recent articles. The 72-hour collection window still applies.

New scheduled collection uses the existing public RSS/Atom context adapter. It requires a public HTTPS feed, a reviewed same-publisher article path, documented permission and a successful test. It collects eligible contextual headlines and links on the existing schedule. The permission confirmation applies to publishers whose terms are satisfied by the publisher credit and original link. Keep sources with additional unmet requirements disabled. Custom API, Telegram and HTML candidates remain in the inventory for review. Existing credentialed and specialized integrations retain their adapter-owned configuration. Reviewed context feeds with a compatible single article path can move to managed collection under their original ID.

Workers load the database revision during the existing cycles. Use Refresh to reload dashboard diagnostics and compare the database and worker revisions. Changes and restores use serialized database revisions and retain audit history. Restore Previous Configuration restores the source configuration before the selected entry. It does not change historical reports.

## Initial deployment

Use the approved backend release checkout. Apply the SQL with an operator-managed connection to the intended database. The audience and conflict source controls migrations are prerequisites.

```powershell
Set-Location C:\DX\warzone-recovery
psql -v ON_ERROR_STOP=1 -f .\docs\04-development\stratops-managed-source-registry.sql
$releaseCommit = (git rev-parse HEAD).Trim()
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -DryRun
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -Execute
```

Use the existing backend release's dependency installation for the API package lock. Keep `STRATOPS_LOCAL_HEALTH_DIAGNOSTICS=true` on the worker and `STRATOPS_ADMIN_WORKER_PORT` pointed at its loopback port on the API. The API and worker need the same registry database. After the first scheduled cycle, compare the Sources count with the workbook Summary count and verify the worker revision in Sources. Subsequent registry edits do not require an application release.

## Local sign-in on port 8080

Start local Supabase and use its local database. Apply the application development schema and the newsletter, accounts, audience and source control migrations to that database, then apply the managed source registry migration. Your local member must have a verified password and an entry in `stratops_audience_administrators`. For a fresh local database, insert a dedicated test account with a local-only password of at least 12 characters. Run the following in the local SQL editor after replacing the email and password. The insert leaves any existing account's password intact.

```sql
insert into public.stratops_members
    (email, display_name, password_hash, verified_at, registration_consent_at)
values ('your-local-admin@example.test', 'Local administrator',
    extensions.crypt('<local-only-test-password>', extensions.gen_salt('bf', 12)), now(), now())
on conflict (email) do nothing;

insert into public.stratops_audience_administrators (member_id)
select id from public.stratops_members
where email = 'your-local-admin@example.test' and verified_at is not null
on conflict do nothing;
```

```powershell
Set-Location C:\DX\warzone-recovery
$env:NODE_ENV = 'development'
$env:STRATOPS_LOCAL_ADMIN_ENABLED = 'true'
$env:STRATOPS_LOCAL_ADMIN_SUPABASE_URL = 'http://127.0.0.1:54321'
$env:STRATOPS_LOCAL_ADMIN_SUPABASE_SERVICE_ROLE_KEY = '<local Supabase service role key>'
$env:STRATOPS_ADMIN_WORKER_PORT = '3000'
npm --prefix apps/api run dev:audience-admin
```

Open [http://localhost:8080/api/stratops/audience-admin/](http://localhost:8080/api/stratops/audience-admin/). The local server accepts only direct loopback requests to that hostname. The local identity uses the normal membership and administrator checks and a separate HttpOnly, SameSite cookie. A remote database URL is rejected.

For live source tests and a complete inventory, run the existing worker in a separate terminal against the same local Supabase instance.

```powershell
Set-Location C:\DX\warzone-recovery
$env:NODE_ENV = 'development'
$env:SUPABASE_URL = 'http://127.0.0.1:54321'
$env:SUPABASE_SERVICE_ROLE_KEY = '<local Supabase service role key>'
$env:STRATOPS_LOCAL_HEALTH_DIAGNOSTICS = 'true'
$env:PORT = '3000'
npm --prefix apps/worker start
```

To refresh a local copy of production's managed configuration without giving the local dashboard access to production, sign in to the authorized production dashboard and select Download Local Snapshot. Save the download outside tracked files, for example `.generated/stratops-source-snapshot.json`. In the non-production worker terminal set `STRATOPS_SOURCE_REGISTRY_SNAPSHOT` to that file's absolute path. The worker reads the revision on its existing cycle and combines it with the local release's static definitions. Replace the file with a fresh download to refresh it. For local editing tests, unset that variable and use the local database revision.
