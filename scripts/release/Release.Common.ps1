Set-StrictMode -Version Latest
$script:ReleaseValidationStage='unclassified'

function Set-ReleaseValidationStage {
    param([ValidatePattern('^[a-z][a-z0-9.-]{0,95}$')][string]$Stage)
    $script:ReleaseValidationStage=$Stage
}
function Get-ReleaseFailureSummary {
    param($Record)
    # Stage names are authored in protected code, never derived from exception text,
    # command arguments, configuration values, provider responses or environment data.
    $summary='STRATOPS_VALIDATION_FAILED stage='+$script:ReleaseValidationStage
    $code=$Record.Exception.Data['StratOpsNativeExitCode']
    if($code -is [int]){$summary+=' native_exit='+$code}
    return $summary
}
function Get-OptionalNotamHealth {
    param([string]$Uri,[switch]$IntegrationRequired)
    Set-ReleaseValidationStage 'notam.http'
    try {$response=Invoke-WebRequest -UseBasicParsing -Uri $Uri -Headers @{Origin='https://app.stratops.space'} -TimeoutSec 30}
    catch {
        $status=0
        if($_.Exception.PSObject.Properties['Response'] -and $_.Exception.Response){$status=[int]$_.Exception.Response.StatusCode}
        if($IntegrationRequired -and $status -notin @(0,401,403,429,500,502,503,504)){throw 'Notice integration HTTP validation failed.'}
        return [pscustomobject]@{level='warning';code='optional_http_unavailable';http=$status}
    }
    Set-ReleaseValidationStage 'notam.json'
    try {$data=$response.Content|ConvertFrom-Json}
    catch {if($IntegrationRequired){throw 'Notice integration JSON validation failed.'};return [pscustomobject]@{level='warning';code='integration_invalid_json';http=[int]$response.StatusCode}}
    Set-ReleaseValidationStage 'notam.shape'
    if(!$data -or !$data.PSObject.Properties['notices'] -or !$data.PSObject.Properties['state']){
        if($IntegrationRequired){throw 'Notice integration response shape failed.'}
        return [pscustomobject]@{level='warning';code='integration_invalid_shape';http=[int]$response.StatusCode}
    }
    Set-ReleaseValidationStage 'notam.cors'
    if($response.Headers['Access-Control-Allow-Origin'] -ne 'https://app.stratops.space'){
        if($IntegrationRequired){throw 'Notice integration CORS validation failed.'}
        return [pscustomobject]@{level='warning';code='integration_invalid_cors';http=[int]$response.StatusCode}
    }
    Set-ReleaseValidationStage 'notam.state'
    if($data.state -eq 'ready'){return [pscustomobject]@{level='ok';code='ready';http=[int]$response.StatusCode}}
    if($data.state -in @('stale','unconfigured','unavailable')){return [pscustomobject]@{level='warning';code=('provider_'+$data.state);http=[int]$response.StatusCode}}
    if($IntegrationRequired){throw 'Notice integration state is invalid.'}
    return [pscustomobject]@{level='warning';code='integration_invalid_state';http=[int]$response.StatusCode}
}

