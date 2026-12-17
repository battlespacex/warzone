# Install under C:\ProgramData\StratOpsDeploy, not in the deployable Git worktree.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][ValidateSet('Preflight','Deploy','Package','Environment','Restart','Rollback','ReconcileStatus','ReconcilePreview','Reconcile')][string]$Action,
    [Parameter(Mandatory=$true)][ValidatePattern('^\d{8}T\d{6}Z-[a-f0-9]{8}$')][string]$ReleaseId,
    [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{40}$')][string]$Commit,
    [ValidatePattern('^(none|warzone-api|warzone-worker|warzone-frontend)(,(warzone-api|warzone-worker|warzone-frontend))*$')][string]$Services='none',
    [ValidatePattern('^(none|[a-f0-9]{64})$')][string]$ArtifactHash='none'
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$commonLoaded=$false;$locationPushed=$false;$lock=$null
try {
. (Join-Path $PSScriptRoot 'Release.Common.ps1')
$commonLoaded=$true
Set-ReleaseValidationStage 'config.read'
$configPath=Join-Path $PSScriptRoot 'config.json'
$config=Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$repo=$config.Repository
Set-ReleaseValidationStage 'config.paths'
if ($repo -cne 'C:\websites\warzone-worker\warzone' -or $config.BackupRoot -cne 'C:\ProgramData\StratOpsDeploy\releases') { throw 'Protected destination mismatch.' }
if($Action -eq 'Environment'){throw 'Automated environment updates remain disabled pending full PM2 snapshot compatibility.'}
$reconciling=$Action -in @('ReconcileStatus','ReconcilePreview','Reconcile')
if($reconciling){
    if($Services -ne 'none' -or ($Action -ne 'Reconcile' -and $ArtifactHash -ne 'none') -or
        ($Action -eq 'Reconcile' -and $ArtifactHash -eq 'none')){throw 'Invalid recovery arguments.'}
    $env:GIT_OPTIONAL_LOCKS='0'
}
$env:PM2_HOME='C:\pm2'
$pm2='C:\Users\Administrator\AppData\Roaming\npm\pm2.cmd'
$selected=@($Services -split ',' | Where-Object {$_ -ne 'none'} | Sort-Object -Unique)
$lock=$null; $processSnapshot=$null
function Get-VerifiedProcesses {
    param([switch]$AllowUnhealthy)
    # PM2 CLI must never be called without the existing daemon: it otherwise auto-spawns one.
    Set-ReleaseValidationStage 'pm2.daemon.pid'
    $pidFile=Join-Path $env:PM2_HOME 'pm2.pid'
    if (!(Test-Path -LiteralPath $pidFile)) { throw 'Existing PM2 daemon PID missing.' }
    $daemon=Get-Process -Id ([int](Get-Content -LiteralPath $pidFile -Raw)) -ErrorAction Stop
    Set-ReleaseValidationStage 'pm2.daemon.identity'
    $cim=Get-CimInstance Win32_Process -Filter "ProcessId=$($daemon.Id)"
    $validDaemon = $cim.CommandLine -match '(?i)pm2.*Daemon\.js'
    $validWindowsService = $cim.CommandLine -match '(?i)pm2-windows-service\\src\\service\.js'
    if ((!$validDaemon -and !$validWindowsService) -or $daemon.ProcessName -ne 'node') {
        throw 'Existing PID is not the PM2 daemon.'
    }
    Set-ReleaseValidationStage 'pm2.daemon.owner'
    $owner=Invoke-CimMethod -InputObject $cim -MethodName GetOwner
    if ($owner.User -ne 'SYSTEM') { throw 'PM2 daemon owner mismatch.' }
    Set-ReleaseValidationStage 'pm2.list.native'
    $json=Invoke-ReleaseNative $pm2 @('jlist')
    Set-ReleaseValidationStage 'pm2.list.json'
    $cleanJson = $json | & 'C:\Program Files\nodejs\node.exe' -e "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{try{const a=JSON.parse(s);if(!Array.isArray(a))throw Error();console.log(JSON.stringify(a.map(p=>({name:p.name,pid:p.pid,pm2_env:{status:p.pm2_env.status,NODE_ENV:p.pm2_env.NODE_ENV,pm_cwd:p.pm2_env.pm_cwd}}))))}catch(e){process.exit(1)}})" 2>$null
    if ($LASTEXITCODE -ne 0 -or !$cleanJson) {
        throw 'PM2 JSON parsing failed.'
    }

    $rows = $cleanJson | ConvertFrom-Json
    foreach ($name in @('warzone-api','warzone-worker','warzone-frontend')) {
        Set-ReleaseValidationStage "pm2.process.$name.unique"
        $p=@($rows | Where-Object name -eq $name)
        if($p.Count -ne 1){throw 'Expected process is not unique.'}
        Set-ReleaseValidationStage "pm2.process.$name.status"
        if(!$AllowUnhealthy -and $p[0].pm2_env.status -ne 'online'){throw 'Process is not online.'}
        Set-ReleaseValidationStage "pm2.process.$name.environment"
        if($p[0].pm2_env.NODE_ENV -ne 'production'){throw 'Production environment requirement failed.'}
        Set-ReleaseValidationStage "pm2.process.$name.directory"
        $expected=if($name -eq 'warzone-frontend'){$repo}elseif($name -eq 'warzone-api'){Join-Path $repo 'apps/api'}else{Join-Path $repo 'apps/worker'}
        if([IO.Path]::GetFullPath($p[0].pm2_env.pm_cwd).TrimEnd('\') -ine $expected) { throw 'Existing process cwd differs from the protected target.' }
    }
    return @($rows | Where-Object { $_.name -in @("warzone-api","warzone-worker","warzone-frontend") })
}
function Assert-ServerHealth {
    Set-ReleaseValidationStage 'api.endpoint.hosts'
    $uri=[uri]$config.ApiHealthUrl; $noticeUri=[uri]$config.ApiNoticeUrl
    if($uri.Host -ne '127.0.0.1' -or $noticeUri.Host -ne '127.0.0.1') { throw 'Health checks must use the verified local API listener.' }
    Set-ReleaseValidationStage 'api.health'
    $ready=$false
    for($attempt=0;$attempt -lt 15;$attempt++){
        try{if((Invoke-RestMethod -Uri $uri -TimeoutSec 3).ok){$ready=$true;break}}catch{}
        Start-Sleep -Seconds 2
    }
    if(!$ready){throw 'Local API did not become healthy within the bounded startup wait.'}
    return Get-OptionalNotamHealth -Uri $noticeUri.AbsoluteUri -IntegrationRequired
}
function Save-ServerFile {
    param($Journal,[string]$Relative,[string]$ReleaseDirectory)
    if($Relative -notin @('apps/api/.env.production','apps/worker/.env.production','.env.production')){Assert-ReleasePath $Relative}
    $target=Join-Path $repo $Relative
    if(@($Journal.Files|Where-Object Path -eq $Relative).Count){return}
    $exists=Test-Path -LiteralPath $target -PathType Leaf
    $backup=Join-Path $ReleaseDirectory ('backup/'+$Relative)
    if($exists){New-Item -ItemType Directory -Path (Split-Path $backup) -Force|Out-Null;Copy-Item -LiteralPath $target -Destination $backup}
    $Journal.Files+=@([pscustomobject]@{Path=$Relative;Existed=$exists;Backup=$backup;Before=$(if($exists){(Get-FileHash -LiteralPath $target).Hash}else{''});After='pending'})
}
function Get-PendingNotacServices {
    Set-ReleaseValidationStage 'notac.activation.marker'
    $marker=Join-Path $PSScriptRoot 'pending-notac-activation.json'
    if(!(Test-Path -LiteralPath $marker)){return @()}
    $pending=Get-Content -LiteralPath $marker -Raw|ConvertFrom-Json
    $services=@()
    foreach($file in $pending.files){
        if($file.component -notin @('api','worker') -or $file.target -ine (Join-Path $repo ('apps/'+$file.component+'/.env.production')) -or (Get-FileHash -LiteralPath $file.target).Hash.ToLowerInvariant() -ne $file.after){throw 'Pending NOTAC activation differs from reviewed setup.'}
        $services+=@('warzone-'+$file.component)
    }
    return @($services|Sort-Object -Unique)
}
function Assert-RecoveryLiveState($Processes,[string]$Head) {
    $null=Assert-ServerHealth
    $after=Get-VerifiedProcesses
    Set-ReleaseValidationStage 'reconcile.backend.stability'
    if(@($Processes).Count -ne @($after).Count){throw 'PM2 process set changed during verification.'}
    foreach($p in $Processes){
        $match=@($after|Where-Object {$_.name -eq $p.name -and $_.pid -eq $p.pid})
        if($p.pid -le 0 -or $p.pm2_env.status -ne 'online' -or $match.Count -ne 1 -or
            $match[0].pm2_env.status -ne 'online'){throw 'PM2 health or PID changed during recovery.'}
        $null=Get-Process -Id $p.pid -ErrorAction Stop
    }
    if((Invoke-ReleaseNative git @('rev-parse','HEAD')) -cne $Head){throw 'Backend revision changed during verification.'}
    $null=Get-ServerSourceState
}
function Invoke-BackendReconciliation($Processes,[string]$Head) {
    Set-ReleaseValidationStage 'reconcile.backend.journal'
    $directory=Join-Path $config.BackupRoot $ReleaseId
    $path=Join-Path $directory 'release.json'
    $journal=Get-Content -LiteralPath $path -Raw|ConvertFrom-Json
    $hash=(Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant()
    if($journal.Id -cne $ReleaseId -or $journal.Complete -isnot [bool] -or
        ($journal.PSObject.Properties['Action'] -and $journal.Action -notin @('Deploy','Restart')) -or
        (Test-Path -LiteralPath (Join-Path $directory 'artifact.zip')) -or
        (Test-Path -LiteralPath (Join-Path $directory 'artifact'))){throw 'Recovery requires a matching Git backend release journal.'}
    $completed=$journal.Complete -eq $true
    if($completed -and ($Action -ne 'ReconcilePreview' -or
        ($journal.PSObject.Properties['Action'] -and $journal.Action -cne 'Deploy') -or
        ($journal.PSObject.Properties['Completion'] -and $journal.Completion -cne 'applied'))){
        throw 'Recovery can only inspect a successfully applied Git deployment.'
    }
    $savedProof=Read-ReleaseReconciliation $path $journal
    $latest=(Get-Content -LiteralPath (Join-Path $config.BackupRoot 'latest.txt') -Raw).Trim()
    if($latest -cne $ReleaseId -and (!$savedProof -or $latest -cnotmatch '^\d{8}T\d{6}Z-[a-f0-9]{8}$' -or
        [string]::CompareOrdinal($latest,$ReleaseId) -le 0)){throw 'The backend release is no longer the pending journal.'}
    # Reconcile uses the fixed SHA-256 parameter for the previewed journal, without an artifact transfer.
    if($Action -eq 'Reconcile' -and $ArtifactHash -cne $hash){throw 'The reviewed backend journal has changed.'}
    Set-ReleaseValidationStage 'reconcile.backend.ancestry'
    if($Commit -cne $Head){throw 'The current EC2 commit differs from the reviewed commit.'}
    if($journal.CommitBefore -cne $journal.CommitAfter){Assert-ReleaseSupersession $journal.CommitBefore $journal.CommitAfter}
    if($completed){
        if($latest -cne $ReleaseId -or $journal.CommitAfter -cne $Head){
            throw 'The completed journal is not the active deployment at the reviewed commit.'
        }
    }else{
        Assert-ReleaseSupersession $journal.CommitAfter $Head
    }
    if($savedProof -and ($savedProof.Disposition -cne 'superseded-backend' -or $savedProof.VerifiedCommit -cne $Head)){
        throw 'The existing reconciliation uses different evidence.'
    }
    Set-ReleaseValidationStage 'reconcile.backend.backups'
    $legacyChangedExistingFile=$false
    foreach($file in $journal.Files){
        Assert-ReleasePath $file.Path
        $backup=Join-Path $directory ('backup/'+$file.Path)
        if([IO.Path]::GetFullPath($file.Backup) -ine [IO.Path]::GetFullPath($backup)){
            throw 'Backup path differs from the retained release.'
        }
        if($file.Existed -and ((Get-Item -LiteralPath $backup).Attributes -band [IO.FileAttributes]::ReparsePoint -or
            (Get-FileHash -LiteralPath $backup).Hash -ine $file.Before)){throw 'A retained backup failed validation.'}
        if($completed){
            $target=Get-Item -LiteralPath (Join-Path $repo $file.Path)
            if($file.After -notmatch '^[a-f0-9]{64}$' -or $target.PSIsContainer -or
                $target.Attributes -band [IO.FileAttributes]::ReparsePoint -or
                (Get-FileHash -LiteralPath $target.FullName).Hash -ine $file.After){
                throw 'Runtime file differs from the completed backend journal.'
            }
            if($file.Existed -and $file.After -ine $file.Before){$legacyChangedExistingFile=$true}
        }
    }
    if($completed -and !$journal.PSObject.Properties['Completion'] -and !$legacyChangedExistingFile){
        throw 'Legacy journal does not establish whether a deployment or rollback completed.'
    }
    Set-ReleaseValidationStage 'reconcile.backend.files'
    $lanes=@('apps/api','apps/worker','apps/shared','server','server.js','package.json','package-lock.json')
    $entries=Invoke-ReleaseNative git (@('ls-files','-v','--')+$lanes)
    if($entries -cmatch '(?m)^(?:[a-z]|S) '){throw 'Runtime paths use assume-unchanged or skip-worktree.'}
    $paths=Invoke-ReleaseNative git (@('--no-replace-objects','diff','--name-only','--no-renames','--diff-filter=ACMT',$journal.CommitBefore,$Head,'--')+$lanes)
    foreach($relative in ($paths -split '\r?\n'|Where-Object {$_})){
        Assert-ReleasePath $relative
        $file=Get-Item -LiteralPath (Join-Path $repo $relative)
        $object=Invoke-ReleaseNative git @('--no-replace-objects','rev-parse',($Head+':'+$relative))
        if($file.PSIsContainer -or $file.Attributes -band [IO.FileAttributes]::ReparsePoint -or
            (Invoke-ReleaseNative git @('hash-object','--',$relative)) -cne $object){throw 'Current runtime file differs from its Git object.'}
    }
    $removed=Invoke-ReleaseNative git (@('--no-replace-objects','diff','--name-only','--no-renames','--diff-filter=D',$journal.CommitBefore,$Head,'--')+$lanes)
    foreach($relative in ($removed -split '\r?\n'|Where-Object {$_})){
        Assert-ReleasePath $relative
        if(Test-Path -LiteralPath (Join-Path $repo $relative)){throw 'A removed runtime file still exists in the worktree.'}
    }
    Assert-RecoveryLiveState $Processes $Head
    if((Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant() -cne $hash){throw 'Backend journal changed during verification.'}
    if($Action -eq 'Reconcile' -and !$savedProof){
        Write-ReleaseReconciliation $path @{
            Version=1;Disposition='superseded-backend';ReleaseId=$ReleaseId;OriginalCommit=$journal.CommitAfter
            VerifiedCommit=$Head;JournalHash=$hash;VerifiedAtUtc=[DateTime]::UtcNow.ToString('o')
        }
    }
    Write-Output (@{ok=$true;commit=$Head;originalCommit=$journal.CommitAfter;release=$ReleaseId
        journalHash=$hash;processes='verified';completed=$completed
        reconciled=($Action -eq 'Reconcile' -or [bool]$savedProof)}|ConvertTo-Json -Compress)
}
Set-ReleaseValidationStage 'repository.directory'
Push-Location $repo
$locationPushed=$true
    Set-ReleaseValidationStage 'state.directory'
    if(!$reconciling){New-Item -ItemType Directory -Path $config.BackupRoot -Force|Out-Null}
    Set-ReleaseValidationStage 'state.lock'
    $lockMode=if($reconciling){[IO.FileMode]::Open}else{[IO.FileMode]::OpenOrCreate}
    $lockAccess=if($Action -in @('ReconcileStatus','ReconcilePreview')){[IO.FileAccess]::Read}else{[IO.FileAccess]::ReadWrite}
    $lock=[IO.File]::Open((Join-Path $config.BackupRoot '.lock'),$lockMode,$lockAccess,[IO.FileShare]::None)
    $before=Get-VerifiedProcesses -AllowUnhealthy:($Action -eq 'Rollback')
    Set-ReleaseValidationStage 'git.head'
    $head=Invoke-ReleaseNative git @('rev-parse','HEAD')
    if($Action -eq 'Rollback') {
        if((Get-Content -LiteralPath (Join-Path $config.BackupRoot 'latest.txt') -Raw).Trim() -ne $ReleaseId){throw 'Rollback only the latest attempted backend release.'}
        $saved=Join-Path $config.BackupRoot "$ReleaseId/release.json"; $journal=Get-Content -LiteralPath $saved -Raw|ConvertFrom-Json
        if(Read-ReleaseReconciliation $saved $journal){throw 'A superseded backend release cannot be rolled back.'}
        if($journal.Id -cne $ReleaseId -or $head -cnotin @($journal.CommitBefore,$journal.CommitAfter)){
            throw 'Backend HEAD no longer belongs to the rollback journal. Reconcile the superseded release.'
        }
        # Preserve post-deployment edits: validate the complete restore set before modifying anything.
        foreach($f in $journal.Files){$target=Join-Path $repo $f.Path;if(!(Test-Path -LiteralPath $target) -or $f.After -eq 'pending' -or (Get-FileHash -LiteralPath $target).Hash -ne $f.After){throw 'Rollback cannot overwrite newer/uncertain edits; inspect interrupted state manually.'}}
        foreach($f in $journal.Files){if($f.Existed){Copy-Item -LiteralPath $f.Backup -Destination (Join-Path $repo $f.Path) -Force}}
        foreach($package in @($journal.DependencyPackages)){ $null=Invoke-ReleaseNative npm @('ci','--prefix',(Join-Path $repo $package),'--omit=dev','--ignore-scripts') }
        foreach($name in @($journal.Services)){ $null=Get-VerifiedProcesses -AllowUnhealthy; $null=Invoke-ReleaseNative $pm2 @('restart',$name) }
        $after=Get-VerifiedProcesses
        foreach($p in $before|Where-Object{$_.name -notin $journal.Services}){$a=@($after|Where-Object name -eq $p.name);if($a.Count -ne 1 -or $a[0].pid -ne $p.pid){throw 'Rollback changed an unselected process.'}}
        $noticeHealth=Assert-ServerHealth
        $journal | Add-Member -NotePropertyName Completion -NotePropertyValue 'rolled-back' -Force
        $journal.Complete=$true;Save-ReleaseJournal $journal $saved
        Write-Output (@{ok=$true;commit=$head;rollback=$true;gitHistoryRetained=$true;notam=$noticeHealth}|ConvertTo-Json -Depth 6 -Compress);return
    }
    Set-ReleaseValidationStage 'git.origin'
    if((Invoke-ReleaseNative git @('remote','get-url','origin')) -cne $config.GitUrl){throw 'Protected Git origin mismatch.'}
    Set-ReleaseValidationStage 'git.branch'
    if((Invoke-ReleaseNative git @('branch','--show-current')) -ne $config.Branch){throw 'Protected Git branch mismatch.'}
    $sourceState=Get-ServerSourceState
    if($Action -eq 'ReconcileStatus'){
        if($Commit -cne $head){throw 'The current EC2 commit differs from the reviewed commit.'}
        Assert-RecoveryLiveState $before $head
        Write-Output (@{ok=$true;commit=$head;processes='verified'}|ConvertTo-Json -Compress)
        return
    }
    if($reconciling){Invoke-BackendReconciliation $before $head;return}
    if($Action -eq 'Preflight') { $pendingServices=@(Get-PendingNotacServices);$noticeHealth=Assert-ServerHealth;Write-Output (@{ok=$true;commit=$head;processes='verified';runtimeEntriesPreserved=$sourceState.RuntimeEntries;notam=$noticeHealth;pendingNotacRestarts=$pendingServices}|ConvertTo-Json -Depth 6 -Compress);return }
    Set-ReleaseValidationStage ('backend.'+$Action.ToLowerInvariant())
    $latest=Join-Path $config.BackupRoot 'latest.txt'
    if(Test-Path -LiteralPath $latest){
        $previous=(Get-Content -LiteralPath $latest -Raw).Trim()
        if($previous -notmatch '^\d{8}T\d{6}Z-[a-f0-9]{8}$'){throw 'Invalid previous backend release pointer.'}
        $priorPath=Join-Path $config.BackupRoot "$previous/release.json"
        $prior=Get-Content -LiteralPath $priorPath -Raw|ConvertFrom-Json
        if(!$prior.Complete){
            $evidence=Read-ReleaseReconciliation $priorPath $prior
            if(!$evidence){throw 'Unfinished backend release requires recovery before another execution.'}
            if($evidence.VerifiedCommit -cne $head){Assert-ReleaseSupersession $evidence.VerifiedCommit $head}
        }
    }
    $dir=Join-Path $config.BackupRoot $ReleaseId
    if(Test-Path -LiteralPath $dir){throw 'Release ID already exists; do not retry an uncertain partial release.'}
    New-Item -ItemType Directory -Path $dir|Out-Null
    $journal=[pscustomobject]@{Id=$ReleaseId;Action=$Action;CommitBefore=$head;CommitAfter=$Commit;Files=@();Services=$selected;DependencyPackages=@();Complete=$false}
    $journalPath=Join-Path $dir 'release.json';Write-ReleaseJson $journal $journalPath
    [IO.File]::WriteAllText((Join-Path $config.BackupRoot 'latest.txt'),$ReleaseId)
    $artifact=$null; $envPlan=@();$packageFiles=@()
    if($ArtifactHash -ne 'none'){
        if(!$config.PrivateArtifactBucket -or $config.PrivateArtifactBucket -in @('warzone.battlespacex.com','stratops-space-marketing') -or $config.ArtifactPrefix -ne 'stratops-deployment/'){throw 'Private transfer is not configured.'}
        $zip=Join-Path $dir 'artifact.zip';$key=$config.ArtifactPrefix+$ReleaseId+'/artifact.zip'
        $null=Invoke-ReleaseNative aws @('--region',$config.Region,'s3api','get-object','--bucket',$config.PrivateArtifactBucket,'--key',$key,'--expected-bucket-owner',$config.Account,$zip)
        if((Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant() -ne $ArtifactHash){throw 'Artifact hash mismatch.'}
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $archive=[IO.Compression.ZipFile]::OpenRead($zip);$artifact=Join-Path $dir 'artifact';New-Item -ItemType Directory -Path $artifact|Out-Null
        try{
            $total=0L;$seen=@{}
            foreach($entry in $archive.Entries){$p=$entry.FullName.Replace('\','/');if($entry.Name -eq ''){continue};$total+=$entry.Length
                if($total -gt 100MB -or $seen.ContainsKey($p.ToLowerInvariant()) -or $p -match '(^|/)\.\.?(/|$)|^/|:|//'){throw 'Unsafe/oversized archive.'};$seen[$p.ToLowerInvariant()]=$true
                if($p -notin @('manifest.json','env.cms') -and !($p.StartsWith('files/') -and (Test-BackendPath $p.Substring(6)))){throw 'Archive entry outside backend allowlist.'}
                $out=Join-Path $artifact $p;New-Item -ItemType Directory -Path (Split-Path $out) -Force|Out-Null;[IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$out,$false)
            }
        }finally{$archive.Dispose()}
        $manifest=Get-Content -LiteralPath (Join-Path $artifact 'manifest.json') -Raw|ConvertFrom-Json
        if($manifest.ReleaseId -ne $ReleaseId -or $manifest.Commit -ne $Commit){throw 'Artifact release mismatch.'}
        $packageFiles=@($manifest.Files)
        if($Action -ne 'Package' -and $packageFiles.Count){throw 'Backend source artifacts require explicit Package mode.'}
        foreach($f in $packageFiles){if(!(Test-BackendPath $f.path) -or (Get-FileHash -LiteralPath (Join-Path $artifact ('files/'+$f.path))).Hash.ToLowerInvariant() -ne $f.sha256){throw 'Backend file hash/allowlist failure.'}}
        if($manifest.Env){
            throw 'Automated environment updates are temporarily disabled pending PM2 snapshot compatibility validation.'
            if(!$config.CertificateThumbprint){throw 'CMS decryption certificate missing.'}
            $processSnapshot=Join-Path $dir 'process-private.json';[IO.File]::WriteAllText($processSnapshot,($before|ConvertTo-Json -Depth 30))
            $plain=Join-Path $dir 'environment-private.json';$envDir=Join-Path $dir 'env-stage';New-Item -ItemType Directory -Path $envDir|Out-Null
            try{[IO.File]::WriteAllText($plain,(Unprotect-CmsMessage -Path (Join-Path $artifact 'env.cms') -To "Cert:\LocalMachine\My\$($config.CertificateThumbprint)"));$null=Invoke-ReleaseNative node @((Join-Path $PSScriptRoot 'environment-tools.cjs'),$repo,$configPath,$plain,$envDir,$processSnapshot);$parsedPlan=Get-Content -LiteralPath (Join-Path $envDir 'env-plan.json') -Raw|ConvertFrom-Json;$envPlan=@($parsedPlan)}finally{if(Test-Path -LiteralPath $plain){Remove-Item -LiteralPath $plain -Force};if(Test-Path -LiteralPath $processSnapshot){Remove-Item -LiteralPath $processSnapshot -Force}}
            foreach($e in $envPlan){if($e.service -notin $selected){throw 'Environment component restart was not explicitly selected.'}}
        }
    }
    $changes=@()
    if($Action -eq 'Deploy') {
        $null=Invoke-ReleaseNative git @('fetch','origin',$config.Branch)
        if((Invoke-ReleaseNative git @('rev-parse','FETCH_HEAD')) -ne $Commit){throw 'GitHub tip no longer matches approved release.'}
        $null=Invoke-ReleaseNative git @('merge-base','--is-ancestor',$head,$Commit)
        Assert-ServerRuntimeUntouched $head $Commit
        $changes=@((Invoke-ReleaseNative git @('diff','--name-only',$head,$Commit)) -split '\r?\n'|Where-Object{$_})
        foreach($p in $changes){if($p -match '^(apps/(api|worker|shared)/|server/|server\.js$|package(-lock)?\.json$)'){
            Assert-ReleasePath $p
            $kind=Invoke-ReleaseNative git @('diff','--name-status',$head,$Commit,'--',$p)
            if($kind -match '^D\s'){throw 'Backend deletions require a separate reviewed release.'}
            Save-ServerFile $journal $p $dir
        }}
        Write-ReleaseJson $journal $journalPath
        $null=Get-ServerSourceState
        # Pin the inspected commit: a second branch fetch must not introduce runtime
        # changes after the no-touch check when another maintainer pushes concurrently.
        $null=Invoke-ReleaseNative git @('pull','--ff-only','origin',$Commit)
        if((Invoke-ReleaseNative git @('rev-parse','HEAD')) -ne $Commit){throw 'EC2 release hash mismatch.'}
    }elseif($Action -eq 'Package'){
        foreach($f in $packageFiles){Save-ServerFile $journal $f.path $dir};Write-ReleaseJson $journal $journalPath
        foreach($f in $packageFiles){$to=Join-Path $repo $f.path;New-Item -ItemType Directory -Path (Split-Path $to) -Force|Out-Null;Copy-Item -LiteralPath (Join-Path $artifact ('files/'+$f.path)) -Destination $to;$changes+=$f.path}
    }elseif($Action -notin @('Environment','Restart')){throw 'Unsupported action.'}
    # Derive affected services from actual changed runtime paths, not all PM2 processes.
    if(@($changes|Where-Object{$_ -match '^apps/(api|shared)/' -and $_ -notmatch '/test/'}).Count){$selected+=@('warzone-api')}
    if(@($changes|Where-Object{$_ -match '^apps/(worker|shared)/' -and $_ -notmatch '/test/'}).Count){$selected+=@('warzone-worker')}
    if(@($changes|Where-Object{$_ -match '^server/|^server\.js$|^package(-lock)?\.json$'}).Count){$selected+=@('warzone-frontend')}
    $selected=@($selected|Sort-Object -Unique);$journal.Services=$selected
    $activation=Join-Path $PSScriptRoot 'pending-notac-activation.json';$activationHash=$null
    if($Action -eq 'Deploy' -and (Test-Path -LiteralPath $activation)){$selected+=@(Get-PendingNotacServices);$selected=@($selected|Sort-Object -Unique);$journal.Services=$selected;$activationHash=(Get-FileHash -LiteralPath $activation).Hash}
    foreach($e in $envPlan){Save-ServerFile $journal $e.path $dir};Write-ReleaseJson $journal $journalPath
    foreach($e in $envPlan){Copy-Item -LiteralPath $e.staged -Destination (Join-Path $repo $e.path) -Force}
    foreach($f in $journal.Files){$f.After=(Get-FileHash -LiteralPath (Join-Path $repo $f.Path)).Hash};Write-ReleaseJson $journal $journalPath
    foreach($p in $changes){if($p -match '\.(js|cjs|mjs)$' -and $p -match '^(apps/|server/)'){$null=Invoke-ReleaseNative node @('--check',(Join-Path $repo $p))}}
    foreach($package in @('apps/api','apps/worker','.')){
        $prefix=if($package -eq '.') {''}else{$package+'/'}
        if(@($changes|Where-Object{$_ -in @("${prefix}package.json","${prefix}package-lock.json")}).Count){
            $journal.DependencyPackages+=@($package);Write-ReleaseJson $journal $journalPath
            $null=Invoke-ReleaseNative npm @('ci','--prefix',(Join-Path $repo $package),'--omit=dev','--ignore-scripts')
        }
    }
    foreach($name in $selected){$null=Get-VerifiedProcesses;$null=Invoke-ReleaseNative $pm2 @('restart',$name)}
    $after=Get-VerifiedProcesses
    foreach($p in $before|Where-Object{$_.name -notin $selected}){$a=@($after|Where-Object name -eq $p.name);if($a.Count -ne 1 -or $a[0].pid -ne $p.pid){throw 'Unselected PM2 process changed.'}}
    $noticeHealth=Assert-ServerHealth
    if($activationHash){if((Get-FileHash -LiteralPath $activation).Hash -ne $activationHash){throw 'NOTAC activation marker changed during deployment.'};Remove-Item -LiteralPath $activation -Force}
    Set-ReleaseValidationStage 'backend.complete'
    $verifiedHead=Invoke-ReleaseNative git @('rev-parse','HEAD')
    if($Action -eq 'Deploy' -and $verifiedHead -cne $Commit){throw 'EC2 HEAD changed before backend completion.'}
    $journal | Add-Member -NotePropertyName Completion -NotePropertyValue 'applied'
    $journal.Complete=$true;Save-ReleaseJournal $journal $journalPath
    try {
        $old=@(Get-ChildItem -LiteralPath $config.BackupRoot -Directory|Where-Object Name -match '^\d{8}T\d{6}Z-[a-f0-9]{8}$'|Sort-Object Name -Descending|Select-Object -Skip ([Math]::Max(2,[int]$config.KeepReleases)))
        foreach($d in $old){$p=Join-Path $d.FullName 'release.json';if((Test-Path -LiteralPath $p) -and (Get-Content -LiteralPath $p -Raw|ConvertFrom-Json).Complete){$absolute=[IO.Path]::GetFullPath($d.FullName);if(!$absolute.StartsWith($config.BackupRoot+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Unsafe server backup prune path.'};Remove-Item -LiteralPath $absolute -Recurse -Force}}
    }catch{[Console]::Error.WriteLine('Completed backend release retained; backup pruning did not finish.')}
    Write-Output (@{ok=$true;commit=$verifiedHead;release=$ReleaseId;processes='verified';notam=$noticeHealth}|ConvertTo-Json -Depth 6 -Compress)
}catch{
    $safe=if($commonLoaded){Get-ReleaseFailureSummary $_}else{'STRATOPS_VALIDATION_FAILED stage=bootstrap.common'}
    [Console]::Error.WriteLine($safe)
    exit 1
}
finally{if($lock){$lock.Dispose()};if($locationPushed){Pop-Location}}
