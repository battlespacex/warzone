# One read-only EC2 worker-log collection

The current environment could not reach AWS through its configured CLI connection, so production worker logs were not retrieved. This block is for the **existing EC2 PowerShell session**, not the local workstation. It reads existing logs and writes diagnostic files only under that session's temporary directory. It does not invoke PM2, start a daemon, restart services, change configuration, fetch providers, modify the database or submit SSM commands.

Review the existing `C:\pm2\logs` location before running. If worker logs are stored elsewhere, use the documented existing log directory; do not search environment files or dump PM2 JSON to find credentials. Output files contain source IDs and are private operational diagnostics; do not publish them.

```powershell
$ErrorActionPreference = 'Stop'
$logRoot = 'C:\pm2\logs'
if (-not (Test-Path -LiteralPath $logRoot -PathType Container)) { throw 'Existing PM2 log directory unavailable; no changes made.' }
$files = @(Get-ChildItem -LiteralPath $logRoot -File -Filter '*worker*.log' |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 8)
if (-not $files.Count) { throw 'No worker-named logs found. Confirm the existing PM2 log paths; do not restart.' }
$auditPath = Join-Path $env:TEMP ('StratOps-source-health-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ'))
New-Item -ItemType Directory -Path $auditPath | Out-Null
$healthRows = [Collections.Generic.List[object]]::new()
$counts = @{ starts=0; finishes=0; overlappingTicks=0; disabled=0; cycleFailures=0; parseFailures=0; promotionSummaries=0 }
foreach ($file in $files) {
    foreach ($line in (Get-Content -LiteralPath $file.FullName -Tail 20000)) {
        if ($line.Contains('[conflict] conflict feed sync started')) { $counts.starts++ }
        if ($line.Contains('[conflict] conflict feed sync finished')) { $counts.finishes++ }
        if ($line.Contains('Previous conflict feed sync still running')) { $counts.overlappingTicks++ }
        if ($line.Contains('[conflict] feed disabled')) { $counts.disabled++ }
        if ($line -match '\[conflict\].*(Conflict feed cycle failed|Conflict feed sync failed)') { $counts.cycleFailures++ }
        if ($line.Contains('[conflict] promotion diagnostics:')) { $counts.promotionSummaries++ }
        $marker = '[conflict] per-source diagnostics: '
        $start = $line.IndexOf($marker, [StringComparison]::Ordinal)
        if ($start -lt 0) { continue }
        try {
            $entries = $line.Substring($start + $marker.Length) | ConvertFrom-Json
            foreach ($entry in @($entries)) {
                $reason = [string]$entry.reason
                $classification = if ($reason -eq 'successful_fetch_returned_no_items') { 'successful_empty' }
                  elseif ($reason -match '\b401\b') { 'http_401' }
                  elseif ($reason -match '\b403\b') { 'http_403' }
                  elseif ($reason -match '\b404\b') { 'http_404' }
                  elseif ($reason -match '\b429\b|rate.limit') { 'rate_limited' }
                  elseif ($reason -match 'certificate|TLS|SSL|unable to verify') { 'tls_validation' }
                  elseif ($entry.status -eq 'parser_error') { 'parser_error' }
                  elseif ($entry.status -eq 'healthy' -and [int]$entry.retrieved_count -gt 0 -and [int]$entry.accepted_count -eq 0) { 'retrieved_but_filtered' }
                  else { 'inspect_cycle_context' }
                $healthRows.Add([pscustomobject]@{
                    logFile=$file.Name; sourceId=[string]$entry.source_id; status=[string]$entry.status
                    classification=$classification; retrieved=[int]$entry.retrieved_count; accepted=[int]$entry.accepted_count
                    lastSuccess=[string]$entry.last_success; retryAfter=[string]$entry.retry_after
                })
            }
        } catch { $counts.parseFailures++ }
    }
}
$healthRows | Export-Csv -LiteralPath (Join-Path $auditPath 'source-health.csv') -NoTypeInformation -Encoding UTF8
$counts | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $auditPath 'scheduler-window-counts.json') -Encoding UTF8
$files | Select-Object Name,Length,LastWriteTimeUtc | Export-Csv -LiteralPath (Join-Path $auditPath 'log-window.csv') -NoTypeInformation -Encoding UTF8
[pscustomobject]@{ DiagnosticDirectory=$auditPath; StructuredRows=$healthRows.Count; LogFiles=$files.Count; ParseFailures=$counts.parseFailures }
```

This is a bounded tail, not a guaranteed 24-hour log window. Startup lines may have rotated away. Starts/finishes cannot establish a hung job without their times and cycle boundaries; counts across files/restarts may overlap. The collector deliberately excludes raw reasons/URLs, credentials and article content. Some HTTP codes occur only in warning logs rather than structured reasons, so an `inspect_cycle_context` row needs targeted local review, not a guessed diagnosis. If structured rows are absent, report missing instrumentation/log history rather than declaring no failures.

Read the existing worker's corresponding time interval locally to resolve ambiguous outcomes. Never share full PM2 `jlist`, environment files, raw authenticated URLs or unredacted logs. No new ingestion changes should be implemented on the strength of missing/partial log evidence.
