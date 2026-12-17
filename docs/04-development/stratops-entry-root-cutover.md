# StratOps root Entry Gateway cutover

The marketing form POSTs to the app apex in a new tab. The exact root behavior rewrites the origin URI to the private gateway route. IIS creates the 303 Location after proxying, and the resulting GET consumes the signed nonce and serves the private document at the app apex. Existing account and mobile checks remain active. The old API handlers remain available for cached marketing clients and rollback.

Keep the app default root object empty and all existing cache patterns, origins, policies, and associations in place. The root must keep the stratops-api origin, CachingDisabled, AllViewerExceptHostHeader, and the stratops-app-root function. The Default function retains the existing Poster Generator and report routing. URI rewriting retains the originally selected CloudFront behavior. [CloudFront function events](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/functions-event-structure.html) · [IIS response-header rules](https://learn.microsoft.com/en-us/iis/extensions/url-rewrite-module/url-rewrite-module-20-configuration-reference#setting-response-headers)

Use a clean reviewed release revision containing only the approved gateway changes. Keep the currently deployed marketing build flags. The following write commands are for an approved release window. The source change requires no migration, new CloudFront functions, or changes to the signing keys.

## LOCAL — verify and prepare existing CloudFront functions

Use the existing profile authorized for the listed operations. Keep function snapshots private. They can contain existing routing configuration. Confirm the app behaviors and the marketing origin/association in the console before using the commands. On the exact app root behavior only, if POST is absent, select all seven allowed methods and retain the existing cached methods and all other settings. The root function permits GET, HEAD and POST. Wait for Deployed. [CloudFront allowed method groups](https://docs.aws.amazon.com/cloudfront/latest/APIReference/API_AllowedMethods.html)

~~~powershell
$ErrorActionPreference = 'Stop'
$profile = 'stratops-deploy'
$appId = 'E2EFV9935XX3MV'
$marketingId = 'E1HY8OWJLXYV4T'
$save = Join-Path (Join-Path (Get-Location).Path '.generated') ('entry-root-' + (Get-Date -Format yyyyMMdd-HHmmss))
New-Item -ItemType Directory -Path $save -ErrorAction Stop | Out-Null
function EntryAws {
    $result = & aws --profile $profile --no-cli-pager @args
    if ($LASTEXITCODE -ne 0) { throw 'AWS command failed. Keep the snapshots and stop.' }
    $result
}
$app = EntryAws cloudfront get-distribution-config --id $appId --output json | ConvertFrom-Json
$marketing = EntryAws cloudfront get-distribution-config --id $marketingId --output json | ConvertFrom-Json
$roots = @($app.DistributionConfig.CacheBehaviors.Items | Where-Object PathPattern -ceq '/')
if ($app.DistributionConfig.DefaultRootObject -or $roots.Count -ne 1 -or
    $roots[0].TargetOriginId -cne 'stratops-api' -or
    $roots[0].CachePolicyId -ne '4135ea2d-6df8-44a3-9df3-4b5a84be39ad' -or
    $roots[0].OriginRequestPolicyId -ne 'b689b0a8-53d0-40ab-baf2-68738e2966ac' -or
    'app.stratops.space' -notin $app.DistributionConfig.Aliases.Items -or
    'stratops.space' -notin $marketing.DistributionConfig.Aliases.Items) { throw 'Unexpected root or distribution settings.' }
$pins = Get-Content -LiteralPath (Read-Host 'Existing pinned release targets JSON') -Raw | ConvertFrom-Json
$owner = $pins.ExpectedAccountId
if ($owner -notmatch '^\d{12}$' -or (EntryAws sts get-caller-identity --query Account --output text) -ne $owner) {
    throw 'Wrong AWS account.'
}
$origin = @($app.DistributionConfig.Origins.Items | Where-Object Id -eq 'stratops-api')
if ($origin.Count -ne 1 -or $origin[0].DomainName -ne 'api.battlespacex.com' -or
    'X-StratOps-Entry-Origin' -notin $origin[0].CustomHeaders.Items.HeaderName) { throw 'Entry origin or private header missing.' }
function ViewerName($behavior) {
    $items = @($behavior.FunctionAssociations.Items | Where-Object EventType -eq 'viewer-request')
    if ($items.Count -ne 1) { throw 'Expected one existing viewer-request function.' }
    ($items[0].FunctionARN -split '/')[-1]
}
$names = [ordered]@{
    root = ViewerName $roots[0]
    'app-default' = ViewerName $app.DistributionConfig.DefaultCacheBehavior
    marketing = ViewerName $marketing.DistributionConfig.DefaultCacheBehavior
}
if ($names.root -ne 'stratops-app-root' -or $names['app-default'] -ne 'warzone-clean-routes' -or
    @($names.Values | Select-Object -Unique).Count -ne 3) { throw 'Unexpected function associations.' }
$names | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $save 'functions.json') -Encoding UTF8
$roots[0].AllowedMethods | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $save 'root-methods.json') -Encoding UTF8
foreach ($mode in $names.Keys) {
    $live = Join-Path $save "$mode.live.js"
    $dev = Join-Path $save "$mode.development.js"
    $null = EntryAws cloudfront get-function --name $names[$mode] --stage LIVE $live
    $etag = EntryAws cloudfront get-function --name $names[$mode] --stage DEVELOPMENT --query ETag --output text $dev
    $liveConfig = EntryAws cloudfront describe-function --name $names[$mode] --stage LIVE --query FunctionSummary.FunctionConfig --output json
    $devConfig = EntryAws cloudfront describe-function --name $names[$mode] --stage DEVELOPMENT --query FunctionSummary.FunctionConfig --output json
    if ((Get-FileHash $live).Hash -ne (Get-FileHash $dev).Hash -or ($liveConfig -join "`n") -cne ($devConfig -join "`n")) {
        throw 'A pending CloudFront function edit already exists.'
    }
    Set-Content -LiteralPath (Join-Path $save "$mode.etag") -Value $etag
    $candidate = Join-Path $save "$mode.next.js"
    if ($mode -eq 'root') { Copy-Item -LiteralPath .\deploy\stratops-app-root.js -Destination $candidate }
    else {
        node .\scripts\prepare-stratops-entry-edge.cjs $mode $live $candidate
        if ($LASTEXITCODE -ne 0) { throw 'Function preparation failed.' }
    }
    node --check $candidate
    if ($LASTEXITCODE -ne 0) { throw 'Function parsing failed.' }
}
$app.DistributionConfig.CacheBehaviors.Items | Select-Object PathPattern,TargetOriginId,CachePolicyId,OriginRequestPolicyId
~~~

