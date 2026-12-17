# StratOps release reconciliation

## Recover the interrupted December 14 preflight

Workstation release `20261214T000413Z-9e0e9613` retained its approved commit but no `SourceHead`, verified backend result, or command record. The pinned release previously set the workstation pointer before its read-only backend preflight. An interruption therefore blocked later releases even when no backend deployment was submitted. New pinned releases retain their preflight journal and update the pointer only after preflight and the final pinned Git checks pass.

Run these PowerShell commands from the workstation with the reviewed local scripts and the existing pinned target file. This recovery uses the existing `ReconcileStatus` action. The runner verifies the EC2 checkout, protected source status, and stable online PM2 processes and API health. The workstation independently verifies the AWS account, the exact revision against the pinned GitHub branch, and public API health. If the published branch has advanced, the verified EC2 commit must be its Git ancestor. Use a checkout with the relevant Git objects already present.

~~~powershell
Set-Location 'C:\DX\warzone-recovery'
$configPath = '.\.generated\stratops-reconciliation-targets.json'
$releaseId = '20261214T000413Z-9e0e9613'
$liveCommit = '891b09780ff15c837551ae33b87c460714129eaa'

.\scripts\release-stratops.ps1 -Reconcile -ReleaseId $releaseId -ExpectedCommit $liveCommit -ConfigFile $configPath -DryRun

# After the preview reports verified-external-revision:
.\scripts\release-stratops.ps1 -Reconcile -ReleaseId $releaseId -ExpectedCommit $liveCommit -ConfigFile $configPath -Execute
Get-Content -LiteralPath ".\.generated\stratops-releases\$releaseId\reconciliation.json" -Raw |
    ConvertFrom-Json | Select-Object ReleaseId,Disposition,VerifiedCommit,PublishedBranchCommit,PublicApiVerified,BackendReleaseId
~~~

The receipt must show `verified-external-revision` and an empty backend release ID. It confirms the independently verified Git state and service health. The original release remains incomplete in its own journal, and its journal and backups are preserved. Repeating recovery for the same evidence returns the existing receipt. A backend command record, website publication, or backend deployment flags require the corresponding recovery path.

The following commands use the local successor `a29fa0b7e993b69501c576dff454f337fc320ae1` only after it has been approved for production. Use the same checkout and release state used for recovery. The preview verifies the local SHA and workstation release gate. Execution also requires the pinned GitHub branch to point at that SHA and repeats the EC2 preflight.

~~~powershell
$approvedCommit = 'a29fa0b7e993b69501c576dff454f337fc320ae1'
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $approvedCommit -ConfigFile $configPath -DryRun

# Run separately after approval to deploy this exact revision:
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $approvedCommit -ConfigFile $configPath -Execute
~~~

## Recover an already completed backend deployment

The December 13 workstation journal `20261213T173805Z-a2676730` records commit `863be3c04b566d224efa51d372d7d4288a06099f`, a backend attempt and no website publication. The previous backend-only lane submitted the same release ID to EC2 but saved neither the backend result nor an SSM command record before the subsequent public validation. The remaining workstation JSON cannot distinguish a lost SSM result from a later interruption. EC2 can therefore finish while the workstation remains incomplete.

Use the reviewed workstation scripts and install the updated protected `Release.Common.ps1` and `Invoke-StratOpsBackend.ps1` on EC2 using the installation procedure below. That is a tooling installation with no app deployment or service restart. Use the existing pinned SSM document if its reviewed action list already includes `ReconcilePreview`. This update adds no SSM action. Use the existing protected runner lock and preserve the prior runner files. The example uses the already prepared local pin file. If its pinned document lacks the action, follow the SSM pin procedure below before recovery.

~~~powershell
Set-Location 'C:\DX\warzone-recovery'
$configPath = '.\.generated\stratops-reconciliation-targets.json'
$releaseId = '20261213T173805Z-a2676730'
$live = '863be3c04b566d224efa51d372d7d4288a06099f'

.\scripts\release-stratops.ps1 -Reconcile -ReleaseId $releaseId -ExpectedCommit $live -ConfigFile $configPath -DryRun

# After the preview reports completed-backend and reconciliation is approved:
.\scripts\release-stratops.ps1 -Reconcile -ReleaseId $releaseId -ExpectedCommit $live -ConfigFile $configPath -Execute

# Checks local HEAD, the website lane and the workstation release gate. No deployment.
$next = '09a2904241b9db5dec4a490065bf872e20f60d03'
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $next -ConfigFile $configPath -DryRun
~~~

The backend inspection validates the active EC2 journal ID, completion state and exact checkout SHA. It rejects a rollback journal, checks retained backup and deployed-file hashes against the journal and the Git objects, checks a clean protected runtime worktree, and verifies stable online PM2 processes and local API health. The workstation also repeats the public API and NOTAM validation. A legacy journal must contain at least one pre-existing file whose saved deployed bytes differ from its backup, so a legacy rollback marked complete cannot qualify without positive deployment evidence.

