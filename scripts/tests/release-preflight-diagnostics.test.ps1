$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $repo 'scripts/release/Release.Common.ps1')
function Assert-True($value,$message){if(!$value){throw $message}}
$pass=0
$secret='NEVER_PRINT_THIS_PRIVATE_VALUE'
Set-ReleaseValidationStage 'notam.json'
$failure=New-Object InvalidOperationException ("secret payload $secret")
$failure.Data['StratOpsNativeExitCode']=128
$record=New-Object Management.Automation.ErrorRecord $failure,'private-id',([Management.Automation.ErrorCategory]::InvalidOperation),$secret
$safe=Get-ReleaseFailureSummary $record
Assert-True ($safe -eq 'STRATOPS_VALIDATION_FAILED stage=notam.json native_exit=128' -and !$safe.Contains($secret)) 'Exception details leaked';$pass++

# Test the actual protected PM2 validators with fixture data; do not execute the runner entry point.
$tokens=$null;$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile((Join-Path $repo 'scripts/release/Invoke-StratOpsBackend.ps1'),[ref]$tokens,[ref]$errors)
Assert-True (!$errors.Count) 'Runner parse failed';$pass++
$fn=$tree.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-VerifiedProcesses'},$true)
Invoke-Expression $fn.Extent.Text
$actualRepo=$repo;$repo='C:\websites\warzone-worker\warzone';$pm2='fixture-pm2';$env:PM2_HOME='C:\pm2'
$script:rows=@('api','worker','frontend'|ForEach-Object{[pscustomobject]@{name=('warzone-'+$_);pm2_env=[pscustomobject]@{status='online';NODE_ENV='production';pm_cwd=$(if($_ -eq 'frontend'){$repo}else{Join-Path $repo ('apps/'+$_)});PRIVATE=$secret}}})
function Test-Path {param($LiteralPath,$PathType) return $true}
function Get-Content {param($LiteralPath,[switch]$Raw) return '1234'}
function Get-Process {param($Id,$ErrorAction) return @{Id=1234;ProcessName='node'}}
function Get-CimInstance {param($ClassName,$Filter) return @{CommandLine='node pm2/lib/Daemon.js'}}
function Invoke-CimMethod {param($InputObject,$MethodName) return @{User='SYSTEM'}}
function Invoke-ReleaseNative {param($Program,[string[]]$Arguments) return (ConvertTo-Json -InputObject $script:rows -Depth 15)}
$null=Get-VerifiedProcesses;$pass++
foreach($case in @('status','environment','directory')){
 $property=if($case -eq 'directory'){'pm_cwd'}elseif($case -eq 'environment'){'NODE_ENV'}else{'status'}
 $old=$script:rows[2].pm2_env.$property;$script:rows[2].pm2_env.$property=$secret
 $caught=$false
 try{$null=Get-VerifiedProcesses}catch{$caught=$true;$safe=Get-ReleaseFailureSummary $_}
 Assert-True ($caught -and $safe -eq "STRATOPS_VALIDATION_FAILED stage=pm2.process.warzone-frontend.$case" -and !$safe.Contains($secret)) 'PM2 failed stage was hidden or exposed values';$pass++
 $script:rows[2].pm2_env.$property=$old
}
$script:rows[2].pm2_env.PSObject.Properties.Remove('NODE_ENV')
$caught=$false;try{$null=Get-VerifiedProcesses}catch{$caught=$true;$safe=Get-ReleaseFailureSummary $_}
Assert-True ($caught -and $safe -eq 'STRATOPS_VALIDATION_FAILED stage=pm2.process.warzone-frontend.environment') 'Missing field did not identify environment gate';$pass++

# Diagnostic script fixture: replace only its native read wrapper; all files/processes/HTTP are mocked.
$repo=$actualRepo
$source=[IO.File]::ReadAllText((Join-Path $repo 'scripts/release/Diagnose-StratOpsPreflight.ps1'))
$tree=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
Assert-True (!$errors.Count) 'Diagnostic parse failed';$pass++
$native=$tree.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-ReadNative'},$true)
$replacement=@'
function Invoke-ReadNative {
 param([string]$Program,[string[]]$Arguments)
 if($Program -like '*pm2.cmd'){return $global:diagFixtureRows}
 if($Program -ne 'git'){throw 'Unexpected native executable'}
 if($Arguments[0] -eq 'rev-parse'){return ('a'*40)}
 if($Arguments[0] -eq 'remote'){return ('https://'+$global:diagPrivate+'@github.com/example/private.git')}
 if($Arguments[0] -eq 'branch'){return 'main'}
 if($Arguments -contains ':(top,literal).generated/reports'){return (' D .generated/reports/'+$global:diagPrivate+'.jpg')}
 return ''
}
'@
$scriptBlock=[scriptblock]::Create($source.Replace($native.Extent.Text,$replacement))
$global:diagPrivate=$secret
$global:diagFixtureRows=ConvertTo-Json -InputObject @([pscustomobject]@{name='warzone-api';pm2_env=[pscustomobject]@{status='online';NODE_ENV='production';pm_cwd='C:\websites\warzone-worker\warzone\apps\api';PRIVATE=$secret}}) -Depth 15
function Get-Content {
 param($LiteralPath,[switch]$Raw)
 if($LiteralPath -like '*config.json'){return '{"Repository":"C:\\websites\\warzone-worker\\warzone","BackupRoot":"C:\\ProgramData\\StratOpsDeploy\\releases","Branch":"main","GitUrl":"https://github.com/battlespacex/warzone.git","ApiHealthUrl":"http://127.0.0.1:8080/health","ApiNoticeUrl":"http://127.0.0.1:8080/notices?minLat=11&maxLat=43&minLon=23&maxLon=65&limit=1&military=all&status=live"}'}
 return '1234'
}
function Test-Path {param($LiteralPath,$PathType) return !($LiteralPath -like '*.lock')}
function Push-Location {param($Path)}
function Pop-Location {}
function Invoke-RestMethod {param($Uri,$Method,$TimeoutSec) return @{ok=$true}}
function Invoke-WebRequest {param($Uri,[switch]$UseBasicParsing,$Method,$Headers,$TimeoutSec) return @{StatusCode=200;Content=('{"state":"ready","notices":[],"providers":{"private":"'+$global:diagPrivate+'"}}');Headers=@{'Access-Control-Allow-Origin'='https://app.stratops.space'}}}
$result=@(& $scriptBlock)
$printed=ConvertTo-Json -InputObject $result -Depth 15
Assert-True (!$printed.Contains($secret)) 'Read-only diagnostics exposed private PM2/provider/Git data';$pass++
Assert-True (@($result|Where-Object{$_.Stage -eq 'notam.cors' -and $_.Passed}).Count -eq 1) 'Diagnostic fixture never reached NOTAM checks';$pass++
Assert-True (@($result|Where-Object{$_.Stage -eq 'pm2.process.warzone-worker.unique' -and !$_.Passed}).Count -eq 1) 'Diagnostic did not report missing required process';$pass++
# Verify no native mutation commands were added to the standalone script.
Assert-True ($source -notmatch 'New-Item|Copy-Item|Remove-Item|Set-Content|WriteAllText|OpenOrCreate|Invoke-ReadNative[^\r\n]*restart') 'Diagnostic contains filesystem/service mutation';$pass++
Write-Host "PASS: $pass preflight reporting/diagnostic privacy checks; mocked native, filesystem and HTTP probes."
