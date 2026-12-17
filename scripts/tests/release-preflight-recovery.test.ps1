$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $repo 'scripts/release/Release.Common.ps1')
. (Join-Path $repo 'scripts/release/Release.Websites.ps1')
. (Join-Path $repo 'scripts/release/Release.Recovery.ps1')

function Check($Condition,[string]$Message){if(!$Condition){throw $Message}}
function Reject([scriptblock]$Run,[string]$Message){
    $actual=''
    try{& $Run | Out-Null}catch{$actual=$_.Exception.Message}
    Check ($actual -like $Message) "Expected rejection matching $Message. Got: $actual"
}

$fixture=Join-Path $repo ('.generated/release-tests/preflight-recovery-'+[guid]::NewGuid().ToString('N'))
$stateRoot=Join-Path $fixture '.generated/stratops-releases'
$release='20261214T000413Z-9e0e9613'
$live='891b09780ff15c837551ae33b87c460714129eaa'
$next='a29fa0b7e993b69501c576dff454f337fc320ae1'
$config=[pscustomobject]@{ExpectedAccountId='111111111111';InstanceId='i-fixture';GitRemote='origin';Branch='main'
    GitUrl='https://github.com/example/fixture.git';Profile='stratops-deploy';Region='us-east-1'}
$journalPath=Join-Path $stateRoot "$release/release.json"
$proofPath=Join-Path $stateRoot "$release/reconciliation.json"
$commandPath=Join-Path $stateRoot "$release/backend-command.json"
$pointer=Join-Path $stateRoot 'latest.txt'
New-Item -ItemType Directory -Path (Split-Path -Parent $journalPath) -Force | Out-Null
[IO.File]::WriteAllText($pointer,$release)
[IO.File]::WriteAllText((Join-Path $stateRoot '.lock'),'')
$journal=[pscustomobject]@{Id=$release;Commit=$live;Account=$config.ExpectedAccountId;Instance=$config.InstanceId
    Sites=@();RequestedSites=@();Complete=$false;BackendAttempted=$false;BackendReleaseId=$null;BackendVerified=$false;BackendAction=$null}
Write-ReleaseJson $journal $journalPath
$hash=(Get-FileHash -LiteralPath $journalPath).Hash

$script:actions=@()
$script:account=$config.ExpectedAccountId
$script:remoteUrl=$config.GitUrl
$script:tip=$next
$script:head=$next
$script:response=[pscustomobject]@{ok=$true;commit=$live;processes='verified'}
$script:apiHealthy=$true
function Invoke-ReleaseAws($Config,[string[]]$Arguments){
    Check (($Arguments -join ' ') -eq 'sts get-caller-identity --output json') 'Unexpected AWS operation.'
    ConvertTo-Json @{Account=$script:account}
}
function Invoke-ReleaseNative($Program,[string[]]$Arguments){
    Check ($Program -eq 'git') 'Unexpected native operation.'
    switch($Arguments -join ' '){
        'remote get-url origin' {return $script:remoteUrl}
        'check-ref-format refs/heads/main' {return}
        'ls-remote --exit-code origin refs/heads/main' {return "$($script:tip)`trefs/heads/main"}
        'ls-remote origin refs/heads/main' {return "$($script:tip)`trefs/heads/main"}
        'rev-parse HEAD' {return $script:head}
        'branch --show-current' {return 'main'}
        'log -5 --format=%H' {return $script:head}
        "--no-replace-objects rev-parse --verify $live^{commit}" {return $live}
        "--no-replace-objects merge-base --is-ancestor $live $next" {return}
        default{throw 'Unrelated or unexpected Git revision.'}
    }
}
function Invoke-ControlledBackend($Config,$Action,$ReleaseId,$Commit,$Services){
    $script:actions+=@($Action)
    Check ($Services -ceq 'none') 'Recovery requested a service restart.'
    if($Action -ceq 'Preflight'){
        Check ($Commit -ceq $next -and $ReleaseId -cne $release) 'Unexpected pinned preflight request.'
        Check ((Get-Content -LiteralPath $pointer -Raw) -ceq $release) 'Preflight replaced the release gate early.'
        $attempt=Get-Content -LiteralPath (Join-Path $stateRoot "$ReleaseId/release.json") -Raw|ConvertFrom-Json
        Check ($attempt.SourceHead -ceq $next -and !$attempt.BackendAttempted) 'Pinned journal omitted its approved source.'
        Set-ReleaseValidationStage 'git.source.inspect'
        throw 'Fixture AWS preflight exit 255'
    }
    Check ($Action -ceq 'ReconcileStatus' -and $Commit -ceq $live -and $ReleaseId -ceq $release) 'Recovery tried a remote mutation or used the wrong identity.'
    return $script:response
}
function Assert-PublicReleaseApi {Check $script:apiHealthy 'Public API health failed.'}
function Get-OptionalNotamHealth {return @{level='ok'}}

