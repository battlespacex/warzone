# StratOps single-command releases

**Routine workflow:** use `.\deploy.ps1 "My commit message"` from the repository root. See [routine deployment and automatic continuation](routine-deployment.md). This supersedes the manual approval-file preparation below for normal source deployments; environment management remains separate.

Current finalization workflow: [first complete release review](first-production-release-review.md). It supersedes the older strict optional-provider gate and environment-update examples below: generic automated environment patching is disabled, recognized provider availability failures are separate warnings, and a frozen reviewed candidate supports `-All -Execute`. The one-time NOTAC-only setup remains a separate nonpublishing private-console action.

Implementation only. No production deployment, Git commit/push, IAM change, SSM registration, upload or restart was performed. The operator has configured the account/Git pins and reported matching local/EC2 HEADs; document installation/pinning remains pending. The attempted read-only STS check was blocked by this environment's proxy, so live IAM, artifact storage, SSM and PM2 behavior remain unverified. For the four runtime report-image deletions and the next installation commands, use [runtime report and runner installation](runtime-report-git-and-runner-installation.md).

Operator update: protected runner installation/hash/ACL checks, SSM document registration/pinning and restricted submission have since passed. A controlled Preflight returned the old generic error. Use [read-only Preflight diagnostics](preflight-read-only-diagnostics.md) to identify the failing gate; those production results are operator-supplied, not a live verification from this environment. The sanitized reporting update remains local until separately approved.

## Commands

From the repository root in Windows PowerShell 5.1 or later:

```powershell
# Safe now: local inspection/plan only. No cloud calls, build or Git writes.
.\scripts\release-stratops.ps1 -All -DryRun
# Same preview is the default, even without -DryRun:
.\scripts\release-stratops.ps1 -All
```

After the one-time setup and explicit release approval:

```powershell
# Full reviewed release: validate/build, explicit commit, push, controlled EC2 pull,
# dependency updates when needed, affected services, changed website objects, health.
.\scripts\release-stratops.ps1 -All -ApprovedPathsFile C:\private\stratops-approved-paths.json -CommitMessage 'Release reviewed StratOps changes' -Execute
# Already committed clean source still pushes/verifies the pinned branch:
.\scripts\release-stratops.ps1 -All -Execute
# Website-only or backend-only release:
.\scripts\release-stratops.ps1 -App -Execute
.\scripts\release-stratops.ps1 -Marketing -Execute
.\scripts\release-stratops.ps1 -Backend -Execute
# Explicit service operations (no "all", no Windows service restart):
.\scripts\release-stratops.ps1 -RestartAPI -Execute
.\scripts\release-stratops.ps1 -RestartWorker -Execute
# Read-only AWS identity, two website destinations and managed-instance status:
.\scripts\release-stratops.ps1 -Status
```

Source publication checks branch and GitHub origin and publishes/verifies the selected Git branch, including for a website-only release. Service-only and environment-only operations do not commit or push source; preview never does. Use a clean reviewed release checkout if unrelated local work is present. `-ApprovedPathsFile` is a JSON array of **individual repository-relative files**, not directories or patterns. It must cover the entire current source change set; preexisting staged changes, deleted approved files, symlinks, private paths and recognizable embedded credentials stop execution. Review file content yourself; the scanner cannot establish that arbitrary source contains no secrets or malicious behavior. Generated `production/` changes are excluded from Git approval and never staged by this tool. Do not approve unrelated work just to satisfy the check.

On EC2, the clean-source check allows unstaged runtime differences only under `.generated/reports/`. Staged changes and conflicts remain blockers everywhere. Any intended commit that changes that runtime directory is rejected before pull; the runner pulls the inspected commit SHA after verifying the configured main-branch tip. This preserves existing report-image deletions without relaxing checks on application source or all of `.generated/`.

For example, an approval file could contain `["apps/api/src/example.js","apps/shared/example.js"]` when those are the complete reviewed source changes. Do not use those illustrative names without actual corresponding changes. A full deployment builds with the existing `npm run build`. `-App` calls the existing `deploy-production.ps1 -ValidateOnly` integrity path; marketing reuses the existing marketing build validator. No new dependency is introduced.

## One-time installation: administrator approval required

These instructions are for a subsequent approved setup; do not run them as part of reviewing this implementation.