Review the generated function diffs. Confirm that the three existing functions are attached only where their changes are intended. For all non-gateway routes, the merged functions call the captured live handler.

## EC2 — snapshot the active IIS site and private document

Run as the authorized EC2 administrator before the controlled backend release. A Git-backed release updates the repository copy of web.config. The separate IIS step below verifies that copy or merges four rules if the active IIS file is outside the repository. IIS writes the fixed Location after ARR proxies the response.

~~~powershell
Import-Module WebAdministration
$matched = @(Get-Website | Where-Object { @($_.Bindings.Collection | Where-Object bindingInformation -match ':api\.battlespacex\.com$').Count })
if ($matched.Count -ne 1) { throw 'Confirm the active API site binding.' }
$siteConfig = (Resolve-Path -LiteralPath (Join-Path ([Environment]::ExpandEnvironmentVariables($matched[0].physicalPath)) 'web.config')).Path
$private = Read-Host 'Current STRATOPS_ENTRY_DOCUMENT absolute path'
if (![IO.Path]::IsPathRooted($private) -or !(Test-Path -LiteralPath $private -PathType Leaf)) { throw 'Confirm the active private document.' }
$backup = Join-Path 'C:\ProgramData\StratOpsDeploy' ('entry-root-' + (Get-Date -Format yyyyMMdd-HHmmss))
New-Item -ItemType Directory -Path $backup -ErrorAction Stop | Out-Null
Copy-Item -LiteralPath $siteConfig -Destination (Join-Path $backup 'web.config')
Copy-Item -LiteralPath $private -Destination (Join-Path $backup 'entry-original.html') -ErrorAction Stop
$backup
~~~

