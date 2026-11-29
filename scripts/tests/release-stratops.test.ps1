# Pure local tests: mocked AWS, native commands and HTTP; no cloud mutation or service restart.
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $repo 'scripts/release/Release.Common.ps1')
function Assert-True($value,$message){if(!$value){throw $message}}
$fixture=Join-Path $repo ('.generated/release-tests/'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixture -Force|Out-Null
$config=Get-Content (Join-Path $repo 'scripts/release/targets.json') -Raw|ConvertFrom-Json
$config.ExpectedAccountId='111111111111'
$single=Join-Path $fixture 'single.json';Write-ReleaseJson @('one') $single;Assert-True ((Get-Content -LiteralPath $single -Raw).Trim().StartsWith('[')) 'Single-item JSON array was flattened'
$script:calls=New-Object 'System.Collections.Generic.List[object]'
$script:remote=@{};$script:distribution=$null;$script:owner='111111111111';$script:failUpload=$false;$script:remoteFailure=$false
function Invoke-ReleaseAws {
 param($Config,[string[]]$Arguments)
 $script:calls.Add($Arguments)
 switch ($Arguments[0]+' '+$Arguments[1]) {
  'sts get-caller-identity' {return (@{Account=$script:owner}|ConvertTo-Json)}
  'cloudfront get-distribution' {return ($script:distribution|ConvertTo-Json -Depth 20)}
  's3api head-bucket' {return ''}
  's3api list-objects-v2' {return (@{Contents=@($script:remote.Values)}|ConvertTo-Json -Depth 8)}
  's3api get-object' { $key=$Arguments[[Array]::IndexOf($Arguments,'--key')+1];$out=$Arguments[$Arguments.Length-3];[IO.File]::WriteAllText($out,$script:remote[$key].Body);return '{"ContentType":"text/html","CacheControl":"no-cache"}' }
  's3 cp' {if($script:failUpload){throw 'mock upload failure'};return ''}
  'cloudfront create-invalidation' {return 'INV1'}
  'cloudfront wait' {return ''}
  'ssm send-command' {$parameter=$Arguments[[Array]::IndexOf($Arguments,'--parameters')+1];Assert-True ($parameter.StartsWith('file://')) 'SSM JSON was passed through native quoting';$script:lastParameterFile=$parameter.Substring(7);$values=Get-Content -LiteralPath $script:lastParameterFile -Raw|ConvertFrom-Json;Assert-True ($values.Action[0] -eq 'Preflight' -and @($values.PSObject.Properties).Count -eq 5) 'SSM payload includes unexpected fields';return '{"Command":{"CommandId":"test-command"}}'}
  'ssm get-command-invocation' {if($script:remoteFailure){return '{"Status":"Failed","StandardErrorContent":"STRATOPS_VALIDATION_FAILED stage=notam.cors\nPRIVATE_NOT_FOR_OUTPUT","StandardOutputContent":"PRIVATE_NOT_FOR_OUTPUT"}'};return '{"Status":"Success","StandardOutputContent":"{\"ok\":true}"}'}
  default {throw 'Unexpected mock AWS operation'}
 }
}
function Reset-Distribution {
 $script:distribution=@{Distribution=@{ARN='arn:aws:cloudfront::111111111111:distribution/E2EFV9935XX3MV';DistributionConfig=@{Enabled=$true;Aliases=@{Items=@('app.stratops.space')};DefaultCacheBehavior=@{TargetOriginId='app'};CacheBehaviors=@{Quantity=0};Origins=@{Items=@(@{Id='app';DomainName='warzone.battlespacex.com.s3.us-east-1.amazonaws.com';OriginPath='';S3OriginConfig=@{OriginAccessIdentity=''}})}}}}
}
$pass=0
foreach($file in @('scripts/release-stratops.ps1','scripts/release/Release.Common.ps1','scripts/release/Invoke-StratOpsBackend.ps1')){$tokens=$null;$errors=$null;$null=[Management.Automation.Language.Parser]::ParseFile((Join-Path $repo $file),[ref]$tokens,[ref]$errors);Assert-True (!$errors.Count) "Parse failed: $file";$pass++}
Assert-ReleaseAccount $config;$pass++
$script:owner='222222222222';$failed=$false;try{Assert-ReleaseAccount $config}catch{$failed=$true};Assert-True $failed 'Wrong account accepted';$pass++;$script:owner=$config.ExpectedAccountId
foreach($path in @('../escape','apps/api/.env.production','a//b','a.key')){$failed=$false;try{Assert-ReleasePath $path}catch{$failed=$true};Assert-True $failed 'Unsafe path accepted';$pass++}
Reset-Distribution;Assert-SiteTarget $config $config.App @('assets/js/chunk.js','pages/index.html');$pass++
foreach($mode in @('alias','bucket','origin-path','behavior')){
 Reset-Distribution
 switch($mode){'alias'{$script:distribution.Distribution.DistributionConfig.Aliases.Items=@('other.test')};'bucket'{$script:distribution.Distribution.DistributionConfig.Origins.Items[0].DomainName='other.s3.amazonaws.com'};'origin-path'{$script:distribution.Distribution.DistributionConfig.Origins.Items[0].OriginPath='/other'};'behavior'{$script:distribution.Distribution.DistributionConfig.CacheBehaviors=@{Items=@(@{PathPattern='assets/*';TargetOriginId='other'})}}}
 $failed=$false;try{Assert-SiteTarget $config $config.App @('assets/js/chunk.js')}catch{$failed=$true};Assert-True $failed "Unsafe distribution accepted: $mode";$pass++
}
Reset-Distribution
$build=Join-Path $fixture 'build';New-Item -ItemType Directory -Path (Join-Path $build 'assets') -Force|Out-Null
[IO.File]::WriteAllText((Join-Path $build 'assets/a.js'),'same');[IO.File]::WriteAllText((Join-Path $build 'index.html'),'new');
$script:remote=@{'assets/a.js'=@{Key='assets/a.js';Size=4;ETag='"'+(Get-FileHash (Join-Path $build 'assets/a.js') -Algorithm MD5).Hash.ToLowerInvariant()+'"';Body='same'};'index.html'=@{Key='index.html';Size=3;ETag='"multipart-2"';Body='old'}}
$plan=@(Get-SitePlan $config $config.App $build (Join-Path $fixture 'backup'))
Assert-True ($plan.Count -eq 1 -and $plan[0].Key -eq 'index.html') 'Unchanged object was scheduled for upload';$pass++
Assert-True ((Get-Content -LiteralPath $plan[0].Backup -Raw) -eq 'old') 'Rollback backup missing';$pass++
$journal=@{Sites=@(@{Plan=$plan})};$journalPath=Join-Path $fixture 'journal.json';$script:calls.Clear()
Publish-SitePlan $config $config.App $plan $journalPath $journal
Assert-True (@($script:calls|Where-Object{$_[0] -eq 's3'}).Count -eq 1) 'Upload count wrong';$pass++
Assert-True (@($script:calls|Where-Object{$_ -contains 'create-invalidation'}).Count -eq 1) 'Invalidation not bounded';$pass++
$script:calls.Clear();Publish-SitePlan $config $config.App @() $journalPath $journal
Assert-True ($script:calls.Count -eq 0) 'No-op release wrote to AWS';$pass++
$script:failUpload=$true;$script:calls.Clear();$failed=$false;try{Publish-SitePlan $config $config.App $plan $journalPath $journal}catch{$failed=$true}
Assert-True $failed 'Upload failure ignored';Assert-True (@($script:calls|Where-Object{$_ -contains 'create-invalidation'}).Count -eq 0) 'Invalidation ran after upload failed';$pass++
# Reject a write when build bytes drifted after planning.
$script:failUpload=$false;[IO.File]::WriteAllText($plan[0].Source,'changed');$script:calls.Clear();$failed=$false;try{Publish-SitePlan $config $config.App $plan $journalPath $journal}catch{$failed=$true}
Assert-True ($failed -and $script:calls.Count -eq 0) 'Build drift was published';$pass++
function Start-Sleep {param($Seconds)}
$config.DocumentHash='a'*64
$result=Invoke-ControlledBackend $config 'Preflight' '20261128T210000Z-1234abcd' ('a'*40) 'none'
Assert-True ($result.ok -and !(Test-Path -LiteralPath $script:lastParameterFile)) 'SSM parameter file was not cleaned';$pass++
$script:remoteFailure=$true;$caught=$false;$message=''
try{$null=Invoke-ControlledBackend $config 'Preflight' '20261128T210000Z-1234abcd' ('a'*40) 'none'}catch{$caught=$true;$message=$_.Exception.Message}
Assert-True ($caught -and $message.Contains('notam.cors') -and !$message.Contains('PRIVATE_NOT_FOR_OUTPUT')) 'SSM caller hid the stage or echoed private remote output';$pass++;$script:remoteFailure=$false
$config.DocumentHash='REQUIRED';$count=$script:calls.Count;$failed=$false;try{$null=Invoke-ControlledBackend $config 'Preflight' '20261128T210000Z-1234abcd' ('a'*40) 'none'}catch{$failed=$true};Assert-True ($failed -and $script:calls.Count -eq $count) 'Unpinned SSM document was invoked';$pass++
# Extract only the actual protected runner function; never execute its production entry point.
$runner=Join-Path $repo 'scripts/release/Invoke-StratOpsBackend.ps1';$tokens=$null;$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile($runner,[ref]$tokens,[ref]$errors)
$fn=$tree.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-VerifiedProcesses'},$true)
Invoke-Expression $fn.Extent.Text
$savedRepo=$repo;$repo='C:\websites\warzone-worker\warzone';$env:PM2_HOME=$fixture;$pm2='mock-pm2'
[IO.File]::WriteAllText((Join-Path $fixture 'pm2.pid'),'1234')
$script:daemonCommand='node pm2/lib/Daemon.js';$script:pm2Calls=0
$script:processes=@(@{name='warzone-api';pid=1;pm2_env=@{status='online';NODE_ENV='production';pm_cwd="$repo\apps\api"}},@{name='warzone-worker';pid=2;pm2_env=@{status='online';NODE_ENV='production';pm_cwd="$repo\apps\worker"}},@{name='warzone-frontend';pid=3;pm2_env=@{status='online';NODE_ENV='production';pm_cwd=$repo}})
function Get-Process {param($Id,$ErrorAction) return @{Id=1234;ProcessName='node'}}
function Get-CimInstance {param($ClassName,$Filter) return @{CommandLine=$script:daemonCommand}}
function Invoke-CimMethod {param($InputObject,$MethodName) return @{User='SYSTEM'}}
function Invoke-ReleaseNative {param($Program,[string[]]$Arguments) $script:pm2Calls++;return ($script:processes|ConvertTo-Json -Depth 10)}
$rows=Get-VerifiedProcesses;Assert-True ($rows.Count -eq 3) 'Verified PM2 baseline rejected';$pass++
$script:processes[1].pm2_env.status='errored';$failed=$false;try{$null=Get-VerifiedProcesses}catch{$failed=$true};Assert-True $failed 'Unhealthy process accepted for deployment';$pass++
$rows=Get-VerifiedProcesses -AllowUnhealthy;Assert-True ($rows.Count -eq 3) 'Recovery cannot inspect an errored StratOps process';$pass++;$script:processes[1].pm2_env.status='online'
$script:daemonCommand='node unrelated.js';$beforeCalls=$script:pm2Calls;$failed=$false;try{$null=Get-VerifiedProcesses}catch{$failed=$true};Assert-True ($failed -and $beforeCalls -eq $script:pm2Calls) 'PM2 command issued before verifying daemon';$pass++
$script:daemonCommand='node pm2/lib/Daemon.js';$script:processes[1].pm2_env.pm_cwd='C:\another-site';$failed=$false;try{$null=Get-VerifiedProcesses}catch{$failed=$true};Assert-True $failed 'Unrelated PM2 cwd accepted';$pass++
$repo=$savedRepo
# Exercise the real master entry point with all mutation binaries guarded.
$global:releaseUnexpected=0
function global:aws {$global:releaseUnexpected++;throw 'AWS must not execute in this preview test'}
function global:npm {$global:releaseUnexpected++;throw 'npm must not execute in this preview test'}
$previewConfig=Join-Path $fixture 'targets.json';$config.ExpectedAccountId='REQUIRED';Write-ReleaseJson $config $previewConfig
& (Join-Path $repo 'scripts/release-stratops.ps1') -All -DryRun -ConfigFile $previewConfig *> $null
Assert-True ($global:releaseUnexpected -eq 0) 'Preview ran a cloud/build mutation';$pass++
$failed=$false;try{& (Join-Path $repo 'scripts/release-stratops.ps1') -All -Execute -ConfigFile $previewConfig *> $null}catch{$failed=$true}
Assert-True ($failed -and $global:releaseUnexpected -eq 0) 'Unconfigured execution reached AWS';$pass++
Remove-Item Function:\global:aws,Function:\global:npm
Write-Host "PASS: $pass local release safety scenarios. No AWS calls, Git writes or PM2 operations."