1. Verify the account ID using your existing authenticated `stratops-deploy` profile. Privately obtain the existing GitHub repository URL and branch from both machines. Ensure the URL is a normal credential-free HTTPS or SSH GitHub URL; reuse the existing credential manager/SSH authentication. Do not put tokens in the URL. Fill `ExpectedAccountId` and `GitUrl` in `scripts/release/targets.json`. The branch is pinned to `main`; change only after verifying the intended production branch. Routine deployment is hard-limited to the `stratops-deploy` profile and `us-east-1`.
2. In the EC2 Administrator session, verify the supplied checkout path, PM2 executable and SYSTEM-owned daemon using `C:\pm2\pm2.pid`. Privately confirm the API, worker and frontend PM2 cwd values and that **all three actually start with `NODE_ENV=production`**. Do not print raw PM2 environment/jlist or paste environment files. The repository's checked-in ecosystem file does not set that variable; the live supervisor profile must be verified. Do not replace it blindly, start another daemon or run `pm2 startup`/`pm2 resurrect`/`pm2 restart all`. GitHub authentication must work under SYSTEM, not merely under the interactive Administrator account. Confirm Git trusts only the intended repository under that identity; do not set global `safe.directory=*`.
3. Install protected runner files on the existing instance. This uses only local disk, no additional service/instance/bucket:

   ```powershell
   $install = 'C:\ProgramData\StratOpsDeploy'
   New-Item -ItemType Directory -Path $install -Force | Out-Null
   icacls.exe $install /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F'
   if ($LASTEXITCODE -ne 0) { throw 'ACL setup failed' }
   $source = 'C:\websites\warzone-worker\warzone\scripts\release'
   foreach ($file in @('Invoke-StratOpsBackend.ps1','Release.Common.ps1','environment-tools.cjs','source-tools.cjs')) {
       Copy-Item -LiteralPath (Join-Path $source $file) -Destination (Join-Path $install $file)
   }
   # FIRST installation only. Never overwrite an existing protected config:
   if (!(Test-Path -LiteralPath (Join-Path $install 'config.json'))) {
       Copy-Item -LiteralPath (Join-Path $source 'server-config.example.json') -Destination (Join-Path $install 'config.json')
   }
   ```

   Edit the protected `config.json` privately: matching account, exact origin/branch, actual local API port/URLs and approved environment-key allowlists. Keep destinations fixed. Check effective ACLs recursively: only SYSTEM and Administrators may modify protected scripts/config/certificate keys/backups. The deployment identity must not have a general-purpose remote shell or permission to edit this directory through another service. Record runner file hashes as the reviewed installation. Future runner changes require separate administrator review/copy; deployments never update protected code from Git automatically. Honor the existing execution policy; sign scripts through your existing signing process if required, rather than weakening it. No automatic software installation is included: verify Git, Node, npm, PM2, AWS CLI and existing package dependencies under SYSTEM first.
