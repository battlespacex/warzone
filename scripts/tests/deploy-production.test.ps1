# Runs production orchestration against isolated build outputs and a simulated AWS account.
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$fixture = Join-Path $repo ('.generated/frontend-deploy-test-' + [guid]::NewGuid().ToString('N'))
foreach ($directory in 'scripts/release','production/assets/js','production/assets/css','production/pages',
    'production/poster','public-site/assets','public-site/pages') {
    $null = New-Item -ItemType Directory (Join-Path $fixture $directory) -Force
}
Copy-Item (Join-Path $repo 'scripts/deploy-production.ps1') (Join-Path $fixture 'scripts')
Copy-Item (Join-Path $repo 'scripts/release/Release.Common.ps1') (Join-Path $fixture 'scripts/release')
Copy-Item (Join-Path $repo 'scripts/release/targets.json') (Join-Path $fixture 'scripts/release')

function Write-Fixture([string]$Path,[string]$Content) {
    $absolute = Join-Path $fixture $Path
    $null = New-Item -ItemType Directory (Split-Path $absolute) -Force
    [IO.File]::WriteAllText($absolute,$Content)
}
function Set-AppBuild([string]$Hash) {
    Get-ChildItem -LiteralPath (Join-Path $fixture 'production/assets/css') -File | Remove-Item
    Write-Fixture "production/assets/css/main.$Hash.css" ".poster-generator-page { content: '$Hash'; }"
    $html = '<link href="/assets/css/main.' + $Hash + '.css"><script src="/assets/js/main.12345678.js"></script>'
    Write-Fixture 'production/poster/index.html' $html
    Write-Fixture 'production/pages/poster.html' $html
    Write-Fixture 'production/pages/index.html' ('<main>private ' + $html + '</main>')
}
Set-AppBuild '12345678'
Write-Fixture 'production/assets/js/main.12345678.js' 'console.log(1);'
Write-Fixture 'production/assets/js/331.bundle.12345678.js' 'const poster = "pr-bg-1.jpg";'
Write-Fixture 'production/assets/pdfjs/pdf.worker.min.mjs' 'export {};'
$release = 'assets/cesium/releases/1.143.0-441c23e19a6d97fb-standard'
Write-Fixture "production/$release/Workers/example.js" 'worker file'
Write-Fixture "production/$release/Assets/terrain.json" '{}'
Write-Fixture 'production/cesium-assets.json' ('{"variant":"standard","baseUrl":"/' + $release +
    '","files":[{"path":"Workers/example.js"},{"path":"Assets/terrain.json"}]}')
Write-Fixture 'production/assets/cesium/releases/retained/Worker.js' 'old release'
Write-Fixture 'public-site/pages/index.html' '<main>marketing</main>'
Write-Fixture 'public-site/assets/site.12345678.css' 'main {}'
Write-Fixture 'public-site/assets/site.12345678.js' 'console.log(2);'
foreach ($build in 'production','public-site') {
    Write-Fixture "$build/assets/fonts/fixture.woff2" 'font-a'
    Write-Fixture "$build/assets/images/fixture.webp" 'image-a'
    Write-Fixture "$build/assets/images/models/fixture.glb" 'model-a'
}

$global:mockApp = 'warzone.battlespacex.com'
$global:mockMarketing = 'stratops-space-marketing'
$global:mockStateKey = 'assets/.stratops-frontend-state.json'
$global:mockEvents = [Collections.Generic.List[object]]::new()
$global:mockBuckets = @{ $global:mockApp = @{}; $global:mockMarketing = @{} }
$global:mockReject = ''
$global:mockUnreadableEntry = $true
$global:mockOriginPath = ''
$global:mockIncorrectOrigin = $false
$global:mockEntryChanged = $false

