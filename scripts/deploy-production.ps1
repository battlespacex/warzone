param(
    [string]$Bucket,
    [string]$DistributionId,
    [string]$Profile,
    [string]$PublicBaseUrl,
    [ValidateSet('staging', 'production')][string]$TargetEnvironment,
    [string]$BuildDirectory = 'production',
    [switch]$SkipBuild,
    [switch]$ValidateOnly,
    [switch]$DryRun,
    [switch]$Execute
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $PSScriptRoot 'release/Release.Common.ps1')
$targets = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'release/targets.json') | ConvertFrom-Json
$apply = $Execute -and -not ($DryRun -or $ValidateOnly)
$production = [IO.Path]::GetFullPath((Join-Path $root $BuildDirectory))
$posterOutputs = @(
    (Join-Path $production 'poster\index.html'),
    (Join-Path $production 'pages\poster.html')
)
$stateKey = 'assets/.stratops-frontend-state.json'
$grace = [TimeSpan]::FromDays(365)


function Get-PosterAssetReferences {
    param([Parameter(Mandatory = $true)][string]$HtmlPath)

    $html = Get-Content -LiteralPath $HtmlPath -Raw
    return [regex]::Matches(
        $html,
        '(?i)(?:src|href)=["''](/assets/(?:css|js)/[^"'']+)["'']'
    ) | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
}

