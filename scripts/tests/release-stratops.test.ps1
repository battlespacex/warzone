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
  'cloudfront get-response-headers-policy' {return '{"ResponseHeadersPolicy":{"ResponseHeadersPolicyConfig":{"CustomHeadersConfig":{"Items":[{"Header":"Cache-Control","Value":"public","Override":true}]}}}}'}
  's3api head-bucket' {return ''}
  's3api list-objects-v2' {return (@{Contents=@($script:remote.Values)}|ConvertTo-Json -Depth 8)}
  's3api head-object' { $key=$Arguments[[Array]::IndexOf($Arguments,'--key')+1];$row=$script:remote[$key];return (@{ETag=$row.ETag;ContentType=$row['ContentType'];CacheControl=$row['CacheControl']}|ConvertTo-Json) }
  's3api get-object' { $key=$Arguments[[Array]::IndexOf($Arguments,'--key')+1];$out=$Arguments[$Arguments.Length-3];$row=$script:remote[$key];[IO.File]::WriteAllText($out,$row.Body);return (@{ETag=$row.ETag;ContentType=$(if($row.ContainsKey('ContentType')){$row.ContentType}else{'text/html'});CacheControl=$(if($row.ContainsKey('CacheControl')){$row.CacheControl}else{'no-cache'});Metadata=@{fixture='keep'}}|ConvertTo-Json) }
  's3api copy-object' { $script:copyRequest=Get-Content -LiteralPath $Arguments[3].Substring(7) -Raw|ConvertFrom-Json;return '{}' }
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
function Add-ProtectedRoot {
 $d=$script:distribution.Distribution.DistributionConfig
 $d.DefaultRootObject=''
 $d.Origins.Items+=@{Id='stratops-api';DomainName='api.battlespacex.com';OriginPath='';CustomOriginConfig=@{}}
 $d.CacheBehaviors=@{Items=@(@{
  PathPattern='/';TargetOriginId='stratops-api';CachePolicyId='4135ea2d-6df8-44a3-9df3-4b5a84be39ad'
  OriginRequestPolicyId='b689b0a8-53d0-40ab-baf2-68738e2966ac'
  AllowedMethods=@{Items=@('GET','HEAD','POST','OPTIONS','PUT','PATCH','DELETE')}
  FunctionAssociations=@{Items=@(@{EventType='viewer-request';FunctionARN='arn:aws:cloudfront::111111111111:function/stratops-app-root'})}
 },@{PathPattern='/api/*';TargetOriginId='stratops-api'})}
}
Reset-Distribution;Add-ProtectedRoot
Assert-SiteTarget $config $config.App @('assets/js/chunk.js','pages/poster.html') -CheckEntryGateway;$pass++
foreach($key in @('','api/asset.js')){
 $message='';try{Assert-SiteTarget $config $config.App @($key) -CheckEntryGateway}catch{$message=$_.Exception.Message}
 Assert-True ($message.Contains("domain=app.stratops.space key='$key' behavior=") -and $message.Contains("originId='stratops-api' originPath='<empty>'")) 'Incorrectly routed upload key accepted or diagnostic fields missing';$pass++
}
foreach($mode in @('cache','origin','function','precedence','methods')){
 Reset-Distribution;Add-ProtectedRoot
 $d=$script:distribution.Distribution.DistributionConfig
 switch($mode){
  'cache'{$d.CacheBehaviors.Items[0].CachePolicyId='different'}
  'origin'{$d.Origins.Items[1].DomainName='other.test'}
  'function'{$d.CacheBehaviors.Items[0].FunctionAssociations=@{Quantity=0}}
  'methods'{$d.CacheBehaviors.Items[0].AllowedMethods=@{Items=@('GET','HEAD')}}
  'precedence'{$d.CacheBehaviors.Items=@(@{PathPattern='*';TargetOriginId='app'})+$d.CacheBehaviors.Items}
 }
 $message='';try{Assert-SiteTarget $config $config.App @('assets/js/chunk.js') -CheckEntryGateway}catch{$message=$_.Exception.Message}
 Assert-True ($message.Contains('Protected app root') -and $message.Contains("key='/'")) "Invalid gateway accepted: $mode";$pass++
}
foreach($mode in @('alias','bucket','origin-path','behavior')){
 Reset-Distribution
 switch($mode){'alias'{$script:distribution.Distribution.DistributionConfig.Aliases.Items=@('other.test')};'bucket'{$script:distribution.Distribution.DistributionConfig.Origins.Items[0].DomainName='other.s3.amazonaws.com'};'origin-path'{$script:distribution.Distribution.DistributionConfig.Origins.Items[0].OriginPath='/other'};'behavior'{$script:distribution.Distribution.DistributionConfig.CacheBehaviors=@{Items=@(@{PathPattern='assets/*';TargetOriginId='other'})}}}
 $message='';try{Assert-SiteTarget $config $config.App @('assets/js/chunk.js')}catch{$message=$_.Exception.Message};Assert-True ([bool]$message) "Unsafe distribution accepted: $mode"
 if($mode -ne 'alias'){Assert-True ($message.Contains("key='assets/js/chunk.js'") -and $message.Contains('behavior=') -and $message.Contains('originId=') -and $message.Contains('originPath=')) "Incomplete upload diagnostic: $mode"}
 $pass++
}
Reset-Distribution
$build=Join-Path $fixture 'build';New-Item -ItemType Directory -Path (Join-Path $build 'assets') -Force|Out-Null
[IO.File]::WriteAllText((Join-Path $build 'assets/a.js'),'same');[IO.File]::WriteAllText((Join-Path $build 'index.html'),'new');
$script:remote=@{'assets/a.js'=@{Key='assets/a.js';Size=4;ETag='"'+(Get-FileHash (Join-Path $build 'assets/a.js') -Algorithm MD5).Hash.ToLowerInvariant()+'"';Body='same';ContentType='application/javascript'};'index.html'=@{Key='index.html';Size=3;ETag='"multipart-2"';Body='old'}}
$plan=@(Get-SitePlan $config $config.App $build (Join-Path $fixture 'backup'))
Assert-True ($plan.Count -eq 1 -and $plan[0].Key -eq 'index.html') 'Unchanged object was scheduled for upload';$pass++
Assert-True (!@($script:calls|Where-Object {$_ -contains 'head-object'}).Count) 'Routine plan read unchanged object metadata';$pass++
Assert-True ((Get-Content -LiteralPath $plan[0].Backup -Raw) -eq 'old') 'Rollback backup missing';$pass++
$journal=@{Sites=@(@{Plan=$plan})};$journalPath=Join-Path $fixture 'journal.json';$script:calls.Clear()
$mimes=@{js='application/javascript';mjs='text/javascript';cjs='text/javascript';css='text/css';json='application/json';wasm='application/wasm';woff='font/woff';woff2='font/woff2';ttf='font/ttf';otf='font/otf';eot='application/vnd.ms-fontobject';pdf='application/pdf'}
foreach($extension in $mimes.Keys){Assert-True ((Get-ReleaseContentType "asset.$extension") -ceq $mimes[$extension]) "Wrong MIME mapping for $extension";$pass++}
Assert-True (Test-ReleaseContentType 'assets/a.mjs' 'application/javascript; charset=utf-8') 'Valid module MIME refused'
Assert-True (!(Test-ReleaseContentType 'assets/a.mjs' 'application/octet-stream')) 'Binary module MIME accepted'
$module='assets/worker.mjs';$modulePath=Join-Path $build $module
[IO.File]::WriteAllText($modulePath,'export{}')
$script:remote[$module]=@{Key=$module;Body='export{}';Size=8;ETag='"'+(Get-FileHash $modulePath -Algorithm MD5).Hash.ToLowerInvariant()+'"';ContentType='application/octet-stream'}
$repair=@(Get-SitePlan $config $config.App $build (Join-Path $fixture 'repair') -Keys @($module))
Assert-True ($repair.Count -eq 1 -and $repair[0].MetadataOnly -and $repair[0].ContentType -eq 'text/javascript') 'Equal bytes hid invalid metadata'
$script:calls.Clear();Publish-SitePlan $config $config.App $repair (Join-Path $fixture 'mime.json') @{Sites=@(@{Plan=$repair})} -SkipInvalidation
Assert-True ($script:calls.Count -eq 1 -and $script:copyRequest.CopySourceIfMatch -ceq $script:remote[$module].ETag -and $script:copyRequest.ExpectedSourceBucketOwner -ceq $config.ExpectedAccountId -and $script:copyRequest.Metadata.fixture -ceq 'keep' -and $script:copyRequest.CacheControl -ceq 'no-cache') 'Metadata repair did not preserve guarded origin copy inputs'
$script:remote[$module].ContentType='text/javascript; charset=utf-8'
Assert-True (@(Get-SitePlan $config $config.App $build (Join-Path $fixture 'repair') -Keys @($module)).Count -eq 0) 'Corrected module was scheduled again'
$pass+=3;$script:calls.Clear()
$terrain='assets/cesium/releases/1.143.0-0123456789abcdef-standard/Assets/approximateTerrainHeights.json'
$terrainFile=Join-Path $build $terrain
New-Item -ItemType Directory -Path (Split-Path -Parent $terrainFile) -Force | Out-Null
[IO.File]::WriteAllText($terrainFile,'{}')
$script:remote[$terrain]=@{Key=$terrain;Body='{}';Size=2;ETag='"'+(Get-FileHash $terrainFile -Algorithm MD5).Hash.ToLowerInvariant()+'"';ContentType='application/json';CacheControl='public, max-age=300'}
$cacheRepair=@(Get-SitePlan $config $config.App $build (Join-Path $fixture 'cache-repair') -Keys @($terrain))
Assert-True ($cacheRepair.Count -eq 1 -and $cacheRepair[0].MetadataOnly -and $cacheRepair[0].RepairCacheControl) 'Cache-only drift was skipped'
Assert-True (Test-SiteMetadata $cacheRepair[0] ([pscustomobject]$script:remote[$terrain]) -Prior) 'Prior cache metadata was not recognized'
Assert-True (!(Test-SiteMetadata $cacheRepair[0] ([pscustomobject]$script:remote[$terrain]))) 'Retry accepted unrepaired cache metadata'
$script:calls.Clear()
Publish-SitePlan $config $config.App $cacheRepair (Join-Path $fixture 'cache.json') @{Sites=@(@{Plan=$cacheRepair})} -SkipInvalidation
Assert-True ($script:calls.Count -eq 1 -and $script:copyRequest.ContentType -ceq 'application/json' -and $script:copyRequest.CacheControl -ceq 'public, max-age=31536000, immutable') 'Cache repair attempted to replace bytes or lost MIME'
$script:remote[$terrain].CacheControl='public, immutable, max-age=31536000'
Assert-True (@(Get-SitePlan $config $config.App $build (Join-Path $fixture 'cache-repair') -Keys @($terrain)).Count -eq 0) 'Correct cache generated another repair'
foreach ($header in @('immutable, max-age=31536000junk','immutable, max-age=31536000, no-store','immutable, max-age=31536000, max-age=5','immutable, max-age=31536000, s-maxage=5')) {
    Assert-True (!(Test-ReleaseCacheControl $terrain $header)) "Invalid immutable cache accepted: $header";$pass++
}
foreach ($mutable in @('cesium-assets.json','assets/pdfjs/pdf.worker.min.mjs','assets/cesium/releases/latest/terrain.json','assets/images/web/stratops-bg-9.webp','pages/report.html')) {
    Assert-True (!(Test-ReleaseCacheControl $mutable 'public, max-age=31536000, immutable')) "Unsafe immutable mutable asset: $mutable";$pass++
}
Assert-True (Test-ReleaseCacheControl 'assets/site.a0b1c2d3.css' 'max-age=31536000, immutable') 'Fingerprint cache contract missing'
Assert-True (Test-ReleaseCacheControl 'cesium-assets.json' 'no-cache, no-store, must-revalidate') 'Mutable manifest cache contract missing'
$script:remote[$terrain].Body='[]'
$script:remote[$terrain].ETag='"0000"'
$collision=$false
try { $null=Get-SitePlan $config $config.App $build (Join-Path $fixture 'cache-repair') -Keys @($terrain) } catch { $collision=$_.Exception.Message -like '*content-addressed object has different bytes*' }
Assert-True $collision 'Existing immutable address was republished with different bytes'
$script:distribution.Distribution.DistributionConfig.DefaultCacheBehavior.ResponseHeadersPolicyId='fixture'
$policyBlocked=$false
try { Assert-SiteTarget $config $config.App @('assets/a.js') -CheckPublicationPolicy } catch { $policyBlocked=$_.Exception.Message -like '*Review viewer metadata policy*' }
Assert-True $policyBlocked 'Response policy override was ignored'
Reset-Distribution
$pass+=9;$script:calls.Clear()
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
function global:node {
    if ($args[0] -ne 'scripts/release/source-tools.cjs' -or $args[1] -ne 'inspect') { throw 'Unexpected Node call' }
    $global:LASTEXITCODE=0
    '{"head":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","branch":"main","changed":[],"staged":[]}'
}
$previewConfig=Join-Path $fixture 'targets.json';$config.ExpectedAccountId='REQUIRED';Write-ReleaseJson $config $previewConfig
& (Join-Path $repo 'scripts/release-stratops.ps1') -Backend -DryRun -ConfigFile $previewConfig *> $null
Assert-True ($global:releaseUnexpected -eq 0) 'Preview ran a cloud/build mutation';$pass++
$failed=$false;try{& (Join-Path $repo 'scripts/release-stratops.ps1') -All -Execute -ConfigFile $previewConfig *> $null}catch{$failed=$true}
Assert-True ($failed -and $global:releaseUnexpected -eq 0) 'Unconfigured execution reached AWS';$pass++