function global:Set-MockObject($Bucket, $Key, [byte[]]$Body, $ETag) {
    if (!$ETag) {
        $md5 = [Security.Cryptography.MD5]::Create()
        try { $ETag = '"' + [BitConverter]::ToString($md5.ComputeHash($Body)).Replace('-','').ToLowerInvariant() + '"' }
        finally { $md5.Dispose() }
    }
    $global:mockBuckets[$Bucket][$Key] = @{
        Key=$Key; Body=$Body; ETag=$ETag; Size=$Body.Length; LastModified=[DateTimeOffset]::UtcNow.ToString('o')
    }
    return $ETag
}
function global:aws {
    $arguments = @($args)
    $global:LASTEXITCODE = 0
    $get = { param($name) $i = [Array]::IndexOf($arguments,$name); if ($i -ge 0) { $arguments[$i+1] } }
    $bucket = & $get '--bucket'
    $distribution = & $get '--id'
    $key = & $get '--key'
    if ($arguments -contains '--cli-input-json') {
        $payload = Get-Content -Raw -LiteralPath ((& $get '--cli-input-json').Substring(7)) | ConvertFrom-Json
        $bucket = $payload.Bucket
        $key = $payload.Key
    }
    $operation = @('get-caller-identity','get-distribution','head-bucket','head-object','list-objects-v2',
        'get-object','put-object','delete-object','create-invalidation','invalidation-completed') |
        Where-Object { $_ -in $arguments } | Select-Object -First 1
    $global:mockEvents.Add([pscustomobject]@{ Operation=$operation; Key=$key; Bucket=$bucket; Arguments=$arguments })
    switch ($operation) {
        'get-caller-identity' { '{"Account":"039106102647"}' }
        'get-distribution' {
            $app = $distribution -eq 'E2EFV9935XX3MV'
            $bucket = if ($app) { $global:mockApp } else { $global:mockMarketing }
            $domain = if ($app) { 'app.stratops.space' } else { 'stratops.space' }
            $origin = if ($global:mockIncorrectOrigin) { 'wrong-bucket' } else { $bucket }
            $origins = @(@{ Id='s3'; DomainName="$origin.s3.amazonaws.com"; OriginPath=$global:mockOriginPath; S3OriginConfig=@{} })
            $behaviors = @()
            if ($app) {
                $origins += @{ Id='stratops-api'; DomainName='api.battlespacex.com'; OriginPath=''; CustomOriginConfig=@{} }
                $behaviors += @{ PathPattern='/'; TargetOriginId='stratops-api';
                    CachePolicyId='4135ea2d-6df8-44a3-9df3-4b5a84be39ad'; OriginRequestPolicyId='b689b0a8-53d0-40ab-baf2-68738e2966ac'
                    AllowedMethods=@{ Items=@('GET','HEAD','POST') }; FunctionAssociations=@{ Items=@(@{
                        EventType='viewer-request'; FunctionARN='arn:aws:cloudfront::039106102647:function/stratops-app-root'
                    }) } }
            }
            @{ Distribution=@{ Id=$distribution; ARN="arn:aws:cloudfront::039106102647:distribution/$distribution"
                DomainName="$distribution.cloudfront.net"; DistributionConfig=@{ Enabled=$true; DefaultRootObject=''
                    DefaultCacheBehavior=@{ TargetOriginId='s3' }; CacheBehaviors=@{ Items=$behaviors }
                    Origins=@{ Items=$origins }; Aliases=@{ Items=@($domain) }
                }
            } } | ConvertTo-Json -Depth 15 -Compress
        }
        'head-object' {
            if ($global:mockUnreadableEntry) { $global:LASTEXITCODE = 254; 'An error occurred (403) when calling the HeadObject operation' }
            else { '{}' }
        }
        'list-objects-v2' {
            $prefix = & $get '--prefix'
            $contents = @(foreach ($entry in $global:mockBuckets[$bucket].Values) {
                if ($prefix -and !$entry.Key.StartsWith($prefix,[StringComparison]::Ordinal)) { continue }
                if ($prefix -eq 'pages/index.html' -and $global:mockEntryChanged) {
                    @{ Key=$entry.Key; ETag='"changed"'; Size=$entry.Size; LastModified=$entry.LastModified }
                    continue
                }
                @{ Key=$entry.Key; ETag=$entry.ETag; Size=$entry.Size; LastModified=$entry.LastModified }
            })
            @{ Contents=$contents } | ConvertTo-Json -Depth 5 -Compress
        }
        'get-object' {
            if ($key -eq 'pages/index.html') { throw 'Deployment must never download protected HTML from S3.' }
            $item = $global:mockBuckets[$bucket][$key]
            $outputFile = (& $get '--expected-bucket-owner')
            $ownerIndex = [Array]::IndexOf($arguments,$outputFile)
            [IO.File]::WriteAllBytes($arguments[$ownerIndex+1],$item.Body)
            @{ ETag=$item.ETag } | ConvertTo-Json -Compress
        }
        'put-object' {
            $previous = $global:mockBuckets[$bucket][$key]
            if ($key -eq $global:mockReject -or ($previous -and $bucket -eq $global:mockApp -and
                $key -eq 'pages/index.html' -and $payload.PSObject.Properties['IfMatch'])) {
                $global:LASTEXITCODE = 254
                'aws: [ERROR]: An error occurred (AccessDenied) when calling the PutObject operation: private-principal-token is not authorized to perform: s3:GetObject because of an explicit deny in a resource-based policy'
                return
            }
            if ($previous -and $bucket -eq $global:mockApp -and $key -eq 'pages/index.html') {
                if ($payload.PSObject.Properties['IfNoneMatch'] -or
                    !@($global:mockEvents | Where-Object { $_.Operation -eq 'list-objects-v2' -and
                        $_.Arguments -contains '--prefix' -and $_.Arguments -contains $key }).Count) {
                    throw 'Entry overwrite skipped its exact read-only listing guard.'
                }
            } elseif ($previous) {
                if (!$payload.PSObject.Properties['IfMatch'] -or $payload.IfMatch -cne $previous.ETag) {
                    throw "Missing or wrong update precondition for $key"
                }
            } elseif (!$payload.PSObject.Properties['IfNoneMatch'] -or $payload.IfNoneMatch -ne '*') {
                throw "Missing create precondition for $key"
            }
            if ($key -match '\.m?js$' -and $payload.ContentType -notmatch 'javascript') { throw 'Wrong JavaScript MIME type.' }
            $bytes = [IO.File]::ReadAllBytes((& $get '--body'))
            @{ ETag=(Set-MockObject $bucket $key $bytes ''); ChecksumSHA256=$payload.ChecksumSHA256 } | ConvertTo-Json -Compress
        }
        'delete-object' {
            if ($payload.IfMatch -cne $global:mockBuckets[$bucket][$key].ETag -or $key -notmatch '\.css$') {
                throw "Unsafe delete attempt: $key"
            }
            $global:mockBuckets[$bucket].Remove($key)
        }
        'create-invalidation' { 'INV123' }
    }
}