## LOCAL — release the approved backend

Use the existing pinned release target config. Resolve any release gate through its documented recovery procedure. Record the resulting release ID for rollback.

~~~powershell
$commit = Read-Host 'Approved 40-character gateway commit SHA'
$targetConfig = Read-Host 'Path to existing pinned release targets JSON'
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $commit -ConfigFile $targetConfig -DryRun
# Only after approving the backend release:
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $commit -ConfigFile $targetConfig -Execute
~~~

## EC2 — apply the four IIS rules

Continue in the EC2 snapshot session. Use the configured backend repository and the same approved SHA. If IIS uses the Git-backed file, verify it against the approved source and skip the manual merge block. Otherwise review the candidate diff before replacing the live file. The inbound rule blocks the public API alias, and the three outbound rules apply only to the internal gateway path.

~~~powershell
$repo = Read-Host 'Absolute path to the controlled EC2 backend repository'
$commit = Read-Host 'Same approved gateway commit SHA'
if ($commit -cnotmatch '^[a-f0-9]{40}$' -or (git -C $repo rev-parse HEAD) -cne $commit) {
    throw 'The approved backend revision must be active.'
}
$rulesSource = git -C $repo show "${commit}:apps/api/web.config"
if ($LASTEXITCODE -ne 0) { throw 'Approved IIS rule source unavailable.' }
[xml]$source = $rulesSource -join "`n"
$gitConfig = (Resolve-Path -LiteralPath (Join-Path $repo 'apps/api/web.config')).Path
if ($siteConfig -ieq $gitConfig) {
    if (([xml](Get-Content -LiteralPath $siteConfig -Raw)).OuterXml -cne $source.OuterXml) {
        throw 'The active Git-backed IIS config differs from the approved source.'
    }
    Write-Host 'Approved Git-backed IIS config active. Skip the manual merge below.'
}
~~~

~~~powershell
if ($siteConfig -ieq $gitConfig) { throw 'Skip this manual merge for the Git-backed IIS config.' }
$originalConfig = Join-Path $backup 'web.config'
$configHash = (Get-FileHash -LiteralPath $originalConfig).Hash
if ((Get-FileHash -LiteralPath $siteConfig).Hash -ne $configHash) {
    throw 'Active IIS config changed since snapshot.'
}
$configXml = [xml]::new()
$configXml.PreserveWhitespace = $true
$configXml.Load($originalConfig)
$rewrite = $configXml.SelectSingleNode('/configuration/system.webServer/rewrite')
$rules = $rewrite.SelectSingleNode('rules')
$proxy = $rules.SelectSingleNode("rule[@name='ReverseProxyApi']")
if (!$proxy) { throw 'Review the active IIS proxy rule before proceeding.' }
$inbound = $source.SelectSingleNode("//rules/rule[@name='BlockPublicEntryRootAlias']")
if ($rules.SelectSingleNode("rule[@name='BlockPublicEntryRootAlias']")) { throw 'Gateway IIS rules already present.' }
$null = $rules.InsertBefore($configXml.ImportNode($inbound, $true), $proxy)
$outbound = $rewrite.SelectSingleNode('outboundRules')
if (!$outbound) { $outbound = $rewrite.AppendChild($configXml.CreateElement('outboundRules')) }
foreach ($rule in $source.SelectNodes('/configuration/system.webServer/rewrite/outboundRules/rule')) {
    if ($outbound.SelectSingleNode("rule[@name='$($rule.name)']")) { throw 'Gateway IIS rules already present.' }
    $null = $outbound.AppendChild($configXml.ImportNode($rule, $true))
}
$configCandidate = "$siteConfig.entry-root-$([guid]::NewGuid()).candidate"
$configXml.Save($configCandidate)
git --no-pager diff --no-index -- $originalConfig $configCandidate
if ($LASTEXITCODE -ne 1) { throw 'Expected an IIS config diff.' }
# Execute only after reviewing the diff:
if ((Get-FileHash -LiteralPath $siteConfig).Hash -ne $configHash) { throw 'Active IIS config changed.' }
[IO.File]::Replace($configCandidate, $siteConfig, [NullString]::Value)
(Get-FileHash -LiteralPath $siteConfig).Hash | Set-Content -LiteralPath (Join-Path $backup 'web.config.installed.sha256')
~~~

