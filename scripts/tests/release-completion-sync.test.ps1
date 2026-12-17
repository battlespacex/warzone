$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $repo 'scripts/release/Release.Common.ps1')
. (Join-Path $repo 'scripts/release/Release.Websites.ps1')
. (Join-Path $repo 'scripts/release/Release.Recovery.ps1')
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('stratops-completion-'+[guid]::NewGuid().ToString('N'))
$stateRoot=Join-Path $fixture 'local'
$backendRoot=Join-Path $fixture 'backend'
$release='20261213T173805Z-a2676730'
$before='a'*40
$head='b'*40
$backendHash='c'*64
$config=[pscustomobject]@{ExpectedAccountId='111111111111';InstanceId='i-fixture';BackupRoot=$backendRoot}
$journalPath=Join-Path $stateRoot "$release/release.json"
$script:remoteIdentity=$release
$script:remoteCompleted=$true
$script:loseReply=$false
$script:publicHealthy=$true
$script:processHealthy=$true
$script:operations=@()

function Check($Condition,[string]$Message){if(!$Condition){throw $Message}}
function Reject([scriptblock]$Body){
    $failed=$false
    try { $null=& $Body } catch { $failed=$true }
    Check $failed 'Invalid completion unexpectedly passed.'
}
function Assert-ReleaseAccount($Config){Check ($Config.InstanceId -eq 'i-fixture') 'Unexpected account target.'}
# The Windows sandbox denies ReplaceFile on existing files; exercise the journal bytes and failure boundaries.
function Replace-ReleaseJournalFile($Source,$Destination){Copy-Item -LiteralPath $Source -Destination $Destination -Force}
function Assert-PublicReleaseApi { Check $script:publicHealthy 'Public API is unavailable.' }
function Get-OptionalNotamHealth {}
function Assert-ServerHealth { Check $script:processHealthy 'Local API is unavailable.' }
function Get-VerifiedProcesses {
    [pscustomobject]@{name='warzone-api';pid=$PID;pm2_env=@{status='online'}}
}
function Get-ServerSourceState {}
function Invoke-ReleaseNative($Program,[string[]]$Arguments){
    Check ($Program -eq 'git') 'Production command reached a fixture.'
    if($Arguments[0] -eq 'rev-parse'){return $head}
    switch($Arguments[1]){
        'merge-base'{Check ($Arguments[3] -eq $before -and $Arguments[4] -eq $head) 'Invalid ancestry query.'}
        'diff' { if($Arguments -notcontains '--diff-filter=D'){return 'apps/api/fixture.js'} }
        'rev-parse'{ return 'approved-object' }
        '-v'{return 'H apps/api/fixture.js'}
        '--'{return 'approved-object'}
        default{throw 'Unexpected fixture Git operation.'}
    }
}
function Invoke-ControlledBackend($Config,$Action,$ReleaseId,$Commit,$Services,$ArtifactHash,$CommandRecordPath){
    $script:operations+=@($Action)
    Check ($ReleaseId -eq $release -and $Commit -eq $head -and $Services -eq 'none') 'Wrong backend request.'
    if($Action -eq 'Deploy'){
        $onDisk=Get-Content -LiteralPath $journalPath -Raw|ConvertFrom-Json
        Check ($onDisk.BackendAttempted -and $onDisk.BackendReleaseId -eq $release -and
            $onDisk.BackendAction -eq 'Deploy' -and !$onDisk.Complete) 'Dispatch preceded durable backend identity.'
        Check ($CommandRecordPath -eq (Join-Path (Split-Path -Parent $journalPath) 'backend-command.json')) 'Missing command record path.'
        if($script:loseReply){throw 'Fixture completed EC2 deployment, then lost the SSM response.'}
    }else{Check ($Action -eq 'ReconcilePreview') 'Recovery attempted a remote mutation.'}
    [pscustomobject]@{ok=$true;release=$script:remoteIdentity;commit=$head;originalCommit=$head
        completed=$script:remoteCompleted;journalHash=$backendHash;processes='verified'}
}