function global:Invoke-WebRequest {
    [CmdletBinding()]
    param($Uri,[switch]$UseBasicParsing,$TimeoutSec,$Method,$MaximumRedirection)
    $path = ([uri]$Uri).AbsolutePath
    if ($Method -eq 'Head') {
        if ($path -in '/pages/index.html','/index.html') { return @{ StatusCode=403; Headers=@{} } }
        $key = $path.TrimStart('/')
        return @{ StatusCode=200; Headers=@{'Content-Type'=(Get-ReleaseContentType $key); 'Cache-Control'=(Get-ReleaseCacheControl $key)} }
    }
    $item = if ($path -eq '/poster') { $global:mockBuckets[$global:mockApp]['poster/index.html'] }
        else { $global:mockBuckets[$global:mockMarketing]['pages/index.html'] }
    return @{ StatusCode=200; Headers=@{'Content-Type'='text/html'}; RawContentStream=[IO.MemoryStream]::new($item.Body) }
}
function global:node {
    if ($args -contains 'entry') {
        $global:mockEvents.Add([pscustomobject]@{ Operation='verify-entry'; Key=$args[2] })
    }
    $global:LASTEXITCODE = 0
}

function Assert-True($Condition,[string]$Message) { if (!$Condition) { throw $Message } }
function Run-Deploy([switch]$Preview) {
    $global:mockEvents.Clear()
    & (Join-Path $fixture 'scripts/deploy-production.ps1') -Execute -DryRun:$Preview
}
function Expect-Failure([string]$Message) {
    $caught = ''
    try { Run-Deploy } catch { $caught = $_.Exception.Message }
    Assert-True ($caught -match $Message) "Expected failure matching '$Message', got '$caught'"
    Assert-True ($caught -notmatch 'private-principal-token') 'Raw AWS error leaked into release output.'
}
function Get-MockState {
    [Text.Encoding]::UTF8.GetString($global:mockBuckets[$global:mockApp][$global:mockStateKey].Body) | ConvertFrom-Json
}
function Save-MockState($State) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($State | ConvertTo-Json -Depth 8 -Compress))
    $null = Set-MockObject $global:mockApp $global:mockStateKey $bytes ''
}

