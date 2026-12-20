[CmdletBinding()]
param([switch]$ProbeOrigin,[switch]$Apply)
$ErrorActionPreference='Stop'
$repo='C:\websites\warzone-worker\warzone'
$commit='45db9a108dbc57867b9ea309c794413e9b283bee'
$state='C:\ProgramData\StratOpsDeploy\releases'
$release='20261219T005651Z-471b7008'

function Read-EntryXml([string]$Text) {
    $doc=[xml]::new()
    $doc.PreserveWhitespace=$true
    $doc.LoadXml($Text)
    return ,$doc
}

function Merge-EntryRules([xml]$Live,[xml]$Approved) {
    $rewrite=$Live.SelectSingleNode('/configuration/system.webServer/rewrite')
    $inbound=$Live.SelectSingleNode('/configuration/system.webServer/rewrite/rules')
    if (!$rewrite -or !$inbound) { throw 'Active API rewrite configuration unavailable.' }
    $proxy=$inbound.SelectSingleNode("rule[@name='ReverseProxyApi']")
    if (!$proxy -or $proxy.action.type -cne 'Rewrite' -or $proxy.action.url -cne 'http://localhost:8080/{R:1}') {
        throw 'Active API reverse proxy differs from the approved entry routing. Stop for review.'
    }
    $outbound=$rewrite.SelectSingleNode('outboundRules')
    $sourceRules=@($Approved.SelectSingleNode("//rules/rule[@name='BlockPublicEntryRootAlias']")) +
        @($Approved.SelectNodes("/configuration/system.webServer/rewrite/outboundRules/rule[starts-with(@name,'StratOpsEntryRoot')]"))
    if ($sourceRules.Count -ne 4 -or !$sourceRules[0]) { throw 'Approved gateway rule set incomplete.' }
    $changes=[Collections.Generic.List[string]]::new()
    $firstOwnedOutbound=$null
    foreach ($rule in $sourceRules) {
        $name=$rule.GetAttribute('name')
        $isInbound=$name -ceq 'BlockPublicEntryRootAlias'
        if (!$isInbound -and !$outbound) { $outbound=$rewrite.AppendChild($Live.CreateElement('outboundRules')) }
        $section=if($isInbound){$inbound}else{$outbound}
        $existing=@($section.SelectNodes("rule[@name='$name']"))
        if($existing.Count -gt 1){throw "Duplicate IIS rule: $name"}
        if ($existing.Count -and ([xml]$existing[0].OuterXml).OuterXml -ceq ([xml]$rule.OuterXml).OuterXml) {
            $applied=$existing[0]
        } else {
            $applied=$Live.ImportNode($rule,$true)
            if ($existing.Count) { $null=$section.ReplaceChild($applied,$existing[0]) }
            elseif ($isInbound) { $null=$section.InsertBefore($applied,$proxy) }
            elseif ($firstOwnedOutbound) { $null=$section.InsertAfter($applied,$firstOwnedOutbound) }
            else { $null=$section.AppendChild($applied) }
            $changes.Add($name)
        }
        if ($isInbound) {
            $rules=@($inbound.SelectNodes('rule'))
            if ([Array]::IndexOf($rules,$applied) -gt [Array]::IndexOf($rules,$proxy)) {
                $null=$inbound.InsertBefore($applied,$proxy)
                if (!$changes.Contains($name)) { $changes.Add($name) }
            }
        } else {
            if ($firstOwnedOutbound) {
                $rules=@($outbound.SelectNodes('rule'))
                if ([Array]::IndexOf($rules,$applied) -lt [Array]::IndexOf($rules,$firstOwnedOutbound)) {
                    $null=$outbound.InsertAfter($applied,$firstOwnedOutbound)
                    if (!$changes.Contains($name)) { $changes.Add($name) }
                }
            }
            $firstOwnedOutbound=$applied
        }
    }
    $changes.ToArray()
}