Verify the existing API health endpoint before continuing.

## LOCAL — publish the existing functions

Continue in the LOCAL session that defined EntryAws, $names and $save. Update only the existing function versions. [Update function](https://docs.aws.amazon.com/cli/latest/reference/cloudfront/update-function.html) · [Publish function](https://docs.aws.amazon.com/cli/latest/reference/cloudfront/publish-function.html)

~~~powershell
function Publish-EntryFunction($mode, [switch]$Rollback) {
    $name = $names[$mode]
    $current = EntryAws cloudfront describe-function --name $name --stage DEVELOPMENT --output json | ConvertFrom-Json
    if (!$Rollback -and $current.ETag -ne (Get-Content -LiteralPath (Join-Path $save "$mode.etag") -Raw).Trim()) {
        throw 'Function changed since review.'
    }
    if ($Rollback) {
        $liveNow = Join-Path $save "$mode.rollback-live.js"
        $devNow = Join-Path $save "$mode.rollback-development.js"
        $null = EntryAws cloudfront get-function --name $name --stage LIVE $liveNow
        $downloadedTag = EntryAws cloudfront get-function --name $name --stage DEVELOPMENT --query ETag --output text $devNow
        $liveHash = (Get-FileHash -LiteralPath $liveNow).Hash
        $priorHash = (Get-FileHash -LiteralPath (Join-Path $save "$mode.live.js")).Hash
        $nextHash = (Get-FileHash -LiteralPath (Join-Path $save "$mode.next.js")).Hash
        if ($current.ETag -ne $downloadedTag -or $liveHash -ne (Get-FileHash -LiteralPath $devNow).Hash) {
            throw 'Review the pending CloudFront function edit.'
        }
        if ($liveHash -eq $priorHash) { return }
        if ($liveHash -ne $nextHash) { throw 'Newer CloudFront code is present.' }
    }
    $params = Join-Path $save "$mode.config.json"
    [IO.File]::WriteAllText($params, ($current.FunctionSummary.FunctionConfig | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false))
    $suffix = if ($Rollback) { 'live' } else { 'next' }
    $source = Join-Path $save "$mode.$suffix.js"
    $staged = EntryAws cloudfront update-function --name $name --if-match $current.ETag --function-config "file://$params" --function-code "fileb://$source" --output json | ConvertFrom-Json
    $null = EntryAws cloudfront publish-function --name $name --if-match $staged.ETag
}
Publish-EntryFunction root
# After the first five root probes below pass:
Publish-EntryFunction 'app-default'
Publish-EntryFunction marketing
~~~

~~~powershell
$jar = [IO.Path]::GetTempFileName()
try {
    curl.exe -fsS -o NUL -w '%{http_code} %{redirect_url}\n' 'https://app.stratops.space/'
    curl.exe -fsS -o NUL -w '%{http_code} %{redirect_url}\n' -c $jar -X POST -H 'Origin: https://stratops.space' -H 'Sec-Fetch-Site: same-site' -H 'Sec-Fetch-Mode: navigate' 'https://app.stratops.space/'
    curl.exe -fsS -o NUL -w '%{http_code} %{url_effective}\n' -b $jar -c $jar 'https://app.stratops.space/'
    curl.exe -fsS -o NUL -w '%{http_code} %{url_effective}\n' -b $jar 'https://app.stratops.space/'
    curl.exe -fsS -o NUL -w '%{http_code} %{redirect_url}\n' -b $jar -H 'Sec-CH-UA-Mobile: ?1' 'https://app.stratops.space/'
    curl.exe -fsS -o NUL -w '%{http_code} %{redirect_url}\n' 'https://stratops.space/poster'
    curl.exe -fsS -o NUL -w '%{http_code} %{url_effective}\n' 'https://app.stratops.space/poster'
} finally { Remove-Item -LiteralPath $jar -Force }
~~~

Expected root results are 303 to marketing, 303 to the app apex, two 200s at the app apex, and 303 to marketing for the mobile request. A missing Location or one containing the API host is an IIS failure. After publishing the marketing function, the poster results are 308 to the app poster and 200. Check that public /api/stratops-entry-root returns 404, the direct API hostname without the private header returns 403, and the distribution hostname redirects to marketing. Verify sessionless and admitted aliases, normal API health, reports and existing Cesium asset URLs.

## LOCAL — publish the marketing launcher

Build the launcher from the currently deployed marketing revision with only the reviewed gateway change to site.js and the same production build flags. Use a separate checkout and its fresh output. This keeps pending marketing and account changes out of the uploaded bundle. Verify the candidate build emits one JavaScript bundle and that its production account and newsletter settings match the deployed version. The following commands keep the live HTML and update only the external script URL. Conditional writes prevent replacing a page whose content changed after the snapshot. [S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)

~~~powershell
# From the approved marketing build checkout:
npm run build:marketing
if ($LASTEXITCODE -ne 0) { throw 'Marketing build failed.' }
$bundle = @(Get-ChildItem .\public-site\assets -File -Filter '*.js')
if ($bundle.Count -ne 1 -or $bundle[0].Name -cnotmatch '^site\.[a-f0-9]{8}\.js$') {
    throw 'Review the marketing build outputs.'
}
$bundle = $bundle[0]
$bucket = 'stratops-space-marketing'
$utf8 = [Text.UTF8Encoding]::new($false, $true)
$pageNames = 'index','advantage','capabilities','intelligence','about','partners','contact'
$scriptUrl = [regex]::new('(?<=src="/assets/)site\.[a-f0-9]{8}\.js(?=")')
$entries = foreach ($page in $pageNames) {
    $original = Join-Path $save "$page.live.html"
    $snapshot = EntryAws s3api get-object --bucket $bucket --expected-bucket-owner $owner --key "pages/$page.html" --output json $original | ConvertFrom-Json
    $html = $utf8.GetString([IO.File]::ReadAllBytes($original))
    if ($html -notmatch '\bdata-portal-launch\b') { continue }
    if ($snapshot.ContentEncoding -or !$snapshot.ETag -or $scriptUrl.Matches($html).Count -ne 1 -or
        $html -match '<script\b[^>]*\bintegrity\s*=') { throw "Review the live $page page encoding and script tag." }
    $next = Join-Path $save "$page.next.html"
    [IO.File]::WriteAllBytes($next, $utf8.GetBytes($scriptUrl.Replace($html, $bundle.Name, 1)))
    $snapshot | ConvertTo-Json -Depth 8 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $save "$page.s3.json")
    [pscustomobject]@{ Page = $page; Before = $original; After = $next; OldScript = $scriptUrl.Match($html).Value }
}
$entries | Format-Table Page,OldScript
if ('index' -notin $entries.Page -or @($entries.OldScript | Select-Object -Unique).Count -ne 1 -or
    $bundle.Name -in $entries.OldScript) { throw 'Review the live launcher versions before uploading.' }