function Test-ParallelPublication {
    . (Join-Path $fixture 'scripts/release/Release.Common.ps1')
    $entries = [Management.Automation.Language.Parser]::ParseFile((Join-Path $fixture 'scripts/deploy-production.ps1'),[ref]$null,[ref]$null)
    foreach ($entry in $entries.EndBlock.Statements) {
        if ($entry -is [Management.Automation.Language.FunctionDefinitionAst]) {
            . ([scriptblock]::Create($entry.Extent.Text))
        }
    }
    $temp = $fixture
    $stateKey = $global:mockStateKey
    $apply = $true
    function Write-PublicationFile($Site,$File,$Existing) {
        $File.Events.Enqueue('start:' + $File.Key)
        if ($File.Order -eq 0 -and $File.Key -ne 'asset5') {
            if (!$File.Barrier.SignalAndWait(10000)) { throw 'Four assets did not enter the worker pool concurrently.' }
        }
        if ($File.Fail) { throw 'Simulated asset failure.' }
        $File.Events.Enqueue('finish:' + $File.Key)
        return '"' + $File.Key + '"'
    }
    $events = [Collections.Concurrent.ConcurrentQueue[string]]::new()
    $barrier = [Threading.Barrier]::new(4)
    try {
        $files = @(1..5 | ForEach-Object { [pscustomobject]@{ Key="asset$_"; Order=0; Barrier=$barrier; Events=$events; Fail=$false } })
        $files += [pscustomobject]@{ Key='manifest'; Order=1; Barrier=$barrier; Events=$events; Fail=$false }
        $files += [pscustomobject]@{ Key='entry'; Order=3; Barrier=$barrier; Events=$events; Fail=$false }
        $plan = [pscustomobject]@{ Changed=$files; Objects=@{}; Site=[pscustomobject]@{ Domain='fixture.test' } }
        $written = Publish-SiteFiles $plan -Parallel
        Assert-True ($written.Count -eq 7) 'Parallel asset receipts were incomplete.'
        $order = $events.ToArray()
        Assert-True ($order[7] -like 'finish:asset*' -and $order[8] -eq 'start:asset5' -and
            $order[10] -eq 'start:manifest' -and $order[12] -eq 'start:entry') 'Parallel work exceeded the bound or published HTML too early.'

        $events = [Collections.Concurrent.ConcurrentQueue[string]]::new()
        foreach ($file in $files) { $file.Events = $events }
        $files[0].Fail = $true
        $errorMessage = ''
        try { $null = Publish-SiteFiles $plan -Parallel } catch { $errorMessage = $_.Exception.Message }
        Assert-True ($errorMessage -match 'fixture.test/asset1.*Simulated asset failure' -and
            !@($events.ToArray() | Where-Object { $_ -in 'start:asset5','start:manifest','start:entry' }).Count) 'A failed asset batch did not stop publication.'
    } finally { $barrier.Dispose() }
}

