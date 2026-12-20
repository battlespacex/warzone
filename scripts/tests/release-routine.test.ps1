$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $repo 'scripts/release/Release.Common.ps1')
. (Join-Path $repo 'scripts/release/Release.Workflow.ps1')
function Replace-ReleaseJournalFile($Source,$Destination){Copy-Item -LiteralPath $Source -Destination $Destination -Force}
$config=Get-Content (Join-Path $repo 'scripts/release/targets.json') -Raw|ConvertFrom-Json
$config.ExpectedAccountId='111111111111';$config.DocumentHash='a'*64
$pass=0
function Assert-True($Value,[string]$Message){if(!$Value){throw $Message};$script:pass++}
function Expect-Failure([scriptblock]$Body,[string]$Message){$failed=$false;try{& $Body}catch{$failed=$true};Assert-True $failed $Message}
Assert-RoutineTargets $config $repo;$pass++
$old=$config.Marketing.Bucket;$config.Marketing.Bucket='unrelated-site';Expect-Failure {Assert-RoutineTargets $config $repo} 'Unrelated website target accepted';$config.Marketing.Bucket=$old
foreach($file in @('deploy.ps1','scripts/release/Release.Workflow.ps1','scripts/release-stratops.ps1')){$tokens=$null;$errors=$null;$null=[Management.Automation.Language.Parser]::ParseFile((Join-Path $repo $file),[ref]$tokens,[ref]$errors);Assert-True (!$errors.Count) 'Routine PowerShell parse failure'}
$fixture=Join-Path $repo ('.generated/routine-release-tests/'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixture|Out-Null
$script:head='a'*40;$script:remoteHead=$script:head;$script:backendHead=$script:head;$script:pending=$true;$script:staged=@()
$script:failBuild=$false;$script:failPush=$false;$script:failCommit=$false;$script:failBucket='';$script:expire=$false;$script:logins=0
$script:builds=0;$script:commits=0;$script:pushes=0;$script:backendDeploys=0;$script:uploads=0;$script:invalidations=@{};$script:objects=@{}
$script:failAfterCommit=$false;$script:commitCrashPending=$false;$script:failInvalidation=$false
$script:activeRoot=$null
function Assert-RoutineTargets {param($Config,$Root) if(!$Root.StartsWith($fixture)){throw 'Test cannot touch production root'}}
function Assert-ReleaseAccount {param($Config) if($script:expire){$script:expire=$false;$e=[InvalidOperationException]::new('SECRET_MUST_NOT_LEAK');$e.Data['StratOpsSsoExpired']=$true;throw $e}}
function Invoke-ReleaseNative {
 param($Program,[string[]]$Arguments)
 if($Program -eq 'npm'){$script:builds++;if($script:failBuild){throw 'MOCK_BUILD_FAILURE'};return ''}
 if($Program -eq 'node'){return ''}
 switch($Arguments[0]){
 'remote'{return $config.GitUrl}
 'rev-parse'{if($Arguments[1] -eq 'HEAD'){if($script:commitCrashPending){$script:commitCrashPending=$false;throw 'MOCK_INTERRUPTED_COMMIT_PERSISTENCE'};return $script:head};if($Arguments[1] -eq 'HEAD^'){return ('a'*40)};return 'fixture-blob'}
 'hash-object'{return 'fixture-blob'}
 'add'{$script:staged=@('source.js');return ''}
 'diff'{if($Arguments -contains '--cached'){return ($script:staged -join "`n")};return 'source.js'}
 'commit'{if($script:failCommit){throw 'MOCK_GIT_COMMIT_FAILURE'};$script:commits++;$script:head='b'*40;$script:pending=$false;$script:staged=@();if($script:failAfterCommit){$script:commitCrashPending=$true};return ''}
 'log'{return 'Test release'}
 'ls-remote'{return ($script:remoteHead+"`trefs/heads/main")}
 'push'{$script:pushes++;if($script:failPush){throw 'MOCK_GIT_FAILURE'};$script:remoteHead=$script:head;return ''}
 default{throw 'Unexpected fixture Git operation'}
 }
}
function Get-RoutineSource {param($Root) return [pscustomobject]@{head=$script:head;branch='main';staged=$script:staged;files=@(if($script:pending){[pscustomobject]@{path='source.js';sha256=(Get-FileHash (Join-Path $Root 'source.js')).Hash.ToLowerInvariant()}})}}
function Invoke-ControlledBackend {
 param($Config,$Action,$ReleaseId,$Commit,$Services,$ArtifactHash,$CommandRecordPath)
 if($Services -ne 'none' -or $Action -notin @('Deploy','Preflight','ReconcilePreview')){throw 'Unexpected service mutation'}
 if($Action -eq 'Deploy'){$script:backendDeploys++;$script:backendHead=$Commit}
 return [pscustomobject]@{ok=$true;commit=$script:backendHead;release=$ReleaseId;processes='verified';pendingNotacRestarts=@()
    completed=($Action -eq 'ReconcilePreview');originalCommit=$Commit;journalHash='a'*64}
}
function Start-Sleep {param($Seconds)}
function Invoke-ReleaseAws {
 param($Config,[string[]]$Arguments)
 $op=$Arguments[0]+' '+$Arguments[1]
 if($op -eq 'sso login'){$script:logins++;return ''}
 $bucket=if($Arguments -contains '--bucket'){$Arguments[[Array]::IndexOf($Arguments,'--bucket')+1]}else{''}
 $key=if($Arguments -contains '--key'){$Arguments[[Array]::IndexOf($Arguments,'--key')+1]}else{''}
 switch($op){
 'cloudfront get-distribution'{
    $id=$Arguments[[Array]::IndexOf($Arguments,'--id')+1];$site=if($id -eq $config.App.Distribution){$config.App}else{$config.Marketing}
    $distribution=@{Enabled=$true;Aliases=@{Items=@($site.Domain)};DefaultCacheBehavior=@{TargetOriginId='site'};CacheBehaviors=@{Quantity=0};Origins=@{Items=@(@{Id='site';DomainName=($site.Bucket+'.s3.us-east-1.amazonaws.com');OriginPath='';S3OriginConfig=@{}})}}
    if($id -eq $config.App.Distribution){
        $distribution.DefaultRootObject=''
        $distribution.Origins.Items+=@{Id='stratops-api';DomainName='api.battlespacex.com';OriginPath='';CustomOriginConfig=@{}}
        $distribution.CacheBehaviors=@{Items=@(@{
            PathPattern='/';TargetOriginId='stratops-api';CachePolicyId='4135ea2d-6df8-44a3-9df3-4b5a84be39ad'
            OriginRequestPolicyId='b689b0a8-53d0-40ab-baf2-68738e2966ac'
            AllowedMethods=@{Items=@('GET','HEAD','POST','OPTIONS','PUT','PATCH','DELETE')}
            FunctionAssociations=@{Items=@(@{EventType='viewer-request';FunctionARN="arn:aws:cloudfront::$($config.ExpectedAccountId):function/stratops-app-root"})}
        })}
    }
    return (@{Distribution=@{ARN=('arn:aws:cloudfront::'+$config.ExpectedAccountId+':distribution/'+$id);DistributionConfig=$distribution}}|ConvertTo-Json -Depth 15)
 }
 's3api head-bucket'{return ''}
 's3api head-object'{return '{"ContentType":"text/html","CacheControl":"no-cache, no-store, must-revalidate"}'}
 's3api list-objects-v2'{return (@{Contents=@($script:objects.Keys|Where-Object{$_.StartsWith($bucket+'/')}|ForEach-Object{@{Key=$_.Substring($bucket.Length+1);Size=999;ETag='multipart'}})}|ConvertTo-Json -Depth 8)}
 's3api get-object'{[IO.File]::WriteAllText($Arguments[$Arguments.Length-3],$script:objects[$bucket+'/'+$key]);return '{"ContentType":"text/html","CacheControl":"no-cache, no-store, must-revalidate"}'}
 's3 cp'{
    $target=$Arguments[3].Substring(5);$destBucket=$target.Split('/')[0]
    if($script:failBucket -eq $destBucket){throw 'MOCK_UPLOAD_FAILURE'}
    $script:uploads++;$script:objects[$target]=[IO.File]::ReadAllText($Arguments[2]);return ''
 }
 'cloudfront create-invalidation'{
    $json=Get-Content -LiteralPath $Arguments[[Array]::IndexOf($Arguments,'--invalidation-batch')+1].Substring(7) -Raw|ConvertFrom-Json
    if(!$script:invalidations.ContainsKey($json.CallerReference)){$script:invalidations[$json.CallerReference]='INV'+$script:invalidations.Count}
    if($script:failInvalidation){$script:failInvalidation=$false;throw 'MOCK_INVALIDATION_RESPONSE_LOST'}
    return (@{Invalidation=@{Id=$script:invalidations[$json.CallerReference]}}|ConvertTo-Json)
 }
 'cloudfront wait'{return ''}
 default{throw 'Unexpected fixture AWS operation'}
 }
}
function Invoke-WebRequest {
 param([switch]$UseBasicParsing,$Uri,$TimeoutSec)
 $parsed=[uri]$Uri;$directory=if($parsed.Host -eq 'app.stratops.space'){'production'}else{'public-site'};$page=$parsed.AbsolutePath.Trim('/');if(!$page){$page='index'}
 return @{StatusCode=200;Headers=@{'Content-Type'='text/html'};Content=[IO.File]::ReadAllText((Join-Path $script:activeRoot ($directory+'/pages/'+$page+'.html')))}
}
function Invoke-RestMethod {param($Uri,$TimeoutSec) return @{ok=$true}}
function Get-OptionalNotamHealth {param($Uri,[switch]$IntegrationRequired) return @{level='warning';code='provider_unavailable';http=503}}
function New-Scenario([string]$Name){
 $script:activeRoot=Join-Path $fixture $Name
 New-Item -ItemType Directory -Path (Join-Path $script:activeRoot 'scripts')|Out-Null
 [IO.File]::WriteAllText((Join-Path $script:activeRoot 'scripts/deploy-production.ps1'),'param([switch]$SkipBuild,[switch]$ValidateOnly)')
 [IO.File]::WriteAllText((Join-Path $script:activeRoot 'source.js'),'synthetic source')
 foreach($site in @('production','public-site')){New-Item -ItemType Directory -Path (Join-Path $script:activeRoot ($site+'/pages'))|Out-Null;foreach($page in @('index','capabilities','intelligence','contact')){[IO.File]::WriteAllText((Join-Path $script:activeRoot ($site+'/pages/'+$page+'.html')),('<html>'+ $Name+$page+'</html>'))}}
 $script:head='a'*40;$script:remoteHead=$script:head;$script:backendHead=$script:head;$script:pending=$true;$script:staged=@();$script:objects=@{};$script:invalidations=@{}
 $script:builds=0;$script:commits=0;$script:backendDeploys=0;$script:uploads=0;$script:pushes=0
 return $script:activeRoot
}
$scenario=New-Scenario 'upload-retry';$script:expire=$true;$script:failBucket=$config.Marketing.Bucket
Expect-Failure {Invoke-RoutineRelease $scenario $config 'Test release'} 'Upload failure did not stop publication'
Assert-True ($script:backendDeploys -eq 1 -and $script:commits -eq 1 -and $script:invalidations.Count -eq 1) 'First site/backend progress was not retained'
$before=$script:uploads;$script:failBucket='';Invoke-RoutineRelease $scenario $config 'Test release'
Assert-True ($script:commits -eq 1 -and $script:backendDeploys -eq 1 -and $script:builds -eq 1) 'Retry repeated commit/backend/build'
Assert-True (($script:uploads-$before) -eq 4 -and $script:invalidations.Count -eq 2) 'Retry repeated successful website publication'
Assert-True ($script:logins -eq 1) 'SSO expiry was not renewed once'
$before=$script:uploads;Invoke-RoutineRelease $scenario $config 'No source change'
Assert-True ($script:uploads -eq $before -and $script:builds -eq 1 -and $script:commits -eq 1 -and $script:backendDeploys -eq 1 -and $script:invalidations.Count -eq 2) 'Unchanged deployment did unnecessary work'
$scenario=New-Scenario 'build-retry';$script:failBuild=$true
Expect-Failure {Invoke-RoutineRelease $scenario $config 'Test release'} 'Build failure did not stop'
Assert-True ($script:commits -eq 0 -and $script:backendDeploys -eq 0 -and $script:uploads -eq 0) 'Build failure published'
$script:failBuild=$false;Invoke-RoutineRelease $scenario $config 'Test release';Assert-True ($script:commits -eq 1) 'Fixed build could not resume'
$scenario=New-Scenario 'push-retry';$script:failPush=$true
Expect-Failure {Invoke-RoutineRelease $scenario $config 'Test release'} 'Git failure did not stop'
Assert-True ($script:backendDeploys -eq 0 -and $script:uploads -eq 0) 'Push failure reached production'
$script:failPush=$false;Invoke-RoutineRelease $scenario $config 'Test release';Assert-True ($script:commits -eq 1 -and $script:builds -eq 1) 'Push retry duplicated commit/build'
$scenario=New-Scenario 'commit-retry';$script:failCommit=$true
Expect-Failure {Invoke-RoutineRelease $scenario $config 'Test release'} 'Commit failure did not stop'
$script:failCommit=$false;Invoke-RoutineRelease $scenario $config 'Test release';Assert-True ($script:commits -eq 1) 'Owned staged index could not resume'
$scenario=New-Scenario 'commit-crash';$script:failAfterCommit=$true
Expect-Failure {Invoke-RoutineRelease $scenario $config 'Test release'} 'Interrupted commit persistence was ignored'
$script:failAfterCommit=$false;Invoke-RoutineRelease $scenario $config 'Test release'
Assert-True ($script:commits -eq 1 -and $script:builds -eq 1) 'Successful unrecorded commit was duplicated'
$scenario=New-Scenario 'invalidation-retry';$script:failInvalidation=$true
Expect-Failure {Invoke-RoutineRelease $scenario $config 'Test release'} 'Lost invalidation response was ignored'
Invoke-RoutineRelease $scenario $config 'Test release'
Assert-True ($script:invalidations.Count -eq 2 -and $script:uploads -eq 8 -and $script:backendDeploys -eq 1) 'Invalidation retry duplicated publication or invalidations'
$scenario=New-Scenario 'foreign-index';$script:staged=@('unrelated.js')
Expect-Failure {Invoke-RoutineRelease $scenario $config 'Test release'} 'Unrelated staged source was accepted'
Assert-True ($script:builds -eq 0 -and $script:commits -eq 0 -and $script:backendDeploys -eq 0 -and $script:uploads -eq 0) 'Unrelated staged changes reached publication'
$scenario=New-Scenario 'legacy';$script:pending=$false
$id='20261129T142053Z-48c78b18';$state=Join-Path $scenario '.generated/stratops-releases';New-Item -ItemType Directory -Path (Join-Path $state $id)|Out-Null
[IO.File]::WriteAllText((Join-Path $state 'latest.txt'),$id)
Write-ReleaseJson @{Id=$id;Account=$config.ExpectedAccountId;Instance=$config.InstanceId;Commit=$script:head;Sites=@();BackendAttempted=$true;Complete=$false} (Join-Path $state ($id+'/release.json'))
Invoke-RoutineRelease $scenario $config 'Test release'
$saved=Get-Content (Join-Path $state ($id+'/release.json')) -Raw|ConvertFrom-Json
Assert-True ($saved.Complete -and $saved.BackendRecovery -eq 'completed-remote-journal' -and $script:backendDeploys -eq 0) 'Healthy legacy backend was rolled back/restarted or journal discarded'
[IO.File]::WriteAllText((Join-Path $scenario 'production/Thumbs.db'),'thumbnail');[IO.File]::WriteAllText((Join-Path $scenario 'Thumbs.db'),'KEEP_SOURCE')
Remove-OutputThumbs $scenario
Assert-True (!(Test-Path (Join-Path $scenario 'production/Thumbs.db')) -and (Test-Path (Join-Path $scenario 'Thumbs.db'))) 'Thumbnail removal escaped build outputs'
Write-Host "PASS: $pass routine deployment scenarios; all cloud/native/service operations mocked."