function Get-AsyncJavaScriptReferences {
    $javascriptRoot = Join-Path $production 'assets\js'
    if (-not (Test-Path -LiteralPath $javascriptRoot -PathType Container)) {
        throw "Missing generated JavaScript directory: $javascriptRoot"
    }

    return Get-ChildItem -LiteralPath $javascriptRoot -Recurse -File -Filter '*.js' |
        Where-Object { $_.Name -match '^\d+\.bundle\.[0-9a-f]{8}\.js$' } |
        ForEach-Object {
            $relativePath = 'assets/js/' + $_.FullName.Substring($javascriptRoot.Length + 1).Replace('\', '/')
            "/$relativePath"
        } |
        Sort-Object -Unique
}

function Get-PosterGeneratorChunkReference {
    $matches = @(Get-AsyncJavaScriptReferences | Where-Object {
        $relativePath = $_.TrimStart('/').Replace('/', [IO.Path]::DirectorySeparatorChar)
        $chunkPath = Join-Path $production $relativePath
        (Get-Content -LiteralPath $chunkPath -Raw) -match 'pr-bg-1\.jpg'
    })

    if ($matches.Count -ne 1) {
        throw "Expected exactly one asynchronous Poster Generator chunk, found $($matches.Count)."
    }

    return $matches[0]
}

function Assert-PosterBuild {
    foreach ($posterOutput in $posterOutputs) {
        if (-not (Test-Path -LiteralPath $posterOutput -PathType Leaf)) {
            throw "Missing generated poster HTML: $posterOutput"
        }

        $references = @(Get-PosterAssetReferences -HtmlPath $posterOutput)
        if ($references.Count -lt 2) {
            throw "Generated poster HTML does not reference both CSS and JavaScript: $posterOutput"
        }

        foreach ($reference in $references) {
            $relativePath = $reference.TrimStart('/').Replace('/', [IO.Path]::DirectorySeparatorChar)
            $assetPath = Join-Path $production $relativePath
            if (-not (Test-Path -LiteralPath $assetPath -PathType Leaf)) {
                throw "Generated poster asset is missing: $reference ($assetPath)"
            }
        }
    }

    $primary = (Get-FileHash -LiteralPath $posterOutputs[0] -Algorithm SHA256).Hash
    $compatibility = (Get-FileHash -LiteralPath $posterOutputs[1] -Algorithm SHA256).Hash
    if ($primary -cne $compatibility) {
        throw 'poster/index.html and pages/poster.html do not contain the same generated document.'
    }

    $asyncReferences = @(Get-AsyncJavaScriptReferences)
    if ($asyncReferences.Count -eq 0) {
        throw 'The production build did not emit any asynchronous JavaScript chunks.'
    }

    $posterChunkReference = Get-PosterGeneratorChunkReference
    Write-Host "Validated asynchronous Poster Generator chunk: $posterChunkReference"
}

function Get-ResponseBodyHash($Response) {
    $stream = $Response.RawContentStream
    if (!$stream -or !$stream.CanSeek) { throw 'Live response body bytes are unavailable.' }
    $position = $stream.Position
    try {
        $stream.Position = 0
        return (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
    } finally { $stream.Position = $position }
}


function Invoke-SiteAws($Site, [string[]]$Arguments) {
    Set-ReleaseValidationStage ('frontend.' + $Site.Domain + '.' + ($Arguments[0..1] -join '.'))
    Invoke-ReleaseAws $Site.Config $Arguments
}

function Get-ObjectArguments($Site, [string]$Key) {
    @('--bucket', $Site.Bucket, '--key', $Key, '--expected-bucket-owner', $Site.Config.ExpectedAccountId)
}

function Get-ObjectListing($Site, [string]$Prefix = '') {
    $arguments = @('s3api','list-objects-v2','--bucket',$Site.Bucket,
        '--expected-bucket-owner',$Site.Config.ExpectedAccountId,'--output','json')
    if ($Prefix) { $arguments += @('--prefix',$Prefix) }
    $listing = Invoke-SiteAws $Site $arguments | ConvertFrom-Json
    $index = [Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
    if ($listing.PSObject.Properties['Contents']) {
        foreach ($item in $listing.Contents) { $index.Add($item.Key, $item) }
    }
    return ,$index
}

function Test-ListedObject($Object, $Receipt) {
    return ($Object -and $Receipt -and $Object.ETag -ceq $Receipt.ETag -and
        $Object.Size -eq $Receipt.Size -and $Object.LastModified -eq $Receipt.LastModified)
}

function Read-SiteState($Site, $Objects) {
    if (!$Objects.ContainsKey($stateKey)) {
        return [pscustomobject]@{ Schema=1; Bucket=$Site.Bucket; Running=$false; Active=@();
            Previous=@(); Retired=@(); Pending=@(); ETag='' }
    }
    $file = Join-Path $temp 'state-download.json'
    $download = Invoke-SiteAws $Site (@('s3api','get-object') + (Get-ObjectArguments $Site $stateKey) +
        @($file,'--output','json')) | ConvertFrom-Json
    if ($download.ETag -cne $Objects[$stateKey].ETag) { throw "Publication state changed during the scan for $($Site.Domain). Retry." }
    $state = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
    if ($state.Schema -ne 1 -or $state.Bucket -cne $Site.Bucket -or $state.Running) {
        throw "Publication state for $($Site.Domain) is locked by another deployment or requires review: $stateKey"
    }
    $state | Add-Member -NotePropertyName ETag -NotePropertyValue $download.ETag -Force
    return $state
}

function Invoke-ConditionalObjectWrite($Site, [string]$Operation, $InputObject, [string]$File = '') {
    if (!$apply) { throw 'An S3 mutation was requested outside execution mode.' }
    $json = Join-Path $temp ('request-' + [guid]::NewGuid().ToString('N') + '.json')
    [IO.File]::WriteAllText($json, ($InputObject | ConvertTo-Json -Depth 8 -Compress))
    $arguments = @('s3api',$Operation,'--cli-input-json',('file://' + $json),'--output','json')
    if ($File) { $arguments += @('--body', $File) }
    try { Invoke-SiteAws $Site $arguments | ConvertFrom-Json }
    catch {
        $detail = $_.Exception.Data['StratOpsAwsDetail']
        $hint = if ($detail) { " AWS: $detail." } else { '' }
        throw "$($Site.Domain)/$($InputObject.Key) ($Operation): $($_.Exception.Message)$hint"
    } finally { Remove-Item -LiteralPath $json }
}

function Write-SiteObject($Site, [string]$Key, [string]$File, [string]$SHA256, [string]$ETag, [switch]$WriteOnlyEntry) {
    $checksum = [Convert]::ToBase64String([byte[]]@(for ($i=0; $i -lt 64; $i+=2) {
        [Convert]::ToByte($SHA256.Substring($i,2),16)
    }))
    $request = @{
        Bucket=$Site.Bucket; Key=$Key; ExpectedBucketOwner=$Site.Config.ExpectedAccountId
        ChecksumSHA256=$checksum; ContentType=(Get-ReleaseContentType $Key); CacheControl=(Get-ReleaseCacheControl $Key)
    }
    if ($Key -ceq $stateKey) { $request.CacheControl = 'no-store' }
    if ($WriteOnlyEntry) {
        if (!$Site.Protected -or $Key -cne 'pages/index.html' -or !$ETag) { throw 'Invalid write-only entry overwrite.' }
    } elseif ($ETag) { $request.IfMatch = $ETag } else { $request.IfNoneMatch = '*' }
    $result = Invoke-ConditionalObjectWrite $Site 'put-object' $request $File
    if (!$result.ETag -or $result.ChecksumSHA256 -cne $checksum) { throw "S3 did not verify the uploaded checksum: $($Site.Domain)/$Key" }
    return $result.ETag
}

function Write-PublicationFile($Site, $File, $Existing) {
    $etag = if ($Existing) { $Existing.ETag } else { '' }
    $writeOnly = $Existing -and $Site.Protected -and $File.Key -ceq 'pages/index.html'
    if ($writeOnly) {
        # If-Match requires GetObject, which the entry bucket policy denies to this role.
        # The publication lock is held. Recheck the exact listed version before the write.
        $current = Get-ObjectListing $Site $File.Key
        $listed = if ($current.ContainsKey($File.Key)) { $current[$File.Key] }
        if (!(Test-ListedObject $listed $Existing)) {
            throw "Protected entry changed since planning: $($Site.Domain)/$($File.Key). Rerun with the intended build."
        }
    }
    Write-SiteObject $Site $File.Key $File.File $File.SHA256 $etag -WriteOnlyEntry:$writeOnly
}

function Publish-SiteFiles($Plan, [switch]$Parallel) {
    $written = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
    $files = @($Plan.Changed | Sort-Object Order,Key)
    $parallelism = 4
    $pool = $null
    try {
        if ($Parallel -and @($files | Where-Object Order -EQ 0).Count -gt 1) {
            $session = [Management.Automation.Runspaces.InitialSessionState]::CreateDefault2()
            foreach ($name in 'Write-PublicationFile','Write-SiteObject','Invoke-ConditionalObjectWrite','Get-ObjectListing',
                'Test-ListedObject','Get-ReleaseContentType','Get-ReleaseCacheControl','Invoke-SiteAws',
                'Invoke-ReleaseAws','Invoke-ReleaseNative','Set-ReleaseValidationStage') {
                $body = (Get-Command $name -CommandType Function).Definition
                $session.Commands.Add([Management.Automation.Runspaces.SessionStateFunctionEntry]::new($name,$body))
            }
            foreach ($name in 'temp','stateKey','apply','ErrorActionPreference') {
                $session.Variables.Add([Management.Automation.Runspaces.SessionStateVariableEntry]::new($name,(Get-Variable $name -ValueOnly),''))
            }
            $pool = [RunspaceFactory]::CreateRunspacePool(1,$parallelism,$session,$Host)
            $pool.Open()
        }
        for ($i=0; $i -lt $files.Count;) {
            $file = $files[$i]
            if (!$pool -or $file.Order -ne 0) {
                $existing = if ($Plan.Objects.ContainsKey($file.Key)) { $Plan.Objects[$file.Key] }
                Write-Host "[$($written.Count)/$($files.Count) complete] Uploading $($Plan.Site.Domain)/$($file.Key)"
                $written.Add($file.Key,(Write-PublicationFile $Plan.Site $file $existing))
                Write-Host "[$($written.Count)/$($files.Count) complete] Uploaded $($Plan.Site.Domain)/$($file.Key)"
                $i++
                continue
            }
            $batch = [Collections.Generic.List[object]]::new()
            try {
                while ($i -lt $files.Count -and $files[$i].Order -eq 0 -and $batch.Count -lt $parallelism) {
                    $file = $files[$i]
                    $existing = if ($Plan.Objects.ContainsKey($file.Key)) { $Plan.Objects[$file.Key] }
                    $worker = [PowerShell]::Create()
                    $worker.RunspacePool = $pool
                    $job = [pscustomobject]@{ Key=$file.Key; Worker=$worker; Handle=$null }
                    $batch.Add($job)
                    $null = $worker.AddScript({
                        param($Site,$File,$Existing)
                        try { [pscustomobject]@{ ETag=(Write-PublicationFile $Site $File $Existing); Failure='' } }
                        catch { [pscustomobject]@{ ETag=''; Failure=$_.Exception.Message } }
                    }).AddArgument($Plan.Site).AddArgument($file).AddArgument($existing)
                    Write-Host "[$($written.Count)/$($files.Count) complete] Uploading $($Plan.Site.Domain)/$($file.Key)"
                    $job.Handle = $worker.BeginInvoke()
                    $i++
                }
                $failures = @(foreach ($job in $batch) {
                    $result = $job.Worker.EndInvoke($job.Handle)
                    if ($result.Count -ne 1 -or !$result[0].ETag) {
                        $detail = if ($result.Count -eq 1) { $result[0].Failure } else { 'Upload returned no verified receipt.' }
                        "$($Plan.Site.Domain)/$($job.Key): $detail"
                    } else {
                        $written.Add($job.Key,$result[0].ETag)
                        Write-Host "[$($written.Count)/$($files.Count) complete] Uploaded $($Plan.Site.Domain)/$($job.Key)"
                    }
                })
                if ($failures.Count) { throw ($failures -join [Environment]::NewLine) }
            } finally {
                foreach ($job in $batch) { $job.Worker.Dispose() }
            }
        }
        return ,$written
    } finally {
        if ($pool) { $pool.Dispose() }
    }
}

function Save-SiteState($Site, $State) {
    $file = Join-Path $temp 'state-upload.json'
    $data = $State | Select-Object Schema,Bucket,Running,Active,Previous,Retired,Pending
    [IO.File]::WriteAllText($file, ($data | ConvertTo-Json -Depth 8 -Compress))
    $State.ETag = Write-SiteObject $Site $stateKey $file (Get-FileHash -LiteralPath $file).Hash $State.ETag
}

function Get-PublicationFiles($Site) {
    $directory = (Resolve-Path -LiteralPath (Join-Path $root $Site.BuildDirectory)).Path
    $localCesium = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    if ($Site.App) {
        foreach ($entry in $cesiumManifest.files) {
            $null = $localCesium.Add($cesiumManifest.baseUrl.TrimStart('/') + '/' + $entry.path)
        }
    }
    $indexKey = 'pages/index.html'
    $indexHash = (Get-FileHash -LiteralPath (Join-Path $directory $indexKey)).Hash
    foreach ($file in Get-ChildItem -LiteralPath $directory -File -Recurse) {
        $key = $file.FullName.Substring($directory.Length + 1).Replace('\','/')
        if ($key -ceq $stateKey) { throw "Reserved publication state key exists in the build: $key" }
        if ($key -cmatch '^assets/cesium/' -and !$localCesium.Contains($key)) { continue }
        if ($key -cnotmatch '^(assets/|pages/|robots\.txt$|sitemap\.xml$)' -and
            (!$Site.App -or $key -cnotmatch '^(partials/|poster/|cesium-assets\.json$|stratops-access\.js$|favicon\.ico$|web\.config$)')) {
            Write-Host "Out-of-scope build file kept local: $key"
            continue
        }
        if ($key -match '[\x00-\x20#?*%]' -or $file.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
            throw "Unsupported upload key: $key"
        }
        $html = $key -match '\.html$'
        $hash = (Get-FileHash -LiteralPath $file.FullName).Hash
        if ($Site.Protected -and $html -and $key -cne $indexKey -and $hash -ceq $indexHash) {
            throw "Protected application HTML appears under a second key: $key"
        }
        $order = if ($key -ceq $indexKey) { 3 } elseif ($html) { 2 } elseif ($key -ceq 'cesium-assets.json') { 1 } else { 0 }
        [pscustomobject]@{ Key=$key; File=$file.FullName; SHA256=$hash; Size=$file.Length; Order=$order; Cesium=$localCesium.Contains($key) }
    }
}

function Test-PublicationBytes($Site, $File, $Object, $Prior) {
    if (!$Object -or $Object.Size -ne $File.Size) { return $false }
    if ((Test-ListedObject $Object $Prior) -and $File.SHA256 -ceq $Prior.SHA256) { return $true }
    if ($Object.ETag -cmatch '^"[a-f0-9]{32}"$') {
        return ('"' + (Get-FileHash -LiteralPath $File.File -Algorithm MD5).Hash.ToLowerInvariant() + '"' -ceq $Object.ETag)
    }
    # The workstation is deliberately unable to read the entry document.
    if ($Site.Protected -and $File.Key -ceq 'pages/index.html') { return $false }
    $path = Join-Path $temp 'object-download'
    $download = Invoke-SiteAws $Site (@('s3api','get-object') + (Get-ObjectArguments $Site $File.Key) +
        @($path,'--output','json')) | ConvertFrom-Json
    return ($download.ETag -ceq $Object.ETag -and (Get-FileHash -LiteralPath $path).Hash -ceq $File.SHA256)
}

function Assert-EntryIsPrivate($Site) {
    $arguments = Get-ObjectArguments $Site 'pages/index.html'
    $priorPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $result = & aws --profile $Site.Config.Profile --region $Site.Config.Region --no-cli-pager s3api head-object @arguments 2>&1
        $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $priorPreference }
    if ($code -eq 0 -or ($result | Out-String) -notmatch '\(403\)|\bAccessDenied\b') {
        throw 'Protected entry object must deny direct reads by the deployment profile.'
    }
    foreach ($base in @("https://$($Site.Domain)", "https://$($Site.CloudFrontHost)")) {
        foreach ($path in '/pages/index.html','/index.html') {
            $response = $null
            try {
                $response = Invoke-WebRequest -Uri ($base + $path) -Method Head -MaximumRedirection 0 -UseBasicParsing -TimeoutSec 20 -ErrorAction SilentlyContinue
            }
            catch {
                if ($_.Exception.PSObject.Properties['Response']) { $response = $_.Exception.Response }
                if (!$response) { throw "Could not verify protected entry alias: $base$path" }
            }
            $location = [string]$response.Headers['Location']
            $status = [int]$response.StatusCode
            if ($status -notin @(403,404) -and
                !($status -in @(301,302,303,307,308) -and $location -cin @('/', 'https://app.stratops.space/', 'https://stratops.space/'))) {
                throw "Protected entry alias returned unexpected HTTP $status at $base$path."
            }
        }
    }
}

function Get-InvalidationPaths($Site, $Changed) {
    foreach ($item in $Changed) {
        $key = $item.Key
        if ($item.Cesium) { $cesiumManifest.baseUrl + '/*'; continue }
        '/' + $key
        if ($key -ceq 'pages/index.html') { '/'; '/index.html' }
        if ($Site.App -and $key -cin @('poster/index.html','pages/poster.html')) { '/poster'; '/poster/' }
        if (!$Site.App -and $key -cmatch '^pages/(about|advantage|capabilities|contact|intelligence|partners)\.html$') {
            $name = [IO.Path]::GetFileNameWithoutExtension($key)
            '/' + $name
            '/' + $name + '/'
        }
    }
}

function Test-RetirableKey($Site, [string]$Key) {
    if ($Site.App) { return $Key -cmatch '^assets/(?:css|js)/[^/]+\.[0-9a-f]{8,}\.(?:css|js)$' }
    return $Key -cmatch '^assets/(?:\d+\.)?site\.[0-9a-f]{8,}\.(?:css|js)$'
}

function Clear-ObsoleteAssets($Site, $State, $Objects) {
    $removed = 0
    if (!$State.Previous.Count) { Write-Host 'Cleanup skipped: no verified previous deployment.'; return $removed }
    $retained = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($entry in @($State.Active) + @($State.Previous)) { $null = $retained.Add($entry.Key) }
    $knownHtml = [Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
    foreach ($entry in $State.Active) { if ($entry.Key -match '\.html$') { $knownHtml.Add($entry.Key,$entry) } }
    foreach ($key in $Objects.Keys) {
        if ($key -match '\.html$' -and !$key.StartsWith('assets/cesium/',[StringComparison]::Ordinal) -and
            (!$knownHtml.ContainsKey($key) -or !(Test-ListedObject $Objects[$key] $knownHtml[$key]))) {
            Write-Host "Cleanup skipped: published HTML outside the verified active manifest ($key)."
            return $removed
        }
    }
    $cutoff = [DateTimeOffset]::UtcNow.Subtract($grace)
    foreach ($entry in @($State.Retired)) {
        if ($removed -ge 25) { Write-Host 'Cleanup stopped at the 25-object per-run limit.'; break }
        $key = $entry.Key
        if (!$entry.Owned -or !(Test-RetirableKey $Site $key) -or $retained.Contains($key) -or
            [DateTimeOffset]::Parse($entry.Since) -ge $cutoff -or !$Objects.ContainsKey($key) -or
            !(Test-ListedObject $Objects[$key] $entry)) { continue }
        try {
            $null = Invoke-ConditionalObjectWrite $Site 'delete-object' @{
                Bucket=$Site.Bucket; Key=$key; ExpectedBucketOwner=$Site.Config.ExpectedAccountId; IfMatch=$entry.ETag
            }
        } catch {
            Write-Host 'Cleanup stopped: the exact conditional delete was refused. Remaining objects were retained.'
            break
        }
        $State.Retired = @($State.Retired | Where-Object Key -CNE $key)
        $removed++
    }
    if (!$removed) { Write-Host 'Cleanup skipped: no verified obsolete assets past the retention period.' }
    return $removed
}

function Assert-FrontendTarget($Site, $Files) {
    $d = (Invoke-SiteAws $Site @('cloudfront','get-distribution','--id',$Site.Distribution,'--output','json') | ConvertFrom-Json).Distribution
    $config = $d.DistributionConfig
    $aliases = if ($config.Aliases.PSObject.Properties['Items']) { @($config.Aliases.Items) }
    if ($d.Id -cne $Site.Distribution -or $d.ARN -cne "arn:aws:cloudfront::$($Site.Config.ExpectedAccountId):distribution/$($Site.Distribution)" -or
        !$config.Enabled -or $Site.Domain -cnotin (@($aliases) + @($d.DomainName))) {
        throw "CloudFront account, domain, or enabled check failed: $($Site.Domain)"
    }
    if ($TargetEnvironment -eq 'staging' -and @($aliases | Where-Object { $_ -in $productionHosts }).Count) {
        throw 'Staging distribution has a production alias.'
    }
    $null = Invoke-SiteAws $Site @('s3api','head-bucket','--bucket',$Site.Bucket,'--expected-bucket-owner',$Site.Config.ExpectedAccountId)
    if ($Site.Protected) { Assert-ProtectedAppRoot $Site.Config $Site $config }
    $bucketPattern = '^' + [regex]::Escape($Site.Bucket) + '\.s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com$'
    foreach ($key in @($Files.Key) + @($stateKey)) {
        $route = Get-SiteRoute $config $key
        $origins = $route.Origins
        if ($origins.Count -ne 1 -or !$origins[0].PSObject.Properties['S3OriginConfig'] -or
            $origins[0].DomainName -cnotmatch $bucketPattern -or (Get-SiteMetadataValue $origins[0] 'OriginPath')) {
            throw ('Upload path does not route directly to the verified S3 origin. ' + (Get-SiteRouteDiagnostic $Site $key $route))
        }
        $Site.Routes.Add($key, $route.Pattern)
    }
    $Site.CloudFrontHost = $d.DomainName
    if ($Site.Protected) { Assert-EntryIsPrivate $Site }
}

function Assert-LiveChangedAssets($Site, $Files) {
    # A write verifies every changed object's bytes at S3. Sample viewer headers
    # once per affected behavior, MIME and cache rule, including the Cesium route.
    $sampled = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($file in $Files) {
        if ($file.Order -ge 2) { continue }
        $probe = @($Site.Routes[$file.Key], (Get-ReleaseContentType $file.Key), (Get-ReleaseCacheControl $file.Key)) -join '|'
        if (!$sampled.Add($probe)) { continue }
        $response = Invoke-WebRequest -Uri ("https://" + $Site.Domain + '/' + $file.Key) -Method Head -UseBasicParsing -TimeoutSec 30
        if ([int]$response.StatusCode -ne 200 -or !(Test-ReleaseContentType $file.Key ([string]$response.Headers['Content-Type'])) -or
            !(Test-ReleaseCacheControl $file.Key ([string]$response.Headers['Cache-Control']))) {
            throw "Unexpected public asset response after publication: $($Site.Domain)/$($file.Key) (behavior $($Site.Routes[$file.Key]))."
        }
    }
}

function Get-SitePublicationPlan($Site, $Files) {
    $objects = Get-ObjectListing $Site
    $state = Read-SiteState $Site $objects
    $prior = [Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
    foreach ($entry in @($state.Active) + @($state.Previous) + @($state.Retired)) {
        if (!$prior.ContainsKey($entry.Key)) { $prior.Add($entry.Key, $entry) }
    }
    $changed = @(foreach ($file in $Files) {
        $current = if ($objects.ContainsKey($file.Key)) { $objects[$file.Key] }
        $receipt = if ($prior.ContainsKey($file.Key)) { $prior[$file.Key] }
        if (!(Test-PublicationBytes $Site $file $current $receipt)) {
            if ($current -and (Get-ReleaseCacheControl $file.Key) -like '*immutable*') {
                throw "Immutable asset key has different bytes: $($Site.Domain)/$($file.Key). Build a new content-addressed release."
            }
            $file
        }
    })
    return [pscustomobject]@{ Site=$Site; Files=$Files; Objects=$objects; State=$state; Prior=$prior; Changed=$changed }
}

function Complete-SitePublication($Plan) {
    $site = $Plan.Site
    $state = $Plan.State
    $changed = $Plan.Changed
    $paths = @(@($state.Pending) + @(Get-InvalidationPaths $site $changed) | Sort-Object -Unique)
    $previousKeys = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($entry in $state.Active) { $null = $previousKeys.Add($entry.Key) }
    $manifestChanged = $state.Active.Count -ne $Plan.Files.Count -or @($Plan.Files | Where-Object {
        !$Plan.Prior.ContainsKey($_.Key) -or $Plan.Prior[$_.Key].SHA256 -cne $_.SHA256 -or
        !$previousKeys.Contains($_.Key)
    }).Count -gt 0
    $cleanupDue = @($state.Retired | Where-Object {
        [DateTimeOffset]::Parse($_.Since) -lt [DateTimeOffset]::UtcNow.Subtract($grace)
    }).Count -gt 0
    $cesiumCount = @($Plan.Files | Where-Object Cesium).Count
    $cesiumWrites = @($changed | Where-Object Cesium).Count
    if ($cesiumCount) {
        Write-Host "$($site.Domain) Cesium: $($cesiumCount - $cesiumWrites) matched S3, $cesiumWrites require upload."
    }
    if (!$apply) {
        Write-Host "$($site.Domain) preview: $($changed.Count) uploads, $($Plan.Files.Count - $changed.Count) skipped, $($paths.Count) invalidation paths. Cleanup is evaluated after publication verification."
        foreach ($file in $changed | Sort-Object Order,Key) { Write-Host "  Upload: $($site.Domain)/$($file.Key)" }
        return
    }
    if (!$manifestChanged -and !$paths.Count -and !$cleanupDue) {
        Write-Host "$($site.Domain): uploaded 0, skipped $($Plan.Files.Count), retained $($Plan.Objects.Count - $Plan.Files.Count - 1) other objects, removed 0. No invalidation required."
        return
    }
    if ($paths.Count -gt 3000) { throw "Too many CloudFront paths to invalidate for $($site.Domain)." }
    $state.Running = $true
    $state.Pending = $paths
    Write-Host "Acquiring publication lock: $($site.Domain)/$stateKey"
    Save-SiteState $site $state
    $removed = 0
    $publicationFailed = $false
    try {
        $written = Publish-SiteFiles $Plan -Parallel:((Get-Command aws).CommandType -eq 'Application')
        $objects = if ($changed.Count -or $cleanupDue) { Get-ObjectListing $site } else { $Plan.Objects }
        $active = @(foreach ($file in $Plan.Files) {
            if (!$objects.ContainsKey($file.Key)) { throw "Object missing after publication: $($site.Domain)/$($file.Key)" }
            $item = $objects[$file.Key]
            $old = if ($Plan.Prior.ContainsKey($file.Key)) { $Plan.Prior[$file.Key] }
            $matching = if ($written.ContainsKey($file.Key)) { $item.ETag -ceq $written[$file.Key] -and $item.Size -eq $file.Size }
                else { Test-ListedObject $item $Plan.Objects[$file.Key] }
            if (!$matching) { throw "Object changed during publication: $($site.Domain)/$($file.Key)" }
            $owned = (Test-RetirableKey $site $file.Key) -and
                (($written.ContainsKey($file.Key) -and !$Plan.Objects.ContainsKey($file.Key)) -or
                ((Test-ListedObject $item $old) -and $old.Owned))
            [pscustomobject]@{ Key=$file.Key; SHA256=$file.SHA256; ETag=$item.ETag; Size=$item.Size;
                LastModified=$item.LastModified; Owned=$owned }
        })
        if ($paths.Count) {
            $id = Invoke-SiteAws $site (@('cloudfront','create-invalidation','--distribution-id',$site.Distribution,'--paths') +
                $paths + @('--query','Invalidation.Id','--output','text'))
            if ($id -cnotmatch '^[A-Z0-9]+$') { throw "CloudFront did not return an invalidation ID: $($site.Domain)" }
            $null = Invoke-SiteAws $site @('cloudfront','wait','invalidation-completed','--distribution-id',$site.Distribution,'--id',$id)
        }
        if ($paths.Count -or $manifestChanged) {
            $publishedKeys = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
            foreach ($path in $paths) { $null = $publishedKeys.Add($path.TrimStart('/')) }
            $checkCesium = $site.App -and ($cesiumManifest.baseUrl + '/*') -cin $paths
            Assert-LiveChangedAssets $site @($Plan.Files | Where-Object {
                $publishedKeys.Contains($_.Key) -or ($checkCesium -and $_.Cesium)
            })
            $index = @($active | Where-Object Key -CEQ 'pages/index.html')[0]
            if ($site.Protected) {
                & node (Join-Path $PSScriptRoot 'check-stratops-public-entry.cjs') entry $index.SHA256
                if ($LASTEXITCODE -ne 0) { throw 'Live protected entry verification failed.' }
                if ('/poster' -cin $paths) {
                    $poster = @($active | Where-Object Key -CEQ 'poster/index.html')[0]
                    $response = Invoke-WebRequest -Uri ("https://" + $site.Domain + '/poster') -UseBasicParsing -TimeoutSec 30
                    if ([int]$response.StatusCode -ne 200 -or $response.Headers['Content-Type'] -notmatch '^text/html' -or
                        (Get-ResponseBodyHash $response) -cne $poster.SHA256) { throw 'Live Poster Generator HTML verification failed.' }
                }
            } else {
                $path = if ($site.App) { '/pages/index.html' } else { '/' }
                $response = Invoke-WebRequest -Uri ("https://" + $site.Domain + $path) -UseBasicParsing -TimeoutSec 30
                if ([int]$response.StatusCode -ne 200 -or $response.Headers['Content-Type'] -notmatch '^text/html' -or
                    (Get-ResponseBodyHash $response) -cne $index.SHA256) {
                    throw "Live HTML does not match the verified build: $($site.Domain)$path"
                }
            }
        }
        $activeKeys = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
        foreach ($entry in $active) { $null = $activeKeys.Add($entry.Key) }
        if ($manifestChanged) {
            $retired = @($state.Retired | Where-Object { !$activeKeys.Contains($_.Key) })
            foreach ($entry in $state.Active) {
                if ($entry.Owned -and !$activeKeys.Contains($entry.Key)) {
                    $entry | Add-Member -NotePropertyName Since -NotePropertyValue ([DateTimeOffset]::UtcNow.ToString('o')) -Force
                    $retired += $entry
                }
            }
            $state.Retired = $retired
            $state.Previous = $state.Active
        }
        $state.Active = $active
        $state.Pending = @()
        $removed = Clear-ObsoleteAssets $site $state $objects
        $otherCount = $objects.Count - $Plan.Files.Count - $removed - [int]$objects.ContainsKey($stateKey)
        Write-Host "$($site.Domain): uploaded $($changed.Count), skipped $($Plan.Files.Count - $changed.Count), retained $otherCount other objects, removed $removed."
    } catch {
        $publicationFailed = $true
        throw
    } finally {
        $state.Running = $false
        try { Save-SiteState $site $state }
        catch {
            if (!$publicationFailed) { throw }
            Write-Warning "Could not release publication lock. $($_.Exception.Message)"
        }
    }
}

Assert-PosterBuild
foreach ($check in 'frontend-assets.cjs','cesium-assets.cjs','model-assets.cjs') {
    & node (Join-Path $PSScriptRoot $check) --verify $production
    if ($LASTEXITCODE -ne 0) { throw "Build integrity check failed: $check" }
}
$cesiumManifest = Get-Content -LiteralPath (Join-Path $production 'cesium-assets.json') -Raw | ConvertFrom-Json
if ($cesiumManifest.variant -cne 'standard') { throw 'Routine publication requires the standard Cesium release.' }
if ($ValidateOnly) { Write-Host 'Validated application, Cesium and model build outputs locally.'; return }

$productionHosts = @('app.stratops.space','stratops.space','www.stratops.space','stratops.battlespacex.com')
if ($TargetEnvironment -eq 'staging') {
    $url = [uri]$PublicBaseUrl
    if (!$Profile -or !$Bucket -or !$DistributionId -or !$url -or !$url.IsAbsoluteUri -or $url.Scheme -ne 'https' -or
        $url.Port -ne 443 -or $url.PathAndQuery -ne '/' -or $url.Fragment -or $url.UserInfo -or $url.Host -in $productionHosts -or
        $Bucket -in @($targets.App.Bucket,$targets.Marketing.Bucket) -or
        $DistributionId -in @($targets.App.Distribution,$targets.Marketing.Distribution)) {
        throw 'Specify a nonproduction staging bucket, distribution, HTTPS origin and AWS profile.'
    }
    $targets.Profile = $Profile
    $siteSettings = @([pscustomobject]@{ Domain=$url.Host; Bucket=$Bucket; Distribution=$DistributionId; BuildDirectory=$BuildDirectory })
} else {
    if (($Profile -and $Profile -ne $targets.Profile) -or ($Bucket -and $Bucket -ne $targets.App.Bucket) -or
        ($DistributionId -and $DistributionId -ne $targets.App.Distribution) -or
        ($PublicBaseUrl -and $PublicBaseUrl.TrimEnd('/') -cne 'https://app.stratops.space') -or $BuildDirectory -ne $targets.App.BuildDirectory) {
        throw 'Production uses the configured StratOps account, profile, distributions and standard build outputs.'
    }
    $siteSettings = @($targets.App,$targets.Marketing)
    & node (Join-Path $PSScriptRoot 'verify-marketing-build.cjs')
    if ($LASTEXITCODE -ne 0) { throw 'Marketing build integrity verification failed.' }
}
$sites = @(foreach ($setting in $siteSettings) {
    $isApp = $setting.Domain -cne $targets.Marketing.Domain
    [pscustomobject]@{ Domain=$setting.Domain; Bucket=$setting.Bucket; Distribution=$setting.Distribution
        BuildDirectory=$setting.BuildDirectory; Config=$targets; App=$isApp; CloudFrontHost=''
        Routes=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
        Protected=($isApp -and $TargetEnvironment -ne 'staging') }
})
Set-ReleaseValidationStage 'frontend.account'
$identity = Invoke-ReleaseAws $targets @('sts','get-caller-identity','--output','json') | ConvertFrom-Json
if ($identity.Account -cne $targets.ExpectedAccountId) { throw 'AWS account mismatch.' }
$temp = Join-Path ([IO.Path]::GetTempPath()) ('stratops-frontend-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $temp
try {
    $plans = @(foreach ($site in $sites) {
        $files = @(Get-PublicationFiles $site)
        if (!$site.App -and @($files | Where-Object { $_.Key -match '^assets/.+\.(?:css|js)$' }).Count -lt 2) {
            throw 'Missing built marketing CSS or JavaScript.'
        }
        Assert-FrontendTarget $site $files
        Get-SitePublicationPlan $site $files
    })
    if ($sites.Count -eq 2) {
        $protectedHtml = @($plans[0].Files | Where-Object Key -CEQ 'pages/index.html')[0]
        if (@($plans[1].Files | Where-Object { $_.Key -match '\.html$' -and $_.SHA256 -ceq $protectedHtml.SHA256 }).Count) {
            throw 'Protected application HTML is present in the marketing build.'
        }
    }
    foreach ($plan in $plans) { Complete-SitePublication $plan }
} finally {
    foreach ($name in 'state-download.json','state-upload.json','object-download') {
        $file = Join-Path $temp $name
        if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file }
    }
    Remove-Item -LiteralPath $temp
}
