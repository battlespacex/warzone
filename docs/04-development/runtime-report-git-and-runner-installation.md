# Runtime reports and the next runner installation steps

This is a manual runbook, not authorization to deploy. No EC2/AWS installation, Git index change, commit, push, pull, runtime-file change or service restart was performed during this update. Configuration already supplied by the operator (account, origin, main, matching HEADs) is retained. The remaining SSM document hash is still intentionally unset.

## Resolution of the four deleted tracked images

The four named images under `.generated/reports/daily/global/2026-09-10/images/` are tracked in the local repository. The broader `.generated/reports/` tree has 16 tracked files in this checkout. The report renderer, capture service and preview server use that exact directory for generated output. Root `.gitignore` already excludes `.generated/`, but that rule does not untrack files already committed ([Git documentation](https://git-scm.com/docs/gitignore)).

The previous runner rejected every nonempty Git status. The correction:

- Allows **unstaged** runtime differences only under the exact repository-root `.generated/reports/` namespace. The four existing EC2 deletions remain deleted and visible in ordinary Git status; there is nothing to restore for this deployment check.
- Continues to reject all staged changes (including staged runtime deletions), any merge conflicts, untracked source files and modified/deleted application source.
- Does not blanket-ignore `.generated/`: 4,014 files are tracked there in this checkout, including recovery/harness material requiring separate review. No bulk untracking or deletion is proposed.
- Checks the intended commit diff and rejects **any** change to `.generated/reports/` before pulling. This includes new report files, content edits, removals, renames and a future untracking commit. A source-only commit that leaves the runtime tree unchanged can fast-forward without restoring the four images.
- Rechecks source cleanliness at the pull boundary and pulls the inspected immutable commit (`git pull --ff-only origin <approved-SHA>`), not a potentially moved branch tip. The branch/origin and fetched SHA checks remain in place.

Do not use `git restore`, `git reset`, `git checkout --`, `git clean`, assume-unchanged, skip-worktree or a stash to hide the four files. No such command is needed.

Read-only verification on EC2, from the existing repository:

```powershell
Set-Location 'C:\websites\warzone-worker\warzone'
git status --short
git diff --cached --name-only
git ls-files --unmerged
git status --porcelain=v1 --untracked-files=all -- . ':(top,literal,exclude).generated/reports'
git status --porcelain=v1 --untracked-files=all -- ':(top,literal).generated/reports'
git rev-parse HEAD
```

Expected for the reported state: the cached diff, conflict list and source-only status are empty; the runtime-only status shows four unstaged deletions. If a staged change, source edit or conflict appears, stop and review it. The runner reports `runtimeEntriesPreserved` in its sanitized Preflight result; it never prints private report contents.

### Tracking policy going forward

Generated report images/HTML/PDF/JSON should stay outside the Git source lifecycle. Existing ignore rules already prevent ordinary addition of new runtime files. Do not add another duplicate ignore rule. Already tracked report files need a **separately approved** index-only untracking change; do not run it now.

The eventual local command is `git rm -r --cached -- .generated/reports`, after reviewing the exact 16-file inventory and preserving needed historical evidence. That command changes the index, not local disk, but **pulling the resulting deletion commit into another checkout may delete its tracked report files**. Therefore do not distribute that commit to EC2 through an ordinary pull. This runner intentionally blocks it. A separately reviewed, tested index handoff must preserve present files and existing deletions before that maintenance commit is adopted. No index transition or history rewrite is bundled into this fix. Other generated caches/build outputs require their own inventory, not a global `.generated/` removal.

## 1. Prepare the reviewed runner files locally (no commit/push)

The updated scripts are currently uncommitted. A Git pull on EC2 cannot retrieve them. Use the existing trusted RDP/administrator file-transfer channel; do not use either website S3 bucket, an arbitrary SendCommand shell grant, or a newly created artifact bucket.

After reviewing the four script files and example config, these local commands prepare a package only:

```powershell
Set-Location 'C:\DX\warzone-recovery'
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$packageRoot = Join-Path $PWD ".generated\runner-install-$stamp"
$payload = Join-Path $packageRoot 'payload'
New-Item -ItemType Directory -Path $payload -ErrorAction Stop | Out-Null
$files = @('Invoke-StratOpsBackend.ps1','Release.Common.ps1','environment-tools.cjs','source-tools.cjs','server-config.example.json')
foreach ($name in $files) {
    Copy-Item -LiteralPath (Join-Path $PWD "scripts\release\$name") -Destination (Join-Path $payload $name) -ErrorAction Stop
}
$manifest = @($files | ForEach-Object { [pscustomobject]@{ Name=$_; SHA256=(Get-FileHash -LiteralPath (Join-Path $payload $_) -Algorithm SHA256).Hash } })
[IO.File]::WriteAllText((Join-Path $payload 'hashes.json'), (ConvertTo-Json -InputObject $manifest), (New-Object Text.UTF8Encoding $false))
$package = Join-Path $packageRoot 'stratops-runner.zip'
Compress-Archive -Path (Join-Path $payload '*') -DestinationPath $package -ErrorAction Stop
Get-FileHash -LiteralPath $package -Algorithm SHA256
```

Transfer this reviewed ZIP only via the existing trusted administrator channel to EC2 `C:\Users\Administrator\Downloads\stratops-runner.zip`. Compare its SHA256 with the local value. The ZIP contains no `.env`, credentials, runtime reports, environment patch or existing protected configuration.

## 2. Install protected runner files on EC2 — after explicit installation approval

Run in the existing EC2 Administrator PowerShell session. This does not deploy application source or restart services. The protected runner will later be invoked through SSM as SYSTEM.

```powershell
$ErrorActionPreference = 'Stop'
$zip = 'C:\Users\Administrator\Downloads\stratops-runner.zip'
Get-FileHash -LiteralPath $zip -Algorithm SHA256
# STOP unless this equals the reviewed local ZIP hash through your trusted channel.
$staging = 'C:\Users\Administrator\Downloads\StratOps-runner-review'
if (Test-Path -LiteralPath $staging) { throw 'Staging path exists; review it instead of overwriting it.' }
Expand-Archive -LiteralPath $zip -DestinationPath $staging -ErrorAction Stop
$files = @('Invoke-StratOpsBackend.ps1','Release.Common.ps1','environment-tools.cjs','source-tools.cjs','server-config.example.json')
$manifest = Get-Content -LiteralPath (Join-Path $staging 'hashes.json') -Raw | ConvertFrom-Json
foreach ($name in $files) {
    $entry = @($manifest | Where-Object Name -eq $name)
    if ($entry.Count -ne 1 -or (Get-FileHash -LiteralPath (Join-Path $staging $name) -Algorithm SHA256).Hash -ne $entry[0].SHA256) { throw 'Staged file hash mismatch' }
}
$install = 'C:\ProgramData\StratOpsDeploy'
New-Item -ItemType Directory -Path $install -Force | Out-Null
icacls.exe $install /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F'
if ($LASTEXITCODE -ne 0) { throw 'Protected ACL installation failed' }
$backup = Join-Path $install ('install-backups\' + (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ'))
New-Item -ItemType Directory -Path $backup -ErrorAction Stop | Out-Null
foreach ($name in @('Invoke-StratOpsBackend.ps1','Release.Common.ps1','environment-tools.cjs','source-tools.cjs','config.json')) {
    $existing = Join-Path $install $name
    if (Test-Path -LiteralPath $existing) { Copy-Item -LiteralPath $existing -Destination (Join-Path $backup $name) -ErrorAction Stop }
}
foreach ($name in @('Invoke-StratOpsBackend.ps1','Release.Common.ps1','environment-tools.cjs','source-tools.cjs')) {
    Copy-Item -LiteralPath (Join-Path $staging $name) -Destination (Join-Path $install $name) -ErrorAction Stop
}
$configPath = Join-Path $install 'config.json'
if (!(Test-Path -LiteralPath $configPath)) {
    $config = Get-Content -LiteralPath (Join-Path $staging 'server-config.example.json') -Raw | ConvertFrom-Json
    $config.Account = '039106102647'
    $config.GitUrl = 'https://github.com/battlespacex/warzone.git'
    [IO.File]::WriteAllText($configPath, (ConvertTo-Json -InputObject $config -Depth 15), (New-Object Text.UTF8Encoding $false))
}
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
if ($config.Repository -ne 'C:\websites\warzone-worker\warzone' -or $config.Branch -ne 'main' -or $config.GitUrl -ne 'https://github.com/battlespacex/warzone.git' -or $config.Account -ne '039106102647') { throw 'Existing protected config differs; review privately, do not overwrite it.' }
foreach ($name in @('Invoke-StratOpsBackend.ps1','Release.Common.ps1','environment-tools.cjs','source-tools.cjs')) {
    $entry = @($manifest | Where-Object Name -eq $name)
    if ((Get-FileHash -LiteralPath (Join-Path $install $name)).Hash -ne $entry[0].SHA256) { throw 'Installed runner hash mismatch' }
}
icacls.exe $install
```

Before proceeding, inspect effective ACLs on scripts/config/backups: only SYSTEM and Administrators may write. Existing child explicit ACL grants must be reviewed, not assumed removed by changing parent inheritance. Keep the current execution policy; use the existing signing procedure if required. Verify the actual local API port before accepting the example health URLs. Keep private artifact/certificate fields empty; the normal Git path does not need them. Preserve the existing PM2 daemon, its SYSTEM owner and production startup configuration. Do not run a service restart, `pm2 save`, `pm2 startup`, `pm2 resurrect`, or a broad ecosystem import.

## 3. Register or inspect the fixed SSM document — after approval

From the local repository, use the existing admin profile only for setup. First inspect:

```powershell
Set-Location 'C:\DX\warzone-recovery'
aws --profile stratops --region us-east-1 ssm describe-document --name StratOps-BackendDeployment --output json
```

If the explicit error is **InvalidDocument / not found**, and not an authentication/access/network error, the first-install command is:

```powershell
aws --profile stratops --region us-east-1 ssm create-document --name StratOps-BackendDeployment --document-type Command --document-format JSON --content file://deploy/StratOps-BackendDeployment.json
```

If it exists, retrieve and compare its contents privately. Do not recreate it or automatically overwrite an unknown version:

```powershell
aws --profile stratops --region us-east-1 ssm get-document --name StratOps-BackendDeployment --document-version '$LATEST' --document-format JSON --output json
# Only if that comparison establishes that a reviewed content update is necessary:
aws --profile stratops --region us-east-1 ssm update-document --name StratOps-BackendDeployment --document-version '$LATEST' --document-format JSON --content file://deploy/StratOps-BackendDeployment.json
```

**This runtime policy change lives in the protected runner/common file; it does not change the document definition. An already matching document needs no update.** Capture the intended numeric document version from the create/update/describe response, then retrieve that exact version:

```powershell
$version = '1' # Use the actual reviewed installed numeric version if different.
$document = aws --profile stratops --region us-east-1 ssm describe-document --name StratOps-BackendDeployment --document-version $version --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $document.Document.HashType -ne 'Sha256') { throw 'Document verification failed' }
$document.Document | Select-Object DocumentVersion, Hash, HashType
$targetPath = Join-Path $PWD 'scripts\release\targets.json'
$targets = Get-Content -LiteralPath $targetPath -Raw | ConvertFrom-Json
$targets.DocumentVersion = [string]$document.Document.DocumentVersion
$targets.DocumentHash = $document.Document.Hash
[IO.File]::WriteAllText($targetPath, (ConvertTo-Json -InputObject $targets -Depth 15), (New-Object Text.UTF8Encoding $false))
```

This preserves the account/Git/website settings already configured locally. The master pins numeric version and SHA256, so there is no need to change the document default version. AWS documents numeric-version/hash lookup in [DescribeDocument](https://docs.aws.amazon.com/systems-manager/latest/APIReference/API_DescribeDocument.html).

## 4. Restricted IAM Identity Center permissions — after review/approval

Use `deploy/stratops-deployment-policy.template.json`, replacing `ACCOUNT_ID` with the already verified account. **Do not replace the current permission set's inline policy with the template.** Export the existing policy first and merge only the reviewed missing statements. Keep unrelated existing statements, assignments and managed policies. Conflicting Sids/denies or inherited generic SSM/session privileges require explicit review. No blanket `AWS-RunPowerShellScript`, SSM document editing, IAM admin, EC2 creation/reboot or website object deletion is needed for routine releases. Artifact policies are not needed for the normal Git path.

The IAM Identity Center home region/instance ARN/permission-set ARN were not supplied and cannot be inferred from the EC2 region. Obtain them from the existing Identity Center console/profile; do not create a new Identity Center instance or permission set. These discovery commands are read-only (use the verified home region instead of the example if different):

```powershell
$ssoRegion = 'us-east-1' # Confirm existing Identity Center home region first.
aws --profile stratops --region $ssoRegion sso-admin list-instances --query 'Instances[].{InstanceArn:InstanceArn,IdentityStoreId:IdentityStoreId}' --output json
$instanceArn = '<existing verified Identity Center instance ARN>'
aws --profile stratops --region $ssoRegion sso-admin list-permission-sets --instance-arn $instanceArn --output json
$permissionSetArn = '<existing StratOpsDeployment permission-set ARN>'
aws --profile stratops --region $ssoRegion sso-admin describe-permission-set --instance-arn $instanceArn --permission-set-arn $permissionSetArn --query 'PermissionSet.Name' --output text
# STOP unless the name is exactly StratOpsDeployment in the intended instance.
```

Save a local backup and render the additional-policy candidate without changing AWS:

```powershell
$review = Join-Path $PWD '.generated\stratops-iam-review'
New-Item -ItemType Directory -Path $review -Force | Out-Null
$existing = aws --profile stratops --region $ssoRegion sso-admin get-inline-policy-for-permission-set --instance-arn $instanceArn --permission-set-arn $permissionSetArn --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Cannot read existing inline policy; stop' }
[IO.File]::WriteAllText((Join-Path $review 'existing-inline-policy.json'), $existing.InlinePolicy, (New-Object Text.UTF8Encoding $false))
$template = [IO.File]::ReadAllText((Join-Path $PWD 'deploy\stratops-deployment-policy.template.json')).Replace('ACCOUNT_ID','039106102647')
[IO.File]::WriteAllText((Join-Path $review 'additional-policy-candidate.json'), $template, (New-Object Text.UTF8Encoding $false))
```

Privately review/merge the existing policy and candidate into `$review\merged-reviewed-policy.json`. If the existing inline policy is empty, the reviewed candidate may be the merged file. Otherwise retain all existing statements and add only missing permissions/guards; do not blindly concatenate duplicate Sids. The existing deny limiting SendCommand to the fixed document and instance must remain effective. Use the existing IAM console/policy validation tools for the reviewed result.

Only after approving that **complete merged policy**, the exact update/provision commands are:

```powershell
$merged = Join-Path $review 'merged-reviewed-policy.json'
if (!(Test-Path -LiteralPath $merged)) { throw 'Reviewed merged policy missing' }
aws --profile stratops --region $ssoRegion sso-admin put-inline-policy-to-permission-set --instance-arn $instanceArn --permission-set-arn $permissionSetArn --inline-policy "file://$merged"
if ($LASTEXITCODE -ne 0) { throw 'Policy update failed; stop' }
$provision = aws --profile stratops --region $ssoRegion sso-admin provision-permission-set --instance-arn $instanceArn --permission-set-arn $permissionSetArn --target-type AWS_ACCOUNT --target-id 039106102647 --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Permission-set provisioning failed; stop' }
$requestId = $provision.PermissionSetProvisioningStatus.RequestId
aws --profile stratops --region $ssoRegion sso-admin describe-permission-set-provisioning-status --instance-arn $instanceArn --provision-permission-set-request-id $requestId --output json
# Repeat this read-only status query until SUCCEEDED; stop on FAILED.
```

Do not continue merely because `put-inline-policy` returned success: existing account assignments require provisioning ([AWS CLI documentation](https://docs.aws.amazon.com/cli/latest/reference/sso-admin/put-inline-policy-to-permission-set.html)). Refresh the existing `stratops-deploy` SSO session if needed. Keep the old inline policy backup for a separately approved policy rollback; do not roll back assignments or unrelated permissions.

## 5. Stop at verification; do not release yet

After the installation/security changes are separately approved and completed:

```powershell
Set-Location 'C:\DX\warzone-recovery'
.\scripts\release-stratops.ps1 -Status
.\scripts\release-stratops.ps1 -All -DryRun
```

`-Status` reads AWS identity/targets/SSM online status; it does not execute the runner. `-DryRun` does not commit, push, pull, upload or restart. A later controlled SSM Preflight validates source/runtime status, existing PM2 identity and API/NOTAM health without a release. No `-Execute` release command belongs in this installation-only stage.

No new instance, bucket, paid monitoring or deployment service is introduced. Do not enable artifact transfer/environment patching as a side effect of these steps. Exact missing setup inputs are the installed document pin and the **existing** Identity Center home-region/ARNs and current permission-set policy needed for the safe IAM merge. Actual production preflight/installation remain unverified until the approved steps are run by the operator.

## Local validation of this correction

`release-runtime-safety.test.ps1` passed 13 mocked boundary scenarios, the existing `release-stratops.test.ps1` passed 30 scenarios, and `release-source.test.cjs` passed 7 tests (50 focused checks). PowerShell parsing and Git whitespace checks passed. Real read-only Git queries confirmed the runtime pathspec selects the 16 tracked report files and the source-only status still includes local source edits. The production app and marketing build both passed in the existing isolated validation workspace, with existing large-asset warnings; normal root deployment outputs were not refreshed.

Files changed for this correction: `scripts/release/Release.Common.ps1` (new `Get-ServerSourceState()` and `Assert-ServerRuntimeUntouched()`), `scripts/release/Invoke-StratOpsBackend.ps1` (Preflight/source gate and pinned Deploy pull), `docs/04-development/single-command-deployment.md`; new files are `scripts/tests/release-runtime-safety.test.ps1` and this runbook. `targets.json`, `.gitignore`, Git index, tracked report images and protected production scripts were not changed. EC2 execution remains unverified; matching HEADs and its four deletions are operator-supplied observations.