function Invoke-EntryHopProbe {
    Add-Type -AssemblyName System.Net.Http
    $key=Read-Host 'Enter the current API entry-origin key privately' -AsSecureString
    $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($key)
    $handler=[Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect=$false
    $handler.UseCookies=$false
    $client=[Net.Http.HttpClient]::new($handler)
    $client.Timeout=[TimeSpan]::FromSeconds(15)
    try {
        $secret=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        if ($secret -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid key format.' }
        foreach($hop in @(
            @{Name='Node';URL='http://127.0.0.1:8080/stratops-entry-root';Key=$true},
            @{Name='IIS';URL='https://api.battlespacex.com/stratops-entry-root';Key=$true},
            @{Name='CloudFront';URL='https://app.stratops.space/';Key=$false}
        )) {
            $request=[Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Get,$hop.URL)
            try {
                if($hop.Key){$request.Headers.Add('X-StratOps-Entry-Origin',$secret)}
                $response=$client.SendAsync($request,[Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
                try {
                    $marker=if($response.Headers.Contains('X-StratOps-Entry-Redirect')){[string]::Join(',',@($response.Headers.GetValues('X-StratOps-Entry-Redirect')))}else{''}
                    [pscustomobject]@{Hop=$hop.Name;Status=[int]$response.StatusCode;Location=[string]$response.Headers.Location;Marker=$marker}
                } finally {$response.Dispose()}
            } finally {$request.Dispose()}
        }
    } finally {
        $secret=$null
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        $client.Dispose()
        $key.Dispose()
    }
}

Import-Module WebAdministration -ErrorAction Stop
$sites=@(Get-Website | Where-Object { @($_.Bindings.Collection | Where-Object bindingInformation -match ':api\.battlespacex\.com$').Count })
if ($sites.Count -ne 1) { throw 'Expected exactly one active API IIS binding.' }
$siteRoot=[Environment]::ExpandEnvironmentVariables($sites[0].physicalPath)
$path=(Resolve-Path -LiteralPath (Join-Path $siteRoot web.config)).Path
$lock=[IO.File]::Open((Join-Path $state '.lock'),[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
try {
    $id=(Get-Content -LiteralPath (Join-Path $state latest.txt) -Raw).Trim()
    $journal=Get-Content -LiteralPath (Join-Path $state "$release/release.json") -Raw|ConvertFrom-Json
    if($id -cne $release -or !$journal.Complete -or $journal.Id -cne $release -or $journal.CommitAfter -cne $commit -or
        (git -C $repo rev-parse HEAD) -cne $commit){throw 'Approved backend identity does not match EC2.'}
    $source=git -C $repo show "${commit}:apps/api/web.config"
    if($LASTEXITCODE -ne 0){throw 'Approved gateway rule source not found.'}
    $approved=Read-EntryXml ($source -join [Environment]::NewLine)
    $before=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    $live=Read-EntryXml ([IO.File]::ReadAllText($path))
    $changes=@(Merge-EntryRules $live $approved)
    Write-Host "Active IIS config: $path"
    if ($ProbeOrigin) { Invoke-EntryHopProbe | Format-Table -AutoSize | Out-Host }
    if (!$changes.Count) {
        Write-Host 'All four approved gateway rules already match. Inspect effective IIS configuration and outbound rule execution before applying changes.'
        return
    }
    Write-Host ('Gateway rules to install or correct: '+($changes -join ', '))
    if (!$Apply) { return }
    $candidate="$path.$release.entry-candidate"
    $backup="$path.$release.entry-backup"
    if ((Test-Path -LiteralPath $candidate) -or (Test-Path -LiteralPath $backup)) { throw 'Existing candidate or backup requires review.' }
    $acl=Get-Acl -LiteralPath $path
    $live.Save($candidate)
    Set-Acl -LiteralPath $candidate -AclObject $acl
    $stagedHash=(Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash
    git --no-pager diff --no-index --unified=0 -- $path $candidate
    if ($LASTEXITCODE -ne 1) { throw 'Expected an IIS review diff.' }
    if ((Read-Host 'Type APPLY-ENTRY-IIS after reviewing the four-rule change') -cne 'APPLY-ENTRY-IIS') { throw 'Installation cancelled.' }
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -cne $before -or (Get-Acl -LiteralPath $path).Sddl -cne $acl.Sddl) { throw 'Active IIS file changed since review.' }
    if ((Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash -cne $stagedHash -or
        (Get-Acl -LiteralPath $candidate).Sddl -cne $acl.Sddl) { throw 'Candidate IIS file or ACL changed after review.' }
    [IO.File]::Replace($candidate,$path,$backup)
    if ((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -cne $before -or
        (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -cne $stagedHash -or
        (Get-Acl -LiteralPath $path).Sddl -cne $acl.Sddl) { throw 'IIS rule installation did not verify. Preserve the backup.' }
    Write-Host "Installed approved gateway rules. Retain rollback file: $backup"
    if ($ProbeOrigin) { Invoke-EntryHopProbe | Format-Table -AutoSize | Out-Host }
} finally { $lock.Dispose() }
