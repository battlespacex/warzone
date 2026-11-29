# Mocked Git only: no commits, index changes, checkout, pull or runtime writes.
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $repo 'scripts/release/Release.Common.ps1')
$script:staged='';$script:unmerged='';$script:source='';$script:runtime='';$script:upstream=''
$script:calls=New-Object 'System.Collections.Generic.List[object]'
function Invoke-ReleaseNative {
 param([string]$Program,[string[]]$Arguments)
 if($Program -ne 'git'){throw 'Unexpected executable'}
 $script:calls.Add($Arguments)
 if($Arguments[0] -eq 'diff' -and $Arguments -contains '--cached'){return $script:staged}
 if($Arguments[0] -eq 'ls-files'){return $script:unmerged}
 if($Arguments[0] -eq 'status' -and $Arguments -contains ':(top,literal,exclude).generated/reports'){return $script:source}
 if($Arguments[0] -eq 'status' -and $Arguments -contains ':(top,literal).generated/reports'){return $script:runtime}
 if($Arguments[0] -eq 'diff' -and $Arguments -contains '--no-renames'){return $script:upstream}
 throw 'Unexpected Git operation'
}
function Assert-True($value,$message){if(!$value){throw $message}}
function Must-Fail($work){$failed=$false;try{& $work|Out-Null}catch{$failed=$true};Assert-True $failed 'Unsafe state passed'}
$pass=0
$script:runtime=(1..4|ForEach-Object{" D .generated/reports/daily/global/2026-09-10/images/fixture-$_.jpg"}) -join "`n"
$state=Get-ServerSourceState;Assert-True ($state.RuntimeEntries -eq 4) 'Four runtime deletions should be preserved, not block source deployment';$pass++
$script:runtime=' M .generated/reports/weekly/global/report.html';$state=Get-ServerSourceState;Assert-True ($state.RuntimeEntries -eq 1) 'Runtime modification blocked';$pass++
foreach($dirty in @(' M apps/api/src/index.js',' M apps/worker/src/index.js','?? apps/shared/unreviewed.js',' M .generated/recovery-harness/important.js',' D dev/assets/js/essential.js')){
 $script:source=$dirty;Must-Fail {Get-ServerSourceState};$pass++
}
$script:source='';$script:staged='.generated/reports/daily/global/report.html';Must-Fail {Get-ServerSourceState};$pass++
$script:staged='';$script:unmerged='100644 hash 1 .generated/reports/conflict.html';Must-Fail {Get-ServerSourceState};$pass++
$script:unmerged='';$script:upstream='.generated/reports/daily/global/report.html';Must-Fail {Assert-ServerRuntimeUntouched ('a'*40) ('b'*40)};$pass++
$script:upstream='';Assert-ServerRuntimeUntouched ('a'*40) ('b'*40);$pass++
$runner=Get-Content -LiteralPath (Join-Path $repo 'scripts/release/Invoke-StratOpsBackend.ps1') -Raw
Assert-True ($runner.Contains("@('pull','--ff-only','origin',`$Commit)")) 'Pull must use the inspected immutable commit';$pass++
Assert-True ($script:calls.TrueForAll([Predicate[object]]{param($a) $a[0] -in @('diff','status','ls-files')})) 'Runtime preflight performed a Git mutation';$pass++
Write-Host "PASS: $pass runtime/source boundary scenarios; only mocked read-only Git operations."