4. Review `deploy/stratops-deployment-policy.template.json` against the **existing** StratOpsDeployment permission set. Replace `ACCOUNT_ID` with the verified account. Merge only missing exact actions/resources; existing allowed reads need not be duplicated. It permits website LIST/GET/PUT, selected-distribution read/invalidation, and SendCommand only on the fixed custom document and instance. It grants no website DeleteObject, IAM mutation, EC2 creation/reboot, SSM document editing, free-form shell document or Secrets Manager/KMS access. `GetCommandInvocation` and `DescribeInstanceInformation` require `Resource: "*"`; that does not authorize arbitrary command execution. The explicit `NotResource` deny prevents other documents/instances from being used if broader SendCommand permissions are inherited. Inspect all other attached permission sets, session policies and any existing StartSession/document-management permissions; this addition cannot remove unrelated inherited privileges. Restrict/remove those separately with administrator review. Do not grant `AWS-RunPowerShellScript` to the deployment identity.
5. Using the existing **admin** profile only after approval, register the reviewed document:

   ```powershell
   aws --profile stratops --region us-east-1 ssm create-document --name StratOps-BackendDeployment --document-type Command --document-format JSON --content file://deploy/StratOps-BackendDeployment.json
   ```

   If it already exists, inspect it and its versions instead of recreating it. A deliberate new reviewed version uses `update-document`, not a new arbitrary document or an automatic script change. Obtain the installed numeric version and content hash:

   ```powershell
   aws --profile stratops --region us-east-1 ssm describe-document --name StratOps-BackendDeployment --query 'Document.{Version:DocumentVersion,Hash:Hash,HashType:HashType}' --output json
   ```

   Require `Sha256`, then fill `DocumentVersion` and `DocumentHash` in local targets. The master pins both; it never silently follows `$LATEST` or `$DEFAULT`. SSM Agent must support ENV_VAR interpolation (the supplied version does). The document accepts only enum action, release ID, commit SHA, fixed service names and artifact SHA; no shell, paths, URLs, buckets, Git branches or secret values. Its sole program path is the protected runner. See [AWS parameter-interpolation guidance](https://docs.aws.amazon.com/systems-manager/latest/userguide/documents-syntax-data-elements-parameters.html).
6. With production still unchanged, run local tests and previews below. After explicit setup approval, use `-Status` to verify authentication, aliases/origins and SSM online state. First real release should be supervised. An initially unhealthy API/NOTAM configuration is a stop condition; fix that separately before using automated deployment. No bypass flag is supplied.

## Optional private artifact and environment setup

The normal Git workflow needs **no S3 backend artifact**. Package and environment modes are deliberately unavailable with the supplied empty private-bucket/certificate settings. No private bucket could be verified from this restricted environment. Do not choose either public website bucket, even for encrypted files. Do not create a new bucket.

An administrator must identify an **existing** private bucket suitable for `stratops-deployment/`: verify owner, region, all four Block Public Access flags, nonpublic policy, no public ACL/access point, no CloudFront/web origin exposing the prefix, no anonymous/cross-account grants to this prefix, required encryption and compatible existing lifecycle/storage class. The implementation requires an existing never-versioned, non-Object-Lock location; prefer standard storage with a compatible short artifact expiry. If none exists, leave transfer modes disabled. Do not enable versioning, retention commitments, new KMS keys or lifecycle changes automatically. The code's public-block/policy/encryption/versioning checks are necessary, not a full exposure audit.

After that separate review:

- Fill `PrivateArtifactBucket` and certificate public-file path in local targets; fill the same bucket/account/prefix in protected server config. Prefix is fixed to `stratops-deployment/`.
- Merge `deploy/stratops-artifact-policy.template.json` only for that bucket/prefix into the deployment permission set. Merge `deploy/stratops-instance-artifact-policy.template.json` into the **existing instance role**, granting only prefix GetObject. Do not put deployment SSO credentials on EC2. No root/admin profile is used by the runner. This implementation uses SSE-S3 for temporary artifacts; a bucket requiring KMS or another algorithm will reject upload and needs a separately reviewed adaptation, not blanket KMS grants.
- For environment changes, create a non-exportable CMS document-encryption certificate on the existing server, using the existing administrator access:

  ```powershell
  $cert = New-SelfSignedCertificate -Type DocumentEncryptionCert -Subject 'CN=StratOps Deployment Environment' -CertStoreLocation Cert:\LocalMachine\My -KeyExportPolicy NonExportable
  Export-Certificate -Cert $cert -FilePath C:\ProgramData\StratOpsDeploy\recipient.cer | Out-Null
  ```

  Give only SYSTEM/Administrators private-key access through the existing Windows certificate management tools. Record the thumbprint in protected config. Transfer **only** `recipient.cer` to a private local location and configure `RecipientCertificate`; verify its thumbprint over the existing trusted admin channel. Never export the private key. Certificate renewal/expiry and recipient trust require administrator management.

The private JSON patch remains **outside the repository**. Example shape (placeholder values only):

```json
{"api":{"CORS_ORIGIN":"https://app.stratops.space,https://stratops.space"}}
```

```powershell
.\scripts\release-stratops.ps1 -EnvPatchFile C:\private\stratops-env-update.json -DryRun
# After private transfer/certificate setup and explicit approval:
.\scripts\release-stratops.ps1 -EnvPatchFile C:\private\stratops-env-update.json -Execute
```

Environment values are CMS-encrypted locally before transfer. SSM receives only the fixed release ID, operation, Git hash, service names and artifact hash. No plaintext values enter AWS CLI arguments, SSM parameters, Git, website buckets or deployment summaries. EC2 verifies the complete artifact SHA, decrypts within the protected ACL directory, validates component/key allowlists and installed dotenv round-trip behavior, backs up existing files and modifies only specified keys. Temporary plaintext input/process snapshots are removed in `finally`; protected backups/staged environment files necessarily contain secrets and inherit the protected directory's ACL. Disk deletion is not secure erasure. Keep local patch files and server backups protected.

Actual precedence: API loads `.env.production` from API, worker, root in that order with `override:false`, so inherited PM2 variables win. Worker loads its own file with `override:true`. The server patch helper refuses an API/frontend key shadowed by a conflicting inherited PM2 value. It does not delete or rewrite PM2 supervisor variables; resolve that privately in the established profile first. Existing production environment files are required (no new environment file silently changing fallback behavior). Multiline/nonstring/unroundtrippable values, unknown keys, NODE_ENV/ports/PATH/execution overrides and retirement/deletion/maintenance toggles are blocked. Adjust the protected key allowlist only after admin review; do not put real values in committed examples.

## Reviewed local backend packages without a push

```powershell
.\scripts\release-stratops.ps1 -Backend -LocalPackage -ApprovedPathsFile C:\private\backend-paths.json -DryRun
# Explicit approval, existing private bucket setup and clean baseline required:
.\scripts\release-stratops.ps1 -Backend -LocalPackage -ApprovedPathsFile C:\private\backend-paths.json -Execute
```

Only individually approved API/worker/shared runtime files are packaged, with per-file SHA256 and total expanded-size bounds. No environment, cache, report, test, source migration or arbitrary destination path is accepted. Secret configuration travels only as CMS ciphertext, never as a source-file overlay. ZIP traversal/duplicate paths and unexpected entries are rejected. A package leaves an intentional reviewed EC2 overlay; future Git pulls require reconciling that overlay without discarding it. This mode is mutually exclusive with `-All` and `-CommitMessage`. Normal full releases always use Git and verify local/GitHub/EC2 commit hashes. Package mode explicitly does not claim all three commits match the uncommitted overlay.

## Deployment state and rollback

Local journal/backups: `.generated/stratops-releases/<release-id>/`. Server backups: protected `C:\ProgramData\StratOpsDeploy\releases/<release-id>/`. Default retention is the latest three snapshots; successful old snapshots are pruned only beneath these exact roots. Failed releases block further execution until recovery, preventing accumulating unresolved backups. Do not delete these directories to bypass an uncertain release. A process lock protects each runner; concurrent callers stop instead of creating parallel PM2/Git writers.

Website object comparison uses one paginated inventory per selected bucket, MD5 ETags where applicable, and a GET/hash comparison otherwise (for example multipart/KMS objects). Only changed/new files are PUT, assets before HTML, no `sync --delete`. Previous hashed assets/Cesium releases are never pruned. Every overwritten object has a local prior-body/metadata backup; write intent is journaled before PUT so network uncertainty is visible. New keys remain on rollback. Existing unrelated/generated reports/observation objects are not synchronized or deleted. Website target validation follows ordered path behaviors, not merely default origin.

```powershell
# Substitute the exact ID printed/saved by the failed or completed release:
.\scripts\release-stratops.ps1 -Rollback -ReleaseId 20261128T210000Z-1234abcd -DryRun
.\scripts\release-stratops.ps1 -Rollback -ReleaseId 20261128T210000Z-1234abcd -Execute
```

Only the latest attempted local/server release is eligible. Website rollback checks current object hashes against intended/prior bytes before overwriting newer edits. Backend rollback validates the complete saved file-hash set before restoring old executable/config files and reinstalls prior lockfile dependencies if needed. No Git reset, force push, clean, database change or historical record deletion is used. New executable files are retained but old restored imports stop using them. **Backend rollback restores executable/config files, not Git history:** it intentionally leaves a recovery worktree that must be reviewed/reconciled before the next pull. Generated runtime report data is never part of that source rollback. An interrupted write with an uncertain hash or missing backup is a manual recovery stop, not permission to overwrite it. There is no claim of a cross-S3/Git/PM2 atomic transaction or zero downtime; failures may leave a partial release, recorded for review.

PM2 daemon PID, command, SYSTEM owner, process uniqueness/cwd/status and production environment are verified before operations. The CLI is not invoked when the existing daemon is absent. Affected processes are derived from changed runtime paths; explicit restart switches are also supported. No `pm2 save`, resurrect/startup, global restart, Windows-service restart or reboot occurs. Unselected process PIDs are checked after restart. Dependency installation runs `npm ci --omit=dev --ignore-scripts` only for changed package manifests/lockfiles; a package requiring install hooks needs separate review, not automatic hook enablement. The process/loader/viewer behavior itself remains unchanged by these deployment scripts.

## Costs and security boundary

- No additional infrastructure, service subscriptions, SSO principals, CI service or paid monitoring are introduced. AWS documents EC2 Run Command with no additional charge ([pricing](https://aws.amazon.com/systems-manager/pricing/)); existing EC2 resource use, bandwidth and storage still apply.
- S3 LIST/GET/PUT requests and retained objects are normally billable; inventory, unknown-ETag comparisons and rollback downloads can be substantial on a large site. Only selected sites are inspected/published. Standard SSE-S3 adds no encryption charge, but S3 requests/storage still apply ([AWS FAQ](https://docs.aws.amazon.com/AmazonS3/latest/userguide/default-encryption-faq.html)). Artifact source packages incur one upload/download and temporary storage; successful runs delete their temporary object. Failed artifacts require reviewed cleanup under that exact private prefix; on versioned/Object-Lock buckets deletion does not guarantee reclamation, which is why those locations are unsuitable without further review.
- One wildcard invalidation path is submitted per changed website distribution; unchanged sites submit none. AWS's first 1,000 paths/month allowance is account-wide, not a guarantee this account still has free capacity ([AWS invalidation pricing](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/PayingForInvalidation.html)). Wildcard invalidation can increase cache misses; no new invalidation is created just for status/preview.
- Deploying executable backend code as SYSTEM on a shared server is **privileged code execution**. A restricted SSM document limits direct command injection but cannot sandbox malicious deployed Node code or Git/npm hooks. Anyone authorized to publish that backend can potentially affect other local services or read their secrets. Use trusted maintainers, explicit reviewed-file manifests, reviewed commits, existing branch protections, separate approval for protected runner changes, least-privilege instance role, restricted ACLs, existing audit records and supervised initial rollout. This is not a claim of tenant isolation. Achieving a stronger runtime boundary would be separate infrastructure/identity work, not silently introduced here.

## Local verification and remaining checks

```powershell
.\scripts\tests\release-stratops.test.ps1
.\scripts\tests\release-runtime-safety.test.ps1
node --test --test-isolation=none scripts/tests/release-source.test.cjs
.\scripts\tests\deploy-production.test.ps1
.\scripts\release-stratops.ps1 -All -DryRun
```

Run syntax/JSON checks and `npm run build` before approving a release. Automated health validates matching live homepage/marketing clean URLs, public API health, bounded NOTAM JSON and CORS; zero notices alone is not treated as a defect or inflated. After publication manually verify sign-in/guest entry, continuous Cesium viewer, satellites/layers, trackers and both screenshot saves in Chrome. No local test can establish live SSO permissions, SYSTEM Git auth, IAM denies across inherited policies, actual PM2 effects, CMS private-key access, S3/CDN cache behavior or production NOTAM availability without the separately approved setup/release.

Created files: `scripts/release-stratops.ps1`; `scripts/release/{targets.json,Release.Common.ps1,Invoke-StratOpsBackend.ps1,source-tools.cjs,environment-tools.cjs,server-config.example.json}`; `deploy/{StratOps-BackendDeployment.json,stratops-deployment-policy.template.json,stratops-artifact-policy.template.json,stratops-instance-artifact-policy.template.json}`; `scripts/tests/{release-stratops.test.ps1,release-source.test.cjs}`; this guide. Existing application, backend, build configuration and deployment script files were not modified by this task.

Local results: 30 PowerShell release-safety scenarios, 7 Node source/environment/document-policy tests, and the existing 22 deployment-safety scenarios passed (59 total scenarios/tests). These include allowing rollback inspection of a crashed StratOps process while retaining daemon/cwd/environment checks, and pinned SSM document invocation using a cleaned-up JSON parameter file rather than Windows-native inline JSON. The production app and marketing build both passed using the existing isolated validation workspace; normal root deployment outputs were not refreshed. Existing large-asset warnings remain. AWS authentication/inventory was attempted read-only and blocked by the sandbox proxy. No production effects, live rollback, CMS key access or actual Git push/pull were tested; those remain supervised acceptance checks after installation approval.