$entries | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $save 'marketing-pages.json') -Encoding UTF8

function Set-EntryPage($page, $file, $etag) {
    $snapshot = Get-Content -LiteralPath (Join-Path $save "$page.s3.json") -Raw | ConvertFrom-Json
    $putArgs = [ordered]@{ Bucket = $bucket; Key = "pages/$page.html"; ExpectedBucketOwner = $owner; IfMatch = $etag }
    foreach ($name in 'CacheControl','ContentType','ContentLanguage','ContentDisposition','Metadata','WebsiteRedirectLocation','ServerSideEncryption','SSEKMSKeyId','BucketKeyEnabled','StorageClass') {
        if ($null -ne $snapshot.$name) { $putArgs[$name] = $snapshot.$name }
    }
    if ($snapshot.ExpiresString) { $putArgs.Expires = $snapshot.ExpiresString }
    elseif ($snapshot.Expires) { $putArgs.Expires = $snapshot.Expires }
    $params = Join-Path $save "$page.put.json"
    [IO.File]::WriteAllText($params, ($putArgs | ConvertTo-Json -Depth 8), $utf8)
    EntryAws s3api put-object --cli-input-json "file://$params" --body $file --output json | ConvertFrom-Json
}
function Clear-EntryMarketingCache {
    $paths = @('/','/index.html','/poster','/poster/')
    foreach ($page in $entries.Page) { $paths += "/$page", "/$page/", "/$page.html", "/pages/$page.html" }
    $id = EntryAws cloudfront create-invalidation --distribution-id $marketingId --paths $paths --query Invalidation.Id --output text
    EntryAws cloudfront wait invalidation-completed --distribution-id $marketingId --id $id
}

