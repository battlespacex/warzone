[CmdletBinding()]
param([switch]$Execute)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location $root
. .\scripts\release\Release.Common.ps1
. .\scripts\release\Release.Workflow.ps1
. .\scripts\release\Release.Websites.ps1
$config=Get-Content scripts/release/targets.json -Raw | ConvertFrom-Json
Assert-RoutineTargets $config $root
$state=Join-Path $root '.generated/stratops-releases'
$lane=Join-Path $state 'website-only'
$commit=(git rev-parse HEAD)
if ($LASTEXITCODE -or (git rev-parse origin/main) -cne $commit -or @(git diff --name-only HEAD -- dev apps/shared webpack.marketing.config.cjs package-lock.json).Count -or
    @(git ls-files --others --exclude-standard -- dev/marketing/ dev/partials/ dev/assets/).Count) { throw 'Marketing inputs differ from the committed source.' }
$lock=[IO.File]::Open((Join-Path $state '.lock'),[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
try {
    Assert-ReleaseAccount $config
    Assert-WorkstationReleaseReady $state
    $primary=Read-WebsiteReleasePointer $state
    $previous=Read-WebsiteReleasePointer $lane
    if (!$primary -or !$primary.Complete -or !$primary.BackendVerified) { throw 'Verified backend journal required.' }
    $approved=Get-Content .generated/final-45db9a1/publication-audit.json -Raw|ConvertFrom-Json
    node scripts/check-stratops-public-entry.cjs entry $approved.privateEntry.sha256
    if ($LASTEXITCODE) { throw 'Entry must work before another marketing publication.' }
    node scripts/check-stratops-public-entry.cjs newsletter
    if ($LASTEXITCODE) { throw 'Newsletter readiness must pass before publication.' }

    $flag='Checking newsletter availability'
    $bundle=@(Get-ChildItem -LiteralPath public-site/assets -Filter 'site.*.js' -File)
    if ($bundle.Count -ne 1 -or !([IO.File]::ReadAllText($bundle[0].FullName).Contains($flag))) {
        throw 'Run the newsletter-enabled marketing-only build first.'
    }
    if ($previous -and !$previous.Complete) {
        if (!$previous.PSObject.Properties['Kind'] -or $previous.Kind -cne 'NewsletterMarketing' -or
            $previous.Commit -cne $commit -or $previous.PrimaryReleaseId -cne $primary.Id -or
            ($previous.PSObject.Properties['RollbackStarted'] -and $previous.RollbackStarted)) { throw 'Earlier publication requires reconciliation.' }
        $journal=$previous
        $dir=Join-Path $lane $journal.Id
        $snapshot=Join-Path $dir 'snapshot'
        Assert-WebsiteSnapshot $snapshot @('Marketing') $config $journal.OutputFiles
    } else {
        $manifest=@(Get-WebsiteSnapshotManifest $root @('Marketing') $config)
        $keys=@($manifest|ForEach-Object { $_.Path.Substring('public-site/'.Length) })
        Assert-SiteTarget $config $config.App @() -CheckEntryGateway
        Assert-SiteTarget $config $config.Marketing $keys -CheckPublicationPolicy
        if (!$Execute) { Write-Host 'Entry, newsletter, and marketing target checks passed. Preview only.'; return }
        if ((Read-Host 'Type PUBLISH-NEWSLETTER after accepting the controlled mailbox smoke test') -cne 'PUBLISH-NEWSLETTER') { throw 'Publication not approved.' }
        $id=[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')+'-'+[guid]::NewGuid().ToString('N').Substring(0,8)
        $dir=Join-Path $lane $id
        $snapshot=Join-Path $dir 'snapshot'
        New-Item -ItemType Directory -Path $snapshot -Force|Out-Null
        Copy-Item -LiteralPath public-site -Destination $snapshot -Recurse
        Assert-WebsiteSnapshot $snapshot @('Marketing') $config $manifest
        $plan=@(Get-SitePlan $config $config.Marketing (Join-Path $snapshot 'public-site') (Join-Path $dir 'Marketing-backup'))
        foreach ($item in $plan) {
            Set-RoutineField $item 'PriorSHA256' $(if ($item.Backup) { (Get-FileHash -LiteralPath $item.Backup).Hash } else { '' })
        }
        $journal=[pscustomobject]@{Kind='NewsletterMarketing';Id=$id;Commit=$commit;Account=$config.ExpectedAccountId;Instance=$config.InstanceId;PrimaryReleaseId=$primary.Id;PrimarySiteCount=@($primary.Sites).Count;Scope=@('Marketing');OutputFiles=$manifest;Sites=@([pscustomobject]@{Name='Marketing';Plan=$plan});BackendAttempted=$false;BlockedRoutineReleaseId='';Complete=$false}
        Save-ReleaseJournal $journal (Join-Path $dir 'release.json')
        [IO.File]::WriteAllText((Join-Path $lane 'latest.txt'),$id)
    }
    $entry=$journal.Sites[0]
    if (!$Execute) { $entry.Plan | Select-Object Key,ContentType,CacheControl; return }
    Assert-WebsiteBackups $entry
    Resume-RoutineSite $config $entry (Join-Path $snapshot 'public-site') (Join-Path $dir 'release.json') $journal
    $journal.Complete=$true
    Save-ReleaseJournal $journal (Join-Path $dir 'release.json')
} finally { $lock.Dispose() }