$config.ExpectedAccountId='111111111111'
foreach($name in @('App','Marketing')){
    $config.$name.BuildDirectory=($fixture.Substring($repo.Length+1).Replace('\','/')+'/'+$name)
    $directory=Join-Path $repo $config.$name.BuildDirectory
    New-Item -ItemType Directory -Path (Join-Path $directory 'assets'),(Join-Path $directory 'pages') -Force|Out-Null
    [IO.File]::WriteAllText((Join-Path $directory 'assets/site.12345678.js'),'fixture')
    [IO.File]::WriteAllText((Join-Path $directory 'pages/index.html'),'fixture')
}
Reset-Distribution;Add-ProtectedRoot
$global:releaseAppFixture=$script:distribution | ConvertTo-Json -Depth 20
Reset-Distribution
$script:distribution.Distribution.DistributionConfig.Aliases.Items=@($config.Marketing.Domain)
$script:distribution.Distribution.DistributionConfig.Origins.Items[0].DomainName=$config.Marketing.Bucket+'.s3.amazonaws.com'
$global:releaseMarketingFixture=$script:distribution | ConvertTo-Json -Depth 20
$global:releaseFixtureAppId=$config.App.Distribution
$global:releaseCloudCalls=New-Object 'System.Collections.Generic.List[string]'
$global:releaseRouteHtmlToApi=$false
function global:aws {
    $global:LASTEXITCODE=0
    $verb=$args[9]+' '+$args[10]
    $global:releaseCloudCalls.Add($verb)
    switch ($verb) {
        'sts get-caller-identity' {'{"Account":"111111111111"}'}
        'cloudfront get-distribution' {
            if($args[12] -ceq $global:releaseFixtureAppId){
                $data=$global:releaseAppFixture | ConvertFrom-Json
                if($global:releaseRouteHtmlToApi){
                    $data.Distribution.DistributionConfig.CacheBehaviors.Items+=@([pscustomobject]@{PathPattern='pages/*';TargetOriginId='stratops-api'})
                }
                $data | ConvertTo-Json -Depth 20
            }else{$global:releaseMarketingFixture}
        }
        's3api head-bucket' { Assert-True ($args -contains '--expected-bucket-owner') 'Bucket ownership check omitted' }
        'ssm describe-instance-information' {'{"InstanceInformationList":[{"PingStatus":"Online"}]}'}
        default {throw "Unexpected AWS operation: $verb"}
    }
}
Write-ReleaseJson $config $previewConfig
$launcher=Join-Path $repo 'scripts/release-stratops.ps1'
& $launcher -Status -ConfigFile $previewConfig *> $null
Assert-True ($global:releaseCloudCalls -contains 'ssm describe-instance-information') 'Status stopped before completing the read-only checks';$pass++
$global:releaseCloudCalls.Clear()
& $launcher -App -Marketing -DryRun -ConfigFile $previewConfig *> $null
Assert-True (@($global:releaseCloudCalls | Where-Object {$_ -eq 's3api head-bucket'}).Count -eq 2) 'Website preview skipped destination validation';$pass++
$global:releaseRouteHtmlToApi=$true
& $launcher -Status -ConfigFile $previewConfig *> $null
$message='';try { & $launcher -App -DryRun -ConfigFile $previewConfig *> $null } catch {$message=$_.Exception.Message}
Assert-True ($message.Contains("key='pages/index.html'") -and $message.Contains("behavior='pages/*'")) 'Preview ignored a misrouted publication key';$pass++
Remove-Item Function:\global:aws,Function:\global:npm,Function:\global:node
Write-Host "PASS: $pass local release safety scenarios. No AWS calls, Git writes or PM2 operations."
