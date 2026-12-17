$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $repo 'scripts/release/Release.Common.ps1')
. (Join-Path $repo 'scripts/release/Release.Websites.ps1')
. (Join-Path $repo 'scripts/release/Release.Recovery.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('stratops-reconciliation-'+[guid]::NewGuid().ToString('N'))
$config=[pscustomobject]@{ExpectedAccountId='111111111111';InstanceId='i-fixture';BackupRoot=$root}
$earlier='20261207T173248Z-62f327dd';$local='20261207T183300Z-3d9d9ba1';$remote='20261207T183509Z-716b507b'
$base='a'*40;$attempt='b'*40;$head='c'*40
$script:calls=@();$script:remoteSaved=$false;$script:healthy=$true;$script:blob='fixture-blob'
function Check($Condition,[string]$Message){if(!$Condition){throw $Message}}
function Reject([scriptblock]$Run){$failed=$false;try{& $Run}catch{$failed=$true};Check $failed 'Unsafe recovery unexpectedly succeeded.'}
function Assert-ReleaseAccount($Config){Check ($Config.InstanceId -eq 'i-fixture') 'Unexpected AWS target.'}
function Invoke-ReleaseNative($Program,[string[]]$Arguments){
    Check ($Program -eq 'git') 'Unexpected native write or non-Git command.'
    switch($Arguments[1]){
        'merge-base'{
            Check ($Arguments[0] -eq '--no-replace-objects' -and $Arguments[2] -eq '--is-ancestor') 'Unsafe ancestry command.'
            Check (($Arguments[3] -eq $base -and $Arguments[4] -in @($attempt,$head)) -or
                ($Arguments[3] -eq $attempt -and $Arguments[4] -eq $head)) 'Unrelated Git history.'
        }
        'diff'{if($Arguments -notcontains '--diff-filter=D'){return 'apps/api/source.js'}}
        'rev-parse'{return 'fixture-blob'}
        'HEAD'{return $head}
        '-v'{return 'H apps/api/source.js'}
        '--'{return $script:blob}
        default{throw 'Unexpected Git command.'}
    }
}
function Invoke-ControlledBackend($Config,$Action,$ReleaseId,$Commit,$Services,$ArtifactHash){
    Check ($Commit -eq $head -and $Services -eq 'none') 'Recovery used an unexpected commit or restart.'
    $script:calls+=@($Action)
    if($Action -eq 'Reconcile'){
        Check ($ArtifactHash -eq ('d'*64)) 'Recovery did not bind the previewed journal hash.'
        $script:remoteSaved=$true
    }
    [pscustomobject]@{commit=$head;release=$ReleaseId;originalCommit=$attempt;journalHash='d'*64
        processes=$(if($script:healthy){'verified'}else{'unhealthy'});reconciled=$script:remoteSaved}
}
function Assert-ServerHealth{Check $script:healthy 'Fixture service is offline.'}
function Get-VerifiedProcesses { return [pscustomobject]@{name='warzone-api';pid=$PID;pm2_env=@{status='online'}} }
function Get-ServerSourceState {}
try {
    foreach($id in @($earlier,$local,$remote)){New-Item -ItemType Directory -Path (Join-Path $root $id) -Force|Out-Null}
    [IO.File]::WriteAllText((Join-Path $root '.lock'),'')
    [IO.File]::WriteAllText((Join-Path $root 'latest.txt'),$local)
    $earlierPath=Join-Path $root "$earlier/release.json";$localPath=Join-Path $root "$local/release.json"
    $journal=[pscustomobject]@{Id=$local;Complete=$false;Commit=$attempt;Account=$config.ExpectedAccountId
        Instance=$config.InstanceId;Sites=@();BackendAttempted=$true;BackendReleaseId=$remote}
    Write-ReleaseJson $journal $localPath
    $before=(Get-FileHash $localPath).Hash
    $websiteId='20261209T024945Z-61d92279'
    New-Item -ItemType Directory -Path (Join-Path $root "website-only/$websiteId") -Force|Out-Null
    [IO.File]::WriteAllText((Join-Path $root 'website-only/latest.txt'),$websiteId)
    Write-ReleaseJson @{Id=$websiteId;Complete=$true;BlockedRoutineReleaseId=$local} (Join-Path $root "website-only/$websiteId/release.json")
    Reject { Assert-IndependentWebsiteLane -StateRoot $root -ForRoutine }
    Write-ReleaseJson @{Id=$earlier;Complete=$false;Commit=$base;SourceHead=$base;Account=$config.ExpectedAccountId
        Instance=$config.InstanceId;Sites=@();BackendAttempted=$false} $earlierPath
    $preview=Invoke-LocalReleaseReconciliation $config $root $local $head
    Check (!$preview.Reconciled -and ($script:calls -join ',') -eq 'ReconcilePreview') 'Preview wrote or called a mutating operation.'
    Check (!(Test-Path (Join-Path $root "$local/reconciliation.json"))) 'Preview wrote reconciliation evidence.'
    $script:healthy=$false
    Reject { Invoke-LocalReleaseReconciliation $config $root $local $head -Apply }
    $script:healthy=$true
    Reject { Invoke-LocalReleaseReconciliation $config $root $local ('f'*40) -Apply }
    $journal.Sites=@([pscustomobject]@{Name='App'})
    Write-ReleaseJson $journal $localPath
    Reject { Invoke-LocalReleaseReconciliation $config $root $local $head -Apply }
    $journal.Sites=@()
    Write-ReleaseJson $journal $localPath
    $result=Invoke-LocalReleaseReconciliation $config $root $local $head -Apply
    Check ($result.Reconciled -and $script:remoteSaved) 'Apply failed to record verified evidence.'
    Assert-IndependentWebsiteLane -StateRoot $root -ForRoutine
    Check ((Get-FileHash $localPath).Hash -eq $before -and (Get-Content (Join-Path $root 'latest.txt') -Raw) -eq $local) 'Original journal or pointer changed.'
    $result=Invoke-LocalReleaseReconciliation $config $root $local $head -Apply
    Check (@($script:calls|Where-Object {$_ -eq 'Reconcile'}).Count -eq 1) 'Retry repeated the reconciliation write.'
    $script:remoteSaved=$false
    Reject { Invoke-LocalReleaseReconciliation $config $root $local $head -Apply }
    $result=Invoke-LocalReleaseReconciliation $config $root $earlier $head -Apply
    Check ($result.Disposition -eq 'superseded-unpublished' -and $script:calls[-1] -eq 'ReconcileStatus') 'Unpublished release used the backend write lane.'
    Add-Content -LiteralPath $localPath -Value ' '
    Reject { Read-ReleaseReconciliation $localPath $journal }

    # Execute the actual runner functions without loading protected production paths or starting PM2.
    $tokens=$null;$errors=$null
    $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $repo 'scripts/release/Invoke-StratOpsBackend.ps1'),[ref]$tokens,[ref]$errors)
    Check (!$errors.Count) 'Backend runner did not parse.'
    foreach($name in @('Assert-RecoveryLiveState','Invoke-BackendReconciliation')){
        $node=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
        . ([scriptblock]::Create($node.Extent.Text))
    }
    $repo=Join-Path $root 'repo'
    $releaseDirectory=Join-Path $root $remote
    New-Item -ItemType Directory -Path (Join-Path $repo 'apps/api'),(Join-Path $releaseDirectory 'backup/apps/api') -Force|Out-Null
    $backup=Join-Path $releaseDirectory 'backup/apps/api/source.js'
    Set-Content -LiteralPath $backup -Value 'old bytes'
    Set-Content -LiteralPath (Join-Path $repo 'apps/api/source.js') -Value 'current bytes'
    $serverPath=Join-Path $releaseDirectory 'release.json'
    Write-ReleaseJson @{Id=$remote;Complete=$false;CommitBefore=$base;CommitAfter=$attempt;Files=@(
        @{Path='apps/api/source.js';Existed=$true;Backup=$backup;Before=(Get-FileHash $backup).Hash;After='pending'})} $serverPath
    [IO.File]::WriteAllText((Join-Path $root 'latest.txt'),$remote)
    $ReleaseId=$remote;$Commit=$head;$Action='ReconcilePreview';$ArtifactHash='none'
    $processes=@(Get-VerifiedProcesses)
    $read=Invoke-BackendReconciliation $processes $head | ConvertFrom-Json
    Check (!$read.reconciled -and !(Test-Path (Join-Path $releaseDirectory 'reconciliation.json'))) 'Backend preview mutated state.'
    $script:blob='wrong-blob'
    Reject { Invoke-BackendReconciliation $processes $head }
    $script:blob='fixture-blob';$Action='Reconcile';$ArtifactHash='e'*64
    Reject { Invoke-BackendReconciliation $processes $head }
    $ArtifactHash=$read.journalHash
    $recovered=Invoke-BackendReconciliation $processes $head | ConvertFrom-Json
    Check ($recovered.reconciled -and (Get-FileHash $serverPath).Hash -ieq $read.journalHash) 'Backend reconciliation changed the original journal.'
    Check ((Get-Content -LiteralPath $backup -Raw).Trim() -eq 'old bytes') 'Backup bytes changed.'
    Reject { & (Join-Path $PSScriptRoot '../release-stratops.ps1') -Backend -ExpectedCommit ('e'*40) -DryRun }
    Write-Host 'Release reconciliation checks passed.'
} finally {
    if(Test-Path -LiteralPath $root){
        $resolved=(Resolve-Path -LiteralPath $root).Path
        if($resolved -eq $root -and (Split-Path -Leaf $resolved) -match '^stratops-reconciliation-[a-f0-9]{32}$'){
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}
