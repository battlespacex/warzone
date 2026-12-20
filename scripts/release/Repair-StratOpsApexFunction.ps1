[CmdletBinding()]
param([switch]$Publish)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location $root
. .\scripts\release\Release.Common.ps1
$config=Get-Content scripts/release/targets.json -Raw|ConvertFrom-Json
if($config.Profile -cne 'stratops-deploy' -or $config.App.Distribution -cne 'E2EFV9935XX3MV'){throw 'Unexpected production target.'}
Assert-ReleaseAccount $config
$who=Invoke-ReleaseAws $config @('sts','get-caller-identity','--output','json')|ConvertFrom-Json
if($who.Arn -match ':root$'){throw 'AWS root is prohibited.'}
$d=(Invoke-ReleaseAws $config @('cloudfront','get-distribution','--id',$config.App.Distribution,'--output','json')|ConvertFrom-Json).Distribution
$distribution=$d.DistributionConfig
$rootRules=@($distribution.CacheBehaviors.Items|Where-Object PathPattern -ceq '/')
if($rootRules.Count -ne 1){throw 'Expected exactly one app apex behavior.'}
$r=$rootRules[0]
$r | Select-Object PathPattern,TargetOriginId,CachePolicyId,OriginRequestPolicyId,AllowedMethods,FunctionAssociations|ConvertTo-Json -Depth 8
Assert-ProtectedAppRoot $config $config.App $distribution
if($d.Status -cne 'Deployed'){throw 'Wait for the current CloudFront change to deploy.'}
$name='stratops-app-root'
$work=Join-Path $root ('.generated/entry-apex-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work|Out-Null
$live=Join-Path $work 'function.live.js'
$dev=Join-Path $work 'function.development.js'
$liveTag=Invoke-ReleaseAws $config @('cloudfront','get-function','--name',$name,'--stage','LIVE','--query','ETag','--output','text',$live)
$devTag=Invoke-ReleaseAws $config @('cloudfront','get-function','--name',$name,'--stage','DEVELOPMENT','--query','ETag','--output','text',$dev)
$candidate=Join-Path $root 'deploy/stratops-app-root.js'
$approved='45db9a108dbc57867b9ea309c794413e9b283bee'
$expectedBlob=git rev-parse "${approved}:deploy/stratops-app-root.js"
if ($LASTEXITCODE -ne 0 -or (git hash-object -- $candidate) -cne $expectedBlob) { throw 'Root function differs from the approved source.' }
$eventPath=Join-Path $work 'desktop-post.json'
Write-ReleaseJson @{
    version='1.0';context=@{eventType='viewer-request'}
    viewer=@{ip='192.0.2.1'}
    request=@{method='POST';uri='/';querystring=@{};cookies=@{};headers=@{
        host=@{value='app.stratops.space'};origin=@{value='https://stratops.space'}
        'sec-fetch-site'=@{value='same-site'};'sec-fetch-mode'=@{value='navigate'}
    }}
} $eventPath
function Test-RootFunction([string]$Stage,[string]$Tag) {
    $test=(Invoke-ReleaseAws $config @('cloudfront','test-function','--name',$name,'--stage',$Stage,'--if-match',$Tag,'--event-object',('fileb://'+$eventPath),'--output','json')|ConvertFrom-Json).TestResult
    if ($test.FunctionErrorMessage) { throw "CloudFront function test failed in $Stage." }
    $output=$test.FunctionOutput|ConvertFrom-Json
    if ($output.PSObject.Properties['response']) { $output.response | Select-Object statusCode,@{n='Location';e={$_.headers.location.value}} | Format-List | Out-Host; return $false }
    return ($output.PSObject.Properties['request'] -and $output.request.method -ceq 'POST' -and $output.request.uri -ceq '/stratops-entry-root')
}
Write-Host "Private function snapshots: $work"
$livePass=Test-RootFunction LIVE $liveTag
Write-Host "LIVE correct root POST rewrite: $livePass"
if(!$Publish){return}
if($livePass){throw 'LIVE already rewrites the POST correctly. Inspect the actual association or propagation instead.'}
if((Get-FileHash $live).Hash -ne (Get-FileHash $dev).Hash){throw 'Pending DEVELOPMENT code exists. Review it before publishing.'}
$description=Invoke-ReleaseAws $config @('cloudfront','describe-function','--name',$name,'--stage','DEVELOPMENT','--output','json')|ConvertFrom-Json
$liveDescription=Invoke-ReleaseAws $config @('cloudfront','describe-function','--name',$name,'--stage','LIVE','--output','json')|ConvertFrom-Json
$liveFunctionConfig=$liveDescription.FunctionSummary.FunctionConfig|ConvertTo-Json -Depth 10 -Compress
$devFunctionConfig=$description.FunctionSummary.FunctionConfig|ConvertTo-Json -Depth 10 -Compress
if($description.ETag -cne $devTag -or $liveDescription.ETag -cne $liveTag -or $liveFunctionConfig -cne $devFunctionConfig){throw 'Function changed since inspection or DEVELOPMENT configuration differs.'}
# Confirm that the function is only used by the approved apex before modifying shared code.
$distributions=Invoke-ReleaseAws $config @('cloudfront','list-distributions','--output','json')|ConvertFrom-Json
$arn=$description.FunctionSummary.FunctionMetadata.FunctionARN
$uses=@(foreach($row in $distributions.DistributionList.Items){
    $behaviors=@($row.DefaultCacheBehavior)
    if($row.CacheBehaviors.PSObject.Properties['Items']){$behaviors+=@($row.CacheBehaviors.Items)}
    foreach($behavior in $behaviors){
        if($behavior.FunctionAssociations.PSObject.Properties['Items'] -and $arn -cin @($behavior.FunctionAssociations.Items.FunctionARN)){
            $path=if($behavior.PSObject.Properties['PathPattern']){$behavior.PathPattern}else{'Default'}
            $row.Id+' '+$path
        }
    }
})
if($uses.Count -ne 1 -or $uses[0] -cne ($config.App.Distribution+' /')){throw 'Root function has unexpected associations.'}
if((Read-Host 'Type PUBLISH-APEX to activate only the approved root viewer function') -cne 'PUBLISH-APEX'){throw 'Publication cancelled.'}
$settings=Join-Path $work 'function-config.json'
Write-ReleaseJson $description.FunctionSummary.FunctionConfig $settings
$updated=Invoke-ReleaseAws $config @('cloudfront','update-function','--name',$name,'--if-match',$devTag,'--function-config',('file://'+$settings),'--function-code',('fileb://'+$candidate),'--output','json')|ConvertFrom-Json
if(!(Test-RootFunction DEVELOPMENT $updated.ETag)){throw 'Candidate did not rewrite the desktop POST. LIVE was not published.'}
$null=Invoke-ReleaseAws $config @('cloudfront','publish-function','--name',$name,'--if-match',$updated.ETag,'--output','json')
Write-Host 'Root function published. Rerun the public entry probe after propagation.'