try {
    $existingWorker = "$release/Workers/example.js"
    $null = Set-MockObject $global:mockApp $existingWorker ([Text.Encoding]::UTF8.GetBytes('worker file')) ''
    $null = Set-MockObject $global:mockMarketing 'assets/images/fixture.webp' ([Text.Encoding]::UTF8.GetBytes('image-a')) '"0123456789abcdef0123456789abcdef"'
    Run-Deploy -Preview
    Assert-True (!@($global:mockEvents | Where-Object Operation -In 'put-object','delete-object','create-invalidation').Count) 'Dry run attempted a mutation.'

    $global:mockIncorrectOrigin = $true
    Expect-Failure 'verified S3 origin'
    $global:mockIncorrectOrigin = $false
    $global:mockOriginPath = '/wrong'
    Expect-Failure "originPath='/wrong'"
    $global:mockOriginPath = ''
    $global:mockUnreadableEntry = $false
    Expect-Failure 'must deny direct reads'
    $global:mockUnreadableEntry = $true

    $missing = "$release/Assets/terrain.json"
    $global:mockReject = $missing
    Expect-Failure ('app\.stratops\.space/' + [regex]::Escape($missing) + '.*exit=254.*AccessDenied.*s3:GetObject.*explicit deny')
    Assert-True (!$global:mockBuckets[$global:mockApp].ContainsKey('pages/index.html')) 'An interrupted asset upload published protected HTML.'
    Assert-True (!(Get-MockState).Running -and (Get-MockState).Pending.Count) 'Recoverable failure lost its pending invalidation.'
    $global:mockReject = 'assets/css/main.12345678.css'
    Expect-Failure 'assets/css/main\.12345678\.css.*exit=254'
    Assert-True ($global:mockBuckets[$global:mockApp].ContainsKey($missing) -and
        !$global:mockBuckets[$global:mockApp].ContainsKey('pages/index.html')) 'The failed release did not leave a resumable asset upload.'
    $global:mockReject = ''
    $summary = (Run-Deploy 6>&1) -join "`n"
    $uploads = @($global:mockEvents | Where-Object { $_.Operation -eq 'put-object' -and $_.Key -ne $global:mockStateKey })
    $keys = @($uploads | Where-Object Bucket -EQ $global:mockApp | Select-Object -ExpandProperty Key)
    Assert-True ($existingWorker -notin $keys -and $missing -notin $keys -and $keys[-1] -eq 'pages/index.html') 'App asset reuse, repair or order was wrong.'
    Assert-True (!@($keys | Where-Object { $_ -like '*retained/Worker.js' }).Count) 'An old Cesium release was uploaded.'
    Assert-True (@($global:mockEvents | Where-Object Operation -EQ create-invalidation).Count -eq 2) 'Expected one invalidation per changed site.'
    Assert-True (@($global:mockEvents | Where-Object Operation -EQ verify-entry).Count -eq 1) 'Protected entry smoke was skipped.'
    Assert-True ($summary -match 'app\.stratops\.space Models: 1 uploaded, 0 skipped' -and
        $summary -match '(?m)^stratops\.space Images: 0 uploaded, 1 skipped') 'Per-site category summary was incorrect.'
    Assert-True (!@($uploads | Where-Object { $_.Bucket -eq $global:mockMarketing -and $_.Key -eq 'assets/images/fixture.webp' }).Count) 'A matching object with an opaque ETag was reuploaded.'
    $appInvalidation = @($global:mockEvents | Where-Object { $_.Operation -eq 'create-invalidation' -and $_.Arguments -contains 'E2EFV9935XX3MV' })[0]
    Assert-True ($appInvalidation.Arguments -contains "/$missing" -and
        $appInvalidation.Arguments -notcontains "/$existingWorker" -and
        $appInvalidation.Arguments -notcontains "/$release/*") 'A Cesium repair invalidated unchanged objects.'

    Run-Deploy
    Assert-True (!@($global:mockEvents | Where-Object Operation -In 'put-object','delete-object','create-invalidation').Count) 'An unchanged repeat wrote to AWS.'
    Assert-True (!@($global:mockEvents | Where-Object { $_.Operation -eq 'get-object' -and $_.Key -ne $global:mockStateKey }).Count) 'An unchanged asset was downloaded.'

    foreach ($build in 'production','public-site') { Write-Fixture "$build/assets/fonts/fixture.woff2" 'font-b' }
    $global:mockBuckets[$global:mockMarketing].Remove('assets/images/fixture.webp')
    Run-Deploy
    $staticUploads = @($global:mockEvents | Where-Object { $_.Operation -eq 'put-object' -and $_.Key -ne $global:mockStateKey })
    Assert-True ($staticUploads.Count -eq 3 -and @($staticUploads | Where-Object Key -EQ 'assets/fonts/fixture.woff2').Count -eq 2 -and
        @($staticUploads | Where-Object Key -EQ 'assets/images/fixture.webp').Count -eq 1) 'Same-size font changes or the missing image were not published incrementally.'

    Write-Fixture 'production/pages/index.html' '<main>protected replacement</main>'
    $global:mockEntryChanged = $true
    Expect-Failure 'Protected entry changed since planning'
    Assert-True (!@($global:mockEvents | Where-Object { $_.Operation -eq 'put-object' -and $_.Key -eq 'pages/index.html' }).Count) 'A changed entry was overwritten.'
    $global:mockEntryChanged = $false
    Run-Deploy
    $appUploads = @($global:mockEvents | Where-Object { $_.Operation -eq 'put-object' -and
        $_.Bucket -eq $global:mockApp -and $_.Key -ne $global:mockStateKey })
    Assert-True ($appUploads.Count -eq 1 -and $appUploads[0].Key -eq 'pages/index.html') 'An entry-only fix re-uploaded unrelated assets.'
    $state = Get-MockState
    $state.Running = $true
    Save-MockState $state
    Expect-Failure 'locked by another deployment'
    Assert-True (!@($global:mockEvents | Where-Object Operation -In 'put-object','delete-object','create-invalidation').Count) 'A second laptop bypassed the publication lock.'
    $state.Running = $false
    Save-MockState $state

    $obsolete = 'assets/css/main.12345678.css'
    Set-AppBuild '23456789'
    Run-Deploy
    $state = Get-MockState
    $record = @($state.Retired | Where-Object Key -EQ $obsolete)[0]
    $record.Since = [DateTimeOffset]::UtcNow.AddDays(-366).ToString('o')
    Save-MockState $state
    Run-Deploy
    Assert-True ($global:mockBuckets[$global:mockApp].ContainsKey($obsolete)) 'Cleanup removed a previous deployment asset.'
    Set-AppBuild '34567890'
    $null = Set-MockObject $global:mockApp 'pages/unknown.html' ([byte[]]@(0)) ''
    Run-Deploy
    Assert-True ($global:mockBuckets[$global:mockApp].ContainsKey($obsolete)) 'Cleanup ran with unverified published HTML.'
    $global:mockBuckets[$global:mockApp].Remove('pages/unknown.html')
    Run-Deploy
    Assert-True ($global:mockBuckets[$global:mockApp].ContainsKey($obsolete)) 'Publication deleted a retired object.'
    Assert-True ($global:mockBuckets[$global:mockApp].ContainsKey('assets/css/main.23456789.css')) 'Publication deleted the previous CSS.'
    Assert-True ($global:mockBuckets[$global:mockApp].ContainsKey($existingWorker)) 'Publication deleted a Cesium object.'
    Assert-True (!@($global:mockEvents | Where-Object Operation -EQ delete-object).Count) 'Publication attempted to delete an S3 asset.'
    Test-ParallelPublication
    Write-Host 'Passed frontend deployment integration checks (mocked AWS).'
} finally {
    foreach ($command in 'aws','node','Invoke-WebRequest','Set-MockObject') { Remove-Item "Function:\global:$command" }
    $resolved = (Resolve-Path -LiteralPath $fixture).Path
    $generated = (Resolve-Path -LiteralPath (Join-Path $repo '.generated')).Path
    if ($resolved.StartsWith($generated + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