`-Execute` in the reconciliation lane writes only a local `completed-backend` receipt bound to both journals' hashes. The original workstation journal remains intact, including `Complete: false`. The receipt is the terminal recovery state for the release gate. A repeated recovery returns the saved disposition without contacting EC2 or writing another record. The EC2 journal, existing receipts, pointers, and backups are untouched. Website plans and recorded pending website publication require the corresponding website workflow instead.

For future releases, the normal lane atomically records the backend ID and SSM command record, then saves verified backend success before public checks. Public validation and any requested site validation remain required before the normal workstation journal becomes complete. An interruption can be resumed through the completed-backend receipt or through the corresponding routine workflow, with the original evidence retained.

## Recover the superseded December 7 journals

The two December 7 workstation journals represent different recovery cases.

| Workstation journal | Backend journal | Disposition after verification |
| --- | --- | --- |
| 20261207T183300Z-3d9d9ba1 | 20261207T183509Z-716b507b | Superseded backend release. The workstation recorded commit 7aa598c and no website publication plan. |
| 20261207T173248Z-62f327dd | None | Superseded unpublished release. The workstation recorded no backend or website publication attempt and no Git publication intent. |

The recovery command relies on an explicitly pinned current EC2 SHA. It verifies the protected Git origin and branch, strict ancestry, the clean Git index and application source, and changed runtime files against the current Git objects. It verifies retained backend backup hashes where an original file existed. It also checks online PM2 processes and stable PIDs, the local API, and the existing NOTAM health contract. The repository digest attests to files on disk. PM2 and API probes establish process health at verification time.

Recovery writes a separate, versioned reconciliation receipt bound to the original journal's SHA-256. The release pointer, original incomplete journal, backups and historical SSM command record are retained. Future releases recognize the receipt and rollback refuses superseded IDs. The release lock prevents overlapping operations in each lane. If the remote receipt is saved but the local write is interrupted, rerun against the same reviewed SHA to finish the workstation receipt. Any website publication plan, ambiguous publication state, diverged history, invalid backup, changed runtime file or unhealthy service requires separate investigation.

## Install the protected runner after approval

Run locally in the reviewed source checkout. Transfer the ZIP through the existing protected administrator channel and communicate the expected SHA-256 through that channel.

~~~powershell
Set-Location 'C:\DX\warzone-recovery'
$runnerFiles = @('Release.Common.ps1','Invoke-StratOpsBackend.ps1')
$zip = Join-Path $PWD '.generated\stratops-reconciliation-runner.zip'
if (Test-Path -LiteralPath $zip) { throw 'Choose a new package filename.' }
$inputs = @($runnerFiles | ForEach-Object { Join-Path $PWD "scripts\release\$_" })
Compress-Archive -LiteralPath $inputs -DestinationPath $zip -ErrorAction Stop
Get-FileHash -LiteralPath $zip -Algorithm SHA256
~~~

Run the following on EC2 in an Administrator PowerShell session with all release activity paused. Keep the existing protected directory and verify its ACL and child ACLs according to the [runner installation runbook](runtime-report-git-and-runner-installation.md). The following commands replace only the two runner files and retain both originals under a new protected backup directory.

