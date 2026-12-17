[CmdletBinding()]
param(
    [switch]$All,[switch]$App,[switch]$Marketing,[switch]$Backend,
    [switch]$RestartAPI,[switch]$RestartWorker,[string]$EnvPatchFile,
    [switch]$DryRun,[switch]$Execute,[switch]$Status,[switch]$Rollback,
    [string]$CommitMessage,[string]$ApprovedPathsFile,[switch]$LocalPackage,[switch]$Routine,
    [string]$ReleaseId,[switch]$Reconcile,[ValidatePattern('^[a-f0-9]{40}$')][string]$ExpectedCommit,
    [string]$ConfigFile=(Join-Path $PSScriptRoot 'release/targets.json')
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'release/Release.Common.ps1')
. (Join-Path $PSScriptRoot 'release/Release.Websites.ps1')
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$config=Get-Content -LiteralPath $ConfigFile -Raw | ConvertFrom-Json
if($Reconcile){
    if($ReleaseId -cnotmatch '^\d{8}T\d{6}Z-[a-f0-9]{8}$' -or !$ExpectedCommit -or
        [bool]$DryRun -eq [bool]$Execute -or $All -or $App -or $Marketing -or $Backend -or $Routine -or
        $Status -or $Rollback -or $RestartAPI -or $RestartWorker -or $EnvPatchFile -or $CommitMessage -or $ApprovedPathsFile -or $LocalPackage){
        throw 'Reconcile requires ReleaseId, ExpectedCommit and one of DryRun or Execute.'
    }
    . (Join-Path $PSScriptRoot 'release/Release.Recovery.ps1')
    Push-Location $root
    try { Invoke-LocalReleaseReconciliation $config (Join-Path $root '.generated/stratops-releases') $ReleaseId $ExpectedCommit -Apply:$Execute }
    finally { Pop-Location }
    return
}
if($ExpectedCommit -and ($Routine -or $Status -or $Rollback -or $RestartAPI -or $RestartWorker -or
    $EnvPatchFile -or $CommitMessage -or $ApprovedPathsFile -or $LocalPackage -or !($All -or $App -or $Marketing -or $Backend))){
    throw 'ExpectedCommit for publication requires a committed-source release without source overrides.'
}
if($Routine){
    . (Join-Path $PSScriptRoot 'release/Release.Workflow.ps1')
    Invoke-RoutineRelease -Root $root -Config $config -CommitMessage $CommitMessage
    return
}
if ($DryRun -and $Execute) { throw 'DryRun and Execute cannot be combined.' }
if ($All) { $App=$true; $Marketing=$true; $Backend=$true }
$publishing=($App -or $Marketing -or $Backend)
$pinnedBackendOnly=[bool]($ExpectedCommit -and $Backend -and !$App -and !$Marketing)
if (!$publishing -and ($CommitMessage -or $ApprovedPathsFile)) { throw 'Git approval/commit parameters require a source release.' }
if ($Rollback -and (!$ReleaseId -or $All -or $App -or $Marketing -or $Backend -or $EnvPatchFile -or $CommitMessage)) { throw 'Rollback takes only an explicit ReleaseId, config and Execute/DryRun.' }
if ($LocalPackage -and (!$Backend -or $All -or $CommitMessage)) { throw 'LocalPackage is an explicit backend-only alternative to Git publication.' }
if ($EnvPatchFile) {
    throw 'Automated environment updates remain disabled pending full PM2 snapshot compatibility. Use the separately authorized NOTAC-only setup.'
    if (!(Test-Path -LiteralPath $EnvPatchFile -PathType Leaf)) { throw 'Missing private patch file.' }
    if ((Resolve-Path -LiteralPath $EnvPatchFile).Path.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Keep the private environment patch outside the Git repository.' }
    # Parse without emitting any values. Reject maintenance toggles and process/global execution overrides.
    try { $patch=Get-Content -LiteralPath $EnvPatchFile -Raw | ConvertFrom-Json } catch { throw 'Invalid private patch JSON.' }
    foreach ($component in $patch.PSObject.Properties) {
        if ($component.Name -notin @('api','worker','frontend')) { throw 'Unknown environment component.' }
        foreach ($key in $component.Value.PSObject.Properties.Name) {
            if ($key -notmatch '^[A-Z][A-Z0-9_]{0,100}$' -or $key -match 'MAINTENANCE|CLEANUP|RETIRE|RETENTION|DESTRUCTIVE|DELETE|PURGE|NODE_OPTIONS|NODE_PATH|PATH|PM2|AWS_|NODE_ENV|PORT|CAPTURE|COMMAND|SCRIPT') { throw 'Protected environment key rejected.' }
        }
    }
}
if ($Status) {
    if ($Execute -or $publishing -or $EnvPatchFile -or $Rollback -or $RestartAPI -or $RestartWorker) {
        throw 'Status is a standalone read-only operation.'
    }
    Set-ReleaseValidationStage 'aws.account'
    Assert-ReleaseAccount $config
    foreach ($name in @('App','Marketing')) {
        $site = $config.$name
        Set-ReleaseValidationStage ('target.' + $name.ToLowerInvariant())
        Assert-SiteTarget $config $site @(Get-SiteBuildKeys $root $site -AssetsOnly) -CheckEntryGateway
        Write-Host "$($site.Domain): account/alias/public asset origins verified"
    }
    Set-ReleaseValidationStage 'ssm.status'
    $instances=Invoke-ReleaseAws $config @('ssm','describe-instance-information','--filters',"Key=InstanceIds,Values=$($config.InstanceId)",'--output','json') | ConvertFrom-Json
    if (@($instances.InstanceInformationList).Count -ne 1 -or $instances.InstanceInformationList[0].PingStatus -ne 'Online') {
        throw 'Expected SSM managed instance is not online.'
    }
    Write-Host 'Expected instance SSM agent is online.'
    return
}
Push-Location $root
$lock=$null; $inspectionFile=$null; $preparedPaths=$null
try {
    Set-ReleaseValidationStage 'git.source.inspect'
    $source=if($pinnedBackendOnly){
        # Only the remote Git commit can supply application bytes to this lane.
        [pscustomobject]@{head=(Invoke-ReleaseNative git @('rev-parse','HEAD'));branch=(Invoke-ReleaseNative git @('branch','--show-current'));changed=@();staged=@()}
    }else{Invoke-ReleaseNative node @('scripts/release/source-tools.cjs','inspect',$root)|ConvertFrom-Json}
    if($ExpectedCommit -and ($source.head -cne $ExpectedCommit -or @($source.changed).Count -or @($source.staged).Count)){
        throw 'Pinned publication requires the exact approved HEAD and a clean source worktree and index.'
    }
    $inspectionFile=[IO.Path]::GetTempFileName();Write-ReleaseJson $source $inspectionFile
    if($All -and $Execute -and $source.changed.Count -and !$ApprovedPathsFile -and !$CommitMessage){
        $candidate=Join-Path $root '.generated/stratops-release-review/candidate.json'
        if(!(Test-Path -LiteralPath $candidate)){throw 'Prepare and review a frozen release candidate before using the short -All -Execute command.'}
        $plan=Invoke-ReleaseNative node @('scripts/release/source-tools.cjs','verify-plan',$root,$candidate,$inspectionFile,(Resolve-Path -LiteralPath $ConfigFile).Path)|ConvertFrom-Json
        $CommitMessage=$plan.CommitMessage;$preparedPaths=[IO.Path]::GetTempFileName();Write-ReleaseJson @($plan.Paths) $preparedPaths;$ApprovedPathsFile=$preparedPaths
    }
    Write-Host "Branch: $($source.branch); local HEAD: $($source.head)"
    Write-Host 'Recent committed revisions (hashes only):'
    ((Invoke-ReleaseNative git @('log','-5','--format=%H')) -split '\r?\n')|ForEach-Object{Write-Host "  $_"}
    if($pinnedBackendOnly){Write-Host 'Pinned backend release uses only the approved remote Git commit.'}
    else{
        Write-Host 'Modified/uncommitted source (values are never printed):'
        $source.changed | ForEach-Object { Write-Host "  $_" }
    }
    Write-Host 'Cost notice: S3 LIST/GET/PUT and temporary private storage, EC2 CPU/disk/egress, and CloudFront invalidations can be billable. No new infrastructure is created. One invalidation path per changed website distribution; existing account-wide allowance is not assumed.'
    if (!$All -and !$App -and !$Marketing -and !$Backend -and !$RestartAPI -and !$RestartWorker -and !$EnvPatchFile -and !$Status -and !$Rollback) { throw 'Select All, App, Marketing, Backend, restart, environment, Status or Rollback.' }
    if (!$Execute -and !$Status) {
        Write-Host "PREVIEW ONLY: app=$App marketing=$Marketing backend=$Backend localPackage=$LocalPackage rollback=$Rollback"
        if ($App -or $Marketing) {
            Set-ReleaseValidationStage 'aws.account'
            Assert-ReleaseAccount $config
            foreach ($name in @('App','Marketing')) {
                if (!(Get-Variable -Name $name -ValueOnly)) { continue }
                $site = $config.$name
                Set-ReleaseValidationStage ('target.' + $name.ToLowerInvariant())
                Assert-SiteTarget $config $site @(Get-SiteBuildKeys $root $site) -CheckEntryGateway
                Write-Host "$($site.Domain): destinations verified for existing build output. Execute revalidates the new build."
            }
        }
        if($pinnedBackendOnly){
            $stateRoot=Join-Path $root '.generated/stratops-releases'
            if(Test-Path -LiteralPath (Join-Path $stateRoot '.lock')){
                $lock=[IO.File]::Open((Join-Path $stateRoot '.lock'),[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
            }
            Assert-IndependentWebsiteLane -StateRoot $stateRoot -ForRoutine
            Assert-WorkstationReleaseReady $stateRoot
            Write-Host 'Local commit and workstation release gate verified. Execute also checks the remote revision and EC2 health.'
        }else{
            Write-Host 'Execute will validate targets, build, back up, publish reviewed changes and verify health. Preview does not build, stage, commit, push, pull, send SSM commands, upload, invalidate or restart.'
        }
        if ($ApprovedPathsFile) { $null=Invoke-ReleaseNative node @('scripts/release/source-tools.cjs','approve',$root,(Resolve-Path -LiteralPath $ApprovedPathsFile).Path,$inspectionFile); Write-Host 'Explicit path approval passed.' }
        return
    }
    Set-ReleaseValidationStage 'aws.account'
    Assert-ReleaseAccount $config
    $stateRoot=Join-Path $root '.generated/stratops-releases'
    New-Item -ItemType Directory -Path $stateRoot -Force | Out-Null
    $lock=[IO.File]::Open((Join-Path $stateRoot '.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    Set-ReleaseValidationStage 'routine.website-lane'
    Assert-IndependentWebsiteLane -StateRoot $stateRoot -ForRoutine -ForRollback:$Rollback
    if ($Rollback) {
        if ($ReleaseId -notmatch '^\d{8}T\d{6}Z-[a-f0-9]{8}$') { throw 'Invalid ReleaseId.' }
        $journalPath=Join-Path $stateRoot "$ReleaseId/release.json"
        $journal=Get-Content -LiteralPath $journalPath -Raw | ConvertFrom-Json
        if(Read-ReleaseReconciliation $journalPath $journal){throw 'A reconciled release cannot be rolled back through this journal.'}
        if ($journal.Account -ne $config.ExpectedAccountId -or $journal.Instance -ne $config.InstanceId) { throw 'Rollback target differs from saved release.' }
        if ((Get-Content (Join-Path $stateRoot 'latest.txt') -Raw).Trim() -ne $ReleaseId) { throw 'Only the latest attempted release can be rolled back; prevent clobbering a newer release.' }
        # Validate all website restore candidates before writing any of them.
        foreach($entry in @($journal.Sites)){
            $site=$config.($entry.Name);Assert-SiteTarget $config $site @($entry.Plan.Key)
            foreach($file in @($entry.Plan|Where-Object Uploaded)){
                $current=Join-Path $stateRoot 'rollback-current.tmp'
                try{$null=Invoke-ReleaseAws $config @('s3api','get-object','--bucket',$site.Bucket,'--key',$file.Key,'--expected-bucket-owner',$config.ExpectedAccountId,$current,'--output','json');$sha=(Get-FileHash -LiteralPath $current).Hash
                    if($sha -ne $file.SHA256 -and (!$file.Backup -or $sha -ne (Get-FileHash -LiteralPath $file.Backup).Hash)){throw 'Website changed after release; rollback must not overwrite it.'}
                }finally{if(Test-Path -LiteralPath $current){Remove-Item -LiteralPath $current -Force}}
            }
        }
        foreach ($entry in @($journal.Sites)) {
            $site=$config.($entry.Name); Assert-SiteTarget $config $site @($entry.Plan.Key)
            foreach ($file in @($entry.Plan | Where-Object Uploaded | Sort-Object @{Expression={$_.Key -match '\.html$'}},Key)) {
                if (!$file.Backup) { continue } # Retain newly added keys; never delete current/old assets.
                $meta=$file.PriorMetadata
                $restore=@('s3','cp',$file.Backup,"s3://$($site.Bucket)/$($file.Key)",'--content-type',$meta.ContentType,'--cache-control',$(if($meta.PSObject.Properties['CacheControl']){$meta.CacheControl}else{'no-cache'}),'--only-show-errors')
                foreach($header in @(@('ContentEncoding','--content-encoding'),@('ContentLanguage','--content-language'),@('ContentDisposition','--content-disposition'),@('Expires','--expires'),@('WebsiteRedirectLocation','--website-redirect'))){if($meta.PSObject.Properties[$header[0]] -and $meta.($header[0])){$restore+=@($header[1],[string]$meta.($header[0]))}}
                $metadataFile=$null
                try{if($meta.PSObject.Properties['Metadata'] -and @($meta.Metadata.PSObject.Properties).Count){$metadataFile=[IO.Path]::GetTempFileName();Write-ReleaseJson $meta.Metadata $metadataFile;$restore+=@('--metadata',('file://'+$metadataFile))};$null=Invoke-ReleaseAws $config $restore}finally{if($metadataFile){Remove-Item -LiteralPath $metadataFile -Force}}
            }
            if (@($entry.Plan | Where-Object Uploaded).Count) { $id=Invoke-ReleaseAws $config @('cloudfront','create-invalidation','--distribution-id',$site.Distribution,'--paths','/*','--query','Invalidation.Id','--output','text'); $null=Invoke-ReleaseAws $config @('cloudfront','wait','invalidation-completed','--distribution-id',$site.Distribution,'--id',$id) }
        }
        if ($journal.BackendAttempted) { $null=Invoke-ControlledBackend $config 'Rollback' (Get-JournalBackendId $journal) $journal.Commit 'none' }
        $journal.Complete=$true;Write-ReleaseJson $journal $journalPath
        Write-Host 'Rollback restored retained prior objects/files. New asset keys and Git history are retained; run health checks before resuming releases.'; return
    }
    if ($publishing -and ($source.branch -ne $config.Branch -or $config.GitUrl -eq 'REQUIRED' -or (Invoke-ReleaseNative git @('remote','get-url',$config.GitRemote)) -cne $config.GitUrl -or $config.GitUrl -notmatch '^(https://github\.com/[^/@]+/[^/@]+(?:\.git)?|git@github\.com:[^/]+/[^/]+(?:\.git)?)$')) { throw 'Configure/pin the existing GitHub URL and intended branch before execution.' }
    if($ExpectedCommit){
        $remote=Invoke-ReleaseNative git @('ls-remote',$config.GitRemote,"refs/heads/$($config.Branch)")
        if(($remote -split '\s+')[0] -cne $ExpectedCommit){throw 'Remote tip differs from the approved commit.'}
    }
    if ($publishing -and $source.staged.Count) { throw 'Existing staged changes must be reviewed separately.' }
    if ($CommitMessage -and (!$ApprovedPathsFile -or !$source.changed.Count)) { throw 'CommitMessage requires a reviewed nonempty local change set.' }
    if ($publishing -and $source.changed.Count -and (!$ApprovedPathsFile -or (!$LocalPackage -and !$CommitMessage))) { throw 'Uncommitted source requires ApprovedPathsFile and CommitMessage (or backend-only LocalPackage).' }
    $approved=@()
    if ($ApprovedPathsFile) { $parsedApproval=Invoke-ReleaseNative node @('scripts/release/source-tools.cjs','approve',$root,(Resolve-Path -LiteralPath $ApprovedPathsFile).Path,$inspectionFile) | ConvertFrom-Json; $approved=@($parsedApproval) }
    if ($LocalPackage -and !$approved.Count) { throw 'LocalPackage requires explicit approved paths.' }
    # Never create a paid transfer location automatically or send secret values in SSM parameters.
    if ($LocalPackage -or $EnvPatchFile) {
        Assert-PrivateArtifacts $config
        if ($EnvPatchFile -and (!$config.RecipientCertificate -or !(Test-Path -LiteralPath $config.RecipientCertificate))) { throw 'Install the server CMS certificate and configure its public certificate before environment updates.' }
    }
    $latest=Join-Path $stateRoot 'latest.txt'
    Assert-WorkstationReleaseReady $stateRoot
    $ReleaseId=(Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')+'-'+[guid]::NewGuid().ToString('N').Substring(0,8)
    $releaseDir=Join-Path $stateRoot $ReleaseId; New-Item -ItemType Directory -Path $releaseDir | Out-Null
    $journalPath=Join-Path $releaseDir 'release.json'
    $requestedSites=@(foreach($name in @('App','Marketing')){if(Get-Variable -Name $name -ValueOnly){$name}})
    $journal=[pscustomobject]@{Id=$ReleaseId;Account=$config.ExpectedAccountId;Instance=$config.InstanceId;Commit=$source.head;SourceHead=$source.head
        Sites=@();RequestedSites=$requestedSites;BackendAttempted=$false;BackendReleaseId=$null;BackendAction=$null;BackendVerified=$false;Complete=$false}
    Save-ReleaseJournal $journal $journalPath
    if(!$pinnedBackendOnly){[IO.File]::WriteAllText($latest,$ReleaseId)}
    if ($App -or $Marketing -or $All) {
        $null=Invoke-ReleaseNative npm @('run','build')
        if ($App) { & (Join-Path $root 'scripts/deploy-production.ps1') -SkipBuild -ValidateOnly; if (!$?) { throw 'App integrity validation failed.' } }
        if ($Marketing) { $null=Invoke-ReleaseNative node @('scripts/verify-marketing-build.cjs','--marketing-only') }
    }
    # Verify every website destination before Git push or any server-side mutation.
    foreach ($name in @('App','Marketing')) {
        if (!(Get-Variable -Name $name -ValueOnly)) { continue }
        $site = $config.$name
        Set-ReleaseValidationStage ('target.' + $name.ToLowerInvariant())
        Assert-SiteTarget $config $site @(Get-SiteBuildKeys $root $site) -CheckEntryGateway
    }
    # Production preflight must pass before committing or publishing the reviewed release.
    $preflight=$null
    if($Backend -or $RestartAPI -or $RestartWorker){
        $preflight=Invoke-ControlledBackend $config 'Preflight' $ReleaseId $source.head 'none'
        if($pinnedBackendOnly -and (!$preflight -or $preflight.ok -ne $true -or
            $preflight.commit -cnotmatch '^[0-9a-f]{40}$' -or $preflight.processes -cne 'verified')){
            throw 'Pinned backend preflight did not confirm a healthy EC2 revision.'
        }
        if($preflight.PSObject.Properties['notam'] -and $preflight.notam.level -eq 'warning'){Write-Host ('Optional NOTAM preflight warning: '+$preflight.notam.code)}
    }
    foreach ($file in $approved) { if ((Get-FileHash -LiteralPath (Join-Path $root $file.path)).Hash.ToLowerInvariant() -ne $file.sha256) { throw 'Approved source changed during validation.' } }
    if($ExpectedCommit){
        $verifiedSource=if($pinnedBackendOnly){
            [pscustomobject]@{head=(Invoke-ReleaseNative git @('rev-parse','HEAD'));changed=@();staged=@()}
        }else{Invoke-ReleaseNative node @('scripts/release/source-tools.cjs','inspect',$root)|ConvertFrom-Json}
        $remote=Invoke-ReleaseNative git @('ls-remote',$config.GitRemote,"refs/heads/$($config.Branch)")
        if($verifiedSource.head -cne $ExpectedCommit -or @($verifiedSource.changed).Count -or @($verifiedSource.staged).Count -or
            ($remote -split '\s+')[0] -cne $ExpectedCommit){throw 'Pinned source or remote tip differs from the approved commit.'}
        # A failed read-only preflight remains in history without replacing the release gate.
        if($pinnedBackendOnly){[IO.File]::WriteAllText($latest,$ReleaseId)}
    } elseif (!$LocalPackage -and $publishing) {
        if ($approved.Count) {
            $null=Invoke-ReleaseNative git (@('add','--')+@($approved.path))
            $staged=@((Invoke-ReleaseNative git @('diff','--cached','--name-only')) -split '\r?\n'|Where-Object{$_})
            if(@($staged|Where-Object{$_ -notin $approved.path}).Count){throw 'Unexpected staged paths; stop before commit.'}
            $messageFile=[IO.Path]::GetTempFileName()
            try{[IO.File]::WriteAllText($messageFile,$CommitMessage,(New-Object Text.UTF8Encoding $false));$null=Invoke-ReleaseNative git @('commit','--file',$messageFile)}finally{Remove-Item -LiteralPath $messageFile -Force}
            if(Invoke-ReleaseNative git (@('diff','--name-only','HEAD','--')+@($approved.path))){throw 'Source changed during commit; stop before push.'}
        }
        $journal.Commit=Invoke-ReleaseNative git @('rev-parse','HEAD'); Write-ReleaseJson $journal $journalPath
        $null=Invoke-ReleaseNative git @('push',$config.GitRemote,"HEAD:refs/heads/$($config.Branch)")
        $remote=Invoke-ReleaseNative git @('ls-remote',$config.GitRemote,"refs/heads/$($config.Branch)")
        if (($remote -split '\s+')[0] -ne $journal.Commit) { throw 'GitHub release hash mismatch.' }
    }
    $services=@(); if($RestartAPI){$services+='warzone-api'}; if($RestartWorker){$services+='warzone-worker'}
    if ($EnvPatchFile) { foreach($p in $patch.PSObject.Properties.Name){$services+=@{api='warzone-api';worker='warzone-worker';frontend='warzone-frontend'}[$p]} }
    $services=@($services | Sort-Object -Unique); $serviceText=if($services.Count){$services -join ','}else{'none'}
    $artifactHash='none'; $artifactKey=$null
    if ($LocalPackage -or $EnvPatchFile) {
        $stage=Join-Path $releaseDir 'artifact'; New-Item -ItemType Directory -Path $stage | Out-Null
        $manifest=@{ReleaseId=$ReleaseId;Commit=$journal.Commit;Files=@();Env=$false}
        if ($LocalPackage) {
            $paths=@($approved.path); $list=Join-Path $releaseDir 'package-paths.json'; Write-ReleaseJson $paths $list
            $parsedFiles=Invoke-ReleaseNative node @('scripts/release/source-tools.cjs','package',$root,$list) | ConvertFrom-Json;$manifest.Files=@($parsedFiles)
            foreach($f in $manifest.Files){$to=Join-Path $stage ('files/'+$f.path);New-Item -ItemType Directory -Path (Split-Path $to) -Force|Out-Null;Copy-Item -LiteralPath (Join-Path $root $f.path) -Destination $to}
        }
        if ($EnvPatchFile) { Protect-CmsMessage -To $config.RecipientCertificate -Content ([IO.File]::ReadAllText((Resolve-Path -LiteralPath $EnvPatchFile).Path)) -OutFile (Join-Path $stage 'env.cms'); $manifest.Env=$true }
        Write-ReleaseJson $manifest (Join-Path $stage 'manifest.json')
        $zip=Join-Path $releaseDir 'artifact.zip'; Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip
        $artifactHash=(Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant(); $artifactKey=$config.PrivateArtifactPrefix+$ReleaseId+'/artifact.zip'
        $null=Invoke-ReleaseAws $config @('s3api','put-object','--bucket',$config.PrivateArtifactBucket,'--key',$artifactKey,'--body',$zip,'--server-side-encryption','AES256','--expected-bucket-owner',$config.ExpectedAccountId)
    }
    # Check remote process/working-tree baseline before any pull/apply. A failed preflight changes no code.
    if ($Backend -or $services.Count -or $EnvPatchFile) {
        if(!$preflight){$preflight=Invoke-ControlledBackend $config 'Preflight' $ReleaseId $journal.Commit $serviceText}
        $action=if($LocalPackage){'Package'}elseif($Backend){'Deploy'}elseif($EnvPatchFile){'Environment'}else{'Restart'}
        $expectedBackendCommit=if($action -eq 'Deploy'){$journal.Commit}else{$preflight.commit}
        Invoke-RecordedBackendRelease $config $journal $journalPath $action $serviceText $artifactHash $expectedBackendCommit
    }
    foreach ($name in @('App','Marketing')) {
        if (!(Get-Variable -Name $name -ValueOnly)) { continue }
        $site=$config.$name; $directory=(Resolve-Path -LiteralPath (Join-Path $root $site.BuildDirectory)).Path
        Assert-SiteTarget $config $site @(Get-SiteBuildKeys $root $site) -CheckEntryGateway
        $plan=@(Get-SitePlan $config $site $directory (Join-Path $releaseDir "$name-backup"))
        $journal.Sites+=@([pscustomobject]@{Name=$name;Plan=$plan}); Write-ReleaseJson $journal $journalPath
        Write-Host "$name : $($plan.Count) changed/new files; old hashes/releases retained."
        Publish-SitePlan $config $site $plan $journalPath $journal
        $response=Invoke-WebRequest -UseBasicParsing -Uri "https://$($site.Domain)/" -TimeoutSec 30
        if ($response.StatusCode -ne 200 -or $response.Headers['Content-Type'] -notmatch 'text/html') { throw 'Website homepage health failed.' }
        if($response.Content -cne [IO.File]::ReadAllText((Join-Path $directory 'pages/index.html'))){throw 'Live homepage does not match the intended release HTML.'}
        if($name -eq 'Marketing'){foreach($page in @('capabilities','intelligence','contact')){$live=Invoke-WebRequest -UseBasicParsing -Uri "https://$($site.Domain)/$page/" -TimeoutSec 30;if($live.StatusCode -ne 200 -or $live.Content -cne [IO.File]::ReadAllText((Join-Path $directory "pages/$page.html"))){throw 'Marketing clean URL does not match release.'}}}
    }
    Assert-PublicReleaseApi
    $notam=Get-OptionalNotamHealth -Uri 'https://api.battlespacex.com/notices?minLat=11&maxLat=43&minLon=23&maxLon=65&limit=1&military=all&status=live' -IntegrationRequired:($App -or $Backend)
    $journal|Add-Member -NotePropertyName Notam -NotePropertyValue $notam -Force
    if($notam.level -eq 'warning'){Write-Host ('Optional NOTAM warning: '+$notam.code+'; HTTP '+$notam.http)}
    if ($artifactKey) { $null=Invoke-ReleaseAws $config @('s3api','delete-object','--bucket',$config.PrivateArtifactBucket,'--key',$artifactKey,'--expected-bucket-owner',$config.ExpectedAccountId) }
    $journal.Complete=$true;Save-ReleaseJournal $journal $journalPath
    # Keep only bounded, completed local rollback snapshots. Never delete build outputs or arbitrary paths.
    try {
        $old=@(Get-ChildItem -LiteralPath $stateRoot -Directory | Where-Object Name -match '^\d{8}T\d{6}Z-[a-f0-9]{8}$' | Sort-Object Name -Descending | Select-Object -Skip ([Math]::Max(2,[int]$config.KeepReleases)))
        foreach($dir in $old){$saved=Join-Path $dir.FullName 'release.json';if((Test-Path -LiteralPath $saved) -and (Get-Content -LiteralPath $saved -Raw|ConvertFrom-Json).Complete){$absolute=[IO.Path]::GetFullPath($dir.FullName);if(!$absolute.StartsWith($stateRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Unsafe backup prune path.'};Remove-Item -LiteralPath $absolute -Recurse -Force}}
    }catch{Write-Warning 'Completed workstation release retained. Backup pruning did not finish.'}
    Write-Host "Release $ReleaseId completed. Commit $($journal.Commit). Functional browser checks still required."
} finally { if($preparedPaths -and (Test-Path -LiteralPath $preparedPaths)){Remove-Item -LiteralPath $preparedPaths -Force};if($inspectionFile -and (Test-Path -LiteralPath $inspectionFile)){Remove-Item -LiteralPath $inspectionFile -Force};if($lock){$lock.Dispose()};Pop-Location }
