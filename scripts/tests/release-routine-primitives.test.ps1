$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $root 'scripts/release/Release.Common.ps1')
function Replace-ReleaseJournalFile($Source,$Destination){Copy-Item -LiteralPath $Source -Destination $Destination -Force}
$config=Get-Content (Join-Path $root 'scripts/release/targets.json') -Raw|ConvertFrom-Json
$config.DocumentHash='a'*64
$fixture=Join-Path $root ('.generated/routine-primitives/'+[guid]::NewGuid().ToString('N'));New-Item -ItemType Directory -Path $fixture|Out-Null
$pass=0
function Assert-True($Value,[string]$Message){if(!$Value){throw $Message};$script:pass++}
$script:sends=0;$script:remoteFailure=$false
function Invoke-ReleaseAws {
 param($Config,[string[]]$Arguments)
 if($Arguments[1] -eq 'send-command'){$script:sends++;return '{"Command":{"CommandId":"saved-command"}}'}
 if($Arguments[1] -eq 'get-command-invocation'){
    if($script:remoteFailure){return '{"Status":"Failed","StandardErrorContent":"STRATOPS_VALIDATION_FAILED stage=git.source.status native_exit=7\nPRIVATE_VALUE","StandardOutputContent":"PRIVATE_VALUE"}'}
    return '{"Status":"Success","StandardOutputContent":"{\"ok\":true,\"commit\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"}"}'
 }
 throw 'Unexpected AWS mock call'
}
function Start-Sleep {param($Seconds)}
$path=Join-Path $fixture 'command.json';$id='20261129T142053Z-48c78b18';$commit='a'*40
$null=Invoke-ControlledBackend $config 'Deploy' $id $commit 'none' 'none' -CommandRecordPath $path
$null=Invoke-ControlledBackend $config 'Deploy' $id $commit 'none' 'none' -CommandRecordPath $path
Assert-True ($script:sends -eq 1) 'Retry resubmitted a recorded backend command'
$failed=$false;try{$null=Invoke-ControlledBackend $config 'Deploy' $id ('b'*40) 'none' 'none' -CommandRecordPath $path}catch{$failed=$true}
Assert-True ($failed -and $script:sends -eq 1) 'Saved backend command accepted changed commit'
$record=Get-Content -LiteralPath $path -Raw|ConvertFrom-Json;$record.CommandId=$null;Write-ReleaseJson $record $path
$failed=$false;try{$null=Invoke-ControlledBackend $config 'Deploy' $id $commit 'none' 'none' -CommandRecordPath $path}catch{$failed=$true}
Assert-True ($failed -and $script:sends -eq 1) 'Uncertain submission was duplicated'
$script:remoteFailure=$true;$failed=$false
try{$null=Invoke-ControlledBackend $config 'Preflight' $id $commit 'none'}catch{$failed=$true;Assert-True ($_.Exception.Data['StratOpsStage'] -eq 'git.source.status' -and $_.Exception.Data['StratOpsNativeExitCode'] -eq 7 -and $_.Exception.Message -notmatch 'PRIVATE_VALUE') 'Remote failure lost sanitized stage/exit or leaked content'}
Assert-True $failed 'Terminal SSM failure ignored'
# Exercise actual native classifier with a function double, never the AWS binary.
$script:mockNative='Error loading SSO Token: cached token has expired'
function aws {$global:LASTEXITCODE=255;Write-Output $script:mockNative}
$caught=$null;try{$null=Invoke-ReleaseNative aws @('sts','get-caller-identity')}catch{$caught=$_}
Assert-True ($caught -and $caught.Exception.Data['StratOpsSsoExpired'] -and $caught.Exception.Data['StratOpsNativeExitCode'] -eq 255 -and $caught.Exception.Message -notmatch 'cached token') 'SSO failure classification leaked native output or lost exit'
$script:mockNative='Failed to connect to proxy PRIVATE_VALUE';$caught=$null
try{$null=Invoke-ReleaseNative aws @('sts','get-caller-identity')}catch{$caught=$_}
Assert-True ($caught -and !$caught.Exception.Data['StratOpsSsoExpired'] -and $caught.Exception.Message -notmatch 'PRIVATE_VALUE') 'Proxy failure incorrectly classified as expired SSO'
Remove-Item Function:\aws
Write-Host "PASS: $pass SSM resume/native diagnostic scenarios; no AWS requests."
