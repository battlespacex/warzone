$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $repo 'scripts/release/Release.Common.ps1')
function Assert-True($condition,$message){if(!$condition){throw $message}}
class OptionalHttpFailure : System.Exception { [object]$Response; OptionalHttpFailure([int]$code){$this.Response=[pscustomobject]@{StatusCode=$code}} }
$script:status=200;$script:state='ready';$script:cors=$true;$script:invalid=$false;$script:health=$true;$script:noticeCalls=0
function Invoke-WebRequest {
 param($Uri,[switch]$UseBasicParsing,$Headers,$TimeoutSec)
 $script:noticeCalls++
 if($script:status -ne 200){throw [OptionalHttpFailure]::new($script:status)}
 $body=if($script:invalid){'<html>PRIVATE_PROVIDER_ERROR</html>'}else{@{state=$script:state;notices=@();providers=@{private='NEVER_PRINT'}}|ConvertTo-Json -Compress}
 return @{StatusCode=200;Content=$body;Headers=@{'Access-Control-Allow-Origin'=$(if($script:cors){'https://app.stratops.space'}else{'wrong'})}}
}
function Invoke-RestMethod {param($Uri,$TimeoutSec) return @{ok=$script:health}}
function Start-Sleep {param($Seconds)}
$pass=0
$r=Get-OptionalNotamHealth 'http://127.0.0.1:8080/notices?limit=1' -IntegrationRequired
Assert-True ($r.level -eq 'ok') 'Ready/empty notice list should pass';$pass++
foreach($state in @('unconfigured','unavailable','stale')){$script:state=$state;$r=Get-OptionalNotamHealth 'http://127.0.0.1:8080/notices?limit=1' -IntegrationRequired;Assert-True ($r.level -eq 'warning' -and $r.code -eq ('provider_'+$state)) 'Provider state blocked deployment';$pass++}
foreach($status in @(401,403,429,500,502,503,504)){$script:status=$status;$r=Get-OptionalNotamHealth 'http://127.0.0.1:8080/notices?limit=1' -IntegrationRequired;Assert-True ($r.level -eq 'warning' -and $r.http -eq $status) 'Provider HTTP availability blocked release';$pass++}
$script:status=404;$failed=$false;try{$null=Get-OptionalNotamHealth 'http://127.0.0.1:8080/notices?limit=1' -IntegrationRequired}catch{$failed=$true};Assert-True $failed 'Missing app/backend notice route was ignored';$pass++
$r=Get-OptionalNotamHealth 'http://127.0.0.1:8080/notices?limit=1';Assert-True ($r.level -eq 'warning') 'Marketing was blocked by optional integration';$pass++
$script:status=200;$script:state='ready';$script:invalid=$true;$failed=$false;try{$null=Get-OptionalNotamHealth 'http://127.0.0.1:8080/notices?limit=1' -IntegrationRequired}catch{$failed=$true};Assert-True $failed 'Invalid notice JSON was accepted';$pass++
$script:invalid=$false;$script:cors=$false;$failed=$false;try{$null=Get-OptionalNotamHealth 'http://127.0.0.1:8080/notices?limit=1' -IntegrationRequired}catch{$failed=$true};Assert-True $failed 'Notice CORS protection weakened';$pass++
$r=Get-OptionalNotamHealth 'http://127.0.0.1:8080/notices?limit=1';Assert-True ($r.level -eq 'warning') 'Marketing unrelated CORS warning blocked site';$pass++
$script:cors=$true;$tokens=$null;$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile((Join-Path $repo 'scripts/release/Invoke-StratOpsBackend.ps1'),[ref]$tokens,[ref]$errors)
$fn=$tree.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-ServerHealth'},$true);Invoke-Expression $fn.Extent.Text
$config=@{ApiHealthUrl='http://127.0.0.1:8080/health';ApiNoticeUrl='http://127.0.0.1:8080/notices?limit=1'}
$script:health=$false;$script:noticeCalls=0;$failed=$false;try{$null=Assert-ServerHealth}catch{$failed=$true}
Assert-True ($failed -and $script:noticeCalls -eq 0) 'Core API failure must remain fatal before optional notice query';$pass++
$script:health=$true;$script:state='unconfigured';$r=@(Assert-ServerHealth);Assert-True ($r.Count -eq 1 -and $r[0].level -eq 'warning') 'Health helper emitted extra/private output';$pass++
$failed=$false;try{& (Join-Path $repo 'scripts/release-stratops.ps1') -EnvPatchFile 'C:\does-not-exist.json' -Execute}catch{$failed=$_.Exception.Message -like '*disabled*'}
Assert-True $failed 'Generic automated environment update was not blocked before file reads';$pass++
$actualRepo=$repo;$repo='C:\websites\warzone-worker\warzone'
$fn=$tree.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-PendingNotacServices'},$true);Invoke-Expression ($fn.Extent.Text.Replace('$PSScriptRoot',"'C:\ProgramData\StratOpsDeploy'"))
$script:markerExists=$false;$script:markerHash='a'*64
$script:markerFiles=@('api','worker'|ForEach-Object{[pscustomobject]@{component=$_;target=(Join-Path $repo ('apps/'+$_+'/.env.production'));after=('a'*64)}})
function Test-Path {param($LiteralPath) return $script:markerExists}
function Get-Content {param($LiteralPath,[switch]$Raw) return (@{files=$script:markerFiles}|ConvertTo-Json -Depth 10)}
function Get-FileHash {param($LiteralPath) return @{Hash=$script:markerHash}}
Assert-True (@(Get-PendingNotacServices).Count -eq 0) 'No marker requested a restart';$pass++
$script:markerExists=$true;$services=@(Get-PendingNotacServices);Assert-True ($services.Count -eq 2 -and 'warzone-api' -in $services -and 'warzone-worker' -in $services) 'Changed NOTAC files did not select exactly their services';$pass++
$old=$script:markerFiles[0].target;$script:markerFiles[0].target='C:\another-site\.env.production';$failed=$false;try{$null=Get-PendingNotacServices}catch{$failed=$true};Assert-True $failed 'Unrelated environment target was accepted';$pass++;$script:markerFiles[0].target=$old
$script:markerHash='b'*64;$failed=$false;try{$null=Get-PendingNotacServices}catch{$failed=$true};Assert-True $failed 'Post-setup environment edits were silently activated';$pass++
Write-Host "PASS: $pass finalization health/environment scenarios; no production calls or mutations."