try {
    New-Item -ItemType Directory -Path (Split-Path -Parent $journalPath),$backendRoot -Force|Out-Null
    [IO.File]::WriteAllText((Join-Path $stateRoot '.lock'),'')
    [IO.File]::WriteAllText((Join-Path $stateRoot 'latest.txt'),$release)
    $journal=[pscustomobject]@{Id=$release;Commit=$head;Account=$config.ExpectedAccountId;Instance=$config.InstanceId
        Complete=$false;Sites=@();RequestedSites=@();BackendAttempted=$false;BackendReleaseId=$null
        BackendAction=$null;BackendVerified=$false}
    Save-ReleaseJournal $journal $journalPath
    $script:loseReply=$true
    Reject {Invoke-RecordedBackendRelease $config $journal $journalPath 'Deploy' 'none' 'none' $head}
    $onDisk=Get-Content -LiteralPath $journalPath -Raw|ConvertFrom-Json
    Check ($onDisk.BackendReleaseId -eq $release -and !$onDisk.BackendVerified) 'An interrupted dispatch discarded its intent or claimed success.'
    $script:loseReply=$false
    Invoke-RecordedBackendRelease $config $journal $journalPath 'Deploy' 'none' 'none' $head
    $saved=Get-Content -LiteralPath $journalPath -Raw|ConvertFrom-Json
    Check ($saved.BackendVerified -and !$saved.Complete -and $saved.BackendVerifiedAtUtc) 'Normal deployment did not preserve intermediate success.'
    $script:publicHealthy=$false
    Reject {Assert-PublicReleaseApi}
    Reject {Assert-WorkstationReleaseReady $stateRoot}
    Check ((Get-Content -LiteralPath $journalPath -Raw|ConvertFrom-Json).BackendVerified) 'Public failure erased backend success.'
    $script:publicHealthy=$true
    Assert-PublicReleaseApi
    $journal.Complete=$true
    Save-ReleaseJournal $journal $journalPath
    Assert-WorkstationReleaseReady $stateRoot

    # Reproduce the legacy workstation journal, including its absent BackendReleaseId.
    $legacy=[pscustomobject]@{Id=$release;Commit=$head;Account=$config.ExpectedAccountId;Instance=$config.InstanceId
        Complete=$false;Sites=@();BackendAttempted=$true}
    Save-ReleaseJournal $legacy $journalPath
    $hash=(Get-FileHash -LiteralPath $journalPath).Hash
    $preview=Invoke-LocalReleaseReconciliation $config $stateRoot $release $head
    Check ($preview.Disposition -eq 'completed-backend' -and !$preview.Reconciled) 'Same-commit preview did not produce a safe recovery plan.'
    Check (!(Test-Path -LiteralPath (Join-Path (Split-Path -Parent $journalPath) 'reconciliation.json'))) 'Preview wrote a receipt.'
    $script:remoteIdentity='20261213T173805Z-ffffffff'
    Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $head -Apply}
    $script:remoteIdentity=$release
    $script:remoteCompleted=$false
    Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $head -Apply}
    $script:remoteCompleted=$true
    $script:publicHealthy=$false
    Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $head -Apply}
    $script:publicHealthy=$true
    $legacy | Add-Member -NotePropertyName RequestedSites -NotePropertyValue @('App')
    Save-ReleaseJournal $legacy $journalPath
    Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $head -Apply}
    $legacy.PSObject.Properties.Remove('RequestedSites')
    Save-ReleaseJournal $legacy $journalPath
    Check ((Get-FileHash -LiteralPath $journalPath).Hash -eq $hash) 'Fixture did not restore original bytes.'
    $result=Invoke-LocalReleaseReconciliation $config $stateRoot $release $head -Apply
    Check ($result.Reconciled -and (Get-FileHash -LiteralPath $journalPath).Hash -eq $hash) 'Recovery overwrote the original journal.'
    Assert-WorkstationReleaseReady $stateRoot
    $calls=$script:operations.Count
    $result=Invoke-LocalReleaseReconciliation $config $stateRoot $release $head -Apply
    Check ($result.Reconciled -and $script:operations.Count -eq $calls) 'Repeating completion called the backend again.'
    Check ((Read-ReleaseReconciliation $journalPath $legacy).BackendJournalHash -eq $backendHash) 'Receipt lost its backend journal binding.'

    $tokens=$null;$errors=$null
    $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $repo 'scripts/release/Invoke-StratOpsBackend.ps1'),[ref]$tokens,[ref]$errors)
    Check (!$errors.Count) 'Backend runner did not parse.'
    foreach($name in @('Assert-RecoveryLiveState','Invoke-BackendReconciliation')){
        $node=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
        . ([scriptblock]::Create($node.Extent.Text))
    }
    $repo=Join-Path $fixture 'repo'
    $directory=Join-Path $backendRoot $release
    New-Item -ItemType Directory -Path (Join-Path $repo 'apps/api'),(Join-Path $directory 'backup/apps/api') -Force|Out-Null
    $target=Join-Path $repo 'apps/api/fixture.js'
    $backup=Join-Path $directory 'backup/apps/api/fixture.js'
    Set-Content -LiteralPath $target -Value 'deployed bytes'
    Set-Content -LiteralPath $backup -Value 'prior bytes'
    $file=@{Path='apps/api/fixture.js';Existed=$true;Backup=$backup;Before=(Get-FileHash $backup).Hash;After=(Get-FileHash $target).Hash}
    $remoteJournal=@{Id=$release;CommitBefore=$before;CommitAfter=$head;Complete=$true;Files=@($file)}
    $remoteJournalPath=Join-Path $directory 'release.json'
    Save-ReleaseJournal $remoteJournal $remoteJournalPath
    [IO.File]::WriteAllText((Join-Path $backendRoot 'latest.txt'),$release)
    $ReleaseId=$release;$Commit=$head;$Action='ReconcilePreview';$ArtifactHash='none'
    $processes=@(Get-VerifiedProcesses)
    $verified=Invoke-BackendReconciliation $processes $head | ConvertFrom-Json
    Assert-CompletedBackendEvidence $verified $release $head
    Check (!(Test-Path -LiteralPath (Join-Path $directory 'reconciliation.json'))) 'Completed backend inspection wrote server state.'
    $script:processHealthy=$false
    Reject {Invoke-BackendReconciliation $processes $head}
    $script:processHealthy=$true
    $remoteJournal.Completion='rolled-back'
    Save-ReleaseJournal $remoteJournal $remoteJournalPath
    Reject {Invoke-BackendReconciliation $processes $head}
    $remoteJournal.Remove('Completion')
    Save-ReleaseJournal $remoteJournal $remoteJournalPath
    Set-Content -LiteralPath $target -Value 'prior bytes'
    Reject {Invoke-BackendReconciliation $processes $head}
    Write-Host 'Deployment completion synchronization checks passed.'
} finally {
    if(Test-Path -LiteralPath $fixture){
        $resolved=(Resolve-Path -LiteralPath $fixture).Path
        if($resolved -eq $fixture -and (Split-Path -Leaf $resolved) -match '^stratops-completion-[a-f0-9]{32}$'){
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}