Reject {Assert-WorkstationReleaseReady $stateRoot} '*unfinished release*'
$script:account='222222222222'
Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $live -Apply} '*AWS account mismatch*'
$script:account=$config.ExpectedAccountId
$script:remoteUrl='https://github.com/example/other.git'
Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $live -Apply} '*pinned GitHub remote*'
$script:remoteUrl=$config.GitUrl
$script:tip='f'*40
Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $live -Apply} '*Unexpected Git revision*'
$script:tip=$next
foreach($case in @(@{Name='commit';Bad=$next},@{Name='processes';Bad='unhealthy'},@{Name='ok';Bad=$false})){
    $old=$script:response.($case.Name)
    $script:response.($case.Name)=$case.Bad
    Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $live -Apply} '*EC2 revision or process health*'
    $script:response.($case.Name)=$old
}
$script:apiHealthy=$false
Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $live -Apply} '*Public API health failed*'
$script:apiHealthy=$true

foreach($case in @(@{Name='RequestedSites';Bad=@('App')},@{Name='BackendVerified';Bad=$true},
    @{Name='BackendAction';Bad='Deploy'},@{Name='BackendReleaseId';Bad=$release},@{Name='BackendVerified';Bad='false'})){
    $old=$journal.($case.Name)
    $journal.($case.Name)=$case.Bad
    Write-ReleaseJson $journal $journalPath
    Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $live -Apply} '*unpublished recovery path is unsafe*'
    $journal.($case.Name)=$old
}
Write-ReleaseJson $journal $journalPath
Check ((Get-FileHash -LiteralPath $journalPath).Hash -ceq $hash) 'Fixture journal changed.'
[IO.File]::WriteAllText($commandPath,'{}')
Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $live -Apply} '*unpublished recovery path is unsafe*'
Move-Item -LiteralPath $commandPath -Destination (Join-Path (Split-Path -Parent $journalPath) 'fixture-tested-command.json')

$journal | Add-Member -NotePropertyName SourceHead -NotePropertyValue ('a'*40)
Write-ReleaseJson $journal $journalPath
Reject {Invoke-LocalReleaseReconciliation $config $stateRoot $release $live -Apply} '*unpublished recovery path is unsafe*'
$journal.SourceHead=''
Write-ReleaseJson $journal $journalPath
Check ((Invoke-LocalReleaseReconciliation $config $stateRoot $release $live).Disposition -ceq 'verified-external-revision') 'Empty SourceHead did not recover.'
$journal.PSObject.Properties.Remove('SourceHead')
Write-ReleaseJson $journal $journalPath

$preview=Invoke-LocalReleaseReconciliation $config $stateRoot $release $live
Check ($preview.Disposition -ceq 'verified-external-revision' -and !$preview.Reconciled -and !(Test-Path -LiteralPath $proofPath)) 'Preview created a receipt.'
$result=Invoke-LocalReleaseReconciliation $config $stateRoot $release $live -Apply
$saved=Read-ReleaseReconciliation $journalPath $journal
Check ($result.Reconciled -and $saved.Disposition -ceq 'verified-external-revision' -and
    $saved.PublishedBranchCommit -ceq $next -and $saved.PublicApiVerified -and !$saved.BackendReleaseId -and !$saved.BackendJournalHash) 'Wrong external revision receipt.'
$count=$script:actions.Count
$proofHash=(Get-FileHash -LiteralPath $proofPath).Hash
$repeat=Invoke-LocalReleaseReconciliation $config $stateRoot $release $live -Apply
Check ($repeat.Reconciled -and $script:actions.Count -eq $count -and (Get-FileHash -LiteralPath $proofPath).Hash -ceq $proofHash) 'Recovery repeated or rewrote verification.'
Check ((Get-FileHash -LiteralPath $journalPath).Hash -ceq $hash) 'Recovery mutated the original journal.'

$receipt=[IO.File]::ReadAllText($proofPath)
foreach($case in @(@{Name='Disposition';Bad='unpublished-same-commit'},@{Name='BackendReleaseId';Bad=$release},@{Name='PublishedBranchCommit';Bad='invalid'})){
    $bad=$receipt|ConvertFrom-Json
    $bad.($case.Name)=$case.Bad
    Write-ReleaseJson $bad $proofPath
    Reject {Assert-WorkstationReleaseReady $stateRoot} '*receipt does not match*'
}
[IO.File]::WriteAllText($proofPath,$receipt)
Assert-WorkstationReleaseReady $stateRoot

# Run the real workstation entry script with dependencies already replaced by this fixture.
$configPath=Join-Path $fixture 'targets.json'
Write-ReleaseJson $config $configPath
$body=[IO.File]::ReadAllText((Join-Path $repo 'scripts/release-stratops.ps1'))
$body=$body -replace '(?m)^\. \(Join-Path \$PSScriptRoot .+?\)\r?$',''
$body=$body -replace '(?m)^\$root=.*$', '$root=$fixture'
$entry=[scriptblock]::Create($body)
Reject {& $entry -Backend -ExpectedCommit $next -ConfigFile $configPath -Execute} '*AWS preflight exit 255*'
Check ((Get-Content -LiteralPath $pointer -Raw) -ceq $release) 'The failed preflight replaced the previous journal pointer.'
Check (@(Get-ChildItem -LiteralPath $stateRoot -Directory).Count -eq 2) 'The failed preflight was not retained in history.'
Assert-WorkstationReleaseReady $stateRoot
$count=$script:actions.Count
& $entry -Backend -ExpectedCommit $next -ConfigFile $configPath -DryRun
Check ($script:actions.Count -eq $count) 'The subsequent deployment preview issued a backend command.'
Write-Host 'PASS: interrupted preflight identity, remote revision and health, receipt validation and repeat, and next release gate.'