~~~powershell
$ErrorActionPreference = 'Stop'
$install = 'C:\ProgramData\StratOpsDeploy'
$zip = 'C:\Users\Administrator\Downloads\stratops-reconciliation-runner.zip'
$expected = Read-Host 'Reviewed ZIP SHA-256'
if ($expected -notmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $zip).Hash -ine $expected) { throw 'ZIP hash mismatch.' }
$stamp = [guid]::NewGuid().ToString('N')
$stage = Join-Path $install "reconciliation-stage-$stamp"
$backup = Join-Path $install "install-backups\reconciliation-$stamp"
$lockPath = Join-Path $install 'releases\.lock'
$lock = [IO.File]::Open($lockPath,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
try {
    Expand-Archive -LiteralPath $zip -DestinationPath $stage
    New-Item -ItemType Directory -Path $backup | Out-Null
    $plan = foreach ($name in @('Release.Common.ps1','Invoke-StratOpsBackend.ps1')) {
        $source = Join-Path $stage $name
        $target = Join-Path $install $name
        $saved = Join-Path $backup $name
        foreach ($path in @($source,$target)) {
            $item = Get-Item -LiteralPath $path
            if ($item.PSIsContainer -or $item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected runner path.' }
        }
        $tokens = $null; $errors = $null
        $null = [Management.Automation.Language.Parser]::ParseFile($source,[ref]$tokens,[ref]$errors)
        if ($errors.Count) { throw 'Runner syntax validation failed.' }
        [pscustomobject]@{Source=$source;Target=$target;Saved=$saved
            Before=(Get-FileHash -LiteralPath $target).Hash;After=(Get-FileHash -LiteralPath $source).Hash}
    }
    foreach ($item in $plan) {
        [IO.File]::Replace($item.Source,$item.Target,$item.Saved,$false)
        if ((Get-FileHash -LiteralPath $item.Target).Hash -ne $item.After -or
            (Get-FileHash -LiteralPath $item.Saved).Hash -ne $item.Before) { throw 'Runner replacement verification failed.' }
    }
    $backup
} finally { $lock.Dispose() }
~~~

If installation is interrupted, stop and compare the staged and installed files and the retained originals under the same lock before retrying. Use the existing signing procedure if required. Keep the protected config, journals, runtime data, and PM2 settings in place.

## Pin the reviewed SSM document version

Use the existing administrator profile to inspect the currently installed command document and confirm there is no automatic State Manager association for it. Compare the current document with the reviewed repository JSON. The intended document change adds only the three fixed reconciliation actions. Update the existing document only if that change is missing. Keep the previous numeric version and hash as the installation rollback reference. [AWS CLI update-document](https://docs.aws.amazon.com/cli/latest/reference/ssm/update-document.html) · [AWS CLI describe-document](https://docs.aws.amazon.com/cli/latest/reference/ssm/describe-document.html)

~~~powershell
Set-Location 'C:\DX\warzone-recovery'
$name = 'StratOps-BackendDeployment'
aws --profile stratops --region us-east-1 ssm get-document --name $name --document-version '$LATEST' --document-format JSON --output json
# After reviewing the diff and approving the update:
$update = aws --profile stratops --region us-east-1 ssm update-document --name $name --document-version '$LATEST' --document-format JSON --content file://deploy/StratOps-BackendDeployment.json --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'SSM document update failed.' }
$version = $update.DocumentDescription.DocumentVersion
# For an already matching document, use the reviewed existing numeric version instead.
$doc = aws --profile stratops --region us-east-1 ssm describe-document --name $name --document-version $version --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $doc.Document.DocumentVersion -notmatch '^\d+$' -or
    $doc.Document.HashType -ne 'Sha256' -or $doc.Document.Hash -notmatch '^[0-9a-f]{64}$') { throw 'SSM pin verification failed.' }
$config = Get-Content -LiteralPath '.\scripts\release\targets.json' -Raw | ConvertFrom-Json
$config.DocumentVersion = [string]$doc.Document.DocumentVersion
$config.DocumentHash = $doc.Document.Hash
$configPath = Join-Path $PWD '.generated\stratops-reconciliation-targets.json'
if (Test-Path -LiteralPath $configPath) { throw 'Review the existing local config before replacing it.' }
$config | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $configPath -Encoding UTF8
~~~

## Preview and reconcile the December 7 journals

Run these commands from the workstation checkout that owns the original journals. Confirm the expected on-disk EC2 HEAD independently. If it differs, stop and review the new live revision and its ancestry before choosing an updated SHA. The preview uses the existing restricted SSM command to perform read-only checks and creates normal SSM command history. It leaves all local and EC2 release state intact.

~~~powershell
Set-Location 'C:\DX\warzone-recovery'
$configPath = '.\.generated\stratops-reconciliation-targets.json'
$live = '2107d357aa0a51f20663490aec090f518222bdef'
$attempted = '20261207T183300Z-3d9d9ba1'
$unpublished = '20261207T173248Z-62f327dd'
.\scripts\release-stratops.ps1 -Reconcile -ReleaseId $attempted -ExpectedCommit $live -ConfigFile $configPath -DryRun
.\scripts\release-stratops.ps1 -Reconcile -ReleaseId $unpublished -ExpectedCommit $live -ConfigFile $configPath -DryRun
# After both previews pass and reconciliation is approved:
.\scripts\release-stratops.ps1 -Reconcile -ReleaseId $attempted -ExpectedCommit $live -ConfigFile $configPath -Execute
.\scripts\release-stratops.ps1 -Reconcile -ReleaseId $unpublished -ExpectedCommit $live -ConfigFile $configPath -Execute
~~~

The attempted journal should report backend ID 20261207T183509Z-716b507b. Expect both workstation receipts and the linked backend receipt, with the original journals still incomplete. Keep the receipts and old backups. Never delete a receipt to re-enable rollback.

## Next approved release

After reconciliation, preview the backend release of 863be3c. This pinned backend-only lane checks the current workstation HEAD and GitHub branch tip and delivers only the exact committed remote revision. No local source, package archive, commit, or push participates. The EC2 runner requires clean source and a fast-forward. Execute only in the approved deployment window.

~~~powershell
$next = '863be3c04b566d224efa51d372d7d4288a06099f'
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $next -ConfigFile $configPath -DryRun
# Separately authorized deployment:
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $next -ConfigFile $configPath -Execute
~~~

Publish frontends from reviewed clean build inputs. Use the separate [Entry Gateway activation sequence](stratops-entry-gateway.md) when the release involves the controlled entry document. Reconciliation never publishes websites, restarts PM2, pulls code or restores service files.