# After reviewing the bundle and the HTML candidates:
$null = EntryAws s3api put-object --bucket $bucket --expected-bucket-owner $owner --key "assets/$($bundle.Name)" --body $bundle.FullName --if-none-match '*' --content-type 'application/javascript' --cache-control 'public,max-age=31536000,immutable'
foreach ($entry in $entries) {
    $page = $entry.Page
    $before = Get-Content -LiteralPath (Join-Path $save "$page.s3.json") -Raw | ConvertFrom-Json
    $written = Set-EntryPage $page $entry.After $before.ETag
    Set-Content -LiteralPath (Join-Path $save "$page.installed.etag") -Value $written.ETag
}
Clear-EntryMarketingCache
~~~

In a fresh desktop browser session, use each Enter StratOps placement and inspect the new tab and navigation requests. Confirm the POST and GET use the app apex throughout, and refresh works during the entry session. Verify Operational Capabilities, Rules of Engagement, Continue as Guest, and normal sign-in using separate sessions. Confirm the globe initializes once, the camera and loader remain stable through onboarding, and existing layers and satellite assets load. Repeat from a mobile device and confirm the entry restriction. Recheck both poster URLs. Keep the private HTML snapshot until browser acceptance and rollback review are complete.

## EC2 — remove the temporary private HTML workaround

After the browser and live probes pass, save only the exact temporary script block from the protected document to `entry-workaround.txt` in the private backup directory. Copy the literal block with its original line endings, including its enclosing script tags if they are dedicated to it. If the script also contains permanent logic, select only the temporary statement or block. Do this on EC2 without copying the private document to the workstation.

~~~powershell
$utf8 = [Text.UTF8Encoding]::new($false, $true)
$entryBackup = Join-Path $backup 'entry-original.html'
$privateHash = (Get-FileHash -LiteralPath $entryBackup).Hash
if ((Get-FileHash -LiteralPath $private).Hash -ne $privateHash) { throw 'The private document changed since review.' }
$markup = $utf8.GetString([IO.File]::ReadAllBytes($private))
$shim = $utf8.GetString([IO.File]::ReadAllBytes((Join-Path $backup 'entry-workaround.txt')))
if (!$shim -or $shim -notmatch 'history\.replaceState') { throw 'Identify the exact temporary workaround.' }
$position = $markup.IndexOf($shim, [StringComparison]::Ordinal)
if ($position -lt 0 -or $markup.LastIndexOf($shim, [StringComparison]::Ordinal) -ne $position) {
    throw 'The temporary workaround must match exactly once.'
}
$candidate = Join-Path (Split-Path -Parent $private) ('.entry-root-' + [guid]::NewGuid() + '.candidate')
[IO.File]::WriteAllBytes($candidate, $utf8.GetBytes($markup.Remove($position, $shim.Length)))
git --no-pager diff --no-index -- $private $candidate
if ($LASTEXITCODE -ne 1) { throw 'Expected a private document diff.' }
# After reviewing the exact removal:
if ((Get-FileHash -LiteralPath $private).Hash -ne $privateHash) { throw 'The private document changed since review.' }
[IO.File]::Replace($candidate, $private, [NullString]::Value)
(Get-FileHash -LiteralPath $private).Hash | Set-Content -LiteralPath (Join-Path $backup 'entry.installed.sha256')
~~~