function Invoke-ReleaseNative {
    param([string]$Program, [string[]]$Arguments)
    # Never echo native output on failure: Git/npm/AWS errors can contain private URLs.
    if (!(Get-Command $Program -ErrorAction SilentlyContinue)) { $failure=[InvalidOperationException]::new('Required release executable unavailable.');$failure.Data['StratOpsNativeExitCode']=127;$failure.Data['StratOpsCategory']='native';throw $failure }
    $saved = $ErrorActionPreference
    try { $ErrorActionPreference = 'Continue'; $result = & $Program @Arguments 2>&1; $code = $LASTEXITCODE }
    finally { $ErrorActionPreference = $saved }
    if ($code -ne 0) {
        $category=switch -Regex ([IO.Path]::GetFileNameWithoutExtension($Program)){'^aws$'{'aws';break};'^git$'{'git';break};'^npm$'{'build-or-dependencies';break};'^node$'{'validation';break};default{'native'}}
        $failure=New-Object InvalidOperationException ('Release command failed stage='+$script:ReleaseValidationStage+' category='+$category+' exit='+$code)
        $failure.Data['StratOpsNativeExitCode']=[int]$code;$failure.Data['StratOpsCategory']=$category
        # Only emit allowlisted, constant source validation reasons, never arbitrary stderr.
        if($category -eq 'validation' -and $Arguments.Count -and $Arguments[0] -eq 'scripts/release/source-tools.cjs'){
            $safeReasons=@('Private/unsafe path','Deleted paths require a separate reviewed release','Symlink','Invalid/oversized source','Potential embedded credential','Explicit nonempty unique path list required','Existing staged changes: stop','Unapproved local source change; use a separate reviewed checkout or approve explicitly','Complete explicit source review required','Stale/unrecognized plan','Source changed after review')
            foreach($reason in $safeReasons){if(($result|Out-String).Contains('Release source validation failed: '+$reason)){$failure.Data['StratOpsSafeHint']='Source validation: '+$reason;break}}
        }
        # Inspect captured output only to recognize authentication expiry. Never echo it.
        if($category -eq 'aws'){
            $output = ($result | ForEach-Object { $_.ToString() }) -join "`n"
            if($output -match '(?i)SSO.*(expired|invalid|does not exist)|Token has expired|Error loading SSO Token|UnauthorizedException.*(token|session)'){$failure.Data['StratOpsSsoExpired']=$true}
            if ($output -match 'An error occurred \((?<code>[A-Za-z][A-Za-z0-9.]{0,63}|[45][0-9]{2})\) when calling (?:the )?(?:PutObject|DeleteObject) operation:\s*(?<detail>[^\r\n]*)') {
                $awsCode = $Matches.code
                $detail = $Matches.detail
                if ($awsCode -notmatch '^[45][0-9]{2}$' -and $awsCode -notin @('AccessDenied','Forbidden','PreconditionFailed',
                    'ConditionalRequestConflict','BadDigest','InvalidDigest','InvalidRequest','InvalidArgument','NoSuchBucket',
                    'NoSuchKey','ExpiredToken','InvalidToken','SlowDown','InternalError','ServiceUnavailable','EntityTooLarge',
                    'SignatureDoesNotMatch','RequestTimeout','RequestTimeTooSkewed','AuthorizationHeaderMalformed','KMS.AccessDeniedException')) {
                    $awsCode = 'UnrecognizedS3Error'
                }
                $reason = @('explicit deny in a resource-based policy','explicit deny in an identity-based policy',
                    'no identity-based policy allows','no resource-based policy allows','explicit deny in a service control policy',
                    'At least one of the pre-conditions you specified did not hold',
                    'A conflicting conditional operation is currently in progress against this resource',
                    'The Content-MD5 you specified did not match what we received','The specified bucket does not exist','Access Denied') |
                    Where-Object { $detail.IndexOf($_,[StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -First 1
                $action = if ($detail -match '\b(s3:GetObject|s3:PutObject|s3:DeleteObject|kms:GenerateDataKey|kms:Decrypt)\b') { $Matches[1] }
                $failure.Data['StratOpsAwsDetail'] = (@($awsCode,$action,$reason) | Where-Object { $_ }) -join ' - '
            }
        }
        throw $failure
    }
    return ($result | Where-Object {$_ -isnot [Management.Automation.ErrorRecord]} | Out-String).Trim()
}
function Write-ReleaseJson {
    param($Value, [string]$Path)
    [IO.File]::WriteAllText($Path, (ConvertTo-Json -InputObject $Value -Depth 30), (New-Object Text.UTF8Encoding $false))
}
function Replace-ReleaseJournalFile([string]$Source,[string]$Destination) {
    [IO.File]::Replace($Source,$Destination,[NullString]::Value)
}
function Save-ReleaseJournal($Value,[string]$Path) {
    $temporary=Join-Path (Split-Path -Parent $Path) ('journal-'+[guid]::NewGuid().ToString('N')+'.tmp')
    try {
        Write-ReleaseJson $Value $temporary
        if(Test-Path -LiteralPath $Path){Replace-ReleaseJournalFile $temporary $Path}
        else{[IO.File]::Move($temporary,$Path)}
    } finally {
        if(Test-Path -LiteralPath $temporary){Remove-Item -LiteralPath $temporary -Force}
    }
}
function Get-JournalBackendId($Journal) {
    $id=if($Journal.PSObject.Properties['BackendReleaseId'] -and ![string]::IsNullOrWhiteSpace($Journal.BackendReleaseId)){
        $Journal.BackendReleaseId
    }else{$Journal.Id}
    if($id -cnotmatch '^\d{8}T\d{6}Z-[a-f0-9]{8}$'){throw 'Invalid backend release ID in the local journal.'}
    return $id
}
function Assert-BackendReleaseResult($Result,[string]$ReleaseId,[string]$ExpectedCommit) {
    if(!$Result -or $Result.ok -ne $true -or $Result.release -cne $ReleaseId -or
        $Result.commit -cne $ExpectedCommit -or $Result.processes -cne 'verified'){
        throw 'Backend release identity, revision or process verification did not match the requested operation.'
    }
}
function Assert-CompletedBackendEvidence($Result,[string]$ReleaseId,[string]$ExpectedCommit) {
    Assert-BackendReleaseResult $Result $ReleaseId $ExpectedCommit
    if($Result.completed -ne $true -or $Result.originalCommit -cne $ExpectedCommit -or
        $Result.journalHash -cnotmatch '^[0-9a-f]{64}$'){throw 'EC2 did not attest to a completed release journal.'}
}
function Set-VerifiedBackendResult($Journal,[string]$JournalPath,$Result,[string]$BackendId,[string]$ExpectedCommit) {
    Assert-BackendReleaseResult $Result $BackendId $ExpectedCommit
    $Journal | Add-Member -NotePropertyName 'BackendReleaseId' -NotePropertyValue $BackendId -Force
    $Journal | Add-Member -NotePropertyName 'BackendVerified' -NotePropertyValue $true -Force
    $Journal | Add-Member -NotePropertyName 'BackendVerifiedAtUtc' -NotePropertyValue ([DateTime]::UtcNow.ToString('o')) -Force
    Save-ReleaseJournal $Journal $JournalPath
}
function Invoke-RecordedBackendRelease($Config,$Journal,[string]$JournalPath,[string]$Action,
    [string]$Services,[string]$ArtifactHash,[string]$ExpectedCommit) {
    $backendId=Get-JournalBackendId $Journal
    $Journal.BackendAttempted=$true
    $Journal.BackendReleaseId=$backendId
    $Journal.BackendAction=$Action
    Save-ReleaseJournal $Journal $JournalPath
    $recordPath=Join-Path (Split-Path -Parent $JournalPath) 'backend-command.json'
    $result=Invoke-ControlledBackend $Config $Action $backendId $Journal.Commit $Services $ArtifactHash -CommandRecordPath $recordPath
    Set-VerifiedBackendResult $Journal $JournalPath $result $backendId $ExpectedCommit
}
function Assert-PublicReleaseApi {
    Set-ReleaseValidationStage 'public.api-health'
    $health=Invoke-RestMethod -Uri 'https://api.battlespacex.com/health' -TimeoutSec 30
    if($health.ok -ne $true){throw 'Public API health failed.'}
}
function Test-UnrecordedBackendPreflight([string]$JournalPath,$Journal) {
    $sourceHead=$Journal.PSObject.Properties['SourceHead']
    return (
        $Journal.PSObject.Properties['RequestedSites'] -and
        $Journal.PSObject.Properties['Sites'] -and
        !$Journal.PSObject.Properties['CommitAfter'] -and
        $Journal.Complete -is [bool] -and !$Journal.Complete -and
        $Journal.BackendAttempted -is [bool] -and !$Journal.BackendAttempted -and
        $Journal.BackendVerified -is [bool] -and !$Journal.BackendVerified -and
        $Journal.Commit -cmatch '^[0-9a-f]{40}$' -and
        (!$sourceHead -or [string]::IsNullOrWhiteSpace($sourceHead.Value)) -and
        !@($Journal.Sites).Count -and !@($Journal.RequestedSites).Count -and
        !@($Journal.PSObject.Properties | Where-Object {
            $_.Name -in @('BackendReleaseId','BackendAction','BackendVerifiedAtUtc','PushVerified','StageOwned','CommitMessage','BuildComplete','SourceFiles','OutputFiles') -and $_.Value
        }).Count -and
        !(Test-Path -LiteralPath (Join-Path (Split-Path -Parent $JournalPath) 'backend-command.json'))
    )
}
function Read-ReleaseReconciliation([string]$JournalPath, $Journal) {
    $path=Join-Path (Split-Path -Parent $JournalPath) 'reconciliation.json'
    if(!(Test-Path -LiteralPath $path)){return $null}
    $proof=Get-Content -LiteralPath $path -Raw|ConvertFrom-Json
    $original=if($Journal.PSObject.Properties['CommitAfter']){$Journal.CommitAfter}else{$Journal.Commit}
    if($Journal.Complete -ne $false -or $proof.Version -ne 1 -or $proof.ReleaseId -cne $Journal.Id -or
        $proof.Disposition -cnotin @('superseded-backend','superseded-unpublished','completed-backend','unpublished-same-commit','verified-external-revision') -or
        $proof.OriginalCommit -cne $original -or $proof.VerifiedCommit -cnotmatch '^[0-9a-f]{40}$' -or
        ($proof.Disposition -cne 'verified-external-revision' -and
            (($proof.Disposition -cin @('completed-backend','unpublished-same-commit')) -ne ($proof.VerifiedCommit -ceq $original))) -or
        $proof.JournalHash -cne (Get-FileHash -LiteralPath $JournalPath).Hash.ToLowerInvariant()){
        throw 'Reconciliation evidence does not match the retained release journal.'
    }
    if($proof.Disposition -ceq 'completed-backend' -and ($Journal.PSObject.Properties['CommitAfter'] -or
        $Journal.BackendAttempted -ne $true -or @($Journal.Sites).Count -or
        ($Journal.PSObject.Properties['RequestedSites'] -and @($Journal.RequestedSites).Count) -or
        $proof.BackendReleaseId -cne (Get-JournalBackendId $Journal) -or $proof.BackendJournalHash -cnotmatch '^[0-9a-f]{64}$' -or
        $proof.PublicApiVerified -ne $true)){
        throw 'Completed backend receipt does not match a workstation release.'
    }
    if($proof.Disposition -ceq 'verified-external-revision' -and ($Journal.PSObject.Properties['CommitAfter'] -or
        !(Test-UnrecordedBackendPreflight $JournalPath $Journal) -or
        $proof.BackendReleaseId -or $proof.BackendJournalHash -or
        $proof.PublishedBranchCommit -cnotmatch '^[0-9a-f]{40}$' -or $proof.PublicApiVerified -isnot [bool] -or
        !$proof.PublicApiVerified)){
        throw 'External revision receipt does not match an interrupted preflight.'
    }
    if($proof.Disposition -cin @('superseded-unpublished','unpublished-same-commit') -and
        (!$Journal.PSObject.Properties['SourceHead'] -or $Journal.SourceHead -cne $original -or $Journal.BackendAttempted -isnot [bool] -or
        $Journal.BackendAttempted -or
        (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $JournalPath) 'backend-command.json')))){
        throw 'Unpublished receipt does not match the retained source and backend state.'
    }
    return $proof
}
function Write-ReleaseReconciliation([string]$JournalPath,$Proof) {
    $directory=Split-Path -Parent $JournalPath
    $path=Join-Path $directory 'reconciliation.json'
    $temporary=Join-Path $directory ('reconciliation-'+[guid]::NewGuid().ToString('N')+'.tmp')
    if($Proof.JournalHash -cne (Get-FileHash -LiteralPath $JournalPath).Hash.ToLowerInvariant()){
        throw 'Release journal changed after verification.'
    }
    try {
        Write-ReleaseJson $Proof $temporary
        [IO.File]::Move($temporary,$path)
    } finally {
        if(Test-Path -LiteralPath $temporary){Remove-Item -LiteralPath $temporary -Force}
    }
}
function Assert-ReleaseSupersession([string]$Original,[string]$Verified) {
    if($Original -cnotmatch '^[0-9a-f]{40}$' -or $Verified -cnotmatch '^[0-9a-f]{40}$' -or $Original -ceq $Verified){
        throw 'Recovery requires a strictly newer Git commit.'
    }
    $null=Invoke-ReleaseNative git @('--no-replace-objects','merge-base','--is-ancestor',$Original,$Verified)
}
function Assert-ReleasePath {
    param([string]$Path)
    if ($Path -notmatch '^[A-Za-z0-9_./ -]+$' -or $Path -match '(^|/)\.\.?(/|$)|//|^/' -or
        $Path -match '(?i)(^|/)(\.env[^/]*|node_modules|\.git|\.cache|\.generated|reports|production|public-site|cache|secrets?)(/|$)|\.(pem|key|pfx|p12|log|sqlite|db|zip)$') {
        throw 'Unsafe/private release path rejected.'
    }
}
function Test-BackendPath {
    param([string]$Path)
    Assert-ReleasePath $Path
    return $Path -match '^apps/(api|worker|shared)/' -and $Path -notmatch '/test/' -and $Path -match '\.(js|mjs|cjs|json|csv|txt|geojson)$'
}
function Assert-ReleaseAccount {
    param($Config)
    if ($Config.Profile -ne 'stratops-deploy' -or $Config.Region -ne 'us-east-1' -or $Config.ExpectedAccountId -notmatch '^\d{12}$') { throw 'Configure the verified account; routine release must use stratops-deploy/us-east-1.' }
    $identity = Invoke-ReleaseAws $Config @('sts','get-caller-identity','--output','json') | ConvertFrom-Json
    if ($identity.Account -ne $Config.ExpectedAccountId) { throw 'AWS account mismatch.' }
}
function Invoke-ReleaseAws {
    param($Config, [string[]]$Arguments)
    Invoke-ReleaseNative aws (@('--profile',$Config.Profile,'--region',$Config.Region,'--no-cli-pager','--cli-connect-timeout','10','--cli-read-timeout','60') + $Arguments)
}
function Get-ServerSourceState {
    # This is a runtime namespace confirmed by the report renderer/capture service.
    # Do not exempt all .generated: it also contains tracked recovery/harness code.
    $runtime=':(top,literal).generated/reports'
    Set-ReleaseValidationStage 'git.index'
    if(Invoke-ReleaseNative git @('diff','--cached','--name-only')){throw 'EC2 has staged changes, including possible runtime index changes; stop for review.'}
    Set-ReleaseValidationStage 'git.conflicts'
    if(Invoke-ReleaseNative git @('ls-files','--unmerged')){throw 'EC2 has unresolved Git conflicts; stop for review.'}
    Set-ReleaseValidationStage 'git.source.status'
    $source=Invoke-ReleaseNative git @('status','--porcelain=v1','--untracked-files=all','--','.',':(top,literal,exclude).generated/reports')
    if($source){throw 'EC2 application/source worktree is not clean; runtime exclusions do not permit source changes.'}
    Set-ReleaseValidationStage 'git.runtime.status'
    $runtimeStatus=Invoke-ReleaseNative git @('status','--porcelain=v1','--untracked-files=all','--',$runtime)
    return [pscustomobject]@{RuntimeEntries=@($runtimeStatus -split '\r?\n'|Where-Object{$_}).Count}
}
function Assert-ServerRuntimeUntouched {
    param([string]$BeforeCommit,[string]$AfterCommit)
    # Any tracked runtime addition/modification/removal (including an untracking commit)
    # requires a separate maintenance handoff; an ordinary pull must never apply it.
    Set-ReleaseValidationStage 'git.runtime.guard'
    $changes=Invoke-ReleaseNative git @('diff','--name-only','--no-renames',$BeforeCommit,$AfterCommit,'--',':(top,literal).generated/reports')
    if($changes){throw 'Release changes tracked runtime reports. Stop before pull; use a separately reviewed index-only handoff.'}
}
function Assert-PrivateArtifacts {
    param($Config)
    $bucket = $Config.PrivateArtifactBucket
    if (!$bucket -or $bucket -in @($Config.App.Bucket,$Config.Marketing.Bucket) -or $bucket -notmatch '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$' -or $Config.PrivateArtifactPrefix -ne 'stratops-deployment/') { throw 'A separately verified existing private artifact bucket is required; website buckets are forbidden.' }
    $owner = $Config.ExpectedAccountId
    $block = Invoke-ReleaseAws $Config @('s3api','get-public-access-block','--bucket',$bucket,'--expected-bucket-owner',$owner,'--output','json') | ConvertFrom-Json
    foreach ($key in @('BlockPublicAcls','IgnorePublicAcls','BlockPublicPolicy','RestrictPublicBuckets')) { if (!$block.PublicAccessBlockConfiguration.$key) { throw 'Artifact bucket must block all public access.' } }
    $policy = Invoke-ReleaseAws $Config @('s3api','get-bucket-policy-status','--bucket',$bucket,'--expected-bucket-owner',$owner,'--output','json') | ConvertFrom-Json
    if ($policy.PolicyStatus.IsPublic) { throw 'Artifact bucket policy is public.' }
    $null = Invoke-ReleaseAws $Config @('s3api','get-bucket-encryption','--bucket',$bucket,'--expected-bucket-owner',$owner,'--output','json')
    $versions=Invoke-ReleaseAws $Config @('s3api','get-bucket-versioning','--bucket',$bucket,'--expected-bucket-owner',$owner,'--output','json')|ConvertFrom-Json
    if($versions.PSObject.Properties['Status']){throw 'Artifact transfer requires an existing never-versioned location; retained versions need separate lifecycle review.'}
    # Also require an administrator review of cross-account access, CloudFront origins and lifecycle.
}
function Get-SiteBuildKeys {
    param([string]$Root, $Site, [switch]$AssetsOnly)
    $path = Join-Path $Root $Site.BuildDirectory
    if (!(Test-Path -LiteralPath $path -PathType Container)) {
        throw "Build output is missing for domain=$($Site.Domain) directory=$($Site.BuildDirectory). Build the reviewed frontend before validating destinations."
    }
    $directory = (Resolve-Path -LiteralPath $path).Path
    $files = Get-ChildItem -LiteralPath $directory -File -Recurse
    $keys = @($files | ForEach-Object { $_.FullName.Substring($directory.Length + 1).Replace('\','/') } |
        Where-Object { !$AssetsOnly -or $_ -cmatch '^assets/' })
    if (!$keys.Count) {
        throw "No build keys found for domain=$($Site.Domain) directory=$($Site.BuildDirectory) assetsOnly=$AssetsOnly."
    }
    return $keys
}

function Get-SiteRoute {
    param($DistributionConfig, [string]$Key)
    $behavior = $DistributionConfig.DefaultCacheBehavior
    $patternName = 'Default (*)'
    if ($DistributionConfig.CacheBehaviors.PSObject.Properties['Items']) {
        foreach ($candidate in $DistributionConfig.CacheBehaviors.Items) {
            if (!$candidate) { continue }
            $pattern = '^' + [regex]::Escape($candidate.PathPattern.TrimStart('/')).Replace('\*','.*').Replace('\?','.') + '$'
            if ($Key -cmatch $pattern) {
                $behavior = $candidate
                $patternName = $candidate.PathPattern
                break
            }
        }
    }
    $origins = @($DistributionConfig.Origins.Items | Where-Object Id -ceq $behavior.TargetOriginId)
    [pscustomobject]@{ Behavior = $behavior; Pattern = $patternName; Origins = $origins }
}

function Get-SiteRouteDiagnostic {
    param($Site, [string]$Key, $Route)
    $originPath = if ($Route.Origins.Count -ne 1) { '<unresolved>' }
        elseif (!$Route.Origins[0].PSObject.Properties['OriginPath'] -or !$Route.Origins[0].OriginPath) { '<empty>' } else { $Route.Origins[0].OriginPath }
    return "domain=$($Site.Domain) key='$Key' behavior='$($Route.Pattern)' originId='$($Route.Behavior.TargetOriginId)' originPath='$originPath'"
}

function Assert-ProtectedAppRoot {
    param($Config, $Site, $DistributionConfig)
    $route = Get-SiteRoute $DistributionConfig ''
    $diagnostic = Get-SiteRouteDiagnostic $Site '/' $route
    if (($DistributionConfig.PSObject.Properties['DefaultRootObject'] -and $DistributionConfig.DefaultRootObject) -or $route.Pattern -cne '/' -or
        $route.Behavior.TargetOriginId -cne 'stratops-api' -or $route.Origins.Count -ne 1 -or
        !$route.Origins[0].PSObject.Properties['CustomOriginConfig'] -or
        $route.Origins[0].DomainName -cne 'api.battlespacex.com' -or
        ($route.Origins[0].PSObject.Properties['OriginPath'] -and $route.Origins[0].OriginPath)) {
        throw "Protected app root origin mismatch. $diagnostic"
    }
    if (!$route.Behavior.PSObject.Properties['CachePolicyId'] -or !$route.Behavior.PSObject.Properties['OriginRequestPolicyId'] -or
        $route.Behavior.CachePolicyId -ne '4135ea2d-6df8-44a3-9df3-4b5a84be39ad' -or
        $route.Behavior.OriginRequestPolicyId -ne 'b689b0a8-53d0-40ab-baf2-68738e2966ac') {
        throw "Protected app root requires CachingDisabled and AllViewerExceptHostHeader. $diagnostic"
    }
    if (!$route.Behavior.PSObject.Properties['AllowedMethods'] -or
        @('GET','HEAD','POST' | Where-Object { $_ -cnotin @($route.Behavior.AllowedMethods.Items) }).Count) {
        throw "Protected app root must allow GET, HEAD and POST. $diagnostic"
    }
    $viewerFunctions = @(if ($route.Behavior.PSObject.Properties['FunctionAssociations'] -and
        $route.Behavior.FunctionAssociations.PSObject.Properties['Items']) {
        $route.Behavior.FunctionAssociations.Items | Where-Object EventType -ceq 'viewer-request'
    })
    $functionArn = "arn:aws:cloudfront::$($Config.ExpectedAccountId):function/stratops-app-root"
    if ($viewerFunctions.Count -ne 1 -or $viewerFunctions[0].FunctionARN -cne $functionArn) {
        throw "Protected app root requires the stratops-app-root viewer-request function. $diagnostic"
    }
}

function Assert-SiteTarget {
    param($Config, $Site, [string[]]$Keys, [switch]$CheckEntryGateway, [switch]$CheckPublicationPolicy)
    $d = (Invoke-ReleaseAws $Config @('cloudfront','get-distribution','--id',$Site.Distribution,'--output','json') | ConvertFrom-Json).Distribution
    if ($d.ARN -notlike "arn:aws:cloudfront::$($Config.ExpectedAccountId):distribution/*" -or !$d.DistributionConfig.Enabled -or $Site.Domain -notin @($d.DistributionConfig.Aliases.Items)) { throw 'CloudFront account/alias/enabled check failed.' }
    $null = Invoke-ReleaseAws $Config @('s3api','head-bucket','--bucket',$Site.Bucket,'--expected-bucket-owner',$Config.ExpectedAccountId)
    if ($CheckEntryGateway -and $Site.Domain -ceq 'app.stratops.space') {
        Assert-ProtectedAppRoot $Config $Site $d.DistributionConfig
    }
    $pattern = '^' + [regex]::Escape($Site.Bucket) + '\.s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com$'
    $seenResponsePolicies=@{}
    foreach ($key in $Keys) {
        $route = Get-SiteRoute $d.DistributionConfig $key
        $origin = $route.Origins
        if ([string]::IsNullOrWhiteSpace($key) -or $key.StartsWith('/') -or $origin.Count -ne 1 -or
            !$origin[0].PSObject.Properties['S3OriginConfig'] -or $origin[0].DomainName -notmatch $pattern -or
            ($origin[0].PSObject.Properties['OriginPath'] -and $origin[0].OriginPath)) {
            $diagnostic = Get-SiteRouteDiagnostic $Site $key $route
            throw "Upload path does not route directly to the verified S3 origin. $diagnostic expectedBucket='$($Site.Bucket)'"
        }
        if ($CheckPublicationPolicy -and (Get-SiteMetadataValue $route.Behavior 'ResponseHeadersPolicyId')) {
            $policyId=$route.Behavior.ResponseHeadersPolicyId
            if (!$seenResponsePolicies.ContainsKey($policyId)) {
                $policy=(Invoke-ReleaseAws $Config @('cloudfront','get-response-headers-policy','--id',$policyId,'--output','json')|ConvertFrom-Json).ResponseHeadersPolicy.ResponseHeadersPolicyConfig
                $seenResponsePolicies[$policyId]=@(
                    foreach ($section in 'CustomHeadersConfig','RemoveHeadersConfig') {
                        if ($policy.PSObject.Properties[$section] -and $policy.$section.PSObject.Properties['Items']) {
                            $policy.$section.Items | Where-Object Header -in 'Cache-Control','Content-Type'
                        }
                    }
                )
            }
            if ($seenResponsePolicies[$policyId].Count) { throw ('Review viewer metadata policy before publishing. '+(Get-SiteRouteDiagnostic $Site $key $route)+" policyId='$policyId'") }
        }
    }
}
function Get-ReleaseContentType {
    param([string]$Path)
    $types = @{'.html'='text/html; charset=utf-8';'.js'='application/javascript';'.css'='text/css';'.json'='application/json';'.svg'='image/svg+xml';'.png'='image/png';'.jpg'='image/jpeg';'.jpeg'='image/jpeg';'.webp'='image/webp';'.ico'='image/x-icon';'.woff'='font/woff';'.woff2'='font/woff2';'.ttf'='font/ttf';'.glb'='model/gltf-binary';'.wasm'='application/wasm';'.mp4'='video/mp4';'.mp3'='audio/mpeg';'.xml'='application/xml';'.txt'='text/plain';'.pdf'='application/pdf'}
    $extension = [IO.Path]::GetExtension($Path).ToLowerInvariant()
    if ($extension -in '.mjs','.cjs') { return 'text/javascript' }
    if ($extension -eq '.otf') { return 'font/otf' }
    if ($extension -eq '.eot') { return 'application/vnd.ms-fontobject' }
    if ($extension -eq '.gif') { return 'image/gif' }
    if ($extension -eq '.geojson') { return 'application/geo+json' }
    if ($extension -eq '.webmanifest') { return 'application/manifest+json' }
    if ($types.ContainsKey($extension)) { return $types[$extension] }; return 'application/octet-stream'
}
function Test-ReleaseContentType([string]$Key,[string]$ContentType) {
    $actual = ($ContentType -split ';',2)[0].Trim()
    if ($Key -match '\.[cm]?js$') { return $actual -match '^(?:application|text)/(?:x-)?javascript$' }
    if ($Key -match '\.(?:geojson|webmanifest)$' -and $actual -eq 'application/json') { return $true }
    if ($Key -match '\.ico$' -and $actual -eq 'image/vnd.microsoft.icon') { return $true }
    if ($Key -match '\.xml$' -and $actual -eq 'text/xml') { return $true }
    if ($Key -match '\.glb$' -and $actual -eq 'application/octet-stream') { return $true }
    return $actual -eq ((Get-ReleaseContentType $Key) -split ';',2)[0]
}
function Get-ReleaseCacheControl([string]$Key) {
    if ($Key -match '\.html$|^cesium-assets\.json$') { return 'no-cache, no-store, must-revalidate' }
    if ($Key -cmatch '^assets/cesium/releases/\d+\.\d+\.\d+-[a-f0-9]{16}-(standard|compact)/.+$|\.[a-f0-9]{8,}\.(?:[cm]?js|css)$') {
        return 'public, max-age=31536000, immutable'
    }
    return 'public, max-age=300'
}
function Test-ReleaseCacheControl([string]$Key,[string]$CacheControl) {
    $parts = @($CacheControl -split ',' | ForEach-Object { $_.Trim() })
    $ages = @($parts | Where-Object { $_ -match '^(?:max-age|s-maxage)\b' })
    switch (Get-ReleaseCacheControl $Key) {
        'public, max-age=31536000, immutable' {
            $client = @($ages | Where-Object { $_ -match '^max-age\b' })
            $shared = @($ages | Where-Object { $_ -match '^s-maxage\b' })
            return ($client.Count -eq 1 -and $client[0] -match '^max-age\s*=\s*31536000$' -and
                $shared.Count -le 1 -and (!$shared.Count -or $shared[0] -match '^s-maxage\s*=\s*31536000$') -and
                $parts -contains 'immutable' -and !@($parts -match '^(?:private|no-store|no-cache)\b').Count)
        }
        'no-cache, no-store, must-revalidate' {
            return ($parts -contains 'no-store' -and $parts -notcontains 'immutable' -and !@($ages -notmatch '=\s*0$').Count)
        }
        default {
            # Preserve safe existing mutable directives, including objects without an explicit header.
            return ($parts -notcontains 'immutable' -and !@($ages | Where-Object { $_ -notmatch '^(?:max-age|s-maxage)\s*=\s*(?:[0-9]{1,2}|[12][0-9]{2}|300)$' }).Count)
        }
    }
}
function Get-SiteMetadataValue($Metadata,[string]$Name) {
    if ($Metadata -and $Metadata.PSObject.Properties[$Name]) { return [string]$Metadata.$Name }
    return ''
}
function Test-SiteMetadata($Item,$Metadata,[switch]$Prior) {
    $type=Get-SiteMetadataValue $Metadata 'ContentType'
    $cache=Get-SiteMetadataValue $Metadata 'CacheControl'
    if ($Prior) {
        return ($type -ceq (Get-SiteMetadataValue $Item.PriorMetadata 'ContentType') -and
            (!$Item.PSObject.Properties['RepairCacheControl'] -or $cache -ceq (Get-SiteMetadataValue $Item.PriorMetadata 'CacheControl')))
    }
    return ((Test-ReleaseContentType $Item.Key $type) -and
        (!$Item.PSObject.Properties['RepairCacheControl'] -or (Test-ReleaseCacheControl $Item.Key $cache)))
}
function Set-SiteObjectContentType($Config,$Site,[string]$Key,$Metadata,[string]$ContentType,[AllowEmptyString()][string]$CacheControl) {
    if (!$Metadata.ETag) { throw 'Missing S3 metadata copy precondition.' }
    $encodedKey = ($Key.Split('/') | ForEach-Object { [Uri]::EscapeDataString($_) }) -join '/'
    $request = @{
        Bucket=$Site.Bucket; Key=$Key; CopySource=($Site.Bucket+'/'+$encodedKey)
        CopySourceIfMatch=$Metadata.ETag; MetadataDirective='REPLACE'; ContentType=$ContentType
        ExpectedBucketOwner=$Config.ExpectedAccountId; ExpectedSourceBucketOwner=$Config.ExpectedAccountId
    }
    foreach ($name in @('CacheControl','ContentDisposition','ContentEncoding','ContentLanguage','Metadata','WebsiteRedirectLocation','StorageClass','ServerSideEncryption','SSEKMSKeyId','BucketKeyEnabled')) {
        if ($Metadata.PSObject.Properties[$name] -and $null -ne $Metadata.$name) { $request[$name]=$Metadata.$name }
    }
    if ($PSBoundParameters.ContainsKey('CacheControl')) {
        if ($CacheControl) { $request.CacheControl=$CacheControl }
        else { $request.Remove('CacheControl') }
    }
    if ($Metadata.PSObject.Properties['ExpiresString'] -and $Metadata.ExpiresString) { $request.Expires=$Metadata.ExpiresString }
    elseif ($Metadata.PSObject.Properties['Expires'] -and $Metadata.Expires) { $request.Expires=$Metadata.Expires }
    $inputFile=[IO.Path]::GetTempFileName()
    try {
        Write-ReleaseJson $request $inputFile
        $null=Invoke-ReleaseAws $Config @('s3api','copy-object','--cli-input-json',('file://'+$inputFile),'--output','json')
    } finally { Remove-Item -LiteralPath $inputFile -Force }
}
function Get-SitePlan {
    param($Config, $Site, [string]$Directory, [string]$BackupDirectory, [string[]]$Keys, [string[]]$ValidateKeys)
    $listing = Invoke-ReleaseAws $Config @('s3api','list-objects-v2','--bucket',$Site.Bucket,'--expected-bucket-owner',$Config.ExpectedAccountId,'--output','json') | ConvertFrom-Json
    $remote = @{}; if ($listing.PSObject.Properties['Contents']) { foreach ($item in $listing.Contents) { $remote[$item.Key] = $item } }
    $plan = @()
    foreach ($file in Get-ChildItem -LiteralPath $Directory -File -Recurse) {
        if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse-point build asset rejected.' }
        $key = $file.FullName.Substring($Directory.Length + 1).Replace('\','/')
        if ($Keys -and $key -cnotin $Keys) { continue }
        # Website output has its own allowlist; source, private configuration and source maps are forbidden.
        if ($key -notmatch '^(assets/|pages/|poster/|partials/|reports/|copernicus/|(?:index\.html|404\.html|cesium-assets\.json|stratops-access\.js|favicon\.ico|robots\.txt|sitemap\.xml|web\.config)$)' -or $key -match '(?i)(^|/)\.|(^|/)(secrets?|credentials|confikey)([./_-]|$)|\.(env|pem|key|pfx|p12|map|sqlite|db)$') { throw 'Unexpected/private file in website output.' }
        if ($key -match '^(reports|copernicus)/') { throw 'Generated operational data must not be deployed from a frontend build.' }
        $prior = $null; if ($remote.ContainsKey($key)) { $prior = $remote[$key] }
        $cache = Get-ReleaseCacheControl $key
        $type = Get-ReleaseContentType $key
        if ($prior -and [long]$prior.Size -eq $file.Length -and $prior.ETag.Trim('"') -eq (Get-FileHash -LiteralPath $file.FullName -Algorithm MD5).Hash.ToLowerInvariant()) {
            if ($key -cnotin $Keys -and $key -cnotin $ValidateKeys) { continue }
            $head = Invoke-ReleaseAws $Config @('s3api','head-object','--bucket',$Site.Bucket,'--key',$key,'--expected-bucket-owner',$Config.ExpectedAccountId,'--output','json') | ConvertFrom-Json
            if ($head.ETag -cne $prior.ETag) { throw 'S3 object changed during release planning.' }
            if ((Test-ReleaseContentType $key (Get-SiteMetadataValue $head 'ContentType')) -and
                (Test-ReleaseCacheControl $key (Get-SiteMetadataValue $head 'CacheControl'))) { continue }
        }
        $backup = Join-Path $BackupDirectory ($key.Replace('/','\'))
        $metadata = $null
        $sameBytes = $false
        if ($prior) {
            New-Item -ItemType Directory -Path (Split-Path $backup) -Force | Out-Null
            $metadata = Invoke-ReleaseAws $Config @('s3api','get-object','--bucket',$Site.Bucket,'--key',$key,'--expected-bucket-owner',$Config.ExpectedAccountId,$backup,'--output','json') | ConvertFrom-Json
            $sameBytes = (Get-FileHash -LiteralPath $backup).Hash -eq (Get-FileHash -LiteralPath $file.FullName).Hash
            if (!$sameBytes -and $cache -like '*immutable') { throw "Existing content-addressed object has different bytes: $key" }
            if ($sameBytes -and $key -cnotin $Keys -and $key -cnotin $ValidateKeys) { continue }
            if ($sameBytes -and (Test-ReleaseContentType $key (Get-SiteMetadataValue $metadata 'ContentType')) -and
                (Test-ReleaseCacheControl $key (Get-SiteMetadataValue $metadata 'CacheControl'))) { continue }
        }
        $plan += [pscustomobject]@{Key=$key;Source=$file.FullName;SHA256=(Get-FileHash -LiteralPath $file.FullName).Hash;Backup=$(if($prior){$backup}else{''});ContentType=$type;CacheControl=$cache;PriorMetadata=$metadata;MetadataOnly=[bool]$sameBytes;Uploaded=$false}
        if ($sameBytes -and !(Test-ReleaseCacheControl $key (Get-SiteMetadataValue $metadata 'CacheControl'))) {
            $plan[-1] | Add-Member NoteProperty RepairCacheControl $true
            if (Test-ReleaseContentType $key (Get-SiteMetadataValue $metadata 'ContentType')) { $plan[-1].ContentType=$metadata.ContentType }
        }
    }
    return $plan
}
function Publish-SitePlan {
    param($Config, $Site, $Plan, [string]$JournalPath, $Journal,[switch]$SkipInvalidation)
    foreach ($item in @($Plan | Sort-Object @{Expression={ $_.Key -match '\.html$' }},Key)) {
        if ((Get-FileHash -LiteralPath $item.Source).Hash -ne $item.SHA256) { throw 'Build changed after release planning.' }
        # Journal intent first; a killed process/uncertain network response still has a rollback entry.
        $item.Uploaded = $true; Write-ReleaseJson $Journal $JournalPath
        if ($item.PSObject.Properties['MetadataOnly'] -and $item.MetadataOnly) {
            $metadataArgs=@{}
            if ($item.PSObject.Properties['RepairCacheControl']) { $metadataArgs.CacheControl=$item.CacheControl }
            Set-SiteObjectContentType $Config $Site $item.Key $item.PriorMetadata $item.ContentType @metadataArgs
        } else {
            $null = Invoke-ReleaseAws $Config @('s3','cp',$item.Source,"s3://$($Site.Bucket)/$($item.Key)",'--content-type',$item.ContentType,'--cache-control',$item.CacheControl,'--only-show-errors')
        }
    }
    if (@($Plan).Count -and !$SkipInvalidation) {
        # One wildcard path per changed distribution, no invalidation for a no-op release.
        $id = Invoke-ReleaseAws $Config @('cloudfront','create-invalidation','--distribution-id',$Site.Distribution,'--paths','/*','--query','Invalidation.Id','--output','text')
        $null = Invoke-ReleaseAws $Config @('cloudfront','wait','invalidation-completed','--distribution-id',$Site.Distribution,'--id',$id)
    }
}
function Invoke-ControlledBackend {
    param($Config, [string]$Action, [string]$ReleaseId, [string]$Commit, [string]$Services, [string]$ArtifactHash='none',[string]$CommandRecordPath)
    if ($Config.DocumentVersion -notmatch '^\d+$' -or $Config.DocumentHash -notmatch '^[a-fA-F0-9]{64}$') { throw 'Pin the installed SSM document numeric version and SHA256 before execution.' }
    # file:// avoids Windows PowerShell 5.1 stripping embedded native JSON quotes.
    $parameterFile=[IO.Path]::GetTempFileName()
    try {
    Write-ReleaseJson @{Action=@($Action);ReleaseId=@($ReleaseId);Commit=@($Commit);Services=@($Services);ArtifactHash=@($ArtifactHash)} $parameterFile
    Set-ReleaseValidationStage 'ssm.record'
    $record=$null
    if($CommandRecordPath -and (Test-Path -LiteralPath $CommandRecordPath)){
        $record=Get-Content -LiteralPath $CommandRecordPath -Raw|ConvertFrom-Json
        foreach($field in @('Action','ReleaseId','Commit','Services','ArtifactHash')){if($record.$field -cne (Get-Variable -Name $field -ValueOnly)){throw 'Saved SSM operation differs from requested release.'}}
        if($record.Instance -ne $Config.InstanceId -or $record.Account -ne $Config.ExpectedAccountId -or $record.DocumentHash -ne $Config.DocumentHash -or !$record.CommandId){throw 'Uncertain SSM submission; stop instead of submitting a duplicate.'}
        $command=$record.CommandId
    }else{
        if($CommandRecordPath){$record=[pscustomobject]@{Action=$Action;ReleaseId=$ReleaseId;Commit=$Commit;Services=$Services;ArtifactHash=$ArtifactHash;Instance=$Config.InstanceId;Account=$Config.ExpectedAccountId;DocumentHash=$Config.DocumentHash;CommandId=$null};Save-ReleaseJournal $record $CommandRecordPath}
        Set-ReleaseValidationStage 'ssm.submit'
        $sent = Invoke-ReleaseAws $Config @('ssm','send-command','--document-name',$Config.Document,'--document-version',$Config.DocumentVersion,'--document-hash',$Config.DocumentHash,'--document-hash-type','Sha256','--instance-ids',$Config.InstanceId,'--parameters',('file://'+$parameterFile),'--timeout-seconds','600','--output','json') | ConvertFrom-Json
        $command = $sent.Command.CommandId
        if($CommandRecordPath){$record.CommandId=$command;Save-ReleaseJournal $record $CommandRecordPath}
    }
    for ($attempt=0; $attempt -lt 240; $attempt++) {
        Set-ReleaseValidationStage 'ssm.poll'
        Start-Sleep -Seconds 5
        try { $result = Invoke-ReleaseAws $Config @('ssm','get-command-invocation','--command-id',$command,'--instance-id',$Config.InstanceId,'--output','json') | ConvertFrom-Json } catch { if ($attempt -lt 3) { continue }; throw }
        if ($result.Status -in @('Pending','InProgress','Delayed')) { continue }
        if ($result.Status -ne 'Success') {
            $stderr=if($result.PSObject.Properties['StandardErrorContent']){[string]$result.StandardErrorContent}else{''}
            $marker=[regex]::Match($stderr,'(?m)^STRATOPS_VALIDATION_FAILED stage=([a-z][a-z0-9.-]{0,95})(?: native_exit=(-?\d{1,11}))?\r?$')
            $failure=[InvalidOperationException]::new($(if($marker.Success){'Controlled backend operation failed at stage '+$marker.Groups[1].Value}else{'Controlled backend operation failed before a sanitized stage was returned.'}))
            $failure.Data['StratOpsCategory']='ssm'
            if($marker.Success){$failure.Data['StratOpsStage']=$marker.Groups[1].Value;if($marker.Groups[2].Success){$failure.Data['StratOpsNativeExitCode']=[int]$marker.Groups[2].Value}}
            throw $failure
        }
        # Protected runner emits one sanitized result, never native output or environment values.
        Set-ReleaseValidationStage 'ssm.result'
        $safe = $result.StandardOutputContent.Trim() | ConvertFrom-Json
        if (!$safe.ok) { throw 'Backend did not return verified success.' }; return $safe
    }
    throw 'SSM operation did not finish within polling budget; do not retry until its state is verified.'
    } finally {if(Test-Path -LiteralPath $parameterFile){Remove-Item -LiteralPath $parameterFile -Force}}
}