Repeat the live browser and root probes after the edit.

## Rollback — EC2

Restore the private HTML first if its workaround was removed. The command stops if the installed file has subsequently changed. Wait to restore the IIS config until the edge rollback below finishes.

~~~powershell
function Restore-EntryFile($live, $original, $installedHash) {
    if (!(Test-Path -LiteralPath $installedHash -PathType Leaf)) { return }
    if ((Get-FileHash -LiteralPath $live).Hash -eq (Get-FileHash -LiteralPath $original).Hash) { return }
    if ((Get-FileHash -LiteralPath $live).Hash -ne (Get-Content -LiteralPath $installedHash -Raw).Trim()) {
        throw 'A newer file version is active. Review the rollback diff.'
    }
    $candidate = Join-Path (Split-Path -Parent $live) ('.entry-restore-' + [guid]::NewGuid() + '.candidate')
    Copy-Item -LiteralPath $original -Destination $candidate -ErrorAction Stop
    [IO.File]::Replace($candidate, $live, [NullString]::Value)
}
Restore-EntryFile $private (Join-Path $backup 'entry-original.html') (Join-Path $backup 'entry.installed.sha256')
~~~

## Rollback — LOCAL

Use the same snapshots and authenticated LOCAL session. Restore only the pages actually published by this cutover. Leave the new immutable bundle available for cached pages. Roll back the existing functions after the marketing HTML and its cache. If this cutover changed the root allowed methods, restore the saved root method group only after CloudFront finishes deployment.

~~~powershell
$entries = @(Get-Content -LiteralPath (Join-Path $save 'marketing-pages.json') -Raw | ConvertFrom-Json)
foreach ($entry in $entries) {
    $page = $entry.Page
    $receipt = Join-Path $save "$page.installed.etag"
    if (!(Test-Path -LiteralPath $receipt -PathType Leaf)) { continue }
    $snapshot = Get-Content -LiteralPath (Join-Path $save "$page.s3.json") -Raw | ConvertFrom-Json
    $current = EntryAws s3api head-object --bucket $bucket --expected-bucket-owner $owner --key "pages/$page.html" --output json | ConvertFrom-Json
    if ($current.ETag -ne $snapshot.ETag) {
        $null = Set-EntryPage $page $entry.Before (Get-Content -LiteralPath $receipt -Raw).Trim()
    }
}
Clear-EntryMarketingCache
Publish-EntryFunction marketing -Rollback
Publish-EntryFunction 'app-default' -Rollback
Publish-EntryFunction root -Rollback
~~~

## Rollback — EC2 and backend release

After the edge rollback has propagated, restore the previous IIS config on EC2 if it was installed through the manual merge. The release rollback handles the Git-backed IIS file.

~~~powershell
Restore-EntryFile $siteConfig (Join-Path $backup 'web.config') (Join-Path $backup 'web.config.installed.sha256')
~~~

On LOCAL, preview the existing journal-backed rollback. Execute only if this is the latest backend release and its rollback preview passes. For a newer backend release, use a reviewed revert of only the gateway changes through the normal release workflow.

~~~powershell
$releaseId = Read-Host 'Gateway backend release ID recorded during deployment'
.\scripts\release-stratops.ps1 -Rollback -ReleaseId $releaseId -ConfigFile $targetConfig -DryRun
# After verifying the active release and approving the preview:
.\scripts\release-stratops.ps1 -Rollback -ReleaseId $releaseId -ConfigFile $targetConfig -Execute
~~~

Recheck the previous launcher, API health, app poster, reports, and Cesium. Retain the CloudFront, S3, IIS, and release journal snapshots.
